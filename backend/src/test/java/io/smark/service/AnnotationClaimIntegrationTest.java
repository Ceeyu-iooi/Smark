package io.smark.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import io.smark.agent.AgentBridge;
import io.smark.api.ApiFailure;
import io.smark.data.*;
import java.util.*;
import java.util.concurrent.*;
import java.util.function.Consumer;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.core.io.ClassPathResource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.init.ResourceDatabasePopulator;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.transaction.support.TransactionTemplate;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

class AnnotationClaimIntegrationTest {
    final ObjectMapper mapper=new ObjectMapper();
    final ThreadLocal<String> actor=new ThreadLocal<>();
    static final String VALID="{\"ner\":{\"status\":\"success\",\"result\":{\"items\":[{\"label\":\"PERSON\"}]}}}";
    JsonNode json(String s) { try { return mapper.readTree(s); } catch(Exception e){throw new AssertionError(e);} }
    static boolean number(Object x,long n){return x instanceof Number value && value.longValue()==n;}
    JdbcTemplate db; WorkspaceService workspace; CollaborationService collaboration; AgentBridge bridge;
    JsonNode saveBody(String doc,long version,boolean nonempty) {
        return mapper.createObjectNode().put("rowVersion",version).put("revisionId",doc+"-r2")
                .put("allowPartial",true).set("layers",json(nonempty?VALID:VALID.replace("{\"label\":\"PERSON\"}","")));
    }
    void document(String doc) {AnnotationCoverageIntegrationTest.document(db,doc,false);}
    void user(String id,String role) {
        db.update("INSERT INTO workspaceUser(id,username,passwordHash,role,createdAt) VALUES (?,?,?,?,?)", id,id,"unused",role,"2026-12-01");
    }
    int count(String sql,Object...args){return db.queryForObject(sql,Integer.class,args);}
    String owner(String doc) {return db.queryForObject("SELECT assigneeId FROM annotationAssignment WHERE documentId=?",String.class,doc);}
    String task(String doc) {return db.queryForObject("SELECT id FROM annotationAssignment WHERE documentId=?",String.class,doc);}
    JsonNode submit(String action,long version) {return mapper.createObjectNode().put("action",action).put("rowVersion",version);}
    @Test void onlyActualItemsInASupportedSuccessfulLayerQualify() {
        assertTrue(WorkspaceService.hasAnnotationItems(json(VALID)));
        for(String no : List.of("null","{}","[]",VALID.replace("success","failed"),VALID.replace("ner","madeUp"),
                                VALID.replace("{\"label\":\"PERSON\"}",""),"{\"ner\":{\"status\":\"success\",\"result\":{}}}"))
            assertFalse(WorkspaceService.hasAnnotationItems(json(no)),no);
    }
    @Test @EnabledIfEnvironmentVariable(named="SMARK_CLAIM_FIXTURE_PASSWORD",matches=".+")
    void firstPublicationAndOwnershipAreOneTransactionIncludingAutomaticJobs() throws Exception {
        String schema=System.getenv("SMARK_CLAIM_FIXTURE_DB");assertTrue(schema.matches("smark_claim_fixture(?:_[0-9]+)?"));
        int port=Integer.parseInt(System.getenv("SMARK_CLAIM_FIXTURE_PORT"));assertTrue(port>=1024 && port<=65535);
        var ds=new DriverManagerDataSource("jdbc:mysql://127.0.0.1:"+port+"/"+schema+"?allowPublicKeyRetrieval=true&sslMode=DISABLED&connectionCollation=utf8mb4_0900_bin&characterEncoding=UTF-8&serverTimezone=UTC",
                "claim_fixture",System.getenv("SMARK_CLAIM_FIXTURE_PASSWORD"));
        db=new JdbcTemplate(ds);assertEquals(schema,db.queryForObject("SELECT DATABASE()",String.class));
        assertEquals("utf8mb4_0900_bin",db.queryForObject("SELECT @@collation_connection",String.class));
        assertEquals(0,count("SELECT COUNT(*) FROM information_schema.tables WHERE TABLE_SCHEMA=DATABASE()"),"Requires an empty disposable schema");
        var ddl=new ClassPathResource("schema.sql").getContentAsString(java.nio.charset.StandardCharsets.UTF_8);
        assertTrue(ddl.contains("reviewerId CHAR(36) NULL"));
        // The sole DDL difference from e73ba5f's bootstrap: seed the NOT NULL constrained table
        // with a pre-existing task, then prove the idempotent migration preserves rows and FKs.
        new ResourceDatabasePopulator(new org.springframework.core.io.ByteArrayResource(
            ddl.replace("reviewerId CHAR(36) NULL","reviewerId CHAR(36) NOT NULL")
               .getBytes(java.nio.charset.StandardCharsets.UTF_8))).execute(ds);
        var manager=new DataSourceTransactionManager(ds);
        var repo=new WorkspaceRepository(db,mapper);
        collaboration=new CollaborationService(repo,manager,true,"") {
            @Override public Map<String,Object> current() {
                String id=actor.get();
                return id==null?null:Map.of("id",id,"username",id,"role","admin".equals(id)?"admin":"member");
            }
        };
        var metrics=spy(new SnapshotMetricsStore(db,mapper));
        bridge=mock(AgentBridge.class);
        when(bridge.invoke(any(),eq(false))).thenAnswer(c -> {
            Map<?,?> data=c.getArgument(0);
            return mapper.createObjectNode().set("layers",(JsonNode)data.get("layers"));
        });
        workspace=new WorkspaceService(repo,bridge,manager,metrics);
        ReflectionTestUtils.setField(workspace,"collaboration",collaboration);
        user("admin","admin");actor.set("admin");document("solo");document("explicit");document("race");document("rollback");
        // Upgrade from the old table, retaining its reviewer foreign key and idempotent startup.
        user("former","member");
        db.update("UPDATE workspaceUser SET active=FALSE WHERE id='former'");
        document("oldArchived");
        db.update("UPDATE textDocument SET archived=TRUE WHERE id='oldArchived'");
        db.update("INSERT INTO annotationAssignment(id,documentId,assigneeId,reviewerId,state,rowVersion,updatedAt) VALUES ('legacy','oldArchived','former','admin','accepted',3,'2026-12-01')");
        var legacy=db.queryForMap("SELECT * FROM annotationAssignment WHERE id='legacy'");
        var constraints=db.queryForList("SELECT COLUMN_NAME,REFERENCED_TABLE_NAME,REFERENCED_COLUMN_NAME FROM information_schema.key_column_usage WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='annotationAssignment' AND REFERENCED_TABLE_NAME IS NOT NULL ORDER BY COLUMN_NAME");
        var migration=new SchemaIndexes(db);migration.installAll();migration.installAll();
        assertEquals(legacy,db.queryForMap("SELECT * FROM annotationAssignment WHERE id='legacy'"));
        assertEquals(4,constraints.size());
        assertEquals(constraints,db.queryForList("SELECT COLUMN_NAME,REFERENCED_TABLE_NAME,REFERENCED_COLUMN_NAME FROM information_schema.key_column_usage WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='annotationAssignment' AND REFERENCED_TABLE_NAME IS NOT NULL ORDER BY COLUMN_NAME"));
        workspace.document("solo");assertEquals(0,count("SELECT COUNT(*) FROM annotationAssignment WHERE documentId='solo'"));
        workspace.saveSnapshot("solo",saveBody("solo",1,false));
        assertEquals(0,count("SELECT COUNT(*) FROM annotationAssignment WHERE documentId='solo'"),"Empty validated layer isn't work");
        workspace.saveSnapshot("solo",saveBody("solo",2,true));
        assertEquals("admin",owner("solo"));
        assertEquals(1,count("SELECT COUNT(*) FROM annotationAssignment WHERE reviewerId IS NULL"));
        assertEquals("reviewerRequired",assertThrows(ApiFailure.class,()->collaboration.transition(task("solo"),submit("submit",1))).code);
        user("user1","member");user("user2","member");
        collaboration.transition(task("solo"),submit("submit",1));
        assertEquals("user1",db.queryForObject("SELECT reviewerId FROM annotationAssignment WHERE documentId='solo'",String.class));
        assertEquals(403,assertThrows(ApiFailure.class,()->collaboration.transition(task("solo"),submit("accept",2))).status);
        actor.set("user1");collaboration.transition(task("solo"),submit("accept",2));
        actor.set("admin");collaboration.assign(json("{\"documentId\":\"explicit\",\"assigneeId\":\"user2\",\"reviewerId\":\"admin\"}"));
        actor.set("user1");workspace.saveSnapshot("explicit",saveBody("explicit",1,true));
        assertEquals("user2",owner("explicit"));assertEquals(1,count("SELECT COUNT(*) FROM assignmentEvent WHERE assignmentId=?",task("explicit")));
        JsonNode activity=mapper.valueToTree(collaboration.activity());
        var autoClaimEvents=new ArrayList<JsonNode>();var manualEvents=new ArrayList<JsonNode>();
        for (var event:activity) {
            assertTrue(event.path("autoClaim").isBoolean(),"The wire contract is a boolean");
            assertFalse(event.has("note"),"Activity must not expose internal notes");
            if (!"assigned".equals(event.path("toState").asText())) {
                assertFalse(event.path("autoClaim").asBoolean());continue;
            }
            switch (event.path("documentId").asText()) {
                case "solo" -> autoClaimEvents.add(event);
                case "explicit" -> manualEvents.add(event);
            }
        }
        assertEquals(1,autoClaimEvents.size());assertTrue(autoClaimEvents.getFirst().path("autoClaim").asBoolean());
        assertEquals(1,manualEvents.size());assertFalse(manualEvents.getFirst().path("autoClaim").asBoolean());
        doThrow(new IllegalStateException("synthetic counter failure")).when(metrics).record(anyString(),eq("rollback"),anyString(),any());
        assertThrows(IllegalStateException.class,()->workspace.saveSnapshot("rollback",saveBody("rollback",1,true)));
        assertEquals(0,count("SELECT COUNT(*) FROM annotationSnapshot WHERE documentId='rollback'"));
        assertEquals(0,count("SELECT COUNT(*) FROM annotationAssignment WHERE documentId='rollback'"));
        var barrier=new CyclicBarrier(2);
        try(var pool=Executors.newFixedThreadPool(2)) {
            var writers=new ArrayList<Future<String>>();
            for(String user:List.of("user1","user2")) writers.add(pool.submit(()->{
                actor.set(user);barrier.await(10,TimeUnit.SECONDS);
                try {workspace.saveSnapshot("race",saveBody("race",1,true));return user;}
                catch(ApiFailure conflict){assertEquals(409,conflict.status);return "";}
                finally {actor.remove();}
            }));
            String winner=writers.get(0).get(15,TimeUnit.SECONDS)+writers.get(1).get(15,TimeUnit.SECONDS);
            assertEquals(winner,owner("race"));
            actor.set("user1".equals(winner)?"user2":"user1");
            workspace.saveSnapshot("race",saveBody("race",2,true));
            assertEquals(winner,owner("race"));assertEquals(1,count("SELECT COUNT(*) FROM assignmentEvent WHERE assignmentId=?",task("race")));
        }
        @SuppressWarnings("unchecked") var summary=(Map<String,Object>)collaboration.assignmentSummary();
        assertTrue(number(summary.get("assigned"),3)&&number(summary.get("completed"),1)&&number(summary.get("unassigned"),1)
            &&number(summary.get("total"),4)&&number(summary.get("members"),3),summary::toString);
        document("legacySnapshot");
        AnnotationCoverageIntegrationTest.snapshot(db,"legacySnapshot","legacySnapshot-r2");
        actor.set("user2");
        workspace.saveSnapshot("legacySnapshot",saveBody("legacySnapshot",1,true));
        assertEquals(0,count("SELECT COUNT(*) FROM annotationAssignment WHERE documentId='legacySnapshot'"),
            "Replaying identical legacy items must not silently credit the later user");
        document("dispatchRace");document("trashRace");
        boolean archivedBeforeSave;
        try(var pool=Executors.newFixedThreadPool(2)) {
            var start=new CyclicBarrier(2);
            var manual=pool.submit(()->{
                actor.set("admin");start.await(10,TimeUnit.SECONDS);
                try {collaboration.assign(json("{\"documentId\":\"dispatchRace\",\"assigneeId\":\"user2\",\"reviewerId\":\"admin\"}"));return true;}
                catch(ApiFailure e){assertEquals("alreadyAssigned",e.code);return false;}finally{actor.remove();}
            });
            var annotator=pool.submit(()->{
                actor.set("user1");start.await(10,TimeUnit.SECONDS);
                try{return workspace.saveSnapshot("dispatchRace",saveBody("dispatchRace",1,true));}finally{actor.remove();}
            });
            annotator.get(20,TimeUnit.SECONDS);
            assertEquals(manual.get(20,TimeUnit.SECONDS)?"user2":"user1",owner("dispatchRace"));
            assertEquals(1,count("SELECT COUNT(*) FROM assignmentEvent WHERE assignmentId=?",task("dispatchRace")));
            var archive=pool.submit(()->{
                actor.set("admin");start.await(10,TimeUnit.SECONDS);
                try {workspace.archive("trashRace",mapper.createObjectNode().put("archived",true).put("rowVersion",1));return true;}
                catch(ApiFailure e){assertEquals(409,e.status);return false;}finally{actor.remove();}
            });
            var save=pool.submit(()->{
                actor.set("user1");start.await(10,TimeUnit.SECONDS);
                try {workspace.saveSnapshot("trashRace",saveBody("trashRace",1,true));return true;}
                catch(ApiFailure e){assertEquals(409,e.status);return false;}finally{actor.remove();}
            });
            archivedBeforeSave=archive.get(20,TimeUnit.SECONDS);
            assertNotEquals(archivedBeforeSave,save.get(20,TimeUnit.SECONDS));
            if (!archive.get()) {
                var trash=mapper.createObjectNode().put("archived",true).put("rowVersion",2);
                actor.set("user2");
                assertEquals(403,assertThrows(ApiFailure.class,()->workspace.archive("trashRace",trash)).status);
                actor.set("admin");
                workspace.archive("trashRace",trash);
            }
            assertEquals(0,count("SELECT COUNT(*) FROM annotationAssignment WHERE documentId='trashRace'"));
            int version=count("SELECT rowVersion FROM textDocument WHERE id='trashRace'");
            workspace.archive("trashRace",mapper.createObjectNode().put("archived",false).put("rowVersion",version));
            assertEquals(0,count("SELECT COUNT(*) FROM annotationAssignment WHERE documentId='trashRace'"));
        }
        actor.set("admin");
        document("legacySaved");document("anonymous");document("candidateOnly");document("fresh");
        AnnotationCoverageIntegrationTest.snapshot(db,"legacySaved","legacySaved-r2");
        db.update("INSERT INTO versionAuthorIdentity VALUES ('legacySaved-snap','user1')");
        AnnotationCoverageIntegrationTest.job(db,"anonymous","anonymous-r2","success","{\"layers\":"+VALID+"}","old");
        AnnotationCoverageIntegrationTest.job(db,"candidateOnly","candidateOnly-r2","success","{\"layers\":"+VALID+"}","job");
        db.update("INSERT INTO annotationJobAuthor VALUES ('candidateOnly-job','user2')");
        collaboration.reconcileOwnership();
        collaboration.reconcileOwnership();
        assertEquals("user1",owner("legacySaved"));
        assertEquals("user2",owner("candidateOnly"));
        assertEquals(0,count("SELECT COUNT(*) FROM annotationAssignment WHERE documentId IN ('anonymous','legacySnapshot','trashRace')"));
        assertEquals(2,count("SELECT COUNT(*) FROM annotationAssignment WHERE reviewerId='admin' AND documentId IN ('candidateOnly','legacySaved')"));
        var free = new DocumentQueries.Filters(false,"all","","%",false,false,"unassigned",null);
        assertEquals(archivedBeforeSave ? Set.of("fresh","rollback","trashRace") : Set.of("fresh","rollback"),AnnotationCoverageIntegrationTest.ids(db,free));
        var mine = new DocumentQueries.Filters(false,"all","","%",false,false,"mine","user1");
        assertTrue(AnnotationCoverageIntegrationTest.ids(db,mine).contains("legacySaved"));
        assertEquals("alreadyAssigned",assertThrows(ApiFailure.class,()->collaboration.assign(
                mapper.createObjectNode().put("documentId","anonymous").put("assigneeId","user1"))).code);
        collaboration.assign(mapper.createObjectNode().put("documentId","fresh").put("assigneeId","user1"));
        assertEquals("admin",db.queryForObject("SELECT reviewerId FROM annotationAssignment WHERE documentId='fresh'",String.class));
        Map<String,String> states=new HashMap<>();
        for(JsonNode row:mapper.<JsonNode>valueToTree(collaboration.assignments()))
            states.put(row.path("documentId").asText(),row.path("annotationState").asText());
        assertEquals("saved",states.get("legacySaved"));
        assertEquals("candidate",states.get("candidateOnly"));
        assertEquals("pending",states.get("fresh"));
        var jobs=new JobService(repo,workspace,bridge,null);
        ReflectionTestUtils.setField(jobs,"collaboration",collaboration);
        ReflectionTestUtils.setField(jobs,"transaction",new TransactionTemplate(manager));
        try {
            for(String mode:List.of("successful","archived","stale","empty","failed","deactivated")) {
                document(mode);actor.set("user2");
                var entered=new CountDownLatch(1);var resume=new CountDownLatch(1);
                when(bridge.invoke(any(),eq(true),org.mockito.ArgumentMatchers.<Consumer<JsonNode>>any())).thenAnswer(call->{
                    entered.countDown();assertTrue(resume.await(10,TimeUnit.SECONDS));
                    return mapper.createObjectNode().put("status","failed".equals(mode)?"failed":"success")
                         .set("layers",json("empty".equals(mode)?VALID.replace("{\"label\":\"PERSON\"}",""):VALID));
                });
                String job=mode+"-job";
                jobs.start(mapper.createObjectNode().put("documentId",mode).put("revisionId",mode+"-r2")
                      .put("requestId",job).put("mode","local").set("tasks",json("[\"ner\"]")));
                assertTrue(entered.await(10,TimeUnit.SECONDS));assertEquals(0,count("SELECT COUNT(*) FROM annotationAssignment WHERE documentId=?",mode));
                if("archived".equals(mode)) db.update("UPDATE textDocument SET archived=TRUE WHERE id=?",mode);
                if("stale".equals(mode)) db.update("UPDATE textDocument SET currentRevisionId=? WHERE id=?",mode+"-r1",mode);
                if("deactivated".equals(mode)) db.update("UPDATE workspaceUser SET active=FALSE WHERE id='user2'");
                resume.countDown();
                for(int i=0;i<200 && jobs.busy();i++)Thread.sleep(10);assertFalse(jobs.busy());
                assertEquals("failed".equals(mode)?"failed":"success",jobs.job(job).get("state"));
                if("successful".equals(mode)) assertEquals("user2",owner(mode));
                else assertEquals(0,count("SELECT COUNT(*) FROM annotationAssignment WHERE documentId=?",mode));
            }
        } finally {jobs.stop();actor.remove();}
    }
}
