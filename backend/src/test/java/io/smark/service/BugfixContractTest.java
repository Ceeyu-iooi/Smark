package io.smark.service;

import io.smark.api.ApiFailure;
import io.smark.data.DocumentQueries;
import io.smark.data.WorkspaceRepository;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.PlatformTransactionManager;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.*;

class BugfixContractTest {
    @Test void sourceFilterUsesCollationSafeJsonContains() {
        var filters = new DocumentQueries.Filters(false, "import", "", "%");
        String sql = DocumentQueries.pageSql(filters, "1=1");
        assertTrue(sql.contains("JSON_CONTAINS(JSON_EXTRACT(d.sourceJson,'$.kind'),JSON_QUOTE(?))"));
        assertFalse(sql.contains("JSON_UNQUOTE(JSON_EXTRACT(d.sourceJson,'$.kind'))=?"));
    }

    @Test void validatedSnapshotAndSubstantiveCandidatePredicatesEnforceReviewAndItems() {
        String predicate = DocumentQueries.validatedSnapshotPredicate("a");
        assertTrue(predicate.contains("_smarkReviewState"));
        assertTrue(predicate.contains("$.ner.status"));
        assertTrue(predicate.contains("issues[*].reviewed"));
        assertTrue(DocumentQueries.HAS_ANNOTATION_WORK.contains("itemFound=1"));
        assertTrue(DocumentQueries.ANNOTATED_CURRENT.contains("issues[*].reviewed"));
    }

    @Test void acknowledgeNoticeAcceptsPreviewEdition12AndRejectsArbitraryValues() {
        JdbcTemplate jdbc = mock(JdbcTemplate.class);
        WorkspaceRepository repo = mock(WorkspaceRepository.class);
        when(repo.jdbc()).thenReturn(jdbc);
        var service = new CollaborationService(repo, mock(PlatformTransactionManager.class), true, "") {
            @Override public Map<String, Object> current() {
                return Map.of("id", "u1", "username", "admin", "role", "admin");
            }
        };
        service.acknowledgeNotice("0.1.3.1-12", "u1");
        verify(jdbc).update(anyString(), eq("u1"), eq("0.1.3.1-12"));
        service.acknowledgeNotice("0.1.4-0", "u1");
        verify(jdbc).update(anyString(), eq("u1"), eq("0.1.4-0"));
        assertEquals("invalidEdition",
                assertThrows(ApiFailure.class, () -> service.acknowledgeNotice("0.1.4-1", "u1")).code);
        assertEquals("invalidEdition",
                assertThrows(ApiFailure.class, () -> service.acknowledgeNotice("0.1.3.1-99", "u1")).code);
    }
}
