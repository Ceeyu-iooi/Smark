package io.smark.service;

import com.fasterxml.jackson.databind.JsonNode;
import io.smark.agent.AgentBridge;
import io.smark.api.ApiFailure;
import io.smark.data.DocumentQueries;
import io.smark.data.SnapshotMetricsStore;
import io.smark.data.WorkspaceRepository;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

/** Immutable revisions/snapshots, optimistic publication, and snapshot-derived statistics. */
@Service
public class WorkspaceService {
    @org.springframework.beans.factory.annotation.Autowired private CollaborationService collaboration;
    public static final List<String> TASKS=List.of("segmentation","keywords","pos","ner","paragraphs","relations","events","sentiment","intent","semantic","errors");
    /** JDBC batch size for imports: small enough to bound driver memory, large enough to amortize round trips. */
    static final int IMPORT_BATCH_SIZE = 500;

    private final WorkspaceRepository repository;
    private final AgentBridge bridge;
    private final TransactionTemplate transaction;
    private final SnapshotMetricsStore metrics;
    @Autowired(required = false) private ShortTtlCache cache;

    public WorkspaceService(WorkspaceRepository repository, AgentBridge bridge, PlatformTransactionManager manager,
                            SnapshotMetricsStore metrics) {
        this.repository = repository; this.bridge = bridge; this.transaction = new TransactionTemplate(manager);
        this.metrics = metrics;
    }

