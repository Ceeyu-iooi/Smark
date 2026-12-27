package io.semanote.api;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import io.semanote.service.CollaborationService;
import io.semanote.service.JobService;
import java.util.function.Consumer;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.test.util.ReflectionTestUtils;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

class ChatStreamTest {
    private final ObjectMapper mapper = new ObjectMapper();
    private final JobService jobs = mock(JobService.class);
    private final CollaborationService permissions = mock(CollaborationService.class);
    private final MockHttpServletResponse response = new MockHttpServletResponse();
    private final WorkspaceController controller = new WorkspaceController(null, jobs, null, null, null);

    @Test void flushesBeforeCompletionAndEscapesEmbeddedNewlines() throws Exception {
        ReflectionTestUtils.setField(controller, "collaboration", permissions);
        when(jobs.assist(anyString(), any(), any())).thenAnswer(call -> {
            Consumer<JsonNode> emit = call.getArgument(2);
            emit.accept(mapper.createObjectNode().put("event","progress").put("text","第 1 行\n🌿"));
            assertTrue(response.isCommitted());
            return mapper.createObjectNode().put("version","next");
        });
        controller.streamChat("doc", mapper.createObjectNode(), response);
        verify(permissions).requireWrite("doc");
        var frames = response.getContentAsString().lines().toList();
        assertEquals(2, frames.size());
        assertEquals("第 1 行\n🌿",mapper.readTree(frames.getFirst()).path("text").asText());
        assertEquals("next",mapper.readTree(frames.getLast()).at("/result/version").asText());
        assertEquals("no", response.getHeader("X-Accel-Buffering"));
    }

    @Test void earlyStopUsesTheOrdinaryJsonErrorConverter() {
        ReflectionTestUtils.setField(controller, "collaboration", permissions);
        when(jobs.assist(anyString(), any(), any())).thenThrow(new ApiFailure(409,"chatStopped","已停止生成"));
        var stopped=assertThrows(ApiFailure.class,()->controller.streamChat("doc", mapper.createObjectNode(), response));
        assertEquals("chatStopped",stopped.code);
        assertFalse(response.isCommitted());
        assertTrue(response.getContentType().startsWith("application/json"));
    }

    @Test void midstreamFailureHasNoCommitAndDoesNotDiscloseDiagnostics() throws Exception {
        ReflectionTestUtils.setField(controller, "collaboration", permissions);
        when(jobs.assist(anyString(), any(), any())).thenAnswer(call -> {
            Consumer<JsonNode> emit = call.getArgument(2);
            emit.accept(mapper.createObjectNode().put("event","progress"));
            throw new RuntimeException("private diagnostic");
        });
        controller.streamChat("doc", mapper.createObjectNode(), response);
        var frames = response.getContentAsString().lines().toList();
        assertEquals("error", mapper.readTree(frames.getLast()).path("event").asText());
        assertFalse(response.getContentAsString().contains("private"));
    }
}
