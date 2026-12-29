package io.smark.service;

import com.fasterxml.jackson.databind.JsonNode;
import io.smark.api.ApiFailure;
import io.smark.data.WorkspaceRepository;
import io.smark.data.DocumentQueries;
import jakarta.annotation.PostConstruct;
import jakarta.servlet.http.HttpServletRequest;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.time.Instant;
import java.util.*;
import javax.crypto.SecretKeyFactory;
import javax.crypto.spec.PBEKeySpec;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.web.context.request.RequestContextHolder;
import org.springframework.web.context.request.ServletRequestAttributes;

/** Server sessions and assignment state machine; credentials never enter business receipts. */
@Service
@org.springframework.boot.sql.init.dependency.DependsOnDatabaseInitialization
public class CollaborationService {
    private static final String AUTO_CLAIM_NOTE = "首次标注自动认领";
    private final WorkspaceRepository repository;
    private final TransactionTemplate transaction;
    public final boolean enabled;
    private final String bootstrapPassword;
    @Value("${smark.demo-member-password:}") private String demoMemberPassword = "";
    private final SecureRandom random = new SecureRandom();
    public CollaborationService(WorkspaceRepository repository, PlatformTransactionManager manager,
            @Value("${smark.auth-enabled:true}") boolean enabled,
            @Value("${smark.bootstrap-password:}") String bootstrapPassword) {
        this.repository=repository; this.transaction=new TransactionTemplate(manager);
        this.enabled=enabled; this.bootstrapPassword=bootstrapPassword;
    }
    @PostConstruct public void bootstrap() {
        if (!enabled) { avatar("local"); return; }
        if (repository.jdbc().queryForObject("SELECT COUNT(*) FROM workspaceUser", Long.class)==0) {
            validatePassword(bootstrapPassword);
            transaction.executeWithoutResult(status -> {
                String sql="INSERT INTO workspaceUser(id,username,passwordHash,role,createdAt) VALUES (?,?,?,?,?)";
                repository.jdbc().update(sql,WorkspaceService.identity(),"admin",passwordHash(bootstrapPassword),"admin",WorkspaceService.now());
                if (!demoMemberPassword.isBlank()) {
                    validatePassword(demoMemberPassword);
                    repository.jdbc().update(sql,WorkspaceService.identity(),"member",passwordHash(demoMemberPassword),"member",WorkspaceService.now());
                }
            });
        }
        repository.jdbc().update("UPDATE workspaceUser SET role='member' WHERE role IN ('annotator','reviewer')");
        repository.jdbc().update("INSERT IGNORE INTO workspaceAvatar SELECT id,FLOOR(RAND()*8) FROM workspaceUser");
    }
    private int avatar(String id) {
        repository.jdbc().update("INSERT IGNORE INTO workspaceAvatar VALUES (?,?)",id,random.nextInt(8));
        return repository.jdbc().queryForObject("SELECT avatar FROM workspaceAvatar WHERE userId=?",Integer.class,id);
    }
    public Object profile() {
        var user = new java.util.LinkedHashMap<>(current());
        String id = user.get("id").toString();
        // Bootstrap and account creation already provision avatars. Reading a session should not write.
        var avatars = repository.jdbc().queryForList("SELECT v.avatar,p.revision AS avatarRevision FROM workspaceAvatar v LEFT JOIN workspaceAvatarUpload p ON p.userId=v.userId WHERE v.userId=?", id);
        user.put("avatar", avatars.isEmpty() ? avatar(id) : avatars.getFirst().get("avatar"));
        if (!avatars.isEmpty() && avatars.getFirst().get("avatarRevision") != null)
            user.put("avatarRevision", avatars.getFirst().get("avatarRevision"));
        user.put("seenEditions", repository.jdbc().queryForList(
                "SELECT edition FROM workspaceNotice WHERE userId=?", String.class, id));
        return user;
    }
    public String checkAccount(String expectedUserId) {
        String id = current().get("id").toString();
        if (!id.equals(expectedUserId)) throw new ApiFailure(409,"sessionChanged","账号已切换，请刷新工作台。");
        return id;
    }
    public void acknowledgeNotice(String edition, String expectedUserId) {
        String id=checkAccount(expectedUserId);
        // Only published bulletin identifiers can be recorded, never arbitrary browser input.
        if (edition==null || !edition.matches("0\\.1\\.3\\.1-(?:[2-9]|1[0-2])|0\\.1\\.4-0|workspace-0[12]"))
            throw new ApiFailure(400,"invalidEdition","请刷新后查看更新日志。");
        repository.jdbc().update("INSERT IGNORE INTO workspaceNotice(userId,edition) VALUES (?,?)",
                id, edition);
    }

