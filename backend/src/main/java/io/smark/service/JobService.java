package io.smark.service;

import com.fasterxml.jackson.databind.JsonNode;
import io.smark.agent.AgentBridge;
import io.smark.api.ApiFailure;
import io.smark.data.WorkspaceRepository;
import jakarta.annotation.PostConstruct;
import jakarta.annotation.PreDestroy;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.ConcurrentHashMap;
import com.fasterxml.jackson.databind.node.ObjectNode;
import org.springframework.stereotype.Service;

/** Durable per-text jobs; optional bounded repair never restarts after interruption. */
@Service
@org.springframework.boot.sql.init.dependency.DependsOnDatabaseInitialization
public class JobService {
    @org.springframework.beans.factory.annotation.Autowired private CollaborationService collaboration;
    @org.springframework.beans.factory.annotation.Autowired(required = false) private org.springframework.transaction.support.TransactionTemplate transaction;
    private final WorkspaceRepository repository;
    private final WorkspaceService workspace;
    private final AgentBridge bridge;
    private final ModelSettingsService modelSettings;
    private final Map<Attempt, JsonNode> progress = new ConcurrentHashMap<>();
    private final java.util.concurrent.atomic.AtomicInteger scheduled = new java.util.concurrent.atomic.AtomicInteger();
    private final ThreadPoolExecutor executor = new ThreadPoolExecutor(1, 1, 0, TimeUnit.SECONDS, new ArrayBlockingQueue<>(500));
    @org.springframework.beans.factory.annotation.Value("${smark.job-workers:1}") private int workers = 1;

    public JobService(WorkspaceRepository repository, WorkspaceService workspace, AgentBridge bridge, ModelSettingsService modelSettings) {
        this.repository = repository; this.workspace = workspace; this.bridge = bridge; this.modelSettings=modelSettings;
    }

    @org.springframework.beans.factory.annotation.Value("${smark.release-gate:}") private String releaseGatePath = "";

    @PostConstruct
    public void recoverInterrupted() {
        if (workers < 1 || workers > 4) throw new IllegalArgumentException("Job workers must be between 1 and 4");
        executor.setMaximumPoolSize(workers);
        executor.setCorePoolSize(workers);
        repository.jdbc().update("UPDATE annotationJob SET state='interrupted',errorMessage=?,updatedAt=? WHERE state IN ('queued','running')", "服务曾中断，未形成完整回执；显式重试可能重新调用全部层，请先核对供应商记录。", WorkspaceService.now());
    }

    @PreDestroy
    public void stop() { executor.shutdownNow(); }

    public boolean busy() { return scheduled.get() > 0; }

    // Same monitor as start/retry: a drained observation cannot race a request that
    // passed the gate but has not registered the accepted job in scheduled yet.
    public synchronized String annotationAdmission() {
        return ReleaseAdmission.state(releaseGatePath, busy());
    }

    public List<Map<String, Object>> list(String ids) {
        // Poll a bounded set of active jobs without reading historical request bodies.
        String[] keys = ids.isEmpty() ? new String[0] : ids.split(",", -1);
        if (keys.length > 50 || java.util.Arrays.stream(keys).anyMatch(key -> !key.matches("[A-Za-z0-9_-]{1,36}")))
            throw new ApiFailure(400, "ids", "任务编号格式有误。");
        String predicate = keys.length == 0 ? "" : " AND j.id IN (" +
            String.join(",", java.util.Collections.nCopies(keys.length, "?")) + ")";
        var rows = repository.jdbc().queryForList("SELECT j.id,j.requestJson->>'$.batchId' AS batchId,j.documentId,j.revisionId,j.previousJobId,j.provider,j.state,j.errorMessage,j.createdAt,j.updatedAt,d.title FROM annotationJob j JOIN textDocument d ON d.id=j.documentId WHERE " + (collaboration == null ? "1=1" : collaboration.scope("d")) + predicate + " ORDER BY j.createdAt DESC,j.id", (Object[]) keys);
        for (var row : rows) {
            var checkpoint = runningProgress(row);
            if (checkpoint != null && checkpoint.has("totalChunks"))
                row.put("progress", Map.of("totalChunks", checkpoint.path("totalChunks").asInt(),
                        "completedChunks", checkpoint.path("completedChunks").asInt()));
        }
        return rows;
    }

