package io.semanote.service;

import com.fasterxml.jackson.databind.JsonNode;
import io.semanote.api.ApiFailure;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.function.Function;

/** Recover only immutable, finalized evidence, never a running checkpoint or another chain. */
final class RetryBaseline {
    private RetryBaseline() {}
    private static final int MAX_LINKS = 32;

    /** Origin comes only from the stored request that produced this exact receipt. */
    record Evidence(JsonNode response, String mode) {}

    private static Evidence fromReceipt(JsonNode response, JsonNode request) {
        if (request == null || !request.isObject()) throw invalid();
        JsonNode storedMode = request.path("mode");
        // Jobs created before the selector always used the hybrid route.
        String mode = storedMode.isMissingNode() ? "hybrid" : storedMode.textValue();
        if (mode == null || !List.of("local","hybrid","model").contains(mode)) throw invalid();
        JsonNode reported = response.path("execution").path("mode");
        if (!reported.isMissingNode() && !mode.equals(reported.textValue())) throw invalid();
        return new Evidence(response, mode);
    }

    static Evidence resolve(String initialId, Map<String,Object> initial, Function<String,Map<String,Object>> read) {
        JsonNode immediate = (JsonNode) initial.get("response");
        if (immediate != null && !immediate.isNull()) return fromReceipt(immediate, (JsonNode) initial.get("request"));
        if (initial.get("previousJobId") == null) return null;
        JsonNode request = (JsonNode) initial.get("request");
        if (request == null || !request.path("text").isTextual() || !request.path("requestId").isTextual()
                || !request.path("revisionId").isTextual() || !request.path("tasks").isArray()
                || !request.path("revisionId").asText().equals(initial.get("revisionId"))) throw invalid();
        var seen = new HashSet<String>(); seen.add(initialId);
        Map<String,Object> current = initial;
        for (int i=0; i<MAX_LINKS; i++) {
            if (!List.of("failed","interrupted").contains(current.get("state"))) throw invalid();
            if (!(current.get("previousJobId") instanceof String id) || !seen.add(id)) throw invalid();
            var ancestor = read.apply(id);
            if (ancestor == null || !id.equals(ancestor.get("id")) ||
                    !initial.get("documentId").equals(ancestor.get("documentId")) ||
                    !initial.get("revisionId").equals(ancestor.get("revisionId"))) throw invalid();
            JsonNode origin = (JsonNode) ancestor.get("request");
            if (origin == null) throw invalid();
            for (String key : List.of("requestId","revisionId","text","tasks"))
                if (!request.path(key).equals(origin.path(key))) throw invalid();
            if (ancestor.get("previousJobId")==null && !id.equals(request.path("requestId").asText())) throw invalid();
            JsonNode evidence = (JsonNode) ancestor.get("response");
            if (evidence != null && !evidence.isNull()) {
                // The agent revalidates source hash, exact spans, dependencies and all identities
                // before dispatch. Do not treat a broken/partial database record as a new job.
                if (!List.of("partialFailure","failed").contains(ancestor.get("state")) ||
                    !evidence.path("status").asText().equals(ancestor.get("state")) ||
                    !request.path("requestId").equals(evidence.path("requestId")) ||
                    !request.path("revisionId").equals(evidence.path("revisionId"))) throw invalid();
                var wanted=new HashSet<String>(); request.path("tasks").forEach(t->wanted.add(t.asText()));
                if (wanted.contains("pos")) wanted.add("segmentation");
                boolean failed=false;
                for (String task:wanted) {
                    JsonNode layer=evidence.path("layers").path(task);
                    String status=layer.path("status").asText();
                    if (!task.equals(layer.path("taskType").asText()) ||
                        !("success".equals(status) && layer.path("result").isObject() ||
                          "failed".equals(status) && layer.path("result").isNull() && layer.path("error").path("code").isTextual())) throw invalid();
                    failed |= "failed".equals(status);
                }
                if (!failed) throw invalid();
                return fromReceipt(evidence, origin);
            }
            if (!List.of("failed","interrupted").contains(ancestor.get("state"))) throw invalid();
            if (ancestor.get("previousJobId")==null) return null; // genuine receiptless chain to its origin
            current=ancestor;
        }
        throw invalid();
    }

    private static ApiFailure invalid() {
        return new ApiFailure(409,"invalidRetryLineage","不能确认原任务的重试记录，未重新提交。请核对任务历史。");
    }
}
