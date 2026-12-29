package io.smark.data;

import com.fasterxml.jackson.databind.JsonNode;
import io.smark.service.WorkspaceService;
import io.smark.service.SnapshotReviewState;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.sql.init.dependency.DependsOnDatabaseInitialization;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

/**
 * Derived, query-friendly counters for annotation snapshots.
 *
 * <p>{@code GET /api/v1/statistics} used to load every visible document's {@code layersJson} and
 * aggregate it in Java: with tens of thousands of documents that is O(N) large JSON parsing on
 * every request. Instead, the same numbers are extracted once when a snapshot is saved (same
 * transaction, see {@link io.smark.service.WorkspaceService#saveSnapshot}) into three narrow
 * tables declared in {@code schema.sql}:
 *
 * <ul>
 *   <li>{@code snapshotMetrics} — one row per successful layer: {@code itemCount}.</li>
 *   <li>{@code snapshotLabelCount} — counts for every labelled layer.</li>
 *   <li>{@code snapshotKeywordCount} — keyword occurrences ({@code spans.size()}) for
 *       {@code keywords}.</li>
 * </ul>
 *
 * <p>Rows are written only for layers whose status is {@code success}; therefore
 * {@code COUNT(*)} is exactly the old "coverage" (documents with a successful layer) and
 * {@code SUM(itemCount)} is exactly the old "itemCounts". {@code layersJson} remains the single
 * source of truth: the derived tables can be rebuilt from it at any time, and
 * {@link #backfill()} does so once for snapshots written before this optimization existed.
 */
@Component
@DependsOnDatabaseInitialization
public class SnapshotMetricsStore {
    private static final Logger log = LoggerFactory.getLogger(SnapshotMetricsStore.class);

    /** One successful layer of one snapshot. */
    public record LayerMetric(String task, int itemCount) {}

    /** One (task, label) counter, e.g. {@code ner → PERSON × 3}. */
    public record LabelMetric(String task, String label, int itemCount) {}

    /** One keyword counter: occurrences of {@code itemText} in one snapshot. */
    public record KeywordMetric(String itemText, int itemCount) {}

    /** Everything derived from one {@code layersJson}. */
    public record Metrics(List<LayerMetric> layers, List<LabelMetric> labels, List<KeywordMetric> keywords) {
        public boolean isEmpty() { return layers.isEmpty(); }
    }

    private final JdbcTemplate jdbc;
    private final com.fasterxml.jackson.databind.ObjectMapper mapper;
    @org.springframework.beans.factory.annotation.Autowired(required = false)
    private org.springframework.transaction.support.TransactionTemplate transaction;

    public SnapshotMetricsStore(JdbcTemplate jdbc, com.fasterxml.jackson.databind.ObjectMapper mapper) {
        this.jdbc = jdbc;
        this.mapper = mapper;
    }

    /**
     * Extracts counters from a snapshot's {@code layers} JSON. Pure function, so the
     * statistics-consistency unit test can compare it with the historical Java aggregation
     * without a database.
     *
     * <p>Semantics copied from the pre-optimization implementation: only {@code status=success}
     * layers count; label counters increment once per item; keyword counters add
     * {@code spans.size()} per item (so duplicate keywords inside one document add up).
     */
    public static Metrics extract(JsonNode layers) {
        List<LayerMetric> layerMetrics = new ArrayList<>();
        List<LabelMetric> labels = new ArrayList<>();
        List<KeywordMetric> keywords = new ArrayList<>();
        for (String task : WorkspaceService.TASKS) {
            JsonNode layer = layers.path(task);
            if (!"success".equals(layer.path("status").asText()) || SnapshotReviewState.unresolved(layers,task)) continue;
            JsonNode items = layer.path("result").path("items");
            layerMetrics.add(new LayerMetric(task, items.size()));
            Map<String, Integer> byLabel = new LinkedHashMap<>();
            Map<String, Integer> byKeyword = new LinkedHashMap<>();
            for (JsonNode item : items) {
                if (task.equals("keywords")) {
                    String keyword = boundKeyword(item.path("itemText").asText());
                    if (!keyword.isEmpty()) byKeyword.merge(keyword, item.path("spans").size(), Integer::sum);
                } else if (item.hasNonNull("label")) byLabel.merge(item.path("label").asText(), 1, Integer::sum);
            }
            byLabel.forEach((label, count) -> labels.add(new LabelMetric(task, label, count)));
            byKeyword.forEach((itemText, count) -> keywords.add(new KeywordMetric(itemText, count)));
        }
        return new Metrics(layerMetrics, labels, keywords);
    }

    private static String boundKeyword(String value) {
        if (value == null || value.isEmpty()) return "";
        int codePoints = value.codePointCount(0, value.length());
        if (codePoints <= 255) return value;
        return value.substring(0, value.offsetByCodePoints(0, 255));
    }