    public Map<String, Object> job(String jobId) {
        Map<String, Object> job = repository.one("SELECT * FROM annotationJob WHERE id=?", jobId);
        if (collaboration != null) collaboration.requireRead(job.get("documentId").toString());
        job.put("request", repository.parse(job.remove("requestJson")));
        job.put("response", repository.parse(job.remove("responseJson")));
        job.put("progress", runningProgress(job));
        return job;
    }

    private JsonNode runningProgress(Map<String, Object> row) {
        if (!"running".equals(row.get("state"))) return null;
        // Both the job-detail and list queries already return all four immutable columns.
        return progress.get(new Attempt((String) row.get("id"), (String) row.get("documentId"),
                (String) row.get("revisionId"), (String) row.get("createdAt")));
    }

    public synchronized Map<String, Object> start(JsonNode body) {
        String mode = annotationMode(body);
        String documentId = WorkspaceService.requiredText(body, "documentId"), revisionId = WorkspaceService.requiredText(body, "revisionId");
        if (collaboration != null) collaboration.requireWrite(documentId);
        String jobId = WorkspaceService.requiredText(body, "requestId");
        if (!jobId.matches("[A-Za-z0-9_-]{1,100}")) throw new ApiFailure(400, "invalidRequestId", "请求身份格式不正确。");
        // Storage uses UUID-sized IDs; browser request IDs are UUIDs.
        if (jobId.length() > 36) throw new ApiFailure(400, "invalidRequestId", "请求身份不能超过 36 个字符。");
        String provider = "local".equals(mode) ? "local" : body.path("provider").asText("deepseek");
        if (!provider.matches("[a-z][a-z0-9_]{0,39}")) throw new ApiFailure(400, "invalidProvider", "供应商名称不正确。");
        JsonNode tasks = body.path("tasks");
        if (!tasks.isArray() || tasks.isEmpty() || tasks.size() > WorkspaceService.TASKS.size()) throw new ApiFailure(400, "invalidTasks", "请选择至少一项标注任务。");
        java.util.Set<String> seen = new java.util.HashSet<>();
        for (JsonNode task : tasks) if (!task.isTextual() || !WorkspaceService.TASKS.contains(task.asText()) || !seen.add(task.asText())) throw new ApiFailure(400, "invalidTasks", "任务类型不正确或重复。");
        if (usesRemote(mode, tasks)) requireConsent(body);
        JsonNode repairOption = body.path("autoRepair");
        if (!repairOption.isMissingNode() && !repairOption.isBoolean()) throw new ApiFailure(400, "invalidAutoRepair", "自动补跑选项必须为布尔值。");
        boolean autoRepair = usesRemote(mode, tasks) && repairOption.asBoolean(false);
        List<Map<String, Object>> existing = repository.jdbc().queryForList("SELECT id,documentId,revisionId,previousJobId,provider,requestJson FROM annotationJob WHERE id=?", jobId);
        if (!existing.isEmpty()) {
            Map<String, Object> old = existing.getFirst();
            JsonNode oldRequest = repository.parse(old.get("requestJson"));
            if (old.get("previousJobId") != null || !documentId.equals(old.get("documentId")) || !revisionId.equals(old.get("revisionId")) || !provider.equals(old.get("provider")) || !tasks.equals(oldRequest.path("tasks")) || !mode.equals(annotationMode(oldRequest)) || autoRepair != oldRequest.path("autoRepair").asBoolean(false)) throw new ApiFailure(409, "requestIdConflict", "同一请求身份不能用于不同输入。");
            return job(jobId);
        }
        Map<String, Object> document = workspace.document(documentId);
        if (!revisionId.equals(document.get("currentRevisionId")) || Boolean.TRUE.equals(document.get("archived"))) throw new ApiFailure(409, "staleRevision", "请选择未归档文本的当前修订。");
        JsonNode revision = repository.parse(repository.json(document.get("revision")));
        String batchId = jobId;
        if (body.has("batchId")) {
            if (!body.path("batchId").isTextual() || !body.path("batchId").asText().matches("(?i)[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}"))
                throw new ApiFailure(400,"batchId","请重新选择文本。");
            batchId = body.path("batchId").asText();
        }
        Map<String, Object> request = Map.of("batchId",batchId,"requestId", jobId, "revisionId", revisionId, "text", revision.path("textBody").asText(), "tasks", tasks, "autoRepair", autoRepair, "mode", mode);
        return enqueue(jobId, documentId, revisionId, provider, request, null, null);
    }

