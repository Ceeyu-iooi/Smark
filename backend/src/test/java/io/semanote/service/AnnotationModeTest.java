package io.semanote.service;

import static org.junit.jupiter.api.Assertions.*;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;
import com.fasterxml.jackson.databind.JsonNode;
import io.semanote.agent.AgentBridge;
import io.semanote.api.ApiFailure;
import io.semanote.data.WorkspaceRepository;
import java.util.Map;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;
import org.springframework.jdbc.core.JdbcTemplate;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.*;

class AnnotationModeTest {
    private final ObjectMapper mapper = new ObjectMapper();

    @Test void remoteRetryTakesOnlyTheCurrentSubmissionBudget() throws Exception {
        var prior = mapper.createObjectNode().put("mode","hybrid").put("autoRepair",true);
        prior.putArray("tasks").add("ner").add("paragraphs");
        var body = mapper.createObjectNode().put("remoteConsent",true);
        assertFalse(JobService.retryRequest(prior,null,body).path("autoRepair").asBoolean());
        assertTrue(prior.path("autoRepair").asBoolean());
        body.put("autoRepair",true);
        assertTrue(JobService.retryRequest(prior,null,body).path("autoRepair").asBoolean());
        var retained = mapper.readTree("{\"layers\":{\"ner\":{\"status\":\"success\"}}}");
        assertFalse(JobService.retryRequest(prior,retained,body).path("autoRepair").asBoolean());
        assertFalse(JobService.retryRequest(prior.deepCopy().put("mode","local"),null,body).path("autoRepair").asBoolean());
        var model = prior.deepCopy().put("mode","model");
        assertTrue(JobService.retryRequest(model,null,body).path("autoRepair").asBoolean());
        assertFalse(JobService.retryRequest(model,null,body.deepCopy().put("autoRepair",false)).path("autoRepair").asBoolean());
        assertThrows(ApiFailure.class, () -> JobService.retryRequest(prior,null,body.deepCopy().put("remoteConsent",false)));
        assertThrows(ApiFailure.class, () -> JobService.retryRequest(prior,null,body.deepCopy().put("autoRepair","true")));
    }

    @Test void validateExplicitModesAndLegacyJobs() throws Exception {
        assertEquals("hybrid", JobService.annotationMode(mapper.readTree("{}")));
        for (String mode : new String[]{"local","hybrid","model"})
            assertEquals(mode,JobService.annotationMode(mapper.createObjectNode().put("mode",mode)));
        for (String invalid : new String[]{"null","true","\"unknown\""})
            assertThrows(ApiFailure.class, () -> JobService.annotationMode(mapper.readTree("{\"mode\":"+invalid+"}")));
    }

    @Test void onlyPendingRemoteLayersRequireConsentAndCredentials() throws Exception {
        var tasks = mapper.readTree("[\"pos\",\"paragraphs\"]");
        var retained = mapper.readTree("{\"layers\":{\"pos\":{\"status\":\"success\"},\"segmentation\":{\"status\":\"success\"}}}");
        assertFalse(JobService.usesRemote("local",tasks));
        var six = mapper.readTree("[\"relations\",\"events\",\"sentiment\",\"intent\",\"semantic\",\"errors\"]");
        assertFalse(JobService.usesRemote("local",six));
        assertTrue(JobService.usesRemote("hybrid",six));
        assertTrue(JobService.usesRemote("model",six));
        assertTrue(JobService.usesRemote("model",tasks));
        assertFalse(JobService.usesRemote("hybrid",tasks,retained));
        assertTrue(JobService.usesRemote("model",tasks,mapper.readTree("{\"layers\":{\"pos\":{\"status\":\"success\"}}}")));
    }

    @Test void linkedRetrySelectsAttemptModeAcrossAllNineRoutesWithoutMutatingPriorInput() throws Exception {
        for (String from : new String[]{"local","hybrid","model"}) {
            for (String to : new String[]{"local","hybrid","model"}) {
                var prior = mapper.createObjectNode().put("mode",from).put("autoRepair",true)
                        .put("requestId","original-agent-id").put("revisionId","r1").put("text","原文。");
                prior.putArray("tasks").add("ner").add("paragraphs");
                var saved = prior.deepCopy();
                var body = mapper.createObjectNode().put("mode",to).put("requestId","new-job-id");
                // Ignore client attempts to replace server-owned document input, tasks or prior receipts.
                body.put("text","另一份文本。").put("revisionId","r2");
                body.putArray("tasks").add("sentiment");
                if (!"local".equals(to)) {
                    assertThrows(ApiFailure.class, () -> JobService.retryRequest(prior,null,body));
                    body.put("remoteConsent",true);
                }
                var next = JobService.retryRequest(prior,null,body);
                assertEquals(to,next.path("mode").asText());
                assertEquals(saved.deepCopy().put("mode",to).put("autoRepair",false),next);
                assertEquals(saved,prior);
            }
        }
    }