    /**
     * Writes the counters for a freshly inserted snapshot. Must run inside the snapshot's
     * transaction so the derived tables never disagree with {@code layersJson}.
     */
    public void record(String snapshotId, String documentId, String revisionId, JsonNode layers) {
        Metrics metrics = extract(layers);
        if (metrics.isEmpty()) return;
        List<Object[]> layerRows = new ArrayList<>(metrics.layers().size());
        for (LayerMetric metric : metrics.layers()) layerRows.add(new Object[]{snapshotId, documentId, revisionId, metric.task(), metric.itemCount()});
        jdbc.batchUpdate("INSERT INTO snapshotMetrics(snapshotId,documentId,revisionId,task,itemCount) VALUES (?,?,?,?,?)", layerRows);
        if (labelsWritable && !metrics.labels().isEmpty()) {
            List<Object[]> labelRows = new ArrayList<>(metrics.labels().size());
            for (LabelMetric metric : metrics.labels()) labelRows.add(new Object[]{snapshotId, documentId, revisionId, metric.task(), metric.label(), metric.itemCount()});
            jdbc.batchUpdate("INSERT INTO snapshotLabelCount(snapshotId,documentId,revisionId,task,label,itemCount) VALUES (?,?,?,?,?,?)", labelRows);
        }
        if (!metrics.keywords().isEmpty()) {
            List<Object[]> keywordRows = new ArrayList<>(metrics.keywords().size());
            for (KeywordMetric metric : metrics.keywords()) keywordRows.add(new Object[]{snapshotId, documentId, revisionId, metric.itemText(), metric.itemCount()});
            jdbc.batchUpdate("INSERT INTO snapshotKeywordCount(snapshotId,documentId,revisionId,itemText,itemCount) VALUES (?,?,?,?,?)", keywordRows);
        }
    }

    /**
     * Rebuilds counters for snapshots created before this optimization (or written while the
     * process was interrupted). Runs once at startup; a snapshot always has at least one
     * successful layer (both save paths reject empty snapshots), so "has no metrics row" is a
     * reliable "not yet backfilled" marker and the query does not repeat work.
     */
    @jakarta.annotation.PostConstruct public void backfill() {
        try {
            // Free-form relation and event labels can use all 80 characters of the contract.
            Integer width = jdbc.queryForObject("SELECT CHARACTER_MAXIMUM_LENGTH FROM information_schema.COLUMNS "
                    + "WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='snapshotLabelCount' AND COLUMN_NAME='label'", Integer.class);
            if (width != null && width < 80) jdbc.execute("ALTER TABLE snapshotLabelCount MODIFY label VARCHAR(80) NOT NULL");
            labelsWritable = true;
            boolean complete = true;
            List<Map<String, Object>> pending = jdbc.queryForList(
                    "SELECT s.id,s.documentId,s.revisionId,s.layersJson FROM annotationSnapshot s"
                            + " WHERE NOT EXISTS (SELECT 1 FROM snapshotMetrics m WHERE m.snapshotId=s.id)"
                            + " AND " + DocumentQueries.validatedSnapshotPredicate("s"));
            for (Map<String, Object> row : pending) {
                try {
                    String snapshotId = row.get("id").toString(), documentId = row.get("documentId").toString(), revisionId = row.get("revisionId").toString();
                    JsonNode layers = mapper.readTree(row.get("layersJson").toString());
                    if (transaction != null) transaction.executeWithoutResult(status -> record(snapshotId, documentId, revisionId, layers));
                    else record(snapshotId, documentId, revisionId, layers);
                } catch (Exception failure) {
                    complete = false;
                    log.warn("Snapshot metrics backfill skipped one snapshot: {}", failure.getClass().getSimpleName());
                }
            }
            if (!pending.isEmpty()) log.info("Backfilled snapshot metrics for {} snapshot(s)", pending.size());
            // Rebuild only missing layer counters. Existing immutable snapshots stay untouched.
            for (String task : List.of("ner", "pos", "relations", "events", "semantic", "intent", "sentiment", "errors")) {
                jdbc.update("""
                        INSERT INTO snapshotLabelCount(snapshotId,documentId,revisionId,task,label,itemCount)
                        SELECT m.snapshotId,m.documentId,m.revisionId,m.task,t.tag,COUNT(*)
                        FROM snapshotMetrics m JOIN annotationSnapshot s ON s.id=m.snapshotId
                        JOIN JSON_TABLE(JSON_EXTRACT(s.layersJson,CONCAT('$.',m.task,'.result.items')),
                             '$[*]' COLUMNS(tag VARCHAR(80) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_bin PATH '$.label')) t
                        LEFT JOIN snapshotLabelCount l ON l.snapshotId=m.snapshotId AND l.task=m.task
                        WHERE m.task=? AND m.itemCount>0 AND l.snapshotId IS NULL AND t.tag IS NOT NULL
                        GROUP BY m.snapshotId,m.documentId,m.revisionId,m.task,t.tag
                        """, task);
            }
            ready = complete;
        } catch (org.springframework.dao.DataAccessException failure) {
            // Read-only or restricted account: statistics falls back to the JSON path.
            log.warn("Snapshot metrics backfill unavailable: {}", failure.getClass().getSimpleName());
        }
    }

    private volatile boolean labelsWritable;
    private volatile boolean ready;

    /** True once the derived tables are known to exist and every snapshot has counters. */
    public boolean ready() { return ready; }
}
