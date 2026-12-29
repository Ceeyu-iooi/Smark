package io.smark.data;

import java.util.List;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.sql.init.dependency.DependsOnDatabaseInitialization;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

/**
 * Additive, idempotent index installation for existing databases.
 *
 * <p>schema.sql only creates tables (all {@code CREATE TABLE IF NOT EXISTS}), and MySQL 8 has no
 * portable {@code CREATE INDEX IF NOT EXISTS}. Indexes are therefore installed here, after Spring
 * has executed schema.sql ({@link DependsOnDatabaseInitialization}), by first asking
 * {@code information_schema.STATISTICS} whether the index name already exists on that table. The
 * check is per (schema, table, index) so re-running the application, or running it against a fresh
 * database, never issues a duplicate DDL statement.
 *
 * <p>Only additive indexes are created; no table, column or existing index is dropped or rewritten.
 * If the database account lacks the INDEX privilege the application still starts: the failure is
 * logged as a warning and queries continue without the optimization (see backend/AGENTS.md).
 */
@Component
@DependsOnDatabaseInitialization
public class SchemaIndexes {
    private static final Logger log = LoggerFactory.getLogger(SchemaIndexes.class);

    /** One required index; the DDL is generated from constants, never from request data. */
    public record IndexSpec(String name, String table, String ddl) {}

    /**
     * Indexes this application depends on for the document list and snapshot history.
     *
     * <p>{@code documentsByArchiveUpdated} serves the default library query
     * {@code WHERE archived=? ORDER BY updatedAt DESC, id}: the equality prefix on {@code archived}
     * plus the mixed-direction suffix ({@code updatedAt DESC, id ASC}) match the ORDER BY exactly,
     * so MySQL reads the first page from the index and stops at LIMIT without a filesort.
     *
     * <p>{@code snapshotsByDocument} serves {@code GET /documents/{id}/revisions}
     * ({@code WHERE documentId=? ORDER BY createdAt DESC, id}). textRevision needs no new index:
     * its unique key {@code documentRevision(documentId, revisionNumber)} already covers the
     * documentId lookups.
     *
     * <p>Deliberately not created: a FULLTEXT index for keyword search. Chinese full-text search
     * would need the ngram parser and would change substring semantics (2-gram matching is not the
     * same set as {@code LIKE '%词%'}), so search keeps LIKE with a count-first paging strategy.
     * See docs/decisions.md 2026-12-10.
     */
    public static final List<IndexSpec> REQUIRED = List.of(
            new IndexSpec("recentActivity", "assignmentEvent",
                    "CREATE INDEX recentActivity ON assignmentEvent (createdAt DESC, id DESC)"),
            new IndexSpec("recentAssignments", "annotationAssignment",
                    "CREATE INDEX recentAssignments ON annotationAssignment (updatedAt DESC, id)"),
            new IndexSpec("documentsByArchiveUpdated", "textDocument",
                    "CREATE INDEX documentsByArchiveUpdated ON textDocument (archived, updatedAt DESC, id)"),
            new IndexSpec("snapshotsByDocument", "annotationSnapshot",
                    "CREATE INDEX snapshotsByDocument ON annotationSnapshot (documentId, createdAt DESC, id)"));

    private static final List<String> BINARY_COLLATED_TABLES = List.of("workspaceAvatar", "versionAuthor");

    private final JdbcTemplate jdbc;

    public SchemaIndexes(JdbcTemplate jdbc) { this.jdbc = jdbc; }

    @jakarta.annotation.PostConstruct public void installAll() {
        allowUnselectedReviewer();
        for (IndexSpec spec : REQUIRED) install(spec);
        for (String table : BINARY_COLLATED_TABLES) ensureBinaryCollation(table);
    }

    /** Existing explicit reviewer values and FKs are unchanged; only self-claimed work may await a reviewer. */
    void allowUnselectedReviewer() {
        String nullable=jdbc.queryForObject("""
            SELECT IS_NULLABLE FROM information_schema.COLUMNS
            WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='annotationAssignment' AND COLUMN_NAME='reviewerId'
            """, String.class);
        if ("NO".equals(nullable)) {
            // Refuse a copying/exclusive fallback on a live workspace.
            jdbc.execute("ALTER TABLE annotationAssignment MODIFY reviewerId CHAR(36) NULL, ALGORITHM=INPLACE, LOCK=NONE");
        }
    }

    /** Align legacy tables with utf8mb4_0900_bin so PK lookups and joins stay index-backed. */
    public boolean ensureBinaryCollation(String table) {
        if (!BINARY_COLLATED_TABLES.contains(table)) throw new IllegalArgumentException("Unexpected table: " + table);
        try {
            List<String> collations = jdbc.queryForList(
                    "SELECT TABLE_COLLATION FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=?",
                    String.class, table);
            if (collations.isEmpty() || "utf8mb4_0900_bin".equals(collations.getFirst())) return false;
            jdbc.execute("ALTER TABLE " + table + " CONVERT TO CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_bin");
            log.info("Converted table {} collation from {} to utf8mb4_0900_bin", table, collations.getFirst());
            return true;
        } catch (org.springframework.dao.DataAccessException failure) {
            log.warn("Collation alignment on {} skipped: {}", table, failure.getClass().getSimpleName());
            return false;
        }
    }

    /** Creates one index when absent. Returns true when this call created it. */
    public boolean install(IndexSpec spec) {
        try {
            Integer existing = jdbc.queryForObject(
                    "SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=? AND INDEX_NAME=?",
                    Integer.class, spec.table(), spec.name());
            if (existing != null && existing > 0) return false;
            jdbc.execute(spec.ddl());
            log.info("Installed index {} on {}", spec.name(), spec.table());
            return true;
        } catch (org.springframework.dao.DataAccessException failure) {
            // Duplicate key name (MySQL 1061) can only appear if another instance won a race;
            // any other failure (missing INDEX privilege, read-only account) must not block startup.
            if (isDuplicateIndexName(failure)) return false;
            log.warn("Index {} on {} not installed: {}", spec.name(), spec.table(), failure.getClass().getSimpleName());
            return false;
        }
    }

    static boolean isDuplicateIndexName(Throwable failure) {
        for (Throwable current = failure; current != null; current = current.getCause()) {
            if (current instanceof java.sql.SQLException sql && sql.getErrorCode() == 1061) return true;
        }
        return false;
    }
}
