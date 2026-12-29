package io.smark.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.JsonNodeFactory;
import com.fasterxml.jackson.databind.node.ObjectNode;
import io.smark.api.ApiFailure;
import java.util.*;

/** Human review flags belong to a specific stored job's original warning locations, not model confidence. */
public final class SnapshotReviewState {
    public static final String STORAGE_KEY = "_smarkReviewState";
    private static final JsonNodeFactory JSON = JsonNodeFactory.instance;
    private static final int MAX_ISSUES = WorkspaceService.TASKS.size()*10000;
    private static final Set<String> REASONS = Set.of("missingSentence","conflictingLabels",
            "unverifiedCandidate","unresolvedLayer","dependencyUnavailable");
    private SnapshotReviewState() {}

    private static ApiFailure invalid() {
        return new ApiFailure(400,"invalidReviewState","待核对位置与自动标注原始回执不一致，请重新打开候选核对。");
    }
    private static void check(boolean value) { if (!value) throw invalid(); }
    private static void keys(JsonNode node, String... fields) {
        check(node.isObject() && node.size()==fields.length);
        for(String field:fields) check(node.has(field));
    }
    private record Issue(int start,int end,String reason) {}

    private static Issue issue(JsonNode node,int length,boolean user) {
        if(user) keys(node,"start","end","reason","reviewed"); else keys(node,"start","end","reason");
        JsonNode a=node.path("start"), b=node.path("end"), reason=node.path("reason");
        check(a.isIntegralNumber() && a.canConvertToInt() && b.isIntegralNumber() && b.canConvertToInt());
        check(a.intValue()>=0 && a.intValue()<b.intValue() && b.intValue()<=length);
        String message=reason.asText();
        check(reason.isTextual() && REASONS.contains(message));
        ImportParser.validateUnicode(message);
        if(user) check(node.path("reviewed").isBoolean());
        return new Issue(a.intValue(),b.intValue(),message);
    }

    /**
     * Convert validated PR121 partialSpeechReview into the same source register.
     * Call only after validateAutomatic accepted the original immutable response.
     */
    static JsonNode legacyDraft(JsonNode validated) {
        JsonNode speech = validated.path("partialSpeechReview");
        check(speech.isObject() && speech.path("tasks").isObject());
        ObjectNode copy=validated.deepCopy();
        var draft=copy.putObject("editableDraft");
        draft.set("revisionId",speech.path("revisionId")); draft.set("textHash",speech.path("textHash"));
        var tasks=draft.putObject("tasks");
        for(var entry:speech.path("tasks").properties()) {
            String task=entry.getKey(); JsonNode data=entry.getValue();
            check(Set.of("intent","sentiment").contains(task));
            var issues=tasks.putObject(task).putArray("issues");
            var missing=data.path("missing");
            check(missing.isArray());
            if (!missing.isEmpty()) {
                for(var range:missing) {
                    ObjectNode i=issues.addObject(); i.set("start",range.path("start")); i.set("end",range.path("end"));
                    i.put("reason","missingSentence");
                }
            } else {
                // A layer may fail its whole-result contract despite no missing
                // individual sentence. Keep every candidate pending, not certified.
                for(var item:data.path("items")) {
                    var span=item.path("spans").path(0);
                    ObjectNode i=issues.addObject(); i.set("start",span.path("start")); i.set("end",span.path("end"));
                    i.put("reason","unverifiedCandidate");
                }
            }
            check(!issues.isEmpty());
        }
        return copy;
    }

