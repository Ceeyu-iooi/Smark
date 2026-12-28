package io.smark.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import io.smark.data.DocumentQueries;
import io.smark.data.SnapshotMetricsStore;
import io.smark.data.WorkspaceRepository;
import java.util.Set;
import java.util.stream.Collectors;
import org.junit.jupiter.api.Test;
import org.springframework.core.io.ClassPathResource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.init.ResourceDatabasePopulator;
import static org.junit.jupiter.api.Assertions.*;
import static org.junit.jupiter.api.Assumptions.*;

/**
 * Optional MySQL integration fixture. Explicit opt-in with SMARK_STAT_FIXTURE_PASSWORD,
 * and SMARK_STAT_FIXTURE_MYSQL_PORT (defaults to 19374). Provision a dedicated local
 * user coverage_fixture with privileges only on the fresh, empty schema below.
 * Never point this test at a real workspace database.
 */
class AnnotationCoverageIntegrationTest {
    private static final String NOW = "2026-12-28T08:01:00Z";
    private static final String EMPTY = "{}";
    private static final String VALID = """
        {"status":"success","layers":{"ner":{"status":"success","result":{"items":[{"label":"PERSON"}]}}}}
        """;
    private static final String PARTIAL = """
        {"status":"partialFailure","layers":{"ner":{"status":"success","result":{"items":[]}},"pos":{"status":"failed"}}}
        """;
    private static final String INVALID = """
        {"status":"partialFailure","layers":{"ner":{"status":"failed","result":{"items":[]}}}}
        """;
    private static final String SAVED_LAYERS = """
        {"ner":{"status":"success","result":{"items":[{"label":"PERSON"}]}}}
        """;
    @Test void currentCoverageMatchesAllListFiltersAndBothStatisticsImplementations() {
        String password = System.getenv("SMARK_STAT_FIXTURE_PASSWORD");
        assumeTrue(password != null && !password.isBlank(), "Requires freshly provisioned isolated coverage fixture");
        String configuredPort = System.getenv("SMARK_STAT_FIXTURE_MYSQL_PORT");
        int port = configuredPort == null || configuredPort.isBlank() ? 19374 : Integer.parseInt(configuredPort);
        assertTrue(port >= 1024 && port <= 65535, "Only an explicit loopback test port is permitted");
        // #117: JSON_SEARCH on a nonempty candidate with the deployed connection collation
        // raised MySQL 1270/HY000 ("Illegal mix of collations ... for operation 'like'").
        var ds = new DriverManagerDataSource("jdbc:mysql://127.0.0.1:"+port+"/smark_coverage_fixture_dec28?allowPublicKeyRetrieval=true&sslMode=DISABLED&useUnicode=true&characterEncoding=UTF-8&connectionCollation=utf8mb4_0900_bin&serverTimezone=UTC",
                "coverage_fixture", password);
        JdbcTemplate db = new JdbcTemplate(ds);
        assertEquals("utf8mb4_0900_bin", db.queryForObject("SELECT @@collation_connection", String.class));
        assertEquals("smark_coverage_fixture_dec28", db.queryForObject("SELECT DATABASE()", String.class));
        assertEquals(0, db.queryForObject("SELECT COUNT(*) FROM information_schema.tables WHERE table_schema=DATABASE()", Integer.class),
                "This test will only initialize an empty isolated fixture database");
        new ResourceDatabasePopulator(new ClassPathResource("schema.sql")).execute(ds);
        // Four active covered documents; two may be fully saved, two may await publication.
        var included = Set.of("current-success","current-partial","saved","saved-and-retried");
        var excluded = Set.of("old-job","old-snapshot","all-failed","queued","running","empty-partial","invalid-success","upper-status","nested-status","null-response","new");
        for (String id : included) document(db,id,false);
        for (String id : excluded) document(db,id,false);
        document(db,"archived-job",true);
        document(db,"archived-saved",true);
        job(db,"current-success","current-success-r2","success",VALID,"one");
        job(db,"current-partial","current-partial-r2","partialFailure",PARTIAL,"one");
        snapshot(db,"saved","saved-r2");
        snapshot(db,"saved-and-retried","saved-and-retried-r2");
        job(db,"saved-and-retried","saved-and-retried-r2","success",VALID,"one");
        job(db,"saved-and-retried","saved-and-retried-r2","partialFailure",PARTIAL,"two");
        job(db,"old-job","old-job-r1","success",VALID,"old");
        snapshot(db,"old-snapshot","old-snapshot-r1");
        job(db,"all-failed","all-failed-r2","failed",INVALID,"one");
        job(db,"queued","queued-r2","queued",null,"one");
        job(db,"running","running-r2","running",null,"one");
        job(db,"empty-partial","empty-partial-r2","partialFailure",INVALID,"one");
        job(db,"invalid-success","invalid-success-r2","success",EMPTY,"one");
        job(db,"upper-status","upper-status-r2","success",VALID.replace("success","SUCCESS"),"one");
        job(db,"nested-status","nested-status-r2","success","{\"layers\":{\"ner\":{\"status\":[\"success\"]}}}","one");
        job(db,"null-response","null-response-r2","success",null,"one");
        job(db,"archived-job","archived-job-r2","success",VALID,"one");
        snapshot(db,"archived-saved","archived-saved-r2");
        var mapper = new ObjectMapper();
        var repository = new WorkspaceRepository(db, mapper);
        var metrics = new SnapshotMetricsStore(db, mapper);
        var workspace = new WorkspaceService(repository,null,new DataSourceTransactionManager(ds),metrics);
        var jsonStats = workspace.statisticsFromJson();
        assertEquals(included.size()+excluded.size(), jsonStats.get("documentCount"));
        assertEquals(4, jsonStats.get("annotatedCount"));
        assertEquals(2, jsonStats.get("savedCount"));
        metrics.backfill();
        assertTrue(metrics.ready(), "Counter path must not fall back");
        var fastStats = workspace.statistics();
        assertEquals(jsonStats,fastStats);
        assertEquals(included, ids(db,new DocumentQueries.Filters(false,"all","","%",false,true)));
        assertEquals(excluded, ids(db,new DocumentQueries.Filters(false,"all","","%",true,false)));
        assertEquals(included.size(), count(db,new DocumentQueries.Filters(false,"all","","%",false,true)));
        assertEquals(excluded.size(), count(db,new DocumentQueries.Filters(false,"all","","%",true,false)));
        assertEquals(0,count(db,new DocumentQueries.Filters(false,"all","","%",true,true)));
        // A saved candidate is counted once and archiving it immediately removes one item and one covered document.
        db.update("UPDATE textDocument SET archived=TRUE WHERE id='saved-and-retried'");
        var afterArchive=workspace.statistics();
        assertEquals(included.size()+excluded.size()-1,afterArchive.get("documentCount"));
        assertEquals(3,afterArchive.get("annotatedCount"));
        assertEquals(1,afterArchive.get("savedCount"));
        System.out.printf("MySQL %s: total=%s, annotated=%s, saved=%s, pending=%d; after archiving total=%s, annotated=%s%n",
                db.queryForObject("SELECT VERSION()",String.class), fastStats.get("documentCount"), fastStats.get("annotatedCount"),
                fastStats.get("savedCount"), excluded.size(), afterArchive.get("documentCount"), afterArchive.get("annotatedCount"));
    }
    static void document(JdbcTemplate db,String id,boolean archived){
        db.update("INSERT INTO textDocument(id,title,archived,currentRevisionId,sourceJson,createdAt,updatedAt) VALUES (?,?,?,?,?,?,?)",
                id,id,archived,id+"-r2","{\"kind\":\"manual\"}",NOW,NOW);
        for(int n=1;n<=2;n++) db.update("INSERT INTO textRevision(id,documentId,revisionNumber,textBody,textHash,createdAt) VALUES (?,?,?,?,?,?)",
                id+"-r"+n,id,n,"synthetic only","0".repeat(64),NOW);
    }
    static void job(JdbcTemplate db,String id,String revision,String state,String response,String suffix){
        db.update("INSERT INTO annotationJob(id,documentId,revisionId,provider,state,requestJson,responseJson,createdAt,updatedAt) VALUES (?,?,?,?,?,?,?,?,?)",
                id+"-"+suffix,id,revision,"fixture",state,EMPTY,response,NOW,NOW);
    }
    static void snapshot(JdbcTemplate db,String id,String revision){
        db.update("INSERT INTO annotationSnapshot(id,documentId,revisionId,producerKind,layersJson,createdAt) VALUES (?,?,?,?,?,?)",
                id+"-snap",id,revision,"manual",SAVED_LAYERS,NOW);
        db.update("UPDATE textDocument SET currentSnapshotId=? WHERE id=?", id+"-snap",id);
    }
    static Set<String> ids(JdbcTemplate db,DocumentQueries.Filters filters){
        return db.queryForList(DocumentQueries.pageSql(filters,"1=1"),DocumentQueries.pageParameters(filters,1,100))
            .stream().map(r->r.get("id").toString()).collect(Collectors.toSet());
    }
    static int count(JdbcTemplate db,DocumentQueries.Filters filters){
        return db.queryForObject(DocumentQueries.countSql(filters,"1=1"),Integer.class,DocumentQueries.countParameters(filters));
    }
}
