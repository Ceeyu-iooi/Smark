package io.semanote.service;

import static org.junit.jupiter.api.Assertions.*;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;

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
        assertThrows(io.semanote.api.ApiFailure.class, () -> JobService.retryRequest(prior,null,body.deepCopy().put("remoteConsent",false)));
        assertThrows(io.semanote.api.ApiFailure.class, () -> JobService.retryRequest(prior,null,body.deepCopy().put("autoRepair","true")));
    }

    @Test void validateExplicitModesAndLegacyJobs() throws Exception {
        assertEquals("hybrid", JobService.annotationMode(mapper.readTree("{}")));
        for (String mode : new String[]{"local","hybrid","model"})
            assertEquals(mode,JobService.annotationMode(mapper.createObjectNode().put("mode",mode)));
        for (String invalid : new String[]{"null","true","\"unknown\""})
            assertThrows(io.semanote.api.ApiFailure.class, () -> JobService.annotationMode(mapper.readTree("{\"mode\":"+invalid+"}")));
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
}