    /** Validate the stored response's text binding and turn the source issues into an initially unchecked state.
     * The job record itself must already be looked up with the exact document + revision predicates. */
    static ObjectNode fromReceipt(String id,JsonNode request,JsonNode response,JsonNode revision) {
        JsonNode draft=response.path("editableDraft");
        if(draft.isMissingNode() || draft.isNull()) return null; // old versions / strict successful jobs
        keys(draft,"revisionId","textHash","tasks"); check(draft.path("tasks").isObject());
        String text=revision.path("textBody").asText(), rev=revision.path("id").asText(), hash=revision.path("textHash").asText();
        int length=text.codePointCount(0,text.length());
        check(!rev.isEmpty() && hash.matches("[a-f0-9]{64}") && hash.equals(WorkspaceService.fingerprint(text)));
        check(rev.equals(request.path("revisionId").asText()) && text.equals(request.path("text").asText())
              && rev.equals(response.path("revisionId").asText()) && hash.equals(response.path("textHash").asText())
              && response.path("textLength").isIntegralNumber() && response.path("textLength").intValue()==length
              && "unicodeCodePoint".equals(response.path("offsetUnit").asText())
              && request.path("requestId").isTextual() && request.path("requestId").equals(response.path("requestId"))
              && rev.equals(draft.path("revisionId").asText()) && hash.equals(draft.path("textHash").asText()));
        ObjectNode out=JSON.objectNode().put("revisionId",rev).put("textHash",hash).put("sourceJobId",id);
        ObjectNode tasks=out.putObject("tasks");
        Set<String> effective=new HashSet<>();
        check(response.path("effectiveTasks").isArray());
        response.path("effectiveTasks").forEach(x -> { check(x.isTextual() && WorkspaceService.TASKS.contains(x.asText())); effective.add(x.asText()); });
        Set<String> requested=new HashSet<>();
        check(request.path("tasks").isArray());
        request.path("tasks").forEach(x -> { check(x.isTextual() && WorkspaceService.TASKS.contains(x.asText())); requested.add(x.asText()); });
        if(requested.contains("pos")) requested.add("segmentation");
        check(requested.equals(effective));
        int total=0;
        for(var entry:draft.path("tasks").properties()) {
            String task=entry.getKey();
            JsonNode source=entry.getValue();
            check(WorkspaceService.TASKS.contains(task) && effective.contains(task)
                && "failed".equals(response.path("layers").path(task).path("status").asText())
                && source.path("issues").isArray() && source.path("issues").size()<=length);
            ArrayNode rows=JSON.arrayNode();
            Set<Issue> distinct=new HashSet<>();
            for(JsonNode row:source.path("issues")) {
                Issue key=issue(row,length,false);
                check(distinct.add(key) && ++total<=MAX_ISSUES);
                rows.add(row.deepCopy());
                ((ObjectNode)rows.get(rows.size()-1)).put("reviewed",false);
            }
            if(!rows.isEmpty()) tasks.putObject(task).set("issues",rows);
        }
        return total==0?null:out;
    }

    /** Client may mark checks complete or reopen them, but cannot invent, alter or silently drop issues. */
    static ObjectNode validate(JsonNode submitted,ObjectNode trusted,int length) {
        check(trusted!=null);
        keys(submitted,"revisionId","textHash","sourceJobId","tasks");
        for(String field:List.of("revisionId","textHash","sourceJobId"))
            check(submitted.path(field).equals(trusted.path(field)));
        JsonNode tasks=submitted.path("tasks"), expected=trusted.path("tasks");
        check(tasks.isObject() && tasks.size()==expected.size());
        ObjectNode canonical=trusted.deepCopy();
        int total=0;
        for(var entry:expected.properties()) {
            String task=entry.getKey();
            JsonNode supplied=tasks.path(task);
            keys(supplied,"issues");
            JsonNode original=entry.getValue().path("issues"), received=supplied.path("issues");
            check(received.isArray() && received.size()==original.size());
            Map<Issue,Boolean> decisions=new HashMap<>();
            for(JsonNode row:received) {
                Issue key=issue(row,length,true);
                check(++total<=MAX_ISSUES && decisions.putIfAbsent(key,row.path("reviewed").booleanValue())==null);
            }
            for(JsonNode raw:canonical.path("tasks").path(task).path("issues")) {
                Issue key=issue(raw,length,true);
                Boolean reviewed=decisions.get(key); check(reviewed!=null);
                ((ObjectNode)raw).put("reviewed",reviewed);
            }
        }
        return canonical;
    }

    public static JsonNode metadata(JsonNode layers) { return layers.path(STORAGE_KEY); }
    public static long pending(JsonNode review,String task) {
        long count=0;
        for(JsonNode item:review.path("tasks").path(task).path("issues"))
            if(!item.path("reviewed").asBoolean(false)) count++;
        return count;
    }
    public static boolean unresolved(JsonNode layers,String task) { return pending(metadata(layers),task)>0; }
    static boolean coveredByReplacement(JsonNode review,JsonNode validatedLayers) {
        if (!hasIssues(review)) return false;
        for (var task:review.path("tasks").properties())
            if (!"success".equals(validatedLayers.path(task.getKey()).path("status").asText())) return false;
        return true;
    }
    public static boolean hasIssues(JsonNode review) {
        if(!review.isObject()) return false;
        for(String task:WorkspaceService.TASKS) if(!review.path("tasks").path(task).path("issues").isEmpty()) return true;
        return false;
    }
}
