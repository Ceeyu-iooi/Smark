package io.semanote.service;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import io.semanote.api.ApiFailure;
import io.semanote.agent.AgentBridge;
import io.semanote.data.WorkspaceRepository;
import java.util.*;
import java.util.concurrent.*;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;

class RetryBaselineTest {
    final ObjectMapper om = new ObjectMapper();
    final ObjectNode req = om.createObjectNode().put("requestId","origin").put("revisionId","rev").put("text","复印车票。");
    RetryBaselineTest() { req.putArray("tasks").add("pos").add("keywords").add("paragraphs"); }
    ObjectNode receipt() {
        var r = om.createObjectNode().put("requestId","origin").put("revisionId","rev").put("status","partialFailure");
        var layers=r.putObject("layers");
        for (var t : List.of("segmentation","keywords","paragraphs"))
            layers.putObject(t).put("taskType",t).put("status","success").putObject("result").put("resultId","saved-"+t);
        layers.putObject("pos").put("taskType","pos").put("status","failed").putNull("result").putObject("error").put("code","missingLayer");
        return r;
    }
    Map<String,Object> row(String id, String parent, JsonNode response) {
        var r=new HashMap<String,Object>();
        r.put("id",id);r.put("previousJobId",parent);r.put("documentId","doc");r.put("revisionId","rev");r.put("provider","local");
        r.put("request",req.deepCopy());r.put("response",response);r.put("state",response!=null&&!response.isNull()?"partialFailure":"interrupted");
        return r;
    }
    @Test void useNearestReceiptAcrossMultipleHopsNeverPromoteItIntoChildResponse() {
        var root=row("origin",null,receipt());var a=row("a","origin",receipt());var b=row("b","a",null);var c=row("c","b",om.nullNode());
        var history=Map.of("a",a,"b",b,"origin",root);
        var visited=new ArrayList<String>();
        ((ObjectNode)a.get("request")).put("mode","model");
        ((ObjectNode)c.get("request")).put("mode","local");
        var found=RetryBaseline.resolve("c",c,id->{visited.add(id);return history.get(id);});
        assertSame(a.get("response"),found.response());
        assertEquals("model",found.mode());
        assertEquals(List.of("b","a"),visited);
        assertTrue(((JsonNode)c.get("response")).isNull());
        var immediate=RetryBaseline.resolve("origin",root,id->{throw new AssertionError();});
        assertSame(root.get("response"),immediate.response());
        assertEquals("hybrid",immediate.mode()); // historical mode-less request
    }
    @Test void storedModeMustBeKnownAndConsistentWithTheActualReceipt() {
        var record=row("origin",null,receipt());
        ((ObjectNode)record.get("request")).put("mode","model");
        ((ObjectNode)record.get("response")).putObject("execution").put("mode","hybrid");
        assertEquals("invalidRetryLineage",assertThrows(ApiFailure.class,()->RetryBaseline.resolve("origin",record,id->null)).code);
        ((ObjectNode)record.get("request")).put("mode","unsupported");
        assertEquals("invalidRetryLineage",assertThrows(ApiFailure.class,()->RetryBaseline.resolve("origin",record,id->null)).code);
        ((ObjectNode)record.get("request")).putNull("mode");
        assertEquals("invalidRetryLineage",assertThrows(ApiFailure.class,()->RetryBaseline.resolve("origin",record,id->null)).code);
    }
    @Test void genuineMissingReceiptsAreNotInvented() {
        var root=row("origin",null,null);var b=row("b","origin",om.nullNode());
        assertNull(RetryBaseline.resolve("b",b,id->root));assertNull(RetryBaseline.resolve("origin",root,id->{throw new AssertionError();}));
    }
    @Test void rejectBrokenOrCrossScopeLineageWithoutFallingBackToFullRerun() {
        var child=row("c","origin",null);
        for (var kind:List.of("missing","wrongId","document","revision","requestId","tasks","text","invalidReceipt","wrongReceiptId","noFailed","wrongState","falseRoot","loop","depth")) {
            var parent=row("origin",null,receipt());
            switch(kind) {
                case "wrongId" -> parent.put("id","other");
                case "document" -> parent.put("documentId","other");
                case "revision" -> parent.put("revisionId","other");
                case "requestId","text" -> ((ObjectNode)parent.get("request")).put(kind,"other");
                case "tasks" -> ((ObjectNode)parent.get("request")).putArray("tasks").add("ner");
                case "invalidReceipt" -> ((ObjectNode)((ObjectNode)parent.get("response")).path("layers")).remove("segmentation");
                case "wrongReceiptId" -> ((ObjectNode)parent.get("response")).put("revisionId","stale");
                case "noFailed" -> ((ObjectNode)((ObjectNode)parent.get("response")).at("/layers/pos")).put("status","success").putObject("result");
                case "wrongState" -> parent.put("state","queued");
            }
            var start = "falseRoot".equals(kind)?row("c","bogus",null):child;
            int[] n={0};
            ApiFailure err=assertThrows(ApiFailure.class,()->RetryBaseline.resolve("c",start,id->switch(kind){
                case "missing" -> null;
                case "falseRoot" -> row("bogus",null,null);
                case "loop" -> row(id,"c",null);
                case "depth" -> row(id,"more"+(++n[0]),null);
                default -> parent;
            }),kind);
            assertEquals("invalidRetryLineage",err.code,kind);
        }
    }
    @Test void submittedChildLinksToImmediateParentButBridgeCarriesAncestorEvidenceAndFreshBudget() throws Exception {
        var jdbc=mock(JdbcTemplate.class);var repository=new WorkspaceRepository(jdbc,om);
        when(jdbc.update(startsWith("UPDATE annotationJob SET state='running'"),any(Object[].class))).thenReturn(1);
        var workspace=mock(WorkspaceService.class);var bridge=mock(AgentBridge.class);var settings=mock(ModelSettingsService.class);
        var parent=row("mid","origin",om.nullNode()); var origin=row("origin",null,receipt());
        ((ObjectNode)parent.get("request")).put("mode","model");
        ((ObjectNode)origin.get("request")).put("mode","hybrid");
        var store=new HashMap<>(origin);store.put("requestJson",repository.json(store.remove("request")));store.put("responseJson",repository.json(store.remove("response")));
        when(jdbc.queryForList(contains("WHERE id=? AND documentId=? AND revisionId=?"),eq("origin"),eq("doc"),eq("rev"))).thenReturn(List.of(store));
        when(workspace.document("doc")).thenReturn(Map.of("archived",false,"currentRevisionId","rev"));
        when(settings.executionConfig("fixture")).thenReturn(om.createObjectNode().put("id","fixture"));
        var capture=new CompletableFuture<JsonNode>();
        when(bridge.invoke(any(),eq(true),any())).thenAnswer(c->{capture.complete(om.valueToTree(c.<Object>getArgument(0)));return om.createObjectNode().put("status","success");});
        var svc=new JobService(repository,workspace,bridge,settings) {
            @Override public Map<String,Object> job(String id) {return "mid".equals(id)?parent:Map.of("id",id);}
        };
        try {
            var plan=svc.retryPlan("mid");
            assertEquals(Set.of("pos"),plan.get("pending"));
            assertEquals(Set.of("segmentation","keywords","paragraphs"),plan.get("retained"));
            verifyNoInteractions(bridge,settings);
            var body=om.createObjectNode().put("requestId","grandchild").put("provider","fixture").put("mode","model").put("previousMode","local");
            assertThrows(ApiFailure.class,()->svc.retry("mid",body));verifyNoInteractions(bridge,settings);
            svc.retry("mid",body.put("remoteConsent",true));
            var e=capture.get(4,TimeUnit.SECONDS);
            assertEquals("hybrid",e.path("previousMode").asText());
            assertFalse(e.path("request").has("previousMode"));
            assertEquals(origin.get("response"),e.path("previousResponse"));assertFalse(e.path("request").path("autoRepair").asBoolean());
            assertEquals("model",e.path("request").path("mode").asText());assertTrue(e.path("remoteConsent").asBoolean());
            verify(jdbc).update(contains("INSERT INTO annotationJob"),eq("grandchild"),eq("doc"),eq("rev"),eq("mid"),eq("fixture"),anyString(),anyString(),anyString());
        } finally {svc.stop();}
    }