    public Object changeAvatar(JsonNode body) {
        var value = body.path("avatar");
        if (!value.isIntegralNumber() || !value.canConvertToInt() || value.asInt()<0 || value.asInt()>7)
            throw new ApiFailure(400,"invalidAvatar","请选择素材库中的头像。");
        String id = current().get("id").toString();
        if (body.has("userId")) checkAccount(body.path("userId").asText());
        transaction.executeWithoutResult(status -> {
            lockAvatar(id);
            repository.jdbc().update("UPDATE workspaceAvatar SET avatar=? WHERE userId=?",value.asInt(),id);
            repository.jdbc().update("DELETE FROM workspaceAvatarUpload WHERE userId=?",id);
        });
        return profile();
    }
    private void lockAvatar(String id) {
        // A duplicate-key no-op acquires the exclusive row lock immediately, avoiding competing lock upgrades.
        repository.jdbc().update("INSERT INTO workspaceAvatar(userId,avatar) VALUES (?,0) ON DUPLICATE KEY UPDATE avatar=avatar",id);
    }
    public Object uploadAvatar(String expectedId, byte[] png) {
        String id = checkAccount(expectedId);
        transaction.executeWithoutResult(status -> {
            lockAvatar(id);
            repository.jdbc().update("REPLACE INTO workspaceAvatarUpload(userId,revision,imagePng) VALUES (?,?,?)",
                    id,UUID.randomUUID().toString(),png);
        });
        return profile();
    }
    public byte[] avatarImage(String userId,String revision) {
        current();
        var images = repository.jdbc().queryForList("SELECT imagePng FROM workspaceAvatarUpload WHERE userId=? AND revision=?",byte[].class,userId,revision);
        if (images.isEmpty()) throw new ApiFailure(404,"avatarNotFound","头像已更新，请刷新。");
        return images.getFirst();
    }
    public Map<String,Object> current() {
        if (!enabled) return Map.of("id","local","username","本机工作区","role","admin","authEnabled",false);
        if (!(RequestContextHolder.getRequestAttributes() instanceof ServletRequestAttributes attributes)) return null;
        Object user=attributes.getRequest().getAttribute("smark.user");
        if (user==null) throw new ApiFailure(401,"loginRequired","请登录后继续。");
        @SuppressWarnings("unchecked") Map<String,Object> result=(Map<String,Object>)user;
        return result;
    }
    public boolean administrator() { var user=current(); return user==null || "admin".equals(user.get("role")); }
    public void requireAdmin() { if (!administrator()) denied(); }
    public static void denied() { throw new ApiFailure(403,"accessDenied","当前账号无权执行此操作。"); }
    public Map<String,Object> authenticate(HttpServletRequest request) {
        if (!enabled) return current();
        String token="";
        if (request.getCookies()!=null) for (var cookie:request.getCookies()) if ("semanote_session".equals(cookie.getName())) token=cookie.getValue();
        if (!token.matches("[a-f0-9]{64}")) return null;
        var rows=repository.jdbc().queryForList("SELECT u.id,u.username,u.role FROM workspaceSession s JOIN workspaceUser u ON u.id=s.userId WHERE s.tokenHash=? AND s.expiresAt>? AND u.active=TRUE", digest(token), Instant.now().toEpochMilli());
        if (rows.isEmpty()) return null;
        var user=rows.getFirst(); user.put("authEnabled",true); request.setAttribute("smark.user",user); return user;
    }
    public String login(JsonNode body) {
        String username=body.path("username").asText(""); String password=body.path("password").asText("");
        if (username.length()>64 || password.length()>256) throw new ApiFailure(401,"invalidLogin","账号或密码不正确。");
        var rows=repository.jdbc().queryForList("SELECT * FROM workspaceUser WHERE username=? AND active=TRUE",username);
        // Missing users still pay password derivation cost to reduce username timing disclosure.
        String stored=rows.isEmpty()? dummyHash:rows.getFirst().get("passwordHash").toString();
        if (!verify(password,stored) || rows.isEmpty()) throw new ApiFailure(401,"invalidLogin","账号或密码不正确。");
        byte[] bytes=new byte[32]; random.nextBytes(bytes); String token=HexFormat.of().formatHex(bytes);
        repository.jdbc().update("DELETE FROM workspaceSession WHERE expiresAt<=?",Instant.now().toEpochMilli());
        repository.jdbc().update("INSERT INTO workspaceSession(tokenHash,userId,expiresAt) VALUES (?,?,?)",digest(token),rows.getFirst().get("id"),Instant.now().plusSeconds(28800).toEpochMilli());
        return token;
    }
    private final String dummyHash=passwordHash("not-a-real-account-password");
    public void logout(HttpServletRequest request) {
        if(request.getCookies()!=null) for(var cookie:request.getCookies()) if("semanote_session".equals(cookie.getName())) repository.jdbc().update("DELETE FROM workspaceSession WHERE tokenHash=?",digest(cookie.getValue()));
    }
    public List<Map<String,Object>> users() { requireAdmin(); return repository.jdbc().queryForList("SELECT u.id,u.username,u.role,u.active,u.createdAt,v.avatar,p.revision AS avatarRevision FROM workspaceUser u LEFT JOIN workspaceAvatar v ON v.userId=u.id LEFT JOIN workspaceAvatarUpload p ON p.userId=u.id WHERE active=TRUE ORDER BY username"); }
    public Object createUser(JsonNode body) {
        requireAdmin(); String username=body.path("username").asText(""); String password=body.path("password").asText(""); String role=body.path("role").asText("");
        if(!username.matches("[A-Za-z0-9_.-]{3,64}") || !Set.of("admin","member").contains(role)) throw new ApiFailure(400,"invalidUser","账号需为 3–64 位英文、数字或 ._-，请选择有效角色。");
        validatePassword(password); String id=WorkspaceService.identity();
        try { repository.jdbc().update("INSERT INTO workspaceUser(id,username,passwordHash,role,createdAt) VALUES (?,?,?,?,?)",id,username,passwordHash(password),role,WorkspaceService.now()); }
        catch(org.springframework.dao.DuplicateKeyException exception) { throw new ApiFailure(409,"duplicateUser","该账号已存在。"); }
        return Map.of("id",id,"username",username,"role",role,"avatar",avatar(id));
    }
    /** Every authenticated member can use the shared workspace. Dispatch stays admin-only. */
    public String scope(String alias) { current(); return "1=1"; }
    public void requireRead(String documentId) { current(); }
    public void requireWrite(String documentId) { current(); }
    public Map<String,Boolean> permissions(String documentId) { current(); return Map.of("annotate",true,"editSource",true); }
    /** Preserve serialization with submission without limiting shared editing to assignees. */
    public void lockWrite(String documentId) {
        current();
        // All writes affecting annotation/assignment state acquire the document first.
        repository.one("SELECT id FROM textDocument WHERE id=? FOR UPDATE",documentId);
    }
    /** Identity from the authenticated request, never user-supplied task payload or worker thread. */
    String annotationActor() {
        var actor = enabled ? current() : null;
        return actor == null ? null : (String) actor.get("id");
    }