    public static String identity() { return UUID.randomUUID().toString(); }
    public void checkDatabase() {
        try { repository.jdbc().queryForObject("SELECT 1", Integer.class); }
        catch (org.springframework.dao.DataAccessException failure) { throw new ApiFailure(503,"databaseUnavailable","数据库暂不可用。"); }
    }
    public static String now() { return Instant.now().toString(); }
    public static String requiredText(JsonNode body, String field) {
        if (!body.path(field).isTextual()) throw new ApiFailure(400, "invalidField", "缺少有效字段：" + field);
        return body.path(field).asText();
    }
    public static long expectedVersion(JsonNode body) {
        if (!body.path("rowVersion").isIntegralNumber() || !body.path("rowVersion").canConvertToLong()) throw new ApiFailure(400, "invalidVersion", "缺少当前保存版本，请重新载入。");
        return body.path("rowVersion").asLong();
    }
    private String title(JsonNode body) {
        String value = requiredText(body, "title").strip();
        ImportParser.validateUnicode(value);
        if (value.isEmpty() || value.codePointCount(0, value.length()) > 200) throw new ApiFailure(400, "invalidTitle", "标题需为 1–200 个字符。");
        return value;
    }
    static String fingerprint(String text) {
        try { return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(text.getBytes(StandardCharsets.UTF_8))); }
        catch (Exception exception) { throw new IllegalStateException(exception); }
    }

    /**
     * Legacy document list: every visible document with full text, returned as a plain array.
     *
     * <p>Kept for clients that call {@code GET /api/v1/documents} with no query parameter (the
     * shipped Vue page and {@code tools/verify-web.mjs}). New clients should send at least
     * {@code page} or {@code size} and receive the paged envelope from
     * {@link #documents(DocumentQuery)}. The controller chooses between the two shapes.
     */
    public List<Map<String, Object>> documents() {
        return listRows(DocumentQueries.Filters.all(), true);
    }

    /**
     * Paged, server-side searched document list.
     *
     * <p>Order of operations is fixed and testable: run {@code COUNT(*)} with the same filters,
     * then fetch exactly one page with {@code LIMIT/OFFSET}. Nothing is filtered in Java, so a
     * 50,000-document library costs the same per request as a 50-document one.
     *
     * <p>The response envelope is {@code {rows,total,page,size,pageCount,hasMore}}; rows never
     * contain {@code searchText}. {@code fields=full} keeps the historical array shape (full text
     * included) for callers that still need it.
     */
    public Object documents(DocumentQuery query) {
        return documents(query, false, false);
    }

    public Object documents(DocumentQuery query, boolean pending, boolean selection) {
        return documents(query,pending,selection,false);
    }
    public Object documents(DocumentQuery query, boolean pending, boolean selection, boolean annotated) {
        return documents(query,pending,selection,annotated,"all");
    }
    public Object documents(DocumentQuery query, boolean pending, boolean selection, boolean annotated, String assignment) {
        String assigneeId=null;
        switch (assignment) {
            case "all" -> {}
            case "mine" -> assigneeId=collaboration.current().get("id").toString();
            case "unassigned" -> collaboration.requireAdmin();
            default -> throw new ApiFailure(400,"invalidFilter","未知的任务筛选。");
        }
        DocumentQueries.Filters filters = new DocumentQueries.Filters(query.archived(), query.source(),
                query.query(), DocumentQuery.likePattern(query.query()), pending, annotated, assignment, assigneeId);
        if (selection) return statusRows(repository.jdbc().queryForList(DocumentQueries.selectionSql(filters, scope()),
                DocumentQueries.countParameters(filters)));
        if (query.wantsFull()) return listRows(filters, true);
        long total = countDocuments(filters);
        long offset = (long) (query.page() - 1) * query.size();
        List<Map<String, Object>> rows = (total == 0 || offset >= total) ? List.of()
                : mapRows(repository.jdbc().queryForList(
                        DocumentQueries.pageSql(filters, scope()),
                        DocumentQueries.pageParameters(filters, query.page(), query.size())), false);
        int pageCount = total == 0 ? 0 : (int) ((total + query.size() - 1) / query.size());
        Map<String, Object> result = new LinkedHashMap<>();
        result.put("rows", rows);
        result.put("total", total);
        result.put("page", query.page());
        result.put("size", query.size());
        result.put("pageCount", pageCount);
        result.put("hasMore", (long) query.page() * query.size() < total);
        return result;
    }


    /** The dashboard already has a count in statistics. Only fetch recent rows here. */
    public List<Map<String, Object>> recentDocuments() {
        var filters = new DocumentQueries.Filters(false, "all", "", "%");
        return mapRows(repository.jdbc().queryForList(DocumentQueries.pageSql(filters, scope()),
                DocumentQueries.pageParameters(filters, 1, 16)), false);
    }

    private long countDocuments(DocumentQueries.Filters filters) {
        Long total = repository.jdbc().queryForObject(DocumentQueries.countSql(filters, scope()), Long.class,
                DocumentQueries.countParameters(filters));
        return total == null ? 0 : total;
    }

    private String scope() { return collaboration == null ? "1=1" : collaboration.scope("d"); }

    private List<Map<String, Object>> listRows(DocumentQueries.Filters filters, boolean withText) {
        return mapRows(repository.jdbc().queryForList(
                DocumentQueries.fullSql(filters, scope()), DocumentQueries.fullParameters(filters)), withText);
    }

    /**
     * Shapes rows for JSON. {@code textBody} is present only for the legacy full shape; otherwise
     * {@code textLength} and {@code preview} already came from SQL. {@code source.occurrences} is
     * stripped in both shapes, matching the historical response.
     */
    private List<Map<String, Object>> mapRows(List<Map<String, Object>> rows, boolean withText) {
        for (Map<String, Object> row : rows) {
            Object text = row.remove("textBody");
            if (withText && text != null) {
                String body = text.toString();
                row.put("textLength", body.codePointCount(0, body.length()));
                row.put("searchText", body);
                row.put("preview", body.substring(0, body.offsetByCodePoints(0, Math.min(90, body.codePointCount(0, body.length())))));
            }
            JsonNode source = repository.parse(row.remove("sourceJson"));
            if (source.isObject()) ((com.fasterxml.jackson.databind.node.ObjectNode) source).remove("occurrences");
            row.put("source", source);
        }
        return statusRows(rows);
    }

    private static List<Map<String,Object>> statusRows(List<Map<String,Object>> rows) {
        for (var row : rows)
            if (row.get("assignable") instanceof Number flag) row.put("assignable",flag.intValue()!=0);
        return rows;
    }

    public Map<String, Object> document(String documentId) {
        if (collaboration != null) collaboration.requireRead(documentId);
        Map<String, Object> document = repository.one("SELECT * FROM textDocument WHERE id=?", documentId);
        document.put("source", repository.parse(document.remove("sourceJson")));
        if (collaboration != null) document.put("permissions", collaboration.permissions(documentId));
        document.put("revision", repository.one("SELECT * FROM textRevision WHERE id=?", document.get("currentRevisionId")));
        document.put("snapshot", document.get("currentSnapshotId") == null ? null : snapshot(documentId, document.get("currentSnapshotId").toString()));
        return document;
    }

    public Map<String, Object> create(JsonNode body) {
        String text = requiredText(body, "text"), documentTitle = title(body);
        ImportParser.validateText(text);
        String documentId = transaction.execute(status -> createDocument(documentTitle, text, Map.of("kind", "manual")));
        invalidateCaches();
        return document(documentId);
    }

    private String createDocument(String title, String text, Object source) {
        String documentId = identity(), revisionId = identity(), timestamp = now();
        repository.jdbc().update("INSERT INTO textDocument(id,title,currentRevisionId,sourceJson,createdAt,updatedAt) VALUES (?,?,?,?,?,?)", documentId, title, revisionId, repository.json(source), timestamp, timestamp);
        repository.jdbc().update("INSERT INTO textRevision(id,documentId,revisionNumber,textBody,textHash,createdAt) VALUES (?,?,?,?,?,?)", revisionId, documentId, 1, text, fingerprint(text), timestamp);
        recordAuthor(revisionId);
        return documentId;
    }

    public Map<String, Object> update(String documentId, JsonNode body) {
        String text = requiredText(body, "text"), documentTitle = title(body);
        ImportParser.validateText(text);
        long rowVersion = expectedVersion(body);
        transaction.executeWithoutResult(status -> {
            Map<String, Object> current = document(documentId);
            requireCurrent(current, rowVersion);
            JsonNode currentRevision = repository.parse(repository.json(current.get("revision")));
            boolean textChanged = !text.equals(currentRevision.path("textBody").asText());
            String revisionId = textChanged ? identity() : current.get("currentRevisionId").toString();
            int changed = repository.jdbc().update("UPDATE textDocument SET title=?, currentRevisionId=?, currentSnapshotId=?, rowVersion=rowVersion+1, updatedAt=? WHERE id=? AND rowVersion=? AND archived=FALSE", documentTitle, revisionId, textChanged ? null : current.get("currentSnapshotId"), now(), documentId, rowVersion);
            if (changed != 1) conflict();
            if (textChanged) repository.jdbc().update("INSERT INTO textRevision(id,documentId,revisionNumber,textBody,textHash,createdAt) VALUES (?,?,?,?,?,?)", revisionId, documentId, currentRevision.path("revisionNumber").asInt() + 1, text, fingerprint(text), now());
            if (textChanged) recordAuthor(revisionId);
        });
        invalidateCaches();
        return document(documentId);
    }

    private static void requireCurrent(Map<String, Object> document, long rowVersion) {
        if (((Number) document.get("rowVersion")).longValue() != rowVersion) conflict();
        if (Boolean.TRUE.equals(document.get("archived"))) throw new ApiFailure(409, "archived", "请先恢复已归档文本。");
    }
    private static void conflict() { throw new ApiFailure(409, "versionConflict", "内容已在其他页面改变；请重新载入并合并本地修改。"); }

    /** Pins outside the recent page need the current revision to match jobs without loading the text. */
    public List<Map<String, Object>> pinned(List<String> ids) {
        if (ids.isEmpty() || ids.size() > 16) throw new ApiFailure(400, "invalidPins", "最多显示 16 份置顶文本。");
        String placeholders = String.join(",", java.util.Collections.nCopies(ids.size(), "?"));
        return repository.jdbc().queryForList("SELECT d.id,d.title,d.rowVersion,d.currentRevisionId,d.currentSnapshotId,d.updatedAt "
                + "FROM textDocument d WHERE d.archived=0 AND " + scope()
                + " AND d.id IN (" + placeholders + ")", ids.toArray());
    }

    /** Versioned, recoverable archive. Any stale or repeated ID rolls back all chunks. */
    private java.util.TreeMap<String, Long> selectionVersions(JsonNode rows) {
        if (!rows.isArray() || rows.isEmpty() || rows.size() > 50000)
            throw new ApiFailure(400, "invalidSelection", "每次请选择 1 至 50000 份文本。");
        var versions = new java.util.TreeMap<String, Long>();
        for (JsonNode row : rows) {
            String id = requiredText(row, "id");
            if (id.length() > 64 || versions.put(id, expectedVersion(row)) != null)
                throw new ApiFailure(400, "invalidSelection", "文本编号无效或重复。");
        }
        return versions;
    }

    public Map<String, Integer> archiveSelection(JsonNode rows) {
        var versions=selectionVersions(rows);
        changeTrash(versions, false);
        return Map.of("count",versions.size());
    }

    public Object purge(String id, JsonNode body) {
        changeTrash(Map.of(id,expectedVersion(body)),true);
        return Map.of("deleted",true);
    }

    public Map<String, Integer> purgeSelection(JsonNode rows) {
        var versions=selectionVersions(rows);
        changeTrash(versions,true);
        return Map.of("count",versions.size());
    }

    /** Lock document IDs in order, then assignment rows, then jobs. The entire selection changes or none does. */
    private void changeTrash(Map<String,Long> versions, boolean purge) {
        var entries=new ArrayList<>(versions.entrySet());
        entries.sort(Map.Entry.comparingByKey());
        var actor=collaboration.current();
        var actorId=actor.get("id").toString();
        for (int attempt=1; ;attempt++) {
            try {
                transaction.executeWithoutResult(status -> {
                    var db=repository.jdbc();
                    for(int offset=0; offset<entries.size(); offset+=300) {
                        var chunk=entries.subList(offset,Math.min(entries.size(),offset+300));
                        Object[] ids=chunk.stream().map(Map.Entry::getKey).toArray();
                        String in=" IN (" + String.join(",",java.util.Collections.nCopies(ids.length,"?")) + ")";
                        var params=new ArrayList<Object>(); params.add(purge);
                        chunk.forEach(entry->{params.add(entry.getKey());params.add(entry.getValue());});
                        String pairs=String.join(",",java.util.Collections.nCopies(ids.length,"(?,?)"));
                        if(db.queryForList("SELECT id FROM textDocument WHERE archived=? AND (id,rowVersion) IN ("+pairs+") ORDER BY id FOR UPDATE",params.toArray()).size()!=chunk.size()) conflict();
                        // On a shared document, only its assignee or an administrator can cancel the dispatch.
                        if(!purge && !"admin".equals(actor.get("role")) && db.queryForList("SELECT assigneeId FROM annotationAssignment WHERE documentId"+in+" ORDER BY documentId FOR UPDATE",String.class,ids).stream().anyMatch(id->!actorId.equals(id)))
                            throw new ApiFailure(403,"accessDenied","已分配的文本仅可由标注员本人或管理员移入回收站。");
                        retireWork(ids,in,actorId,!purge);
                        if(!purge) {
                            var args=new ArrayList<Object>();args.add(now());args.addAll(java.util.Arrays.asList(ids));
                            if(db.update("UPDATE textDocument SET archived=TRUE,rowVersion=rowVersion+1,updatedAt=? WHERE id"+in,args.toArray())!=ids.length) conflict();
                            continue;
                        }
                        for(String table:List.of("textRevision","annotationSnapshot")) {
                            String idsQuery=" WHERE versionId IN (SELECT id FROM "+table+" WHERE documentId"+in+")";
                            db.update("DELETE FROM versionAuthorIdentity"+idsQuery,ids);
                            db.update("DELETE FROM versionAuthor"+idsQuery,ids);
                        }
                        db.update("UPDATE annotationSnapshot SET baseSnapshotId=NULL WHERE documentId"+in,ids);
                        for(String table:List.of("snapshotKeywordCount","snapshotLabelCount","snapshotMetrics","annotationSnapshot","annotationJob","textRevision"))
                            db.update("DELETE FROM "+table+" WHERE documentId"+in,ids);
                        if(db.update("DELETE FROM textDocument WHERE archived=TRUE AND id"+in,ids)!=ids.length) conflict();
                    }
                });
                break;
            } catch(org.springframework.dao.PessimisticLockingFailureException race) {
                if(attempt==3) throw new ApiFailure(409,"busyDocument","并发操作尚未结束，请刷新再试；本批没有更改。");
            }
        }
        invalidateCaches();
    }

    /** The caller holds the parent document locks before locking any child dispatch rows. */
    private void retireWork(Object[] ids,String in,String actorId,boolean keepReceipt) {
        var db=repository.jdbc();
        db.queryForList("SELECT id FROM annotationAssignment WHERE documentId"+in+" ORDER BY documentId FOR UPDATE",ids);
        if(keepReceipt) {
            var args=new ArrayList<Object>();args.add(actorId);args.add(now());args.addAll(java.util.Arrays.asList(ids));
            db.update("INSERT INTO recycledAssignment(id,documentId,closedBy,closedAt,assignmentJson,eventsJson) SELECT a.id,a.documentId,?,?,"
                    +"JSON_OBJECT('assigneeId',a.assigneeId,'reviewerId',a.reviewerId,'state',a.state,'snapshotId',a.snapshotId,'reviewNote',a.reviewNote,'rowVersion',a.rowVersion,'updatedAt',a.updatedAt),"
                    +"COALESCE((SELECT JSON_ARRAYAGG(JSON_OBJECT('id',e.id,'actorId',e.actorId,'fromState',e.fromState,'toState',e.toState,'snapshotId',e.snapshotId,'note',e.note,'createdAt',e.createdAt)) FROM assignmentEvent e WHERE e.assignmentId=a.id),JSON_ARRAY()) "
                    +"FROM annotationAssignment a WHERE a.documentId"+in,args.toArray());
        }
        db.update("DELETE e FROM assignmentEvent e JOIN annotationAssignment a ON a.id=e.assignmentId WHERE a.documentId"+in,ids);
        db.update("DELETE FROM annotationAssignment WHERE documentId"+in,ids);
        if(keepReceipt) {
            var args=new ArrayList<Object>();args.add(now());args.addAll(java.util.Arrays.asList(ids));
            db.update("UPDATE annotationJob SET state='interrupted',errorMessage='文本已移入回收站',updatedAt=? WHERE state IN ('queued','running') AND documentId"+in,args.toArray());
        }
    }

    /** Catch pre-upgrade recycle rows in bounded transactions before signalling readiness. Never resurrect assignments on restore. */
    @org.springframework.context.event.EventListener(org.springframework.boot.context.event.ApplicationStartedEvent.class)
    public void retireLegacyRecycledWork() {
        var db=repository.jdbc();
        String cursor="";
        for(;;) {
            var found=db.queryForList("SELECT d.id FROM textDocument d WHERE d.id>? AND d.archived=TRUE AND ("
                    +"EXISTS (SELECT 1 FROM annotationAssignment a WHERE a.documentId=d.id) OR "
                    +"EXISTS (SELECT 1 FROM annotationJob j WHERE j.documentId=d.id AND j.state IN ('queued','running'))) ORDER BY d.id LIMIT 300",String.class,cursor);
            if(found.isEmpty()) return;
            for(int attempt=1;;attempt++) try {
                transaction.executeWithoutResult(status->{
                    String in=" IN ("+String.join(",",java.util.Collections.nCopies(found.size(),"?"))+")";
                    var stillArchived=db.queryForList("SELECT id FROM textDocument WHERE archived=TRUE AND id"+in+" ORDER BY id FOR UPDATE",String.class,found.toArray());
                    if(!stillArchived.isEmpty()) {
                        String active=" IN ("+String.join(",",java.util.Collections.nCopies(stillArchived.size(),"?"))+")";
                        retireWork(stillArchived.toArray(),active,"system:recycle-upgrade",true);
                    }
                });
                break;
            } catch(org.springframework.dao.PessimisticLockingFailureException race) { if(attempt==3)throw race; }
            cursor=found.getLast();
        }
    }

    public Map<String, Object> archive(String documentId, JsonNode body) {
        if (!body.path("archived").isBoolean()) throw new ApiFailure(400, "invalidArchive", "请明确归档或恢复。");
        if(body.path("archived").asBoolean()) changeTrash(Map.of(documentId,expectedVersion(body)),false);
        else {
            long expected=expectedVersion(body);
            transaction.executeWithoutResult(status->{
                var db=repository.jdbc();
                if(db.queryForList("SELECT id FROM textDocument WHERE id=? AND archived=TRUE AND rowVersion=? FOR UPDATE",documentId,expected).isEmpty()) { document(documentId); conflict(); }
                retireWork(new Object[]{documentId}," IN (?)","system:recycle-upgrade",true);
                if(db.update("UPDATE textDocument SET archived=FALSE,rowVersion=rowVersion+1,updatedAt=? WHERE id=? AND rowVersion=?",now(),documentId,expected)!=1) conflict();
            });
            invalidateCaches();
        }
        return document(documentId);
    }

    public Map<String, Object> importFile(String fileName, byte[] bytes) {
        return importFile(fileName, bytes, null, true, (completed, total) -> {});
    }

    /**
     * Imports one file in one transaction.
     *
     * <p>{@code includeIds=false} omits the {@code documentIds} array from the response (a 50,000
     * row import would otherwise serialize 50,000 UUIDs, roughly 1.9 MB of JSON) and keeps
     * {@code documentCount} instead. The field {@code documentIds} is still present as an empty
     * array so older clients that read the field do not crash; new clients should check
     * {@code includeIds}/{@code documentCount}.
     */
    public Map<String, Object> importFile(String fileName, byte[] bytes, Integer limit,
                                          java.util.function.BiConsumer<Integer, Integer> progress) {
        return importFile(fileName, bytes, limit, true, progress);
    }

    public Map<String, Object> importFile(String fileName, byte[] bytes, Integer limit, boolean includeIds,
                                          java.util.function.BiConsumer<Integer, Integer> progress) {
        ImportParser.ImportResult parsed = ImportParser.parse(fileName, bytes);
        if (limit != null && (!fileName.toLowerCase(java.util.Locale.ROOT).endsWith(".csv")
                || limit < 1 || limit > parsed.texts().size())) {
            throw new ApiFailure(400, "invalidImportLimit", "导入数量必须在该 CSV 的有效文本范围内。");
        }
        var selected = limit == null ? parsed.texts() : parsed.texts().subList(0, limit);
        progress.accept(0, selected.size());
        String safeName = fileName.replace('\\', '/'); safeName = safeName.substring(safeName.lastIndexOf('/') + 1);
        ImportParser.validateUnicode(safeName);
        if (safeName.codePointCount(0, safeName.length()) > 255) throw new ApiFailure(400, "invalidFileName", "文件名过长。");
        String batchId = identity();
        Map<String, Object> summary = new LinkedHashMap<>();
        summary.put("batchId", batchId); summary.put("importedCount", selected.size()); summary.put("skippedCount", parsed.skippedCount());
        String finalName = safeName;
        List<String> documentIds = transaction.execute(status -> {
            repository.jdbc().update("INSERT INTO importBatch(id,fileName,summaryJson,createdAt) VALUES (?,?,?,?)", batchId, finalName, repository.json(summary), now());
            List<String> ids = new ArrayList<>(selected.size());
            String timestamp = now();
            // Bound each JDBC batch while keeping the whole file in one transaction.
            for (int offset = 0; offset < selected.size(); offset += IMPORT_BATCH_SIZE) {
                List<Object[]> documents = new ArrayList<>();
                List<Object[]> revisions = new ArrayList<>();
                for (var item : selected.subList(offset, Math.min(offset + IMPORT_BATCH_SIZE, selected.size()))) {
                    String documentId = identity(), revisionId = identity();
                    Map<String, Object> source = Map.of("kind", "import", "batchId", batchId, "fileName", finalName,
                            "rowNumber", item.rowNumber(), "columnNumber", item.columnNumber(), "columnName", item.columnName());
                    String itemTitle = finalName + " · " + item.rowNumber() + ":" + item.columnNumber();
                    int end = itemTitle.offsetByCodePoints(0, Math.min(200, itemTitle.codePointCount(0, itemTitle.length())));
                    documents.add(new Object[]{documentId, itemTitle.substring(0, end), revisionId, repository.json(source), timestamp, timestamp});
                    revisions.add(new Object[]{revisionId, documentId, 1, item.text(), fingerprint(item.text()), timestamp});
                    ids.add(documentId);
                }
                repository.jdbc().batchUpdate("INSERT INTO textDocument(id,title,currentRevisionId,sourceJson,createdAt,updatedAt) VALUES (?,?,?,?,?,?)", documents);
                repository.jdbc().batchUpdate("INSERT INTO textRevision(id,documentId,revisionNumber,textBody,textHash,createdAt) VALUES (?,?,?,?,?,?)", revisions);
                String username = author();
                repository.jdbc().batchUpdate("INSERT INTO versionAuthor VALUES (?,?)",
                        revisions.stream().map(row -> new Object[]{row[0], username}).toList());
                String actorId=authorId();
                if(actorId!=null) repository.jdbc().batchUpdate("INSERT INTO versionAuthorIdentity(versionId,userId) VALUES (?,?)",
                        revisions.stream().map(row -> new Object[]{row[0],actorId}).toList());
                progress.accept(ids.size(), selected.size());
            }
            return ids;
        });
        summary.put("documentIds", includeIds ? documentIds : List.of());
        summary.put("documentCount", documentIds.size());
        summary.put("includeIds", includeIds);
        invalidateCaches();
        return summary;
    }

    private String author() {
        var user = collaboration == null ? null : collaboration.current();
        return user == null ? "系统" : user.get("username").toString();
    }

    private String authorId() {
        var actor=collaboration==null?null:collaboration.current();
        return actor==null?null:actor.get("id").toString();
    }

    private void recordAuthor(String versionId) {
        repository.jdbc().update("INSERT INTO versionAuthor VALUES (?,?)", versionId, author());
        String actorId=authorId();
        if(actorId!=null) repository.jdbc().update("INSERT INTO versionAuthorIdentity(versionId,userId) VALUES (?,?)",versionId,actorId);
    }

    public Map<String, Object> history(String documentId) {
        repository.one("SELECT id FROM textDocument WHERE id=?", documentId);
        String authors=" LEFT JOIN versionAuthor a ON a.versionId=v.id LEFT JOIN versionAuthorIdentity actor ON actor.versionId=v.id LEFT JOIN workspaceAvatar face ON face.userId=actor.userId LEFT JOIN workspaceAvatarUpload au ON au.userId=actor.userId ";
        return Map.of("revisions", repository.jdbc().queryForList("SELECT v.*,a.username,actor.userId AS authorId,face.avatar,au.revision AS avatarRevision FROM textRevision v"+authors+"WHERE v.documentId=? ORDER BY v.revisionNumber DESC", documentId),
                "snapshots", repository.jdbc().queryForList("SELECT v.id,v.revisionId,v.producerKind,v.baseSnapshotId,v.jobId,v.createdAt,a.username,actor.userId AS authorId,face.avatar,au.revision AS avatarRevision FROM annotationSnapshot v"+authors+"WHERE v.documentId=? ORDER BY v.createdAt DESC,v.id", documentId));
    }

    static boolean hasAnnotationItems(JsonNode layers) {
        return hasNewAnnotationItems(layers, null);
    }

    /** Re-saving a legacy snapshot or repeating only a retained retry layer is not new work. */
    static boolean hasNewAnnotationItems(JsonNode layers, JsonNode previous) {
        if (!layers.isObject()) return false;
        for (String task : TASKS) {
            JsonNode layer = layers.path(task), items = layer.path("result").path("items");
            if (!"success".equals(layer.path("status").asText()) || !items.isArray() || items.isEmpty()) continue;
            if (previous == null || !"success".equals(previous.path(task).path("status").asText())
                    || !items.equals(previous.path(task).path("result").path("items"))) return true;
        }
        return false;
    }

    public Map<String, Object> saveSnapshot(String documentId, JsonNode body) {
        long rowVersion = expectedVersion(body);
        Map<String, Object> document = document(documentId);
        requireCurrent(document, rowVersion);
        String revisionId = requiredText(body, "revisionId");
        if (!revisionId.equals(document.get("currentRevisionId"))) throw new ApiFailure(409, "staleRevision", "文本已改变；旧标注只可在历史修订查看。");
        JsonNode revision = repository.parse(repository.json(document.get("revision")));
        JsonNode layers;
        String producerKind, jobId = null, baseSnapshotId = null;
        if (body.path("candidateId").isTextual()) {
            if (body.has("layers")) throw new ApiFailure(400, "ambiguousSnapshot", "一次只能保存自动候选或人工结果。");
            jobId = body.path("candidateId").asText();
            Map<String, Object> job = repository.one("SELECT * FROM annotationJob WHERE id=? AND documentId=? AND revisionId=?", jobId, documentId, revisionId);
            JsonNode response = repository.parse(job.get("responseJson"));
            if (!List.of("success", "partialFailure").contains(job.get("state")) || !response.has("layers")) throw new ApiFailure(409, "candidateUnavailable", "候选还没有可保存的结果。");
            layers = bridge.invoke(Map.of("action", "validateAutomatic", "request", repository.parse(job.get("requestJson")), "response", response), false).path("layers");
            producerKind = "automatic";
        } else {
            if (!body.path("layers").isObject()) throw new ApiFailure(400, "invalidLayers", "请选择需要保存的标注层。");
            layers = bridge.invoke(Map.of("action", "manual", "text", revision.path("textBody").asText(), "revisionId", revisionId, "layers", body.path("layers")), false).path("layers");
            producerKind = "manual";
            if (body.path("candidateJobId").isTextual()) {
                jobId = body.path("candidateJobId").asText();
                repository.one("SELECT id FROM annotationJob WHERE id=? AND documentId=? AND revisionId=?", jobId, documentId, revisionId);
            }
            if (body.path("baseSnapshotId").isTextual()) {
                baseSnapshotId = body.path("baseSnapshotId").asText();
                repository.one("SELECT id FROM annotationSnapshot WHERE id=? AND documentId=? AND revisionId=?", baseSnapshotId, documentId, revisionId);
            }
        }
        // A fresh, validated snapshot does not inherit the retired sentence
        // queue. Old clients and immutable historical snapshots keep their metadata.
        JsonNode review = body.path("directSave").isBoolean() && body.path("directSave").booleanValue() && !body.has("reviewState")
                ? com.fasterxml.jackson.databind.node.MissingNode.getInstance()
                : snapshotReview(documentId, revision, body, document, jobId, layers);
        int successfulCount = 0;
        for (String task: TASKS)
            if ("success".equals(layers.path(task).path("status").asText()) && SnapshotReviewState.pending(review,task)==0)
                successfulCount++;
        if (successfulCount == 0 && !SnapshotReviewState.hasIssues(review)
                && !TASKS.stream().anyMatch(t -> "success".equals(layers.path(t).path("status").asText())))
            throw new ApiFailure(400, "emptySnapshot", "至少需要一个有效标注层。");
        if (successfulCount < TASKS.size() && !body.path("allowPartial").asBoolean(false)) throw new ApiFailure(409, "partialConfirmationRequired", "还有图层未完成，请确认是否只保存当前结果。");
        // This metadata is not a layer; only the backend can populate it. This is
        // backward-compatible with existing JSON task keys and avoids a destructive schema change.
        var storedLayers = (com.fasterxml.jackson.databind.node.ObjectNode) layers.deepCopy();
        if (review.isObject()) storedLayers.set(SnapshotReviewState.STORAGE_KEY, review);
        String snapshotId = identity(), finalJobId = jobId, finalBaseId = baseSnapshotId, finalKind = producerKind;
        JsonNode previous = document.get("snapshot") instanceof Map<?,?> prior
                && revisionId.equals(prior.get("revisionId")) && prior.get("layers") instanceof JsonNode saved ? saved : null;
        String actor = collaboration != null && hasNewAnnotationItems(layers, previous) ? collaboration.annotationActor() : null;
        transaction.executeWithoutResult(status -> {
            CollaborationService.ClaimLock claim = actor != null ? collaboration.lockActiveAnnotator(actor) : null;
            if (claim != null && !claim.active()) CollaborationService.denied();
            // Compare-and-set before insert: a concurrent text edit rolls back publication.
            if (collaboration != null) collaboration.lockWrite(documentId);
            int changed = repository.jdbc().update("UPDATE textDocument SET currentSnapshotId=?,rowVersion=rowVersion+1,updatedAt=? WHERE id=? AND rowVersion=? AND currentRevisionId=? AND archived=FALSE", snapshotId, now(), documentId, rowVersion, revisionId);
            if (changed != 1) conflict();
            repository.jdbc().update("INSERT INTO annotationSnapshot(id,documentId,revisionId,producerKind,baseSnapshotId,jobId,layersJson,createdAt) VALUES (?,?,?,?,?,?,?,?)", snapshotId, documentId, revisionId, finalKind, finalBaseId, finalJobId, repository.json(storedLayers), now());
            recordAuthor(snapshotId);
            if (actor != null) collaboration.claimLocked(documentId, actor, claim.reviewerId());
            // Same transaction: derived statistics counters never disagree with layersJson.
            metrics.record(snapshotId, documentId, revisionId, storedLayers);
        });
        invalidateCaches();
        return document(documentId);
    }

    private JsonNode snapshotReview(String documentId, JsonNode revision, JsonNode body, Map<String,Object> document, String candidateJobId, JsonNode layers) {
        JsonNode candidate = candidateJobId == null ? null : receiptReview(documentId, revision, candidateJobId, body.has("reviewState"));
        JsonNode currentReview = com.fasterxml.jackson.databind.node.MissingNode.getInstance();
        if (document.get("snapshot") instanceof Map<?,?> current && revision.path("id").asText().equals(current.get("revisionId"))
                && current.get("reviewState") instanceof JsonNode state) currentReview = state;
        if (body.path("baseSnapshotId").isTextual()) {
            // Legacy clients can deliberately edit a historical base. Preserve its review
            // provenance instead of silently mixing in the current snapshot's other source.
            var base = snapshot(documentId,body.path("baseSnapshotId").asText());
            if (revision.path("id").asText().equals(base.get("revisionId")))
                currentReview = base.get("reviewState") instanceof JsonNode state ? state
                        : com.fasterxml.jackson.databind.node.MissingNode.getInstance();
        }
        if (body.has("reviewState")) {
            JsonNode submitted = body.path("reviewState");
            String sourceId = submitted.path("sourceJobId").asText("");
            if (!sourceId.matches("[A-Za-z0-9_-]{1,36}"))
                throw new ApiFailure(400,"invalidReviewState","无效的待核对来源。");
            if (candidateJobId != null && !candidateJobId.equals(sourceId))
                throw new ApiFailure(409,"reviewSourceChanged","待核对来源已改变，请重新打开原候选。");
            var trusted = candidateJobId==null ? receiptReview(documentId, revision, sourceId, true)
                    : (com.fasterxml.jackson.databind.node.ObjectNode)candidate;
            String text=revision.path("textBody").asText();
            return SnapshotReviewState.validate(submitted, trusted, text.codePointCount(0,text.length()));
        }
        if (candidate != null) {
            if (currentReview.isObject() && currentReview.path("sourceJobId").asText().equals(candidateJobId)) return currentReview;
            return candidate; // new source: all issues start pending
        }
        // An explicitly selected new strict automatic receipt may replace the
        // older draft only when every old warning's task has genuinely passed.
        // This is replacement, not an implicit user-reviewed decision; the
        // original immutable snapshot retains its original issue register.
        if (body.path("candidateId").isTextual() && SnapshotReviewState.coveredByReplacement(currentReview,layers))
            return com.fasterxml.jackson.databind.node.MissingNode.getInstance();
        // Old clients may not know reviewState. Never silently erase checks when
        // re-saving an existing snapshot. A different revision never inherits.
        return currentReview;
    }

    private com.fasterxml.jackson.databind.node.ObjectNode receiptReview(String documentId, JsonNode revision, String sourceId, boolean explicitlySubmitted) {
        var row = repository.one("SELECT * FROM annotationJob WHERE id=? AND documentId=? AND revisionId=?", sourceId, documentId, revision.path("id").asText());
        JsonNode response = repository.parse(row.get("responseJson"));
        boolean legacy = !response.has("editableDraft") && response.hasNonNull("partialSpeechReview");
        if (!response.hasNonNull("editableDraft") && !legacy) return null;
        if (!List.of("success","partialFailure","failed").contains(row.get("state")))
            throw new ApiFailure(409,"candidateUnavailable","待核对草稿来自尚未结束的任务。");
        JsonNode request = repository.parse(row.get("requestJson"));
        if (legacy) {
            // PR121 had trustworthy per-sentence coverage but no editableDraft.
            // Reuse the Node contract's exact sentence/span/label checks, with no
            // model dispatch. Do not let an invalid old hint block legacy manual saves.
            try {
                var validated = bridge.invoke(Map.of("action","validateAutomatic","request",request,"response",response),false);
                for (String field:List.of("requestId","revisionId","textHash","partialSpeechReview"))
                    if (!validated.path(field).equals(response.path(field)))
                        throw new ApiFailure(400,"invalidReviewState","历史候选回执无法核对。");
                response = SnapshotReviewState.legacyDraft(validated);
            } catch (ApiFailure failure) {
                if (explicitlySubmitted) throw failure;
                return null;
            }
        }
        return SnapshotReviewState.fromReceipt(sourceId, request,response,revision);
    }

    public Map<String, Object> snapshot(String documentId, String snapshotId) {
        if (collaboration != null) collaboration.requireRead(documentId);
        Map<String, Object> snapshot = repository.one("SELECT * FROM annotationSnapshot WHERE id=? AND documentId=?", snapshotId, documentId);
        JsonNode layers = repository.parse(snapshot.remove("layersJson"));
        JsonNode review = SnapshotReviewState.metadata(layers);
        var visibleLayers = layers.deepCopy();
        if (visibleLayers instanceof com.fasterxml.jackson.databind.node.ObjectNode object) object.remove(SnapshotReviewState.STORAGE_KEY);
        snapshot.put("layers", visibleLayers);
        if (review.isObject()) snapshot.put("reviewState", review);
        snapshot.put("statistics", layerStatistics(layers));
        snapshot.put("revision", repository.one("SELECT * FROM textRevision WHERE id=? AND documentId=?", snapshot.get("revisionId"), documentId));
        return snapshot;
    }

    public Map<String, Object> export(String documentId, String snapshotId) {
        Map<String, Object> snapshot = snapshot(documentId, snapshotId);
        Map<String, Object> document = document(documentId);
        Map<String, Object> result = new LinkedHashMap<>();
        result.put("exportVersion", "1.0.0"); result.put("exportedAt", now()); result.put("offsetUnit", "unicodeCodePoint");
        result.put("document", Map.of("id", documentId, "title", document.get("title"), "source", document.get("source")));
        result.put("snapshot", snapshot);
        return result;
    }

    public static Map<String, Object> layerStatistics(JsonNode layers) {
        Map<String, Object> result = new LinkedHashMap<>();
        for (String task : TASKS) {
            JsonNode layer = layers.path(task);
            Map<String, Object> metrics = new LinkedHashMap<>();
            String state = layer.path("status").asText("notRequested");
            long pendingReview = SnapshotReviewState.pending(SnapshotReviewState.metadata(layers),task);
            metrics.put("status", state);
            if (pendingReview>0) {
                metrics.put("pendingReview",pendingReview);
                metrics.put("reviewStatus","pending");
            } else if (SnapshotReviewState.metadata(layers).path("tasks").has(task)) {
                metrics.put("pendingReview",0);
                metrics.put("reviewStatus","reviewed");
            }
            if (state.equals("success")) {
                JsonNode items = layer.path("result").path("items");
                metrics.put("itemCount", items.size());
                int occurrenceCount = 0;
                Map<String, Integer> labels = new LinkedHashMap<>();
                List<Map<String, Object>> keywords = new ArrayList<>();
                for (JsonNode item : items) {
                    occurrenceCount += item.path("spans").size();
                    if (item.has("label")) labels.merge(item.path("label").asText(), 1, Integer::sum);
                    if (task.equals("keywords")) keywords.add(Map.of("itemText", item.path("itemText").asText(), "count", item.path("spans").size()));
                }
                metrics.put("occurrenceCount", occurrenceCount); metrics.put("labels", labels);
                if (task.equals("keywords")) metrics.put("keywords", keywords);
            } else { metrics.put("itemCount", null); metrics.put("occurrenceCount", null); }
            result.put(task, metrics);
        }
        return result;
    }

    public String exportText(String documentId, String snapshotId) {
        JsonNode data = repository.parse(repository.json(export(documentId, snapshotId)));
        StringBuilder output = new StringBuilder("# " + data.path("document").path("title").asText() + "\n\n");
        output.append(data.path("snapshot").path("revision").path("textBody").asText()).append("\n\n");
        for (String task : TASKS) {
            JsonNode layer = data.path("snapshot").path("layers").path(task);
            output.append("## ").append(task).append(" · ").append(layer.path("status").asText()).append('\n');
            for (JsonNode item : layer.path("result").path("items")) {
                output.append("- ").append(item.path("itemText").asText()).append(" ").append(item.path("label").asText("")).append(" ").append(item.path("spans")).append('\n');
                if(item.has("subject"))output.append("  主体：").append(item.path("subject").path("itemText").asText()).append("；客体：").append(item.path("object").path("itemText").asText()).append('\n');
                if(item.has("roles"))item.path("roles").fields().forEachRemaining(role->{output.append("  ").append(role.getKey()).append(": ");for(JsonNode entry:role.getValue())output.append(entry.path("itemText").asText()).append("；");output.append('\n');});
                if(item.has("suggestion"))output.append("  建议：").append(item.path("suggestion").asText()).append("；原因：").append(item.path("explanation").asText()).append('\n');
            }
            output.append('\n');
        }
        return output.toString();
    }

    /** Drops the short-TTL cache entries after any write that can change aggregates. */
    void invalidateCaches() { if (cache != null) cache.clear(); }

    /**
     * Workspace-wide statistics.
     *
     * <p>Fast path: aggregate the derived counter tables in SQL
     * ({@code snapshotMetrics}, {@code snapshotLabelCount}, {@code snapshotKeywordCount}). That is
     * a handful of index-backed {@code SUM}/{@code COUNT} queries regardless of document count,
     * instead of parsing every document's {@code layersJson} in Java.
     *
     * <p>Fallback: if the derived tables are unavailable (restricted database account) the old
     * JSON-parsing implementation runs, so the endpoint never breaks. Both paths must produce
     * identical numbers; {@code StatisticsConsistencyTest} asserts that against
     * {@link #statisticsFromJson()} on the same fixture.
     *
     * <p>The result is cached for {@code smark.cache-ttl-ms} (default 10 s) because it is a
     * dashboard query read far more often than it is written.
     */
    public Map<String, Object> statistics() {
        if (cache == null) return statisticsFromCounters();
        return cache.get("statistics", this::statisticsFromCounters);
    }

    private Map<String, Object> statisticsFromCounters() {
        if (metrics == null || !metrics.ready()) return statisticsFromJson();
        try {
            return statisticsFromCountersUnchecked();
        } catch (org.springframework.dao.DataAccessException unavailable) {
            org.slf4j.LoggerFactory.getLogger(WorkspaceService.class)
                    .warn("Snapshot counter statistics unavailable, falling back to JSON aggregation: {}", unavailable.getClass().getSimpleName());
            return statisticsFromJson();
        }
    }

    private Map<String, Object> statisticsFromCountersUnchecked() {
        String scope = scope();
        Map<String, Integer> itemCounts = new LinkedHashMap<>(), coverage = new LinkedHashMap<>();
        Map<String, Map<String, Integer>> layerLabels = new LinkedHashMap<>();
        for (String task : TASKS) { itemCounts.put(task, 0); coverage.put(task, 0); }
        for (Map<String, Object> row : repository.jdbc().queryForList(DocumentQueries.metricTotalsSql(scope))) {
            Object taskValue = row.get("task");
            if (taskValue == null) continue;
            String task = taskValue.toString();
            if (!itemCounts.containsKey(task)) continue;
            itemCounts.put(task, ((Number) row.get("itemCount")).intValue());
            coverage.put(task, ((Number) row.get("coverage")).intValue());
        }
        for (Map<String, Object> row : repository.jdbc().queryForList(DocumentQueries.labelTotalsSql(scope))) {
            if (row.get("label") == null) continue;
            layerLabels.computeIfAbsent(row.get("task").toString(), key -> new LinkedHashMap<>())
                    .put(row.get("label").toString(), ((Number) row.get("itemCount")).intValue());
        }
        Map<String, Integer> keywords = new LinkedHashMap<>();
        for (Map<String, Object> row : repository.jdbc().queryForList(DocumentQueries.keywordTotalsSql(scope))) {
            if (row.get("itemText") == null) continue;
            keywords.put(row.get("itemText").toString(), ((Number) row.get("itemCount")).intValue());
        }
        long documentCount = countQuery(DocumentQueries.DOCUMENT_COUNT + scope);
        long savedCount = countQuery(DocumentQueries.SAVED_COUNT + scope);
        var recent = new LinkedHashMap<String, Map<String,Integer>>();
        for (var row : repository.jdbc().queryForList(DocumentQueries.recentEntitySql(scope))) {
            var counts = recent.computeIfAbsent(row.get("id").toString(), key -> new LinkedHashMap<>());
            if (row.get("label") != null)
                counts.put(row.get("label").toString(), ((Number) row.get("itemCount")).intValue());
        }
        return statisticsResult(List.copyOf(recent.values()), (int) documentCount, (int) savedCount, (int) countQuery(DocumentQueries.ANNOTATED_COUNT + scope), itemCounts, coverage, layerLabels, keywords);
    }

    private long countQuery(String sql) {
        Long value = repository.jdbc().queryForObject(sql, Long.class);
        return value == null ? 0 : value;
    }

    private static Map<String, Object> statisticsResult(List<Map<String,Integer>> recent, int documentCount, int savedCount, int annotatedCount,
            Map<String, Integer> itemCounts, Map<String, Integer> coverage,
            Map<String, Map<String, Integer>> layerLabels, Map<String, Integer> keywords) {
        List<Map<String, Object>> topKeywords = keywords.entrySet().stream()
                .sorted(Map.Entry.<String, Integer>comparingByValue().reversed().thenComparing(Map.Entry.comparingByKey()))
                .limit(220).map(entry -> Map.<String, Object>of("itemText", entry.getKey(), "count", entry.getValue())).toList();
        return Map.of("recentEntities",recent,"documentCount", documentCount, "savedCount", savedCount, "annotatedCount", annotatedCount, "itemCounts", itemCounts,
                "coverage", coverage, "layerLabels", layerLabels, "entityLabels", layerLabels.getOrDefault("ner", Map.of()),
                "posLabels", layerLabels.getOrDefault("pos", Map.of()), "keywords", topKeywords);
    }

    /**
     * Historical implementation, kept as the fallback and as the reference for the consistency
     * test. Loads every visible document's current {@code layersJson} and aggregates in Java.
     */
    public Map<String, Object> statisticsFromJson() {
        List<Map<String, Object>> rows = repository.jdbc().queryForList("SELECT d.id,s.layersJson FROM textDocument d LEFT JOIN annotationSnapshot s ON s.id=d.currentSnapshotId AND s.revisionId=d.currentRevisionId WHERE d.archived=FALSE AND " + scope() + " ORDER BY s.createdAt DESC,d.id");
        var recent = new ArrayList<Map<String,Integer>>();
        Map<String, Integer> itemCounts = new LinkedHashMap<>(), coverage = new LinkedHashMap<>(), keywords = new LinkedHashMap<>();
        Map<String, Map<String, Integer>> layerLabels = new LinkedHashMap<>();
        int savedCount = 0;
        for (String task : TASKS) { itemCounts.put(task, 0); coverage.put(task, 0); }
        for (Map<String, Object> row : rows) {
            JsonNode layers = repository.parse(row.get("layersJson"));
            Map<String,Integer> counts = new LinkedHashMap<>();
            if (!layers.isNull()) {
                savedCount++;
                recent.add(counts);
            }
            for (String task : itemCounts.keySet()) {
                JsonNode layer = layers.path(task);
                if (!"success".equals(layer.path("status").asText()) || SnapshotReviewState.unresolved(layers,task)) continue;
                coverage.merge(task, 1, Integer::sum);
                JsonNode items = layer.path("result").path("items"); itemCounts.merge(task, items.size(), Integer::sum);
                for (JsonNode item : items) {
                    if (task.equals("ner")) {
                        counts.merge(item.path("label").asText(), 1, Integer::sum);
                    }
                    if (item.hasNonNull("label")) layerLabels.computeIfAbsent(task, key -> new LinkedHashMap<>()).merge(item.path("label").asText(), 1, Integer::sum);
                    if (task.equals("keywords")) keywords.merge(item.path("itemText").asText(), item.path("spans").size(), Integer::sum);
                }
            }
        }
        return statisticsResult(recent,rows.size(), savedCount, (int) countQuery(DocumentQueries.ANNOTATED_COUNT + scope()), itemCounts, coverage, layerLabels, keywords);
    }
}