    @Test void interruptedParagraphOnlyPreviewAndAllThreeRoutesUseSameReceiptWithoutVendor() throws Exception {
        var jdbc=mock(JdbcTemplate.class);var repository=new WorkspaceRepository(jdbc,om);
        when(jdbc.update(startsWith("UPDATE annotationJob SET state='running'"),any(Object[].class))).thenReturn(1);
        var workspace=mock(WorkspaceService.class);var bridge=mock(AgentBridge.class);var settings=mock(ModelSettingsService.class);
        var parent=row("mid","origin",om.nullNode()); var origin=row("origin",null,receipt());
        var ancestor=(ObjectNode) origin.get("response");
        ((ObjectNode) ancestor.at("/layers/pos")).put("status","success").putObject("result").putArray("items");
        ((ObjectNode) ancestor.at("/layers/pos")).remove("error");
        ((ObjectNode) ancestor.at("/layers/paragraphs")).put("status","failed").putNull("result").putObject("error").put("code","missingLayer");
        var store=new HashMap<>(origin);store.put("requestJson",repository.json(store.remove("request")));store.put("responseJson",repository.json(store.remove("response")));
        when(jdbc.queryForList(contains("WHERE id=? AND documentId=? AND revisionId=?"),eq("origin"),eq("doc"),eq("rev"))).thenReturn(List.of(store));
        when(workspace.document("doc")).thenReturn(Map.of("archived",false,"currentRevisionId","rev"));
        var captures=new LinkedBlockingQueue<JsonNode>();
        when(bridge.invoke(any(),eq(true),any())).thenAnswer(c->{captures.add(om.valueToTree(c.<Object>getArgument(0)));return om.createObjectNode().put("status","success");});
        var svc=new JobService(repository,workspace,bridge,settings) {
            @Override public Map<String,Object> job(String id) {return "mid".equals(id)?parent:Map.of("id",id);}
        };
        try {
            var plan=svc.retryPlan("mid");
            assertEquals(Map.of("jobId","mid","documentId","doc","revisionId","rev","hasReceipt",true,
                    "pending",Set.of("paragraphs"),"retained",Set.of("segmentation","pos","keywords")),plan);
            verifyNoInteractions(bridge,settings);
            verify(jdbc,never()).update(contains("INSERT INTO annotationJob"),any(),any(),any(),any(),any(),any(),any(),any());
            for (String mode:List.of("local","hybrid","model")) {
                svc.retry("mid",om.createObjectNode().put("requestId","child-"+mode).put("mode",mode).put("remoteConsent",false));
                var e=captures.poll(4,TimeUnit.SECONDS);
                assertNotNull(e);
                assertEquals(mode,e.at("/request/mode").asText());
                assertEquals("local",e.path("provider").asText());
                assertEquals("hybrid",e.path("previousMode").asText());
                assertEquals(ancestor,e.path("previousResponse"));
                assertFalse(e.path("remoteConsent").asBoolean(true));
                assertFalse(e.at("/request/autoRepair").asBoolean(true));
                assertFalse(e.has("retryAutoRepair"));
            }
            verifyNoInteractions(settings);
        } finally {svc.stop();}
    }
}