    record ClaimLock(boolean active, String reviewerId) {}

    /** Lock the active annotator and default reviewer together in ascending user ID order. */
    ClaimLock lockActiveAnnotator(String actor) {
        if (actor == null) return new ClaimLock(false, null);
        String candidate = defaultReviewer(actor);
        var db = repository.jdbc();
        List<String> locked = candidate == null
                ? db.queryForList("SELECT id FROM workspaceUser WHERE id=? AND active=TRUE FOR SHARE", String.class, actor)
                : db.queryForList("SELECT id FROM workspaceUser WHERE id IN (?,?) AND active=TRUE ORDER BY id FOR SHARE", String.class, actor, candidate);
        if (!locked.contains(actor)) return new ClaimLock(false, null);
        return new ClaimLock(true, candidate != null && locked.contains(candidate) ? candidate : null);
    }

    /** Call only inside the annotation transaction *after* locking the actor/reviewer then current document. */
    void claimLocked(String documentId, String actor, String reviewerId) {
        claimLocked(documentId, actor, reviewerId, WorkspaceService.now());
    }

    private void claimLocked(String documentId, String actor, String reviewerId, String timestamp) {
        var db = repository.jdbc();
        String assignment = WorkspaceService.identity();
        // A document's UNIQUE row is the source of truth. Duplicate means a manual dispatch or
        // a prior first annotator already owns it. Never overwrite ownership or reopen a task.
        db.update("""
            INSERT INTO annotationAssignment(id,documentId,assigneeId,reviewerId,state,rowVersion,updatedAt)
            VALUES (?,?,?,?,'assigned',1,?) ON DUPLICATE KEY UPDATE id=annotationAssignment.id
            """, assignment, documentId, actor, reviewerId, timestamp);
        db.update("""
            INSERT INTO assignmentEvent(id,assignmentId,actorId,fromState,toState,snapshotId,note,createdAt)
            SELECT ?,id,?,'','assigned','',?,? FROM annotationAssignment WHERE id=?
            """, WorkspaceService.identity(), actor, AUTO_CLAIM_NOTE, timestamp, assignment);
    }

