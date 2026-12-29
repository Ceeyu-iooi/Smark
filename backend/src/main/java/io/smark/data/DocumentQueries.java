package io.smark.data;

import java.util.ArrayList;
import java.util.List;

/**
 * Read-only SQL for the document list page and the snapshot statistics.
 *
 * <p>The pre-optimization service ran one {@code SELECT d.*, r.textBody ...} for every visible
 * document and post-processed each row in Java. Every statement here instead:
 *
 * <ul>
 *   <li>selects only list columns — {@code textBody} is never read for a list page, so the
 *       response no longer carries full text and MySQL does not materialize it;</li>
 *   <li>filters and orders in SQL, then applies {@code LIMIT ? OFFSET ?} so the database returns
 *       at most {@code size} rows (plus one {@code COUNT(*)} for the total);</li>
 *   <li>binds every value as a placeholder. The only interpolated fragment is the collaboration
 *       scope predicate, which is either {@code 1=1} or an internally generated UUID expression,
 *       never request text.</li>
 * </ul>
 *
 * <p>{@code LIKE} search covers {@code title} and {@code textRevision.textBody} with
 * {@code ESCAPE '!'} so {@code %} and {@code _} typed by a user match literally. A FULLTEXT index
 * is not used: MySQL's ngram parser would change substring semantics for Chinese, and
 * {@code LIKE '%词%'} cannot use a B-tree prefix index anyway (see docs/decisions.md 2026-12-10).
 */
public final class DocumentQueries {
    private DocumentQueries() {}

    /** Count documents, not jobs or snapshots. A current candidate needs at least one validated
     * successful layer; failed/queued jobs and superseded revisions are not annotations. */
    public static final String HAS_SNAPSHOT =
            "EXISTS (SELECT 1 FROM annotationSnapshot a WHERE a.id=d.currentSnapshotId"
                    + " AND a.documentId=d.id AND a.revisionId=d.currentRevisionId)";
    public static final String HAS_CANDIDATE = "EXISTS (SELECT 1 FROM annotationJob j WHERE j.documentId=d.id"
                    + " AND j.revisionId=d.currentRevisionId AND j.state IN ('success','partialFailure')"
                    // Compare JSON scalars: JSON_SEARCH uses LIKE and can mix connection/JSON collations.
                    + " AND 'success' MEMBER OF (JSON_EXTRACT(j.responseJson,'$.layers.*.status')))";

    /** True when snapshot {@code alias} carries no review state or has at least one resolved success layer. */
    public static String validatedSnapshotPredicate(String alias) {
        List<String> clauses = new ArrayList<>(11);
        for (String task : List.of("segmentation", "keywords", "pos", "ner", "paragraphs",
                "relations", "events", "sentiment", "intent", "semantic", "errors")) {
            clauses.add("(JSON_EXTRACT(" + alias + ".layersJson,'$." + task + ".status')=CAST('\"success\"' AS JSON)"
                    + " AND NOT JSON_CONTAINS(COALESCE(JSON_EXTRACT(" + alias + ".layersJson,'$._smarkReviewState.tasks."
                    + task + ".issues[*].reviewed'),JSON_ARRAY()),CAST('false' AS JSON)))");
        }
        return "(JSON_EXTRACT(" + alias + ".layersJson,'$._smarkReviewState') IS NULL OR "
                + String.join(" OR ", clauses) + ")";
    }

    // A review-only save is real collaboration work, but not a strictly
    // validated annotation. Preserve the teammate's saved-state and assignment
    // protections, while keeping pure review drafts out of technical coverage.
    private static final String HAS_VALIDATED_SNAPSHOT =
            "EXISTS (SELECT 1 FROM annotationSnapshot a WHERE a.id=d.currentSnapshotId"
                    + " AND a.documentId=d.id AND a.revisionId=d.currentRevisionId"
                    + " AND " + validatedSnapshotPredicate("a") + ")";
    private static final String HAS_SUBSTANTIVE_CANDIDATE =
            "EXISTS (SELECT 1 FROM annotationJob j"
                    + " JOIN JSON_TABLE(j.responseJson,'$.layers.*'"
                    + " COLUMNS (layerState VARCHAR(30) PATH '$.status' NULL ON EMPTY NULL ON ERROR,"
                    + " itemFound INT EXISTS PATH '$.result.items[0]')) layers"
                    + " WHERE j.documentId=d.id AND j.revisionId=d.currentRevisionId"
                    + " AND j.state IN ('success','partialFailure') AND j.responseJson IS NOT NULL"
                    + " AND layers.layerState='success' AND layers.itemFound=1)";
    public static final String HAS_ANNOTATION_WORK = HAS_SNAPSHOT + " OR " + HAS_SUBSTANTIVE_CANDIDATE;
    public static final String ANNOTATED_CURRENT = HAS_VALIDATED_SNAPSHOT + " OR " + HAS_CANDIDATE;
    public static final String STATE_SQL = "CASE WHEN " + HAS_SNAPSHOT + " THEN 'saved' WHEN "
            + HAS_CANDIDATE + " THEN 'candidate' ELSE 'pending' END";
    public static final String AVAILABLE = "d.archived=FALSE AND NOT EXISTS (SELECT 1 FROM annotationAssignment a WHERE a.documentId=d.id)"
            + " AND NOT (" + HAS_ANNOTATION_WORK + ")";
    private static final String STATE_COLUMNS = "," + STATE_SQL + " AS annotationState,(" + AVAILABLE + ") AS assignable";

