package io.smark.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import io.smark.data.WorkspaceRepository;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;

import static org.junit.jupiter.api.Assertions.*;

class PinnedDocumentTest {
    @Test void pinsOutsideTheRecentPageCarryTheRevisionNeededToMatchJobs() {
        // Capture the production query without touching a database or inventing response fields.
        var jdbc = new JdbcTemplate() {
            String sql;
            Object[] parameters;

            @Override public List<Map<String, Object>> queryForList(String query, Object... args) {
                sql = query;
                parameters = args;
                return List.of();
            }
        };
        var service = new WorkspaceService(new WorkspaceRepository(jdbc, new ObjectMapper()),
                null, new DataSourceTransactionManager(), null);
        service.pinned(List.of("older", "saved"));

        String columns = jdbc.sql.substring("SELECT ".length(), jdbc.sql.indexOf(" FROM "));
        assertEquals(Set.of("d.id", "d.title", "d.rowVersion", "d.currentRevisionId",
                "d.currentSnapshotId", "d.updatedAt"), Set.of(columns.split(",\\s*")));
        assertTrue(jdbc.sql.contains("d.archived=0"));
        assertArrayEquals(new Object[]{"older", "saved"}, jdbc.parameters);
    }
}
