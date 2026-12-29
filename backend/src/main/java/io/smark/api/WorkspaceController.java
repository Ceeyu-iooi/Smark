package io.smark.api;

import com.fasterxml.jackson.databind.JsonNode;
import io.smark.service.JobService;
import io.smark.service.ImportParser;
import io.smark.service.WorkspaceService;
import io.smark.service.GitService;
import io.smark.service.ModelSettingsService;
import io.smark.service.ModelLogService;
import java.io.IOException;
import java.util.List;
import java.util.Map;
import org.springframework.http.CacheControl;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.multipart.MultipartFile;

/** Versioned HTTP boundary. Model calls remain in the durable job service. */
@RestController
@RequestMapping("/api/v1")
public class WorkspaceController {
    private static final com.fasterxml.jackson.databind.ObjectWriter exportWriter =
            new com.fasterxml.jackson.databind.ObjectMapper().writerWithDefaultPrettyPrinter();
    @org.springframework.beans.factory.annotation.Autowired private io.smark.service.CollaborationService collaboration;
    private final WorkspaceService workspace;
    private final JobService jobs;
    private final GitService git;
    private final ModelSettingsService modelSettings;
    private final ModelLogService modelLogs;
    public WorkspaceController(WorkspaceService workspace, JobService jobs, GitService git, ModelSettingsService modelSettings, ModelLogService modelLogs) { this.workspace = workspace; this.jobs = jobs; this.git = git; this.modelSettings=modelSettings; this.modelLogs=modelLogs; }

    private final java.util.concurrent.atomic.AtomicBoolean importing = new java.util.concurrent.atomic.AtomicBoolean();
    private final java.util.concurrent.ConcurrentMap<String, Map<String, Integer>> imports = new java.util.concurrent.ConcurrentHashMap<>();
    @GetMapping("/health") public Map<String, Object> health() { workspace.checkDatabase(); return Map.of("status", "ready", "contractVersion", "1.0.0", "runtime", "spring", "annotationAdmission", jobs.annotationAdmission()); }
    /** One authenticated read for the initial dashboard. Does not include model settings or full texts. */
    @GetMapping("/workspace")
    public Map<String, Object> dashboard() {
        return Map.of("documents", workspace.recentDocuments(), "jobs", jobs.list(""),
                "statistics", workspace.statistics(), "meta", meta());
    }

    @GetMapping("/meta") public Map<String, Object> meta() {
        return Map.of("tasks", WorkspaceService.TASKS,
                "entityLabels", List.of("PERSON", "LOCATION", "ORGANIZATION", "TIME", "MONEY",
                        "ROLE", "NATIONALITY", "QUANTITY", "RATIO", "MEASURE", "PRODUCT", "TECHNOLOGY", "WORK", "DOCUMENT", "NAMED_EVENT", "REGULATION", "IDENTIFIER", "CONTACT", "NETWORK"),
                "posLabels", List.of("ADJ", "ADP", "ADV", "AUX", "CCONJ", "DET", "INTJ", "NOUN", "NUM", "PART", "PRON", "PROPN", "PUNCT", "SCONJ", "SYM", "VERB", "X"),
                "maxTextLength", 10000, "maxBatchSize", 500, "maxFileBytes", ImportParser.MAX_FILE_BYTES,
                "maxCsvBytes", ImportParser.MAX_CSV_BYTES, "maxCsvTexts", ImportParser.MAX_CSV_TEXTS,
                "offsetUnit", "unicodeCodePoint");
    }
    /**
     * Document list with two compatible shapes.
     *
     * <ul>
     *   <li><b>No parameter at all</b> → the historical JSON array of every visible document with
     *       full text ({@code searchText}). This keeps the shipped Vue page and
     *       {@code tools/verify-web.mjs} working unchanged.</li>
     *   <li><b>Any parameter present</b> ({@code page/size/query/archived/source/fields}) → a page
     *       envelope {@code {rows,total,page,size,pageCount,hasMore}} whose rows carry
     *       {@code textLength} and a 90-character {@code preview} but no full text; keyword
     *       filtering happens in SQL. {@code fields=full} opts back into the full-text array.</li>
     * </ul>
     *
     * All parameters are optional so that an old client cannot get a 400; the choice is made from
     * "was anything supplied" rather than from defaults. See docs/web-contract.md.
     */
    @GetMapping("/documents")
    public Object documents(@RequestParam(required = false) Integer page,
                            @RequestParam(required = false) Integer size,
                            @RequestParam(required = false) String query,
                            @RequestParam(required = false) String archived,
                            @RequestParam(required = false) String source,
                            @RequestParam(required = false) String fields,
                            @RequestParam(defaultValue = "false") boolean pending,
                            @RequestParam(defaultValue = "false") boolean annotated,
                            @RequestParam(defaultValue = "false") boolean selection,
                            @RequestParam(defaultValue = "all") String assignment) {
        if (pending && annotated) throw new ApiFailure(400, "invalidFilter", "不能同时筛选待标注与已标注文本。");
        if ("all".equals(assignment) && !annotated && !pending && !selection && !io.smark.service.DocumentQuery.isPaged(page, size, query, archived, source, fields)) return workspace.documents();
        return workspace.documents(io.smark.service.DocumentQuery.parse(page, size, query, archived, source, fields), pending, selection, annotated, assignment);
    }
    @GetMapping("/documents/pinned")
    public Object pinned(@RequestParam List<String> ids) {
        collaboration.current();
        return workspace.pinned(ids);
    }