    /**
     * Columns for the paged list. {@code preview} and {@code textLength} are computed by SQL so no
     * full text crosses the JDBC boundary:
     * <ul>
     *   <li>{@code textLength} = {@code CHAR_LENGTH(textBody)}. The column is utf8mb4, so MySQL
     *       counts characters, which equals the Unicode code points the old Java code counted with
     *       {@code codePointCount}.</li>
     *   <li>{@code preview} = first 90 characters, matching the old
     *       {@code offsetByCodePoints(0, min(90, length))} rule.</li>
     * </ul>
     * {@code sourceJson} is selected and its {@code occurrences} array is stripped in Java (it is
     * small); the body itself is never selected.
     */
    private static final String LIST_COLUMNS =
            "d.id,d.title,d.archived,d.rowVersion,d.currentRevisionId,d.currentSnapshotId,"
                    + "d.sourceJson,d.createdAt,d.updatedAt,"
                    + "r.revisionNumber,r.textHash,"
                    + "CHAR_LENGTH(r.textBody) AS textLength,"
                    + "LEFT(r.textBody,90) AS preview" + STATE_COLUMNS;

    /** Same columns plus the full text, only for the legacy {@code fields=full} array response. */
    private static final String FULL_COLUMNS = LIST_COLUMNS + ",r.textBody";

    /** Filter values of one list request; {@code pattern} is the escaped LIKE pattern. */
    public record Filters(Boolean archived, String source, String query, String pattern, boolean pending, boolean annotated,
                          String assignment, String assigneeId) {
        public Filters(Boolean archived,String source,String query,String pattern,boolean pending,boolean annotated) {
            this(archived,source,query,pattern,pending,annotated,"all",null);
        }
        public Filters(Boolean archived,String source,String query,String pattern,boolean pending) {
            this(archived,source,query,pattern,pending,false);
        }
        public Filters(Boolean archived, String source, String query, String pattern) {
            this(archived, source, query, pattern, false);
        }
        public static Filters all() { return new Filters(null, "all", "", "%"); }
        public boolean hasKeyword() { return query != null && !query.isEmpty(); }
    }

    /** WHERE clause shared by the count and page statements; parameters are appended in order. */
    private static String where(Filters filters, String scope) {
        StringBuilder sql = new StringBuilder(" WHERE ").append(scope);
        if (filters.pending() && filters.annotated()) {
            sql.append(" AND 1=0");
        } else if (filters.pending() || filters.annotated()) {
            sql.append(filters.pending() ? " AND NOT (" : " AND (");
            sql.append(ANNOTATED_CURRENT).append(")");
        }
        if ("mine".equals(filters.assignment()))
            sql.append(" AND d.archived=FALSE AND EXISTS (SELECT 1 FROM annotationAssignment a WHERE a.documentId=d.id AND a.assigneeId=?)");
        else if ("unassigned".equals(filters.assignment()))
            sql.append(" AND ").append(AVAILABLE);
        if (filters.archived() != null) sql.append(" AND d.archived=?");
        if (!"all".equals(filters.source())) {
            // Compare JSON scalars directly; JSON_UNQUOTE uses utf8mb4_bin and conflicts with connectionCollation.
            sql.append(" AND JSON_CONTAINS(JSON_EXTRACT(d.sourceJson,'$.kind'),JSON_QUOTE(?))");
        }
        if (filters.hasKeyword()) sql.append(" AND (LOWER(d.title) LIKE LOWER(?) ESCAPE '!' OR LOWER(r.textBody) LIKE LOWER(?) ESCAPE '!')");
        return sql.toString();
    }

    private static List<Object> whereParameters(Filters filters) {
        List<Object> values = new ArrayList<>(5);
        if ("mine".equals(filters.assignment())) values.add(filters.assigneeId());
        if (filters.archived() != null) values.add(filters.archived());
        if (!"all".equals(filters.source())) values.add(filters.source());
        if (filters.hasKeyword()) { values.add(filters.pattern()); values.add(filters.pattern()); }
        return values;
    }

    /** Freeze matching identities for selection without transmitting any source text. */
    public static String selectionSql(Filters filters, String scope) {
        return "SELECT d.id,d.rowVersion,d.currentRevisionId,d.title" + STATE_COLUMNS + " FROM textDocument d"
                + (filters.hasKeyword() ? " JOIN textRevision r ON r.id=d.currentRevisionId" : "")
                + where(filters, scope) + " ORDER BY d.updatedAt DESC,d.id";
    }