    /** Reconcile only proven authors. Never reopen a retired task or reassign an explicit dispatch. */
    @org.springframework.context.event.EventListener(org.springframework.boot.context.event.ApplicationStartedEvent.class)
    public void reconcileOwnership() {
        if (!enabled) return;
        var db = repository.jdbc();
        // Rank ALL substantive snapshots and jobs per document BEFORE joining authors so a later
        // authenticated save or job can never steal earlier anonymous/legacy work.
        var authors = db.queryForList("""
            WITH events AS (
              SELECT s.documentId,s.revisionId,s.id AS sourceId,'snapshot' AS kind,s.createdAt
              FROM annotationSnapshot s
              JOIN JSON_TABLE(s.layersJson,'$.*'
                     COLUMNS (layerState VARCHAR(30) PATH '$.status' NULL ON EMPTY NULL ON ERROR, itemFound INT EXISTS PATH '$.result.items[0]')) layers
              JOIN textDocument d ON d.id=s.documentId AND d.currentRevisionId=s.revisionId
              WHERE d.archived=FALSE AND d.currentSnapshotId IS NOT NULL
                AND NOT EXISTS (SELECT 1 FROM annotationAssignment a WHERE a.documentId=d.id)
                AND NOT EXISTS (SELECT 1 FROM recycledAssignment a WHERE a.documentId=d.id)
                AND layerState='success' AND itemFound=1
              GROUP BY s.documentId,s.revisionId,s.id,s.createdAt
              UNION ALL
              SELECT j.documentId,j.revisionId,j.id AS sourceId,'job' AS kind,j.updatedAt AS createdAt
              FROM annotationJob j
              JOIN JSON_TABLE(j.responseJson,'$.layers.*'
                     COLUMNS (layerState VARCHAR(30) PATH '$.status' NULL ON EMPTY NULL ON ERROR, itemFound INT EXISTS PATH '$.result.items[0]')) layers
              JOIN textDocument d ON d.id=j.documentId AND d.currentRevisionId=j.revisionId
              WHERE d.archived=FALSE AND j.state IN ('success','partialFailure') AND j.responseJson IS NOT NULL
                AND NOT EXISTS (SELECT 1 FROM annotationAssignment a WHERE a.documentId=d.id)
                AND NOT EXISTS (SELECT 1 FROM recycledAssignment a WHERE a.documentId=d.id)
                AND layerState='success' AND itemFound=1
              GROUP BY j.documentId,j.revisionId,j.id,j.updatedAt
            ),
            ranked AS (
              SELECT documentId,revisionId,sourceId,kind,createdAt,
                     ROW_NUMBER() OVER(PARTITION BY documentId ORDER BY createdAt,kind DESC,sourceId) AS positionNo
              FROM events
            )
            SELECT e.documentId,e.revisionId,u.id AS authorId,e.createdAt
            FROM ranked e
            LEFT JOIN versionAuthorIdentity i ON e.kind='snapshot' AND i.versionId=e.sourceId
            LEFT JOIN versionAuthor v ON e.kind='snapshot' AND v.versionId=e.sourceId
            LEFT JOIN annotationJobAuthor proof ON e.kind='job' AND proof.jobId=e.sourceId
            JOIN workspaceUser u ON u.active=TRUE AND (
              (e.kind='snapshot' AND (i.userId=u.id OR
                (i.userId IS NULL AND BINARY v.username=BINARY u.username AND u.createdAt<=e.createdAt
                 AND NOT EXISTS (SELECT 1 FROM versionAuthor other JOIN versionAuthorIdentity stable
                     ON stable.versionId=other.versionId WHERE BINARY other.username=BINARY v.username AND stable.userId<>u.id))))
              OR (e.kind='job' AND proof.userId=u.id)
            )
            WHERE e.positionNo=1
            ORDER BY e.documentId,e.createdAt,u.id
            """);
        for (var row : authors) transaction.executeWithoutResult(status -> {
            String author=row.get("authorId").toString(), doc=row.get("documentId").toString();
            var claim = lockActiveAnnotator(author);
            if (!claim.active()) return;
            if (db.queryForList("SELECT id FROM textDocument WHERE id=? AND currentRevisionId=? AND archived=FALSE FOR UPDATE",
                    doc,row.get("revisionId")).isEmpty()) return;
            if (!db.queryForList("SELECT id FROM recycledAssignment WHERE documentId=? FOR SHARE",doc).isEmpty()) return;
            claimLocked(doc,author,claim.reviewerId(),row.get("createdAt").toString());
        });
        for (var row : db.queryForList("""
                SELECT a.id,a.assigneeId FROM annotationAssignment a JOIN textDocument d ON d.id=a.documentId
                WHERE a.reviewerId IS NULL AND d.archived=FALSE AND a.state='assigned'
                """)) transaction.executeWithoutResult(status -> {
            String reviewer=lockDefaultReviewer(row.get("assigneeId").toString());
            if (reviewer!=null) db.update("""
                    UPDATE annotationAssignment SET reviewerId=?,rowVersion=rowVersion+1
                    WHERE id=? AND reviewerId IS NULL AND state='assigned' AND assigneeId<>?
                    """,reviewer,row.get("id"),reviewer);
        });
    }