    private record RetryContext(Map<String,Object> previous, JsonNode prior, RetryBaseline.Evidence baseline) {
        JsonNode response() { return baseline == null ? null : baseline.response(); }
    }

    private RetryContext retryContext(String previousId) {
        Map<String, Object> previous = job(previousId);
        JsonNode prior = (JsonNode) previous.get("request");
        if (collaboration != null) collaboration.requireWrite(previous.get("documentId").toString());
        if (!List.of("failed", "partialFailure", "interrupted").contains(previous.get("state"))) throw new ApiFailure(409, "notRetryable", "该任务无需重试，或仍在处理中。");
        Map<String, Object> document = workspace.document(previous.get("documentId").toString());
        if (!previous.get("revisionId").equals(document.get("currentRevisionId")) || Boolean.TRUE.equals(document.get("archived"))) throw new ApiFailure(409, "staleRevision", "旧修订任务保留历史，请为当前文本发起新标注。");
        // Restrict every historical read to this exact document AND revision.
        var baseline = RetryBaseline.resolve(previousId,previous,id -> {
            var rows = repository.jdbc().queryForList(
                "SELECT id,documentId,revisionId,previousJobId,state,requestJson,responseJson FROM annotationJob WHERE id=? AND documentId=? AND revisionId=?",
                id,previous.get("documentId"),previous.get("revisionId"));
            if (rows.size()!=1) return null;
            var row = new LinkedHashMap<String,Object>(rows.getFirst());
            row.put("request",repository.parse(row.remove("requestJson")));
            row.put("response",repository.parse(row.remove("responseJson")));
            return row;
        });
        return new RetryContext(previous, prior, baseline);
    }

    /** Read the same immutable ancestor evidence used at enqueue; return layer IDs only. */
    public Map<String,Object> retryPlan(String previousId) {
        var context = retryContext(previousId);
        var pending = unfinishedTasks(context.prior().path("tasks"), context.response());
        var retained = effectiveTasks(context.prior().path("tasks"));
        retained.removeAll(pending);
        return Map.of("jobId", previousId, "documentId", context.previous().get("documentId"),
                "revisionId", context.previous().get("revisionId"),
                "hasReceipt", context.baseline() != null, "pending", pending, "retained", retained);
    }

    public synchronized Map<String, Object> retry(String previousId, JsonNode body) {
        var context = retryContext(previousId);
        var previous = context.previous();
        var baseline = context.baseline();
        JsonNode previousResponse = context.response();
        ObjectNode retryRequest = retryRequest(context.prior(), previousResponse, body);
        String mode = annotationMode(retryRequest);
        boolean remote = usesRemote(mode, retryRequest.path("tasks"), previousResponse);
        String provider = retryProvider(mode, remote, previous.get("provider").toString(), body);
        String retryId = WorkspaceService.requiredText(body, "requestId");
        if (!retryId.matches("[A-Za-z0-9_-]{1,36}")) throw new ApiFailure(400, "invalidRequestId", "重试请求身份格式不正确。");
        List<Map<String, Object>> existing = repository.jdbc().queryForList("SELECT previousJobId FROM annotationJob WHERE id=?", retryId);
        if (!existing.isEmpty()) {
            if (!previousId.equals(existing.getFirst().get("previousJobId"))) throw new ApiFailure(409, "requestIdConflict", "重试身份已经用于其他任务。");
            var accepted = job(retryId);
            requireSameRetry((JsonNode) accepted.get("request"), accepted.get("provider").toString(), retryRequest, provider);
            return accepted;
        }
        return enqueue(retryId, previous.get("documentId").toString(), previous.get("revisionId").toString(), provider, retryRequest, previousId, baseline);
    }

