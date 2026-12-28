package io.smark.service;

import com.fasterxml.jackson.databind.*;
import com.fasterxml.jackson.databind.node.*;
import io.smark.api.ApiFailure;
import io.smark.data.*;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

class SnapshotReviewFixture {
    final ObjectMapper mapper = new ObjectMapper();
    static final String TEXT = "甲😀好。乙";
    static final String HASH = WorkspaceService.fingerprint(TEXT);

    ObjectNode revision(String id) {
        return mapper.createObjectNode().put("id",id).put("textBody",TEXT).put("textHash",HASH);
    }
    ObjectNode request(String id,String rev) {
        var req=mapper.createObjectNode().put("requestId",id).put("revisionId",rev).put("text",TEXT);
        req.putArray("tasks").add("ner"); return req;
    }
    ObjectNode receipt(String id,String rev) {
        var res=mapper.createObjectNode().put("requestId",id).put("revisionId",rev).put("textHash",HASH)
                .put("offsetUnit","unicodeCodePoint").put("textLength",5).put("status","failed");
        res.putArray("effectiveTasks").add("ner");
        res.putObject("layers").putObject("ner").put("status","failed");
        var draft=res.putObject("editableDraft").put("revisionId",rev).put("textHash",HASH)
                .putObject("tasks").putObject("ner").put("source","local");
        draft.putArray("items");
        var issues=draft.putArray("issues");
        issues.addObject().put("start",1).put("end",2).put("reason","unverifiedCandidate");
        issues.addObject().put("start",4).put("end",5).put("reason","unresolvedLayer");
        return res;
    }
    ObjectNode review() {
        return SnapshotReviewState.fromReceipt("one",request("one","r"),receipt("one","r"),revision("r"));
    }
    ArrayNode issues(JsonNode state) { return (ArrayNode)state.path("tasks").path("ner").path("issues"); }
}

class SnapshotReviewStateTest extends SnapshotReviewFixture {
    @Test void exactOriginalSourceCodepointRangesAndExplicitFlags() {
        var trusted=review();
        assertEquals(2,SnapshotReviewState.pending(trusted,"ner"));
        var input=trusted.deepCopy();
        ((ObjectNode)issues(input).get(0)).put("reviewed",true);
        var reordered=issues(input).remove(0);issues(input).add(reordered);
        var saved=SnapshotReviewState.validate(input,trusted,5);
        assertEquals(1,SnapshotReviewState.pending(saved,"ner"));
        assertTrue(issues(saved).get(0).path("reviewed").asBoolean());
        assertEquals(2,SnapshotReviewState.pending(trusted,"ner")); // original receipt unchanged
        ((ObjectNode)issues(saved).get(1)).put("reviewed",true);
        assertEquals(0,SnapshotReviewState.pending(SnapshotReviewState.validate(saved,trusted,5),"ner"));
    }
    @Test void fullStrictReplacementSupersedesButPartialDoesNotEraseExistingChecks() {
        var previous=review(); var strict=mapper.createObjectNode();
        strict.putObject("paragraphs").put("status","success");
        assertFalse(SnapshotReviewState.coveredByReplacement(previous,strict));
        strict.putObject("ner").put("status","failed");
        assertFalse(SnapshotReviewState.coveredByReplacement(previous,strict));
        strict.putObject("ner").put("status","success");
        assertTrue(SnapshotReviewState.coveredByReplacement(previous,strict));
    }
    @Test void tamperedMetadataAndMissingReviewEvidenceRefused() {
        var trusted=review();
        for (java.util.function.Consumer<ObjectNode> alter : java.util.List.<java.util.function.Consumer<ObjectNode>>of(
                x->x.put("revisionId","stale"), x->x.put("textHash","other"), x->x.put("sourceJobId","other"),
                x->issues(x).remove(0), x->issues(x).add(issues(x).get(0)),
                x->((ObjectNode)issues(x).get(0)).put("end",6), // UTF16 coordinate out of CP range
                x->((ObjectNode)issues(x).get(0)).put("start",0),
                x->((ObjectNode)issues(x).get(0)).put("reason","made up"),
                x->((ObjectNode)issues(x).get(0)).remove("reviewed"),
                x->((ObjectNode)issues(x).get(0)).put("reviewed","true"),
                x->((ObjectNode)x.path("tasks")).set("other",x.path("tasks").path("ner")),
                x->x.put("extra",true))) {
            var input=trusted.deepCopy();alter.accept(input);
            assertThrows(ApiFailure.class,()->SnapshotReviewState.validate(input,trusted,5));
        }
        assertThrows(ApiFailure.class,()->SnapshotReviewState.validate(trusted,null,5));
    }
    @Test void onlyFailedEffectiveTasksOfStoredRevisionProvideReviewLocations() {
        for (java.util.function.Consumer<ObjectNode> alter : java.util.List.<java.util.function.Consumer<ObjectNode>>of(
                x->x.put("revisionId","r2"), x->x.put("textLength",6),
                x->x.put("requestId","other"), x->x.put("textHash","a".repeat(64)),
                x->((ObjectNode)x.path("layers").path("ner")).put("status","success"),
                x->((ObjectNode)x.path("editableDraft")).put("revisionId","r2"),
                x->((ArrayNode)x.path("effectiveTasks")).add("relations"))) {
            var r=receipt("one","r"); alter.accept(r);
            assertThrows(ApiFailure.class,()->SnapshotReviewState.fromReceipt("one",request("one","r"),r,revision("r")));
        }
    }
}
