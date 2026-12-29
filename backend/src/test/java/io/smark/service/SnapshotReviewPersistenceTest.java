package io.smark.service;

import com.fasterxml.jackson.databind.*;
import com.fasterxml.jackson.databind.node.*;
import io.smark.agent.AgentBridge;
import io.smark.api.*;
import io.smark.data.*;
import java.util.*;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.*;
import org.springframework.jdbc.datasource.init.ResourceDatabasePopulator;
import org.springframework.core.io.ClassPathResource;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.test.web.servlet.MockMvc;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;
import static org.junit.jupiter.api.Assertions.*;

/** HTTP route + real MySQL + real Node manual validation with disposable synthetic data. */
class SnapshotReviewPersistenceTest extends SnapshotReviewFixture {
    MockMvc http; JdbcTemplate db; WorkspaceService workspace;
    String actor="member";
    final String now="2026-12-28";
    ObjectNode save(long ver) {
        var body=mapper.createObjectNode().put("rowVersion",ver).put("revisionId","doc-r2").put("allowPartial",true);
        body.putObject("layers"); return body;
    }
    int count(String q) {return db.queryForObject(q,Integer.class);}
    JsonNode submit(ObjectNode body,int status) throws Exception {
        return submit("doc",body,status);
    }
    JsonNode submit(String doc,ObjectNode body,int status) throws Exception {
        return mapper.readTree(http.perform(post("/api/v1/documents/"+doc+"/snapshots").contentType("application/json").content(body.toString()))
                .andExpect(status().is(status)).andReturn().getResponse().getContentAsString());
    }
    @Test @EnabledIfEnvironmentVariable(named="SMARK_REVIEW_FIXTURE_PASSWORD",matches=".+")
    void roundTripManualFlagsEmptyDraftStrictValidationAndScope() throws Exception {
        String schema=System.getenv("SMARK_REVIEW_FIXTURE_DB");
        assertTrue(schema.matches("smark_review_fixture_[a-z0-9]{1,20}"));
        int port=Integer.parseInt(System.getenv("SMARK_REVIEW_FIXTURE_PORT")); assertTrue(port>=1024&&port<=65535);
        var ds=new DriverManagerDataSource("jdbc:mysql://127.0.0.1:"+port+"/"+schema+"?allowPublicKeyRetrieval=true&sslMode=DISABLED&connectionCollation=utf8mb4_0900_bin&characterEncoding=UTF-8&serverTimezone=UTC",
                "review_fixture",System.getenv("SMARK_REVIEW_FIXTURE_PASSWORD"));
        db=new JdbcTemplate(ds);
        assertEquals(schema,db.queryForObject("SELECT DATABASE()",String.class));
        assertEquals(0,count("SELECT COUNT(*) FROM information_schema.tables WHERE table_schema=DATABASE()"));
        new ResourceDatabasePopulator(new ClassPathResource("schema.sql")).execute(ds);
        var repo=new WorkspaceRepository(db,mapper); var tx=new DataSourceTransactionManager(ds);
        var bridge=new AgentBridge(mapper,"..","node");
        var metrics=new SnapshotMetricsStore(db,mapper); metrics.backfill();
        workspace=new WorkspaceService(repo,bridge,tx,metrics);
        var collaboration=new CollaborationService(repo,tx,true,"") {
            @Override public Map<String,Object> current() {
                if(actor==null) throw new ApiFailure(401,"loginRequired","login");
                return Map.of("id",actor,"username",actor,"role","member");
            }
        };
        db.update("INSERT INTO workspaceUser(id,username,passwordHash,role,createdAt) VALUES ('member','member','unused','member',?)",now);
        db.update("INSERT INTO workspaceUser(id,username,passwordHash,role,createdAt) VALUES ('other','other','unused','member',?)",now);
        ReflectionTestUtils.setField(workspace,"collaboration",collaboration);
        var controller=new WorkspaceController(workspace,null,null,null,null);
        ReflectionTestUtils.setField(controller,"collaboration",collaboration);
        http=MockMvcBuilders.standaloneSetup(controller).setControllerAdvice(new ApiErrors()).build();
        for(String d:List.of("doc","otherDoc")) {
            AnnotationCoverageIntegrationTest.document(db,d,false);
            db.update("UPDATE textRevision SET textBody=?,textHash=? WHERE documentId=?",TEXT,HASH,d);
        }
        for(String id:List.of("source","other-source","old-source")) {
            String d=id.equals("other-source")?"otherDoc":"doc";
            String rev=d+(id.equals("old-source")?"-r1":"-r2");
            db.update("INSERT INTO annotationJob(id,documentId,revisionId,provider,state,requestJson,responseJson,createdAt,updatedAt) VALUES (?,?,?,?,?,?,?,?,?)",
                    id,d,rev,"local","failed",request(id,rev).toString(),receipt(id,rev).toString(),now,now);
        }
        long version=((Number)workspace.document("doc").get("rowVersion")).longValue();
        String hashSql="SELECT COUNT(*) FROM annotationSnapshot";
        // Old clients can save the review-only draft without knowing the new field.
        JsonNode first=submit(save(version).put("candidateJobId","source"),200);
        JsonNode snap=first.path("snapshot");
        assertFalse(snap.path("layers").has(SnapshotReviewState.STORAGE_KEY));
        assertEquals(2,SnapshotReviewState.pending(snap.path("reviewState"),"ner"));
        assertEquals(0,count("SELECT COUNT(*) FROM snapshotMetrics"));
        assertEquals(0,workspace.statistics().get("annotatedCount"));
        assertEquals(1,workspace.statistics().get("savedCount"));
        String firstId=snap.path("id").asText();
        long next=first.path("rowVersion").asLong();
        var review=(ObjectNode)snap.path("reviewState").deepCopy();

        // Scope, same-revision and optimistic-concurrency refusals leave existing snapshot intact.
        var forged=review.deepCopy().put("sourceJobId","other-source");
        var bad=save(next); bad.set("reviewState",forged); submit(bad,404);
        forged.put("sourceJobId","old-source"); bad.set("reviewState",forged); submit(bad,404);
        forged=review.deepCopy(); issues(forged).remove(0); bad.set("reviewState",forged); submit(bad,400);
        actor=null; submit(bad,401); actor="other";
        assertEquals(1,count(hashSql));
        // Shared authenticated members may review this document, per existing permissions.
        var edit=save(next).put("baseSnapshotId",firstId);
        ((ObjectNode)issues(review).get(0)).put("reviewed",true);
        edit.set("reviewState",review);
        ((ObjectNode)edit.path("layers")).putArray("ner").addObject().put("itemText","甲").put("occurrence",0).put("label","PERSON");
        var second=submit(edit,200); var secondSnap=second.path("snapshot");
        assertEquals(1,SnapshotReviewState.pending(secondSnap.path("reviewState"),"ner"));
        assertEquals("success",secondSnap.path("layers").path("ner").path("status").asText());
        assertEquals("pending",secondSnap.path("statistics").path("ner").path("reviewStatus").asText());
        assertEquals(0,count("SELECT COUNT(*) FROM snapshotMetrics"));
        submit(edit,409);
        var reopen=mapper.readTree(http.perform(get("/api/v1/documents/doc/snapshots/"+secondSnap.path("id").asText()))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString());
        assertEquals(secondSnap.path("reviewState"),reopen.path("reviewState"));
        assertEquals(workspace.statistics(),workspace.statisticsFromJson());

        // Legacy save without flag still carries unresolved warnings and explicit decisions.
        var legacy=edit.deepCopy().put("rowVersion",second.path("rowVersion").asLong())
                .put("baseSnapshotId",secondSnap.path("id").asText()); legacy.remove("reviewState");
        var third=submit(legacy,200);
        assertEquals(reopen.path("reviewState"),third.path("snapshot").path("reviewState"));
        var complete=(ObjectNode)third.path("snapshot").path("reviewState").deepCopy();
        ((ObjectNode)issues(complete).get(1)).put("reviewed",true);
        var confirmed=legacy.deepCopy().put("rowVersion",third.path("rowVersion").asLong())
                .put("baseSnapshotId",third.path("snapshot").path("id").asText());
        confirmed.set("reviewState",complete);
        var fourth=submit(confirmed,200);
        assertEquals(0,SnapshotReviewState.pending(fourth.path("snapshot").path("reviewState"),"ner"));
        assertEquals("reviewed",fourth.path("snapshot").path("statistics").path("ner").path("reviewStatus").asText());
        assertEquals(1,count("SELECT COUNT(*) FROM snapshotMetrics"));
        assertEquals(workspace.statistics(),workspace.statisticsFromJson());
        assertEquals(2,SnapshotReviewState.pending((JsonNode)((Map<?,?>)workspace.snapshot("doc",firstId)).get("reviewState"),"ner"));
        assertEquals(4,count(hashSql));

        // A genuine locally generated historic partialSpeechReview (before the
        // editableDraft property existed) is upgraded read-only, never rerun remotely.
        String oldText="这个产品太难用了！桌子。", oldId="legacy-speech";
        AnnotationCoverageIntegrationTest.document(db,"legacy",false);
        db.update("UPDATE textRevision SET textBody=?,textHash=? WHERE documentId='legacy'",oldText,WorkspaceService.fingerprint(oldText));
        var oldRequest=mapper.createObjectNode().put("requestId",oldId).put("revisionId","legacy-r2")
            .put("mode","local").put("text",oldText);
        oldRequest.putArray("tasks").add("intent").add("sentiment");
        ObjectNode oldReceipt=(ObjectNode)bridge.invoke(Map.of("action","annotate","request",oldRequest),false);
        assertEquals("success", oldReceipt.path("status").asText());
        assertFalse(oldReceipt.has("editableDraft"));
        // Recreate the pre-upgrade wire shape from the same grounded rows.
        var oldTasks=oldReceipt.putObject("partialSpeechReview").put("revisionId","legacy-r2")
            .put("textHash",WorkspaceService.fingerprint(oldText)).putObject("tasks");
        for (String task:List.of("sentiment","intent")) {
            var layer=(ObjectNode)oldReceipt.path("layers").path(task);
            var part=oldTasks.putObject(task).put("source","local");
            part.set("items",layer.path("result").path("items"));
            part.putArray("missing").addObject().put("start",9).put("end",12);
            layer.putNull("result").put("status","failed").putObject("error").put("code","localNoEvidence");
            var attempts=(ArrayNode)layer.path("attempts");
            attempts.remove(attempts.size()-1);
        }
        oldReceipt.put("status","failed");
        assertEquals(0,oldReceipt.path("execution").path("networkCalls").asInt());

        db.update("INSERT INTO annotationJob(id,documentId,revisionId,provider,state,requestJson,responseJson,createdAt,updatedAt) VALUES (?,?,?,?,?,?,?,?,?)",
            oldId,"legacy","legacy-r2","local",oldReceipt.path("status").asText(),oldRequest.toString(),oldReceipt.toString(),now,now);
        var oldBody=mapper.createObjectNode().put("rowVersion",((Number)workspace.document("legacy").get("rowVersion")).longValue())
            .put("revisionId","legacy-r2").put("allowPartial",true).put("candidateJobId",oldId);
        oldBody.putObject("layers");
        var historical=submit("legacy",oldBody,200);
        var historicalReview=(ObjectNode)historical.path("snapshot").path("reviewState").deepCopy();
        assertEquals(oldId,historicalReview.path("sourceJobId").asText());
        assertEquals(1,SnapshotReviewState.pending(historicalReview,"intent"));
        assertEquals(1,SnapshotReviewState.pending(historicalReview,"sentiment"));
        var oldIssue=(ObjectNode)historicalReview.path("tasks").path("intent").path("issues").path(0);
        assertEquals("missingSentence",oldIssue.path("reason").asText()); oldIssue.put("reviewed",true);
        oldBody.put("rowVersion",historical.path("rowVersion").asLong());
        oldBody.set("reviewState",historicalReview);
        var historicConfirmed=submit("legacy",oldBody,200);
        assertEquals(0,SnapshotReviewState.pending(historicConfirmed.path("snapshot").path("reviewState"),"intent"));
        assertEquals(1,SnapshotReviewState.pending(historicConfirmed.path("snapshot").path("reviewState"),"sentiment"));
        // A new explicit edit must not silently inherit invisible pending
        // checks. Prior history and the original job remain untouched.
        oldBody.remove("reviewState");
        oldBody.put("directSave",true).put("rowVersion",historicConfirmed.path("rowVersion").asLong());
        submit("legacy",oldBody,400);
        oldBody.putObject("layers").putArray("sentiment").addObject()
            .put("itemText","这个产品太难用了！").put("occurrence",0).put("label","NEGATIVE");
        var current=submit("legacy",oldBody,200);
        assertFalse(current.path("snapshot").has("reviewState"));
        assertEquals(1,current.path("snapshot").path("layers").path("sentiment").path("result").path("items").size());
        assertEquals(oldReceipt,mapper.readTree(db.queryForObject("SELECT responseJson FROM annotationJob WHERE id=?",String.class,oldId)));

    }
}
