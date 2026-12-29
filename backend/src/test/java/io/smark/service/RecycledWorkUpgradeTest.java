package io.smark.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import io.smark.data.WorkspaceRepository;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import static org.junit.jupiter.api.Assertions.*;

/** Opt-in real MySQL regression; loopback synthetic schemas only. Nothing commits. */
class RecycledWorkUpgradeTest {
    @Test @EnabledIfEnvironmentVariable(named="SMARK_RECYCLE_MYSQL_TEST",matches="true")
    void retiringPreUpgradeArchivedWorkIsIdempotentAndPreservesTheDocumentAndAudit() {
        String url=System.getenv("SMARK_RECYCLE_TEST_URL");
        assertNotNull(url);
        assertTrue(url.matches("jdbc:mysql://127[.]0[.]0[.]1:[0-9]{1,5}/smark_qa[a-z0-9_]*(?:[?][^#]*)?"));
        var ds=new DriverManagerDataSource(url,System.getenv("SMARK_RECYCLE_TEST_DB_USER"),System.getenv("SMARK_RECYCLE_TEST_DB_PASSWORD"));
        var txm=new DataSourceTransactionManager(ds);var tx=new TransactionTemplate(txm);var db=new JdbcTemplate(ds);
        var service=new WorkspaceService(new WorkspaceRepository(db,new ObjectMapper()),null,txm,null);
        tx.executeWithoutResult(tr->{
            tr.setRollbackOnly();
            String doc=WorkspaceService.identity(),rev=WorkspaceService.identity(),snap=WorkspaceService.identity(),task=WorkspaceService.identity();
            String user=WorkspaceService.identity(),event=WorkspaceService.identity(),job=WorkspaceService.identity(),at="2025-07-19T08:00:00Z";
            db.update("INSERT INTO workspaceUser(id,username,passwordHash,role,createdAt) VALUES(?,?,?,'member',?)",user,"qa_"+user,"unusable-test-hash",at);
            db.update("INSERT INTO textDocument(id,title,archived,currentRevisionId,currentSnapshotId,sourceJson,createdAt,updatedAt) VALUES(?,'合成升级样本',TRUE,?,?,'{}',?,?)",doc,rev,snap,at,at);
            db.update("INSERT INTO textRevision(id,documentId,revisionNumber,textBody,textHash,createdAt) VALUES(?,?,1,'合成原文',REPEAT('0',64),?)",rev,doc,at);
            db.update("INSERT INTO annotationSnapshot(id,documentId,revisionId,producerKind,layersJson,createdAt) VALUES(?,?,?,'manual','{}',?)",snap,doc,rev,at);
            db.update("INSERT INTO annotationAssignment(id,documentId,assigneeId,reviewerId,state,snapshotId,updatedAt) VALUES(?,?,?,?,'submitted',?,?)",task,doc,user,user,snap,at);
            db.update("INSERT INTO assignmentEvent(id,assignmentId,actorId,fromState,toState,snapshotId,note,createdAt) VALUES(?,?,?,'assigned','submitted',?,'合成记录',?)",event,task,user,snap,at);
            db.update("INSERT INTO annotationJob(id,documentId,revisionId,provider,state,requestJson,createdAt,updatedAt) VALUES(?,?,?,'local','queued','{}',?,?)",job,doc,rev,at,at);
            service.retireLegacyRecycledWork();service.retireLegacyRecycledWork();
            assertEquals(0,db.queryForObject("SELECT COUNT(*) FROM annotationAssignment WHERE id=?",Integer.class,task));
            assertEquals(0,db.queryForObject("SELECT COUNT(*) FROM assignmentEvent WHERE id=?",Integer.class,event));
            assertEquals(1,db.queryForObject("SELECT COUNT(*) FROM recycledAssignment WHERE id=? AND documentId=? AND closedBy='system:recycle-upgrade' AND JSON_CONTAINS(JSON_EXTRACT(eventsJson,'$[0].id'),JSON_QUOTE(?)) AND JSON_CONTAINS(JSON_EXTRACT(assignmentJson,'$.snapshotId'),JSON_QUOTE(?))",Integer.class,task,doc,event,snap));
            assertEquals("interrupted",db.queryForObject("SELECT state FROM annotationJob WHERE id=?",String.class,job));
            assertEquals("合成原文",db.queryForObject("SELECT textBody FROM textRevision WHERE id=?",String.class,rev));
            assertEquals(snap,db.queryForObject("SELECT currentSnapshotId FROM textDocument WHERE id=? AND archived=TRUE",String.class,doc));
            assertEquals(1,db.queryForObject("SELECT COUNT(*) FROM annotationSnapshot WHERE id=?",Integer.class,snap));
        });
    }
}