    public Object assignmentSummary() {
        String sharedScope=scope("d");
        return repository.jdbc().queryForMap("""
            SELECT COUNT(a.id) AS assigned, COUNT(CASE WHEN a.state='accepted' THEN 1 END) AS completed,
                   COUNT(CASE WHEN a.id IS NULL AND NOT (%1$s) THEN 1 END) AS unassigned,
                   COUNT(CASE WHEN a.id IS NULL AND (%1$s) THEN 1 END) AS unresolved, COUNT(*) AS total,
                   (SELECT COUNT(*) FROM workspaceUser WHERE active=TRUE) AS members
              FROM textDocument d LEFT JOIN annotationAssignment a ON a.documentId=d.id
             WHERE d.archived=FALSE AND
            """.formatted(DocumentQueries.HAS_ANNOTATION_WORK) + sharedScope);
    }

    // Preserve two-person acceptance for self-claimed work, including single-account installs.
    private String defaultReviewer(String actor) {
        var db = repository.jdbc();
        var candidates = db.queryForList("""
            SELECT id FROM workspaceUser WHERE active=TRUE AND id<>?
            ORDER BY CASE WHEN role='admin' AND username='admin' THEN 0 WHEN role='admin' THEN 1 ELSE 2 END,createdAt,id LIMIT 1
            """, String.class, actor);
        return candidates.isEmpty() ? null : candidates.getFirst();
    }

    private String lockDefaultReviewer(String actor) {
        String reviewer = defaultReviewer(actor);
        if (reviewer == null) return null;
        var db = repository.jdbc();
        var locked = db.queryForList("SELECT id FROM workspaceUser WHERE id=? AND active=TRUE FOR SHARE",
                                     String.class,reviewer);
        return locked.isEmpty() ? null : locked.getFirst();
    }