    // A retry needs its own explicit budget. Never copy an earlier approval.
    static ObjectNode retryRequest(JsonNode prior, JsonNode previousResponse, JsonNode body) {
        // The linked request keeps its input and original agent requestId so that
        // previousResponse validates. Only the route and this attempt's budget change.
        String mode = annotationMode(body.has("mode") ? body : prior);
        boolean remote = usesRemote(mode, prior.path("tasks"), previousResponse);
        if (remote) requireConsent(body);
        if (body.has("autoRepair") && !body.path("autoRepair").isBoolean())
            throw new ApiFailure(400, "invalidAutoRepair", "自动补跑选项必须为布尔值。");
        ObjectNode copy = prior.deepCopy();
        return copy.put("mode", mode).put("autoRepair", remote && body.path("autoRepair").asBoolean(false));
    }


    static String retryProvider(String mode, boolean remote, String priorProvider, JsonNode body) {
        if ("local".equals(mode)) return "local";
        JsonNode value = body.path("provider");
        String provider = value.isMissingNode() ? (remote ? priorProvider : "local") : value.textValue();
        if (provider == null || !provider.matches("[a-z][a-z0-9_]{0,39}") || (remote && "local".equals(provider)))
            throw new ApiFailure(400, "invalidProvider", "请选择本次补跑使用的模型供应商。");
        // A paragraph-only retry needs no remote configuration. When remote is true,
        // enqueue checks the selected provider's configured credentials before queuing.
        return provider;
    }

    static void requireSameRetry(JsonNode accepted, String acceptedProvider, JsonNode candidate, String provider) {
        if (!annotationMode(accepted).equals(annotationMode(candidate)) || !acceptedProvider.equals(provider)
                || accepted.path("autoRepair").asBoolean(false) != candidate.path("autoRepair").asBoolean(false))
            throw new ApiFailure(409, "requestIdConflict", "同一重试身份不能更改标注方式、供应商或补跑选项。");
    }

    static String annotationMode(JsonNode body) {
        JsonNode value = body.path("mode");
        if (value.isMissingNode()) return "hybrid";
        if (!value.isTextual() || !List.of("local","hybrid","model").contains(value.asText()))
            throw new ApiFailure(400, "invalidAnnotationMode", "标注方式不正确。");
        return value.asText();
    }

    static boolean usesRemote(String mode, JsonNode tasks) {
        return usesRemote(mode, tasks, null);
    }

    static boolean usesRemote(String mode, JsonNode tasks, JsonNode previousResponse) {
        return !"local".equals(mode) && unfinishedTasks(tasks, previousResponse).stream().anyMatch(task -> !"paragraphs".equals(task));
    }

    private static java.util.Set<String> effectiveTasks(JsonNode tasks) {
        var requested = new java.util.LinkedHashSet<String>();
        tasks.forEach(task -> requested.add(task.asText()));
        if (requested.contains("pos")) requested.add("segmentation");
        return requested;
    }

    private static java.util.Set<String> unfinishedTasks(JsonNode tasks, JsonNode previousResponse) {
        var requested = effectiveTasks(tasks);
        if (previousResponse != null)
            requested.removeIf(task -> "success".equals(previousResponse.path("layers").path(task).path("status").asText()));
        return requested;
    }

    @org.springframework.beans.factory.annotation.Autowired private io.smark.data.ConversationStore conversations;
    public io.smark.data.ConversationStore.ThreadView conversation(String id,String userId) {
        return conversations.read(id,collaboration.checkAccount(userId));
    }
    public void clearConversation(String id,String userId,String version) {
        conversations.clear(id,collaboration.checkAccount(userId),version);
    }
    public void removeThread(String id,String userId,String version,String thread) {
        conversations.removeThread(id,collaboration.checkAccount(userId),version,thread);
    }
    private final ConcurrentHashMap<String, ChatTurn> activeChats = new ConcurrentHashMap<>();