    @PostMapping("/documents/archive-selection")
    public Object archiveSelection(@RequestBody JsonNode rows) {
        collaboration.current();
        return workspace.archiveSelection(rows);
    }

    @PostMapping("/documents") public ResponseEntity<?> create(@RequestBody JsonNode body) { collaboration.current(); return ResponseEntity.status(201).body(workspace.create(body)); }
    @GetMapping("/documents/{id}") public Object document(@PathVariable String id) { return workspace.document(id); }
    @PutMapping("/documents/{id}") public Object update(@PathVariable String id, @RequestBody JsonNode body) { collaboration.current(); return workspace.update(id, body); }
    @PostMapping("/documents/purge-selection")
    public Object purgeSelection(@RequestBody JsonNode rows) {
        collaboration.current();
        return workspace.purgeSelection(rows);
    }

    @PostMapping("/documents/{id}/purge")
    public Object purge(@PathVariable String id, @RequestBody JsonNode body) {
        collaboration.current();
        return workspace.purge(id, body);
    }
    @PostMapping("/documents/{id}/archive") public Object archive(@PathVariable String id, @RequestBody JsonNode body) { collaboration.current(); return workspace.archive(id, body); }
    @GetMapping("/documents/{id}/revisions") public Object history(@PathVariable String id) { collaboration.requireRead(id); return workspace.history(id); }
    @PostMapping("/imports")
    public Object importFile(@RequestParam("file") MultipartFile file, @RequestParam(required = false) Integer limit,
                             @RequestParam(defaultValue = "") String requestId,
                             @RequestParam(defaultValue = "true") boolean includeIds) throws IOException {
        collaboration.current();
        if (!requestId.isEmpty() && !requestId.matches("[A-Za-z0-9_-]{1,36}"))
            throw new ApiFailure(400, "invalidRequestId", "导入请求身份不正确。");
        if (!importing.compareAndSet(false, true))
            throw new ApiFailure(409, "importBusy", "另一份文件正在导入，请稍后重试。");
        try {
            return workspace.importFile(file.getOriginalFilename() == null ? "upload" : file.getOriginalFilename(),
                    file.getBytes(), limit, includeIds, (completed, total) -> {
                        if (!requestId.isEmpty()) imports.put(requestId, Map.of("completed", completed, "total", total));
                    });
        } finally {
            imports.remove(requestId);
            importing.set(false);
        }
    }