    public Object assignments() {
        var actor = current();
        var rows = repository.jdbc().queryForList("SELECT a.*,d.title,d.archived,d.currentSnapshotId,"+DocumentQueries.STATE_SQL+" AS annotationState,u.username AS assigneeName,COALESCE(r.username,'待指定') AS reviewerName FROM annotationAssignment a JOIN textDocument d ON d.id=a.documentId JOIN workspaceUser u ON u.id=a.assigneeId LEFT JOIN workspaceUser r ON r.id=a.reviewerId WHERE "+scope("d")+" ORDER BY a.updatedAt DESC,a.id");
        String user = actor == null ? "" : actor.get("id").toString();
        for (var row : rows) AssignmentFlow.describe(row,user);
        return rows;
    }
    /** Show actual actors only. Legacy assignments with no event have no known dispatcher. */
    public Object activity() {
        current();
        var events=repository.jdbc().queryForList("""
            SELECT e.id,e.createdAt,e.toState,u.username,u.id AS avatarUserId,v.avatar,p.revision AS avatarRevision,
                   d.title,d.id AS documentId,
                   CASE WHEN e.fromState='' AND e.toState='assigned' AND e.note=? AND e.actorId=a.assigneeId
                        THEN 1 ELSE 0 END AS autoClaim
            FROM assignmentEvent e JOIN annotationAssignment a ON a.id=e.assignmentId
            JOIN textDocument d ON d.id=a.documentId JOIN workspaceUser u ON u.id=e.actorId
            LEFT JOIN workspaceAvatar v ON v.userId=u.id
            LEFT JOIN workspaceAvatarUpload p ON p.userId=u.id
            ORDER BY e.createdAt DESC,e.id DESC LIMIT 30
            """, AUTO_CLAIM_NOTE);
        // MySQL CASE is numeric. The public projection is always a JSON boolean, never the note.
        for (var event : events)
            event.put("autoClaim", ((Number)event.get("autoClaim")).intValue()==1);
        return events;
    }
    public Object team() {
        current();
        return repository.jdbc().queryForList("SELECT u.id,u.username,u.role,v.avatar,p.revision AS avatarRevision FROM workspaceUser u LEFT JOIN workspaceAvatar v ON v.userId=u.id LEFT JOIN workspaceAvatarUpload p ON p.userId=u.id WHERE active=TRUE ORDER BY username");
    }
    // Serialize account changes. Deactivation preserves task and audit references.
    public Object updateUser(String id,JsonNode body) {
        requireAdmin();
        String actor=current().get("id").toString();
        if(actor.equals(id)) throw new ApiFailure(409,"selfChange","请其他管理员修改当前账号。");
        return transaction.execute(status -> {
            var db=repository.jdbc();
            // Lock all active admins and the target account together in ascending ID order.
            var locked=db.queryForList("SELECT id,role FROM workspaceUser WHERE active=TRUE AND (role='admin' OR id=?) ORDER BY id FOR UPDATE",id);
            boolean actorIsAdmin=locked.stream().anyMatch(r -> actor.equals(r.get("id")) && "admin".equals(r.get("role")));
            if(!actorIsAdmin) denied();
            if(locked.stream().noneMatch(r -> id.equals(r.get("id"))))
                throw new ApiFailure(404,"notFound","所选内容不存在，请刷新列表。");
            if(body.path("remove").asBoolean(false)) {
                if(!db.queryForList("SELECT id FROM annotationAssignment WHERE (assigneeId=? OR reviewerId=?) AND state<>'accepted' FOR UPDATE",id,id).isEmpty())
                    throw new ApiFailure(409,"unfinished","该成员仍有未完成任务，请先完成验收。");
                db.update("UPDATE workspaceUser SET active=FALSE WHERE id=?",id);
            } else {
                String name=body.path("username").asText(""), role=body.path("role").asText("");
                if(!name.matches("[A-Za-z0-9_.-]{3,64}") || !Set.of("admin","member").contains(role))
                    throw new ApiFailure(400,"invalidUser","请检查账号和角色。");
                try { db.update("UPDATE workspaceUser SET username=?,role=? WHERE id=?",name,role,id); }
                catch(org.springframework.dao.DuplicateKeyException e) {throw new ApiFailure(409,"duplicateUser","账号已占用。");}
                String password=body.path("password").asText("");
                if(!password.isEmpty()) {
                    validatePassword(password);
                    db.update("UPDATE workspaceUser SET passwordHash=? WHERE id=?",passwordHash(password),id);
                }
            }
            db.update("DELETE FROM workspaceSession WHERE userId=?",id);
            return Map.of("updated",true);
        });
    }
    public Object batch(JsonNode body) {
        requireAdmin();
        JsonNode ids=body.path("documentIds");
        if(!ids.isArray() || ids.isEmpty() || ids.size()>100)
            throw new ApiFailure(400,"invalidBatch","每批请选择 1 至 100 份文本。");
        return transaction.execute(status -> {
            // Acquire document locks in the same order across overlapping batches.
            var sorted = new java.util.TreeSet<String>();
            for (JsonNode id : ids) if (!id.isTextual() || !sorted.add(id.asText()))
                throw new ApiFailure(400,"invalidSelection","请选择不同的文本。");
            for (String id : sorted) insertAssignment(((com.fasterxml.jackson.databind.node.ObjectNode)body).deepCopy().put("documentId",id));
            return Map.of("assigned",ids.size());
        });
    }
    public Object assign(JsonNode body) {
        return transaction.execute(status -> insertAssignment(body));
    }
    private Object insertAssignment(JsonNode body) {
        requireAdmin(); String documentId=WorkspaceService.requiredText(body,"documentId"), assigneeId=WorkspaceService.requiredText(body,"assigneeId");
        String reviewerId = body.path("reviewerId").asText("").isBlank()
                ? defaultReviewer(assigneeId) : WorkspaceService.requiredText(body,"reviewerId");
        if (reviewerId == null) throw new ApiFailure(409,"reviewerRequired","请先添加另一位验收员。");
        if(assigneeId.equals(reviewerId)) throw new ApiFailure(400,"selfReview","标注员和验收员须为不同账号。");
        var lockedUsers=repository.jdbc().queryForList("SELECT id FROM workspaceUser WHERE id IN (?,?) AND active=TRUE ORDER BY id FOR UPDATE",assigneeId,reviewerId);
        if(lockedUsers.size()!=2) throw new ApiFailure(404,"notFound","所选内容不存在，请刷新列表。");
        repository.one("SELECT id FROM textDocument WHERE id=? AND archived=FALSE FOR UPDATE",documentId);
        if (repository.jdbc().queryForList("SELECT d.id FROM textDocument d WHERE d.id=? AND "
                + DocumentQueries.AVAILABLE,documentId).isEmpty())
            throw new ApiFailure(409,"alreadyAssigned","文本已分配或已有标注，请刷新后重新选择。");
        String id=WorkspaceService.identity();
        try { repository.jdbc().update("INSERT INTO annotationAssignment(id,documentId,assigneeId,reviewerId,state,rowVersion,updatedAt) VALUES (?,?,?,?,'assigned',1,?)",id,documentId,assigneeId,reviewerId,WorkspaceService.now()); }
        catch(org.springframework.dao.DuplicateKeyException exception) {throw new ApiFailure(409,"alreadyAssigned","该文本已有任务，请在现有任务中继续。");}
        var actor=current();
        if(actor!=null) repository.jdbc().update(
            "INSERT INTO assignmentEvent(id,assignmentId,actorId,fromState,toState,snapshotId,note,createdAt) VALUES (?,?,?,'','assigned','','',?)",
            WorkspaceService.identity(),id,actor.get("id"),WorkspaceService.now());
        return Map.of("id",id);
    }
    /** Pin the exact saved snapshot for each selected task. A stale row rolls the whole batch back. */
    public Object submitBatch(JsonNode body) {
        var rows = body.path("tasks");
        if (!rows.isArray() || rows.isEmpty() || rows.size() > 100)
            throw new ApiFailure(400,"invalidBatch","每批请选择 1 至 100 个已保存任务。");
        var selected = new LinkedHashMap<String, JsonNode>();
        for (var row : rows) {
            String id = WorkspaceService.requiredText(row, "id");
            WorkspaceService.requiredText(row, "expectedSnapshotId");
            WorkspaceService.expectedVersion(row);
            if (selected.putIfAbsent(id, row) != null)
                throw new ApiFailure(400,"invalidSelection","请不要重复选择同一任务。");
        }
        var user=current(); if(user==null) denied();
        String actor = user.get("id").toString();
        return transaction.execute(status -> {
            var claim = lockActiveAnnotator(actor);
            if (!claim.active()) denied();
            String reviewer = claim.reviewerId();
            // The archive, save and assignment paths all serialize on document IDs.
            // Resolve immutable assignment references before taking locks in document order.
            var ordered = new TreeMap<String, String>();
            selected.keySet().forEach(id -> ordered.put(assignmentDocument(id),id));
            if(ordered.size()!=selected.size()) throw taskConflict();
            for(var entry:ordered.entrySet()) {
                String id=entry.getValue();
                var row=selected.get(id);
                var document=lockTransitionDocument(entry.getKey());
                transitionLocked(actor,id,document,row,"submit","",reviewer);
            }
            return Map.of("submitted", selected.size());
        });
    }