    // Cancellation and permission to commit are mutually exclusive, including before bridge startup.
    static final class ChatTurn {
        private final String id;
        private Runnable abort;
        private boolean stopped, committing;
        ChatTurn(String id) { this.id = id; }
        synchronized void register(Runnable callback) {
            if (stopped) callback.run();
            else abort = callback;
        }
        synchronized boolean stop(String requestId) {
            if (id.isEmpty() || !id.equals(requestId) || committing) return false;
            if (!stopped && abort != null) abort.run();
            stopped = true;
            return true;
        }
        synchronized void beginCommit() {
            if (stopped) throw new ApiFailure(409,"chatStopped","已停止生成");
            committing = true;
        }
    }
    public boolean stopChat(String id, JsonNode body) {
        String user = collaboration.checkAccount(body.path("userId").asText());
        ChatTurn turn = activeChats.get(user + "/" + id);
        return turn != null && turn.stop(body.path("requestId").asText());
    }
    private final java.util.concurrent.Semaphore assistantSlots = new java.util.concurrent.Semaphore(2);

    /** One explicitly approved turn. Neither dialogue nor proposed edits enter job history. */
    public JsonNode assist(String id, JsonNode body) {
        return assist(id,body,event -> {});
    }

    public JsonNode assist(String id, JsonNode body, java.util.function.Consumer<JsonNode> progressSink) {
        String thread=body.path("thread").asText("main");
        if (!thread.matches("[a-zA-Z0-9_-]{1,64}"))
            throw new ApiFailure(400,"invalidThread","会话编号无效。");
        boolean local = body.path("localOnly").asBoolean(false);
        if (!local) requireConsent(body);
        String message = WorkspaceService.requiredText(body, "message");
        JsonNode layers = body.path("layers");
        if (message.length() > 4000 || !layers.isObject() || !body.path("version").isTextual()
                || repository.json(body).length() > 300000)
            throw new ApiFailure(400, "assistantLimit", "对话或标注过长，请缩短后再试。");
        var document = workspace.document(id);
        if (!body.path("revisionId").asText().equals(document.get("currentRevisionId"))
                || WorkspaceService.expectedVersion(body) != ((Number)document.get("rowVersion")).longValue()
                || Boolean.TRUE.equals(document.get("archived")))
            throw new ApiFailure(409, "staleRevision", "文本已变化，请重新打开后再试。");
        var config = local ? com.fasterxml.jackson.databind.node.JsonNodeFactory.instance.objectNode() : modelSettings.executionConfig(WorkspaceService.requiredText(body, "provider"));
        if (!local) for (String key : java.util.List.of("model", "baseUrl"))
            if (!config.path(key).equals(body.path(key)))
                throw new ApiFailure(409, "providerChanged", "模型配置已变化，请刷新后重新确认。");
        String user=collaboration.checkAccount(body.path("userId").asText()), revision=body.path("revisionId").asText();
        String endpoint=local ? "local" : body.path("provider").asText()+"|"+config.path("baseUrl").asText();
        String key=user+"/"+id;
        var turn = new ChatTurn(body.path("requestId").asText());
        if (activeChats.putIfAbsent(key, turn) != null) throw new ApiFailure(409,"chatConflict","这篇文本正在回复中，请稍后重新加载。");
        try {
            var previous=conversations.read(id,user);
            previous.check(body.path("version").asText());
            var history=previous.context(endpoint,revision,thread);
            if (!assistantSlots.tryAcquire()) throw new ApiFailure(503, "busy", "助手正在处理其他请求，请稍后再试。");
            JsonNode result;
            try {
                result = bridge.invoke(Map.of("action","assist","thinking",body.path("thinking").asBoolean(false), "remoteConsent",!local, "providerConfig",config,
                "request",Map.of("mode","model"), "revisionId",document.get("currentRevisionId"),
                "text",repository.parse(repository.json(document.get("revision"))).path("textBody"),
                "layers",layers, "message",message, "history",history), !local, progressSink, turn::register);
            } catch (RuntimeException failure) {
                turn.beginCommit(); // Report a deliberate stop distinctly from a provider failure.
                throw failure;
            } finally { assistantSlots.release(); }
            turn.beginCommit();
            String version=conversations.append(id,user,previous,body,result,endpoint);
            return ((ObjectNode)result).put("version",version);
        } finally { activeChats.remove(key); }
    }