    /** Total row count for the same filters; runs first so the page query knows the range. */
    public static String countSql(Filters filters, String scope) {
        return "SELECT COUNT(*) FROM textDocument d" + (filters.hasKeyword() ? " JOIN textRevision r ON r.id=d.currentRevisionId" : "") + where(filters, scope);
    }

    public static Object[] countParameters(Filters filters) { return whereParameters(filters).toArray(); }

    /** One page of list rows, newest first. LIMIT/OFFSET are bound as integers, never spliced. */
    public static String pageSql(Filters filters, String scope) {
        return "SELECT " + LIST_COLUMNS
                + " FROM textDocument d JOIN textRevision r ON r.id=d.currentRevisionId"
                + where(filters, scope)
                + " ORDER BY d.updatedAt DESC, d.id LIMIT ? OFFSET ?";
    }

    public static Object[] pageParameters(Filters filters, int page, int size) {
        List<Object> values = whereParameters(filters);
        values.add(size);
        values.add((long) (page - 1) * size);
        return values.toArray();
    }

    /**
     * Legacy array shape ({@code fields=full}): every matching row with full text, no LIMIT.
     * Still ordered in SQL so the response order matches the historical one exactly.
     */
    public static String fullSql(Filters filters, String scope) {
        return "SELECT " + FULL_COLUMNS
                + " FROM textDocument d JOIN textRevision r ON r.id=d.currentRevisionId"
                + where(filters, scope)
                + " ORDER BY d.updatedAt DESC, d.id";
    }

    public static Object[] fullParameters(Filters filters) { return whereParameters(filters).toArray(); }

    /*
     * Statistics: aggregate the pre-computed snapshot counters in SQL instead of parsing every
     * layersJson in Java. "Current" snapshot means the document's currentSnapshotId still points at
     * a snapshot of its current revision, which is the join condition the old Java query used.
     */
    private static final String CURRENT_SNAPSHOT =
            "d.archived=FALSE AND d.currentSnapshotId=m.snapshotId AND d.currentRevisionId=m.revisionId AND ";

    public static final String METRIC_TOTALS =
            "SELECT m.task AS task,SUM(m.itemCount) AS itemCount,COUNT(*) AS coverage"
                    + " FROM snapshotMetrics m JOIN textDocument d ON d.id=m.documentId WHERE " + CURRENT_SNAPSHOT;

    public static final String LABEL_TOTALS =
            "SELECT l.task AS task,l.label AS label,SUM(l.itemCount) AS itemCount"
                    + " FROM snapshotLabelCount l JOIN textDocument d ON d.id=l.documentId"
                    + " WHERE d.archived=FALSE AND d.currentSnapshotId=l.snapshotId AND d.currentRevisionId=l.revisionId AND ";

    public static final String KEYWORD_TOTALS =
            "SELECT k.itemText AS itemText,SUM(k.itemCount) AS itemCount"
                    + " FROM snapshotKeywordCount k JOIN textDocument d ON d.id=k.documentId"
                    + " WHERE d.archived=FALSE AND d.currentSnapshotId=k.snapshotId AND d.currentRevisionId=k.revisionId AND ";

    public static String metricTotalsSql(String scope) { return METRIC_TOTALS + scope + " GROUP BY m.task"; }
    public static String labelTotalsSql(String scope) { return LABEL_TOTALS + scope + " GROUP BY l.task,l.label"; }
    /** Current saved revisions, newest first. Limit documents before joining the label counters. */
    public static String recentEntitySql(String scope) {
        return "SELECT r.id, l.label, l.itemCount FROM (SELECT d.id, d.currentSnapshotId, s.createdAt"
                + " FROM textDocument d JOIN annotationSnapshot s ON s.id=d.currentSnapshotId AND s.revisionId=d.currentRevisionId"
                + " WHERE d.archived=FALSE AND " + scope + ") r"
                + " LEFT JOIN snapshotLabelCount l ON l.snapshotId=r.currentSnapshotId AND l.documentId=r.id AND l.task='ner'"
                + " ORDER BY r.createdAt DESC,r.id,l.label";
    }

    public static String keywordTotalsSql(String scope) { return KEYWORD_TOTALS + scope + " GROUP BY k.itemText"; }

    /** The document count shown by statistics: visible, non-archived documents. */
    public static final String DOCUMENT_COUNT = "SELECT COUNT(*) FROM textDocument d WHERE d.archived=FALSE AND ";

    /**
     * "How many visible documents have a published snapshot of their current revision" — the old
     * {@code savedCount}, which counted rows where the LEFT JOIN produced a non-null layersJson.
     * A snapshot left over from an older revision does not count.
     */
    public static final String SAVED_COUNT =
            "SELECT COUNT(*) FROM textDocument d JOIN annotationSnapshot s ON s.id=d.currentSnapshotId"
                    + " AND s.revisionId=d.currentRevisionId WHERE d.archived=FALSE AND ";
    public static final String ANNOTATED_COUNT = DOCUMENT_COUNT + "(" + ANNOTATED_CURRENT + ") AND ";
}