    private static ApiFailure taskConflict() {
        return new ApiFailure(409,"versionConflict","任务已变化，请刷新后重试。");
    }

    private void lockTransitionActor(String actor) {
        // Account edits serialize before document/assignment writes. Audit rows reference this actor.
        if(repository.jdbc().queryForList("SELECT id FROM workspaceUser WHERE id=? AND active=TRUE FOR SHARE",actor).isEmpty()) denied();
    }

    private String assignmentDocument(String id) {
        var rows=repository.jdbc().queryForList("SELECT documentId FROM annotationAssignment WHERE id=?",String.class,id);
        if(rows.isEmpty()) throw taskConflict();
        return rows.getFirst();
    }

    private Map<String,Object> lockTransitionDocument(String documentId) {
        var rows=repository.jdbc().queryForList("SELECT * FROM textDocument WHERE id=? FOR UPDATE",documentId);
        if(rows.isEmpty()) throw taskConflict();
        var document=rows.getFirst();
        if(Boolean.TRUE.equals(document.get("archived")) || Integer.valueOf(1).equals(document.get("archived")))
            throw new ApiFailure(409,"archived","文本已进入回收站，任务不再有效，请刷新。");
        return document;
    }

    public Object transition(String id, JsonNode body) {
        var user=current(); if(user==null) denied();
        String actor=user.get("id").toString();
        String action=body.path("action").asText(""); String note=body.path("note").asText("").strip();
        ImportParser.validateUnicode(note);
        if(note.codePointCount(0,note.length())>1000) throw new ApiFailure(400,"invalidNote","验收意见不能超过 1000 个字符。");
        return transaction.execute(status -> {
            String reviewer = null;
            if ("submit".equals(action)) {
                var claim = lockActiveAnnotator(actor);
                if (!claim.active()) denied();
                reviewer = claim.reviewerId();
            } else {
                lockTransitionActor(actor);
            }
            var document=lockTransitionDocument(assignmentDocument(id));
            return transitionLocked(actor,id,document,body,action,note,reviewer);
        });
    }