    @Test void onlyUnfinishedVendorLayersNeedFreshConsentWhenSwitching() throws Exception {
        var local = mapper.createObjectNode().put("mode","local");
        local.putArray("tasks").add("pos").add("paragraphs");
        var model = mapper.createObjectNode().put("mode","model").put("autoRepair",true);
        var retained = mapper.readTree("{\"layers\":{\"segmentation\":{\"status\":\"success\"},\"pos\":{\"status\":\"success\"}}}");
        assertFalse(JobService.retryRequest(local,retained,model).path("autoRepair").asBoolean());
        var unfinished = mapper.readTree("{\"layers\":{\"segmentation\":{\"status\":\"success\"},\"pos\":{\"status\":\"failed\"}}}");
        assertThrows(ApiFailure.class, () -> JobService.retryRequest(local,unfinished,model));
        assertTrue(JobService.retryRequest(local,unfinished,model.deepCopy().put("remoteConsent",true)).path("autoRepair").asBoolean());
        assertFalse(JobService.retryRequest(local,unfinished,model.deepCopy().put("mode","local")).path("autoRepair").asBoolean());
        assertThrows(ApiFailure.class, () -> JobService.retryRequest(local,retained,model.deepCopy().put("mode","other")));
    }

    @Test void selectedProviderAndBudgetParticipateInLinkedRetryIdentity() {
        var empty = mapper.createObjectNode();
        assertEquals("local",JobService.retryProvider("local",false,"aliyun",empty));
        assertEquals("local",JobService.retryProvider("hybrid",false,"local",empty));
        assertThrows(ApiFailure.class,()->JobService.retryProvider("model",true,"local",empty));
        assertEquals("aliyun",JobService.retryProvider("model",true,"local",empty.deepCopy().put("provider","aliyun")));
        assertEquals("aliyun",JobService.retryProvider("hybrid",true,"aliyun",empty));
        assertThrows(ApiFailure.class,()->JobService.retryProvider("hybrid",true,"aliyun",empty.deepCopy().put("provider","bad provider")));
        assertThrows(ApiFailure.class,()->JobService.retryProvider("hybrid",true,"aliyun",empty.deepCopy().put("provider",123)));
        var prior = empty.deepCopy().put("mode","hybrid").put("autoRepair",false);
        JobService.requireSameRetry(prior,"aliyun",prior.deepCopy(),"aliyun");
        assertThrows(ApiFailure.class,()->JobService.requireSameRetry(prior,"aliyun",prior.deepCopy().put("mode","model"),"aliyun"));
        assertThrows(ApiFailure.class,()->JobService.requireSameRetry(prior,"aliyun",prior,"deepseek"));
        assertThrows(ApiFailure.class,()->JobService.requireSameRetry(prior,"aliyun",prior.deepCopy().put("autoRepair",true),"aliyun"));
    }