    @GetMapping("/imports/{requestId}")
    public Object importProgress(@PathVariable String requestId) {
        collaboration.current();
        var checkpoint = imports.get(requestId);
        return checkpoint == null ? com.fasterxml.jackson.databind.node.NullNode.getInstance() : checkpoint;
    }
    @PostMapping("/jobs") public ResponseEntity<?> start(@RequestBody JsonNode body) { return ResponseEntity.accepted().body(jobs.start(body)); }
    @GetMapping("/jobs") public Object jobs(@RequestParam(defaultValue="") String ids) { return jobs.list(ids); }
    @GetMapping("/jobs/{id}") public Object job(@PathVariable String id) { return jobs.job(id); }
    @GetMapping("/jobs/{id}/retry-plan")
    public ResponseEntity<?> retryPlan(@PathVariable String id) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(jobs.retryPlan(id));
    }
    @PostMapping("/jobs/{id}/retry") public ResponseEntity<?> retry(@PathVariable String id, @RequestBody JsonNode body) { return ResponseEntity.accepted().body(jobs.retry(id, body)); }
    @GetMapping("/documents/{id}/assistant")
    public ResponseEntity<?> conversation(@PathVariable String id,@RequestParam String userId) {
        collaboration.requireRead(id);
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(jobs.conversation(id,userId));
    }
    @PostMapping("/documents/{id}/assistant/stop")
    public Object stopChat(@PathVariable String id, @RequestBody JsonNode body) {
        collaboration.requireWrite(id);
        return Map.of("stopped",jobs.stopChat(id,body));
    }
    @PostMapping("/documents/{id}/assistant/clear")
    public Object clearConversation(@PathVariable String id, @RequestBody JsonNode body) {
        collaboration.requireWrite(id);
        if (body.has("thread")) jobs.removeThread(id,body.path("userId").asText(),body.path("version").asText(),body.path("thread").asText());
        else jobs.clearConversation(id,body.path("userId").asText(),body.path("version").asText());
        return Map.of("cleared",true);
    }
    @PostMapping("/documents/{id}/assistant")
    public JsonNode assist(@PathVariable String id, @RequestBody JsonNode body) {
        collaboration.requireWrite(id);
        return jobs.assist(id, body);
    }

    /** The bridge serializes deltas before returning. Only the final event confirms persistence. */
    @PostMapping("/documents/{id}/assistant/stream")
    public void streamChat(@PathVariable String id, @RequestBody JsonNode body,
                           jakarta.servlet.http.HttpServletResponse response) throws IOException {
        collaboration.requireWrite(id);
        response.setContentType("application/x-ndjson;charset=UTF-8");
        response.setHeader("Cache-Control","no-store, no-transform");
        response.setHeader("X-Accel-Buffering","no");
        Object frameLock = new Object();
        java.util.concurrent.atomic.AtomicBoolean finished = new java.util.concurrent.atomic.AtomicBoolean(false);
        try {
            var result=jobs.assist(id,body,event -> {
                synchronized (frameLock) {
                    if (finished.get()) return;
                    try { writeFrame(response,event); }
                    catch (IOException closed) { throw new java.io.UncheckedIOException(closed); }
                }
            });
            synchronized (frameLock) {
                finished.set(true);
                writeFrame(response,com.fasterxml.jackson.databind.node.JsonNodeFactory.instance.objectNode()
                    .put("event","complete").set("result",result));
            }
        } catch (RuntimeException failure) {
            synchronized (frameLock) {
                finished.set(true);
                if (!response.isCommitted()) {
                    // Before the first frame Spring still owns the HTTP error response.
                    // Its JSON converter cannot encode a Map as application/x-ndjson.
                    response.setContentType("application/json;charset=UTF-8");
                    throw failure;
                }
                var error=com.fasterxml.jackson.databind.node.JsonNodeFactory.instance.objectNode().put("event","error");
                if (failure instanceof ApiFailure known) error.put("code",known.code).put("message",known.getMessage());
                else error.put("message","回复中断，请重新加载会话。");
                writeFrame(response,error);
            }
        }
    }

    private static void writeFrame(jakarta.servlet.http.HttpServletResponse response,JsonNode data) throws IOException {
        response.getOutputStream().write((data.toString()+"\n").getBytes(java.nio.charset.StandardCharsets.UTF_8));
        response.flushBuffer();
    }

    @PostMapping("/documents/{id}/snapshots") public Object saveSnapshot(@PathVariable String id, @RequestBody JsonNode body) {
        collaboration.requireWrite(id);
        if (body.has("userId")) collaboration.checkAccount(body.path("userId").asText());
        return workspace.saveSnapshot(id, body);
    }
    @GetMapping("/documents/{id}/snapshots/{snapshotId}") public Object snapshot(@PathVariable String id, @PathVariable String snapshotId) { return workspace.snapshot(id, snapshotId); }
    @GetMapping(value="/documents/{id}/exports/{snapshotId}")
    public ResponseEntity<?> export(@PathVariable String id, @PathVariable String snapshotId, @RequestParam(defaultValue="json") String format) throws com.fasterxml.jackson.core.JsonProcessingException {
        if (List.of("txt", "md").contains(format)) return ResponseEntity.ok().contentType(new MediaType("text", "plain", java.nio.charset.StandardCharsets.UTF_8)).header("Content-Disposition", "attachment; filename=smark-" + safeIdentity(snapshotId) + "." + format).body(workspace.exportText(id, snapshotId));
        if (!"json".equals(format)) throw new ApiFailure(400, "invalidExportFormat", "请选择 JSON、TXT 或 Markdown。");
        return ResponseEntity.ok().contentType(MediaType.APPLICATION_JSON).header("Content-Disposition", "attachment; filename=smark-" + safeIdentity(snapshotId) + ".json").body(exportWriter.writeValueAsBytes(workspace.export(id, snapshotId)));
    }
    private String safeIdentity(String value) { return value.replaceAll("[^A-Za-z0-9_-]", ""); }
    @GetMapping("/statistics") public Object statistics() { return workspace.statistics(); }
    /** Reference implementation of statistics for verification; not part of the public contract. */
    @GetMapping("/statistics/reference") public Object statisticsReference() { collaboration.current(); return workspace.statisticsFromJson(); }
    @GetMapping("/development/git") public Object gitHistory() { collaboration.current(); return git.history(); }
    @GetMapping("/development/git/{revision}") public Object gitChanges(@PathVariable String revision) { collaboration.current(); return git.changes(revision); }
    @GetMapping("/settings/model") public Object modelSettings() { collaboration.current(); return modelSettings.read(); }
    @GetMapping("/models") public Object availableModels() {
        JsonNode stored = modelSettings.read();
        var providers = new java.util.ArrayList<Map<String,Object>>();
        for (JsonNode entry : stored.path("providers")) providers.add(Map.of("id",entry.path("id").asText(),"name",entry.path("name").asText(),"model",entry.path("model").asText(),"baseUrl",entry.path("baseUrl").asText(),"hasApiKey",entry.path("hasApiKey").asBoolean()));
        return Map.of("provider",stored.path("provider").asText(),"providers",providers);
    }
    @PutMapping("/settings/model") public Object updateModelSettings(@RequestBody JsonNode body) { collaboration.current(); return modelSettings.save(body); }
    @GetMapping("/activity/hours") public Object activityHours() {
        collaboration.current(); return modelLogs.activityHours();
    }

    @GetMapping("/model-logs") public Object modelLogs(@RequestParam(defaultValue="") String dataset,@RequestParam(defaultValue="") String from,@RequestParam(defaultValue="") String until,@RequestParam(defaultValue="") String provider,@RequestParam(defaultValue="") String model,@RequestParam(defaultValue="") String state,@RequestParam(defaultValue="") String cache,@RequestParam(defaultValue="") String query,@RequestParam(defaultValue="1") int page,@RequestParam(defaultValue="30") int size,@RequestParam(defaultValue="time") String sort) { collaboration.current(); return modelLogs.list(provider,model,state,cache,query,page,size,sort,dataset,from,until); }
}