    private static void requireConsent(JsonNode body) {
        if (!body.path("remoteConsent").isBoolean() || !body.path("remoteConsent").asBoolean()) throw new ApiFailure(400, "remoteConsentRequired", "自动标注会发送文本到所选模型；请先确认有权发送。");
    }

    private synchronized Map<String, Object> enqueue(String id, String documentId, String revisionId, String provider, Object request, String previousId, RetryBaseline.Evidence baseline) {
        // Existing request IDs have already returned their original receipt in start/retry.
        // Never insert a job, reserve model quota, or collect vendor settings on rejection.
        String admission = annotationAdmission();
        if ("draining".equals(admission) || "drained".equals(admission))
            throw new ApiFailure(503, "releaseDraining", "服务正在切换版本，本次请求尚未受理。");
        if (!"open".equals(admission))
            throw new ApiFailure(503, "releaseGuardUnavailable", "暂时无法确认发布状态，本次请求尚未受理。");
        JsonNode previousResponse = baseline == null ? null : baseline.response();
        if (executor.getQueue().remainingCapacity() == 0) throw new ApiFailure(503, "queueFull", "队列已满，请等待当前任务完成。");
        JsonNode requestNode = repository.parse(repository.json(request));
        JsonNode tasks = requestNode.path("tasks");
        boolean remote = usesRemote(annotationMode(requestNode), tasks, previousResponse);
        JsonNode providerConfig = remote ? modelSettings.executionConfig(provider) : repository.parse(repository.json(Map.of("id", provider)));
        String timestamp = WorkspaceService.now();
        String actor = collaboration == null ? null : collaboration.annotationActor();
        Runnable insertRow = () -> repository.jdbc().update("INSERT INTO annotationJob(id,documentId,revisionId,previousJobId,provider,state,requestJson,createdAt,updatedAt) VALUES (?,?,?,?,?,'queued',?,?,?)", id, documentId, revisionId, previousId, provider, repository.json(request), timestamp, timestamp);
        if (transaction != null) {
            transaction.executeWithoutResult(status -> {
                List<Map<String, Object>> locked = repository.jdbc().queryForList(
                        "SELECT currentRevisionId,archived FROM textDocument WHERE id=? FOR SHARE", documentId);
                if (locked.isEmpty() || !revisionId.equals(locked.getFirst().get("currentRevisionId")) || Boolean.TRUE.equals(locked.getFirst().get("archived")))
                    throw new ApiFailure(409, "staleRevision", "请选择未归档文本的当前修订。");
                insertRow.run();
                if (actor != null) repository.jdbc().update("INSERT INTO annotationJobAuthor(jobId,userId) VALUES (?,?)",id,actor);
            });
        } else {
            insertRow.run();
        }
        Map<String, Object> envelope = new LinkedHashMap<>();
        envelope.put("action", "annotate"); envelope.put("remoteConsent", remote); envelope.put("streamProgress", true); envelope.put("request", request); envelope.put("provider", provider);
        envelope.put("providerConfig", providerConfig);
        if (remote && requestNode.path("autoRepair").asBoolean(false))
            envelope.put(previousId == null ? "autoRepair" : "retryAutoRepair", true);
        if (baseline != null) {
            envelope.put("previousResponse", baseline.response());
            envelope.put("previousMode", baseline.mode());
        }
        var attempt = new Attempt(id, documentId, revisionId, timestamp);
        scheduled.incrementAndGet();
        try {
            executor.execute(() -> {
                try { execute(attempt, envelope, actor); }
                finally { scheduled.decrementAndGet(); }
            });
        } catch (java.util.concurrent.RejectedExecutionException rejected) {
            scheduled.decrementAndGet();
            repository.jdbc().update("DELETE FROM annotationJob WHERE id=? AND documentId=? AND revisionId=? AND createdAt=? AND state='queued'", id, documentId, revisionId, timestamp);
            throw new ApiFailure(503, "queueUnavailable", "任务队列暂不可用，请稍后重试。");
        }
        return job(id);
    }