    private Object transitionLocked(String actor,String id,Map<String,Object> document,JsonNode body,String action,String note,String defaultReviewer) {
        var rows=repository.jdbc().queryForList("SELECT * FROM annotationAssignment WHERE id=? AND documentId=? FOR UPDATE",id,document.get("id"));
        if(rows.isEmpty()) throw taskConflict();
        var assignment=rows.getFirst();
        if(((Number)assignment.get("rowVersion")).longValue()!=WorkspaceService.expectedVersion(body)) throw taskConflict();
        String state=assignment.get("state").toString(); String next=AssignmentFlow.next(assignment,actor,action);
        String snapshotId=Objects.toString(assignment.get("snapshotId"),"");
        if("submit".equals(action)) {
            snapshotId=Objects.toString(document.get("currentSnapshotId"),"");
            if(snapshotId.isEmpty()) throw new ApiFailure(409,"snapshotRequired","当前修订还没有快照，请先保存标注。");
            if("returned".equals(state) && snapshotId.equals(assignment.get("snapshotId")))
                throw new ApiFailure(409,"revisionRequired","请先按退回意见修改并保存新快照。");
            if(body.has("expectedSnapshotId") && !snapshotId.equals(body.path("expectedSnapshotId").asText("")))
                throw new ApiFailure(409,"snapshotChanged","共享标注已变化，请刷新并核对最新版本。");
            repository.one("SELECT id FROM annotationSnapshot WHERE id=? AND documentId=? AND revisionId=?",snapshotId,document.get("id"),document.get("currentRevisionId"));
        } else if("return".equals(action) && note.isEmpty()) {
            throw new ApiFailure(400,"noteRequired","退回时请填写修改意见。");
        }
        if ("submit".equals(action) && assignment.get("reviewerId")==null && defaultReviewer==null)
            throw new ApiFailure(409,"reviewerRequired","提交需要另一名活跃成员验收，请管理员先添加成员。");
        repository.jdbc().update("UPDATE annotationAssignment SET state=?,snapshotId=?,reviewNote=?,reviewerId=COALESCE(reviewerId,?),rowVersion=rowVersion+1,updatedAt=? WHERE id=?",next,snapshotId,note,defaultReviewer,WorkspaceService.now(),id);
        repository.jdbc().update("INSERT INTO assignmentEvent(id,assignmentId,actorId,fromState,toState,snapshotId,note,createdAt) VALUES (?,?,?,?,?,?,?,?)",WorkspaceService.identity(),id,actor,state,next,snapshotId,note,WorkspaceService.now());
        return Map.of("id",id,"state",next);
    }
    public Object events(String id) {
        var assignment=repository.one("SELECT documentId FROM annotationAssignment WHERE id=?",id); requireRead(assignment.get("documentId").toString());
        return repository.jdbc().queryForList("SELECT e.*,u.username FROM assignmentEvent e JOIN workspaceUser u ON u.id=e.actorId WHERE e.assignmentId=? ORDER BY e.createdAt,e.id",id);
    }
    private static void validatePassword(String value) { if(value.length()<12 || value.length()>256) throw new ApiFailure(400,"weakPassword","密码需为 12–256 个字符。"); }
    private static String derive(String password,byte[] salt) {
        try { return HexFormat.of().formatHex(SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256").generateSecret(new PBEKeySpec(password.toCharArray(),salt,210000,256)).getEncoded()); }
        catch(Exception exception) { throw new IllegalStateException("Password derivation unavailable"); }
    }
    private static String passwordHash(String password) { byte[] salt=new byte[16]; new SecureRandom().nextBytes(salt); return HexFormat.of().formatHex(salt)+":"+derive(password,salt); }
    private static boolean verify(String password,String stored) { var parts=stored.split(":"); return MessageDigest.isEqual(derive(password,HexFormat.of().parseHex(parts[0])).getBytes(java.nio.charset.StandardCharsets.US_ASCII),parts[1].getBytes(java.nio.charset.StandardCharsets.US_ASCII)); }
    private static String digest(String token) { try { return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(token.getBytes(java.nio.charset.StandardCharsets.UTF_8))); } catch(Exception exception){throw new IllegalStateException(exception);} }
}