    @Test void linkedRetryQueuesSelectedRouteAndPreviousReceiptWithoutCallingAVendor() throws Exception {
        for (String to : new String[]{"local","hybrid","model"}) {
            var jdbc = mock(JdbcTemplate.class);
            // This existing route test models a successful claim; a real JDBC update returns one changed row.
            when(jdbc.update(org.mockito.ArgumentMatchers.startsWith("UPDATE annotationJob SET state='running'"),
                    any(Object[].class))).thenReturn(1);
            var repository = new WorkspaceRepository(jdbc,mapper);
            var workspace = mock(WorkspaceService.class);
            var bridge = mock(AgentBridge.class);
            var settings = mock(ModelSettingsService.class);
            var receipt = mapper.readTree("{\"layers\":{\"paragraphs\":{\"status\":\"success\",\"result\":{\"resultId\":\"preserved\"}},\"ner\":{\"status\":\"failed\"}}}");
            var prior = mapper.createObjectNode().put("mode","local").put("revisionId","r").put("requestId","agent-id").put("text","合成文本。");
            prior.putArray("tasks").add("ner").add("paragraphs");
            var previous = Map.<String,Object>of("documentId","d","revisionId","r","state","partialFailure","request",prior,"response",receipt,"provider","local");
            var captured = new CompletableFuture<JsonNode>();
            when(workspace.document("d")).thenReturn(Map.of("currentRevisionId","r","archived",false));
            when(settings.executionConfig("fixture")).thenReturn(mapper.createObjectNode().put("id","fixture"));
            when(bridge.invoke(any(),eq(true),any()))
                    .thenAnswer(call -> {
                        Object envelope = call.getArgument(0);
                        captured.complete(mapper.valueToTree(envelope));
                        return mapper.createObjectNode().put("status","success");
                    });
            var service = new JobService(repository, workspace, bridge, settings) {
                @Override public Map<String,Object> job(String id) {
                    return "prior-job".equals(id) ? previous : Map.of("id",id);
                }
            };
            try {
                var body = mapper.createObjectNode().put("requestId","child-job").put("mode",to).put("previousMode","model")
                        .put("provider","local".equals(to)?"local":"fixture");
                if (!"local".equals(to)) {
                    assertThrows(ApiFailure.class,()->service.retry("prior-job",body));
                    verifyNoInteractions(bridge,settings);
                    body.put("remoteConsent",true);
                }
                assertEquals("child-job",service.retry("prior-job",body).get("id"));
                var sent = captured.get(5,TimeUnit.SECONDS);
                assertEquals(to,sent.path("request").path("mode").asText());
                assertEquals(prior.path("tasks"),sent.path("request").path("tasks"));
                assertEquals("agent-id",sent.path("request").path("requestId").asText());
                assertEquals("local",sent.path("previousMode").asText());
                assertFalse(sent.path("request").has("previousMode"));
                assertEquals(receipt,sent.path("previousResponse"));
                assertEquals(!"local".equals(to),sent.path("remoteConsent").asBoolean());
                assertEquals("local".equals(to)?"local":"fixture",sent.path("provider").asText());
                if ("local".equals(to)) verifyNoInteractions(settings);
                else verify(settings).executionConfig("fixture");
            } finally { service.stop(); }
        }
    }

    @Test void lostClaimNeverRunsTheBridgeOrOverwritesTerminalState() throws Exception {
        var jdbc = mock(JdbcTemplate.class);
        var repository = new WorkspaceRepository(jdbc,mapper);
        var workspace = mock(WorkspaceService.class);
        var bridge = mock(AgentBridge.class);
        var settings = mock(ModelSettingsService.class);
        var lost = new CompletableFuture<Boolean>();
        when(jdbc.update(eq("UPDATE annotationJob SET state='running',updatedAt=? WHERE id=? AND documentId=? AND revisionId=? AND createdAt=? AND state=?"),
                org.mockito.ArgumentMatchers.anyString(),eq("child"),eq("doc"),eq("rev"),org.mockito.ArgumentMatchers.anyString(),eq("queued")))
                .thenAnswer(call -> {lost.complete(true);return 0;});
        var prev = mapper.createObjectNode().put("mode","local").put("revisionId","rev").put("requestId","origin").put("text","风铃响。");
        prev.putArray("tasks").add("paragraphs");
        var svc = new JobService(repository,workspace,bridge,settings) {
            @Override public Map<String,Object> job(String id) {
                if(!"origin".equals(id)) return Map.of("id",id);
                return Map.of("documentId","doc","revisionId","rev","state","interrupted","request",prev,"provider","local");
            }
        };
        when(workspace.document("doc")).thenReturn(Map.of("archived",false,"currentRevisionId","rev"));
        try {
            svc.retry("origin",mapper.createObjectNode().put("requestId","child").put("mode","local"));
            assertTrue(lost.get(5,TimeUnit.SECONDS));
            long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(5);
            while (svc.busy() && System.nanoTime()<deadline) Thread.sleep(5);
            assertFalse(svc.busy());
            verifyNoInteractions(bridge,settings);
            verify(jdbc,never()).update(org.mockito.ArgumentMatchers.contains("responseJson=?"),any(Object[].class));
        } finally {svc.stop();}
    }
}