    // Retries insert a new row. A terminal row never re-enters the queue.
    // Include immutable provenance: a purged document no longer owns a reused request ID.
    private record Attempt(String id, String documentId, String revisionId, String createdAt) {
        int update(WorkspaceRepository repository, String expectedState, String assignments, Object... values) {
            // Only hard-coded assignments from the transitions below; all values are bound.
            var args = new java.util.ArrayList<Object>(java.util.Arrays.asList(values));
            args.addAll(List.of(id, documentId, revisionId, createdAt, expectedState));
            return repository.jdbc().update("UPDATE annotationJob SET " + assignments +
                    " WHERE id=? AND documentId=? AND revisionId=? AND createdAt=? AND state=?", args.toArray());
        }
    }

    private void execute(Attempt attempt, Map<String, Object> envelope, String actor) {
        // One atomic claim per stored attempt. Do not invoke any provider if another
        // worker or startup recovery already moved the row out of queued.
        if (attempt.update(repository, "queued", "state='running',updatedAt=?", WorkspaceService.now()) != 1) return;
        try {
            JsonNode response = bridge.invoke(envelope, true, event -> {
                ObjectNode checkpoint = (ObjectNode) repository.parse("{}");
                JsonNode previous = progress.get(attempt);
                ObjectNode layers = previous == null ? (ObjectNode) repository.parse("{}") : (ObjectNode) previous.path("layers").deepCopy();
                if (List.of("success", "failed").contains(event.path("status").asText())) layers.set(event.path("taskType").asText(), event.path("layer"));
                checkpoint.put("taskType", event.path("taskType").asText()); checkpoint.put("status", event.path("status").asText());
                checkpoint.set("layers", layers);
                // Layer events retain the last real chunk checkpoint; polling must not reset progress.
                for (String field : List.of("completedChunks", "totalChunks", "phase", "networkCalls", "localCacheHits")) {
                    if (event.has(field)) checkpoint.set(field, event.get(field));
                    else if (previous != null && previous.has(field)) checkpoint.set(field, previous.get(field));
                }
                progress.put(attempt, checkpoint);
            });
            String finalState = response.path("status").asText("failed");
            String json = repository.json(response);
            java.util.function.IntSupplier publish = () -> attempt.update(repository, "running",
                    "state=?,responseJson=?,updatedAt=?", finalState, json, WorkspaceService.now());
            boolean claimable = actor != null && ("success".equals(finalState) || "partialFailure".equals(finalState))
                    && WorkspaceService.hasNewAnnotationItems(response.path("layers"),
                            envelope.get("previousResponse") instanceof JsonNode previous ? previous.path("layers") : null);
            int updated = !claimable ? publish.getAsInt() : transaction.execute(status -> {
                // Provider work has finished outside the transaction. Lock in account/document/job
                // order; keep a late result as history but never give ownership of a newer revision.
                var claim = collaboration.lockActiveAnnotator(actor);
                var live = repository.jdbc().queryForList(
                    "SELECT id FROM textDocument WHERE id=? AND currentRevisionId=? AND archived=FALSE FOR UPDATE",
                    String.class, attempt.documentId(), attempt.revisionId());
                int published = publish.getAsInt();
                if (claim.active() && !live.isEmpty() && published == 1)
                    collaboration.claimLocked(attempt.documentId(), actor, claim.reviewerId());
                return published;
            });
            if (updated == 1 && ("success".equals(finalState) || "partialFailure".equals(finalState))) workspace.invalidateCaches();
        } catch (ApiFailure failure) {
            attempt.update(repository, "running", "state='failed',errorMessage=?,updatedAt=?", failure.getMessage(), WorkspaceService.now());
        } catch (Exception exception) {
            attempt.update(repository, "running", "state='failed',errorMessage=?,updatedAt=?", "调用未完成，未自动重发。", WorkspaceService.now());
        } finally { progress.remove(attempt); }
    }
}
