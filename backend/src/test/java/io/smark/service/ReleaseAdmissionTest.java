package io.smark.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import io.smark.agent.AgentBridge;
import io.smark.api.ApiErrors;
import io.smark.api.WorkspaceController;
import io.smark.data.WorkspaceRepository;
import java.nio.channels.FileChannel;
import java.nio.file.*;
import java.util.*;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledOnOs;
import org.junit.jupiter.api.condition.OS;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

/** Real HTTP controller/service boundary and OS lock; SQL/worker are local test doubles. */
class ReleaseAdmissionTest {
    @TempDir Path temp;
    final ObjectMapper mapper = new ObjectMapper();
    final JdbcTemplate db = mock(JdbcTemplate.class);
    final WorkspaceService workspace = mock(WorkspaceService.class);
    final ModelSettingsService settings = mock(ModelSettingsService.class);
    final AgentBridge bridge = mock(AgentBridge.class);
    final JobService jobs = new JobService(new WorkspaceRepository(db, mapper), workspace, bridge, settings);
    final MockMvc http = MockMvcBuilders.standaloneSetup(new WorkspaceController(workspace, jobs, null, settings, null))
            .setControllerAdvice(new ApiErrors()).build();

    void setGate(Path path) {
        ReflectionTestUtils.setField(jobs, "releaseGatePath", path.toString());
        when(workspace.document("doc")).thenReturn(Map.of("currentRevisionId","rev","archived",false,
                "revision",Map.of("textBody","小周正在散步。")));
    }

    public static class LeaseHolder {
        // Distinct owner/process, just like the host-side deployment lease.
        public static void main(String[] args) throws Exception {
            try (var channel = FileChannel.open(Path.of(args[0]), StandardOpenOption.WRITE);
                 var lock = channel.lock(0L, 1L, false)) {
                System.out.println("held"); System.out.flush(); System.in.read();
            }
        }
    }
    Process lock(Path gate) throws Exception {
        // Also verify the actual Python→exec lock when those host files are present.
        Path script = Path.of("../deploy/with-annotation-lease.py").toAbsolutePath();
        Process p = Files.isRegularFile(script) && Files.isExecutable(Path.of("/usr/bin/python3"))
                ? new ProcessBuilder("python3",script.toString(),gate.toString(),"sh","-c","echo held; read reply").start()
                : new ProcessBuilder(Path.of(System.getProperty("java.home"),"bin","java").toString(),"-cp",
                    System.getProperty("surefire.test.class.path",System.getProperty("java.class.path")),LeaseHolder.class.getName(),gate.toString()).start();
        if (!"held".equals(p.inputReader().readLine())) {
            p.destroyForcibly();
            throw new AssertionError("Lease owner did not acquire test lock");
        }
        return p;
    }

    String body(String id, String mode, String revision) throws Exception {
        return mapper.writeValueAsString(Map.of("documentId","doc","revisionId",revision,"requestId",id,
                "mode",mode,"remoteConsent",true,"tasks",List.of("ner")));
    }
    void health(String wanted) throws Exception {
        http.perform(get("/api/v1/health")).andExpect(status().isOk())
            .andExpect(jsonPath("$.annotationAdmission").value(wanted));
    }
    void submit(String id, String mode, String rev, int status, String code) throws Exception {
        http.perform(post("/api/v1/jobs").contentType("application/json").content(body(id,mode,rev)))
            .andExpect(status().is(status)).andExpect(jsonPath("$.error.code").value(code));
    }
    @Test void noGateForStandaloneButMissingOrInvalidConfiguredGateFailsClosed() throws Exception {
        health("open");
        setGate(temp.resolve("missing"));
        health("unavailable");
        submit("new-job","local","rev",503,"releaseGuardUnavailable");
        assertEquals("unavailable",ReleaseAdmission.state("invalid\0path",false));
        verifyNoInteractions(settings,bridge);
        verify(db,never()).update(anyString(),any(Object[].class));
    }
    @Test @EnabledOnOs(OS.LINUX) void externalLeaseBlocksOnlyNewAttemptsAndReopensAfterOwnerDeath() throws Exception {
        var gate = Files.createFile(temp.resolve("annotation.lock")); setGate(gate); health("open");
        Process holder = lock(gate);
        try {
            health("drained");
            submit("new-local","local","rev",503,"releaseDraining");
            submit("new-hybrid","hybrid","rev",503,"releaseDraining");
            submit("new-local","local","other-revision",409,"staleRevision");
            var count = (AtomicInteger) ReflectionTestUtils.getField(jobs,"scheduled");
            count.incrementAndGet(); health("draining"); count.decrementAndGet(); health("drained");
            String id = "original-local";
            var stored = new LinkedHashMap<String,Object>(); stored.put("id",id);
            stored.put("requestJson",body(id,"local","rev")); stored.put("documentId","doc");
            stored.put("revisionId","rev"); stored.put("state","success"); stored.put("provider","local");
            when(db.queryForList(startsWith("SELECT id,documentId"),eq(id))).thenReturn(List.of(stored));
            when(db.queryForList(startsWith("SELECT * FROM annotationJob"),eq(id)))
                    .thenAnswer(i -> List.of(new LinkedHashMap<>(stored)));
            http.perform(post("/api/v1/jobs").contentType("application/json").content(body(id,"local","rev")))
                    .andExpect(status().isAccepted()).andExpect(jsonPath("$.id").value(id))
                    .andExpect(jsonPath("$.state").value("success"));
            submit(id,"hybrid","rev",409,"requestIdConflict");
        } finally { holder.destroyForcibly(); assertTrue(holder.waitFor(5,TimeUnit.SECONDS)); }
        health("open");
        verifyNoInteractions(settings,bridge);
        verify(db,never()).update(anyString(),any(Object[].class));
    }
}
