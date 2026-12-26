package io.semanote.data;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.JsonNodeFactory;
import io.semanote.api.ApiFailure;

import java.util.UUID;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.stereotype.Repository;

/** Reads never allocate a conversation. Compare-and-swap avoids holding locks during remote I/O. */
@Repository
public class ConversationStore {
    private final WorkspaceRepository db;
    public ConversationStore(WorkspaceRepository db) { this.db = db; }

    public record ThreadView(String version, ArrayNode lines) {
        public void check(String expected) {
            if (!version.equals(expected)) throw conflict();
        }
        // A new endpoint or revision starts a fresh context without deleting visible history.
        public ArrayNode context(String endpoint, String revision) {
            var result = JsonNodeFactory.instance.arrayNode();
            for (int i = Math.max(0, lines.size()-24); i < lines.size(); i+=2) {
                var question = lines.get(i);
                if (!endpoint.equals(question.path("endpoint").asText()) ||
                    !revision.equals(question.path("revision").asText())) {
                    result.removeAll();
                    continue;
                }
                for (int index=i; index<i+2; index++) {
                    var line=lines.get(index);
                    result.addObject().put("role",line.path("role").asText()).put("text",line.path("text").asText());
                }
            }
            return result;
        }
    }

    public ThreadView read(String doc, String user) {
        var rows = db.jdbc().queryForList("SELECT turnVersion,historyJson FROM documentChat WHERE documentId=? AND userId=?",doc,user);
        if (rows.isEmpty()) return new ThreadView("",JsonNodeFactory.instance.arrayNode());
        var row=rows.getFirst();
        return new ThreadView(row.get("turnVersion").toString(),(ArrayNode)db.parse(row.get("historyJson")));
    }

    public String append(String doc, String user, ThreadView previous, JsonNode body, JsonNode answer, String endpoint) {
        var lines = previous.lines();
        // Only the latest proposal is actionable. Never forward its baseline or reasoning to a provider.
        if (!lines.isEmpty()) ((com.fasterxml.jackson.databind.node.ObjectNode)lines.get(lines.size()-1)).remove("proposal");
        while (lines.size() >= 80) { lines.remove(0); lines.remove(0); }
        lines.addObject().put("role","user").put("text",body.path("message").asText().trim())
            .put("revision",body.path("revisionId").asText()).put("endpoint",endpoint);
        var line=lines.addObject().put("role","assistant").put("text",answer.path("reply").asText())
            .put("model",body.path("model").asText());
        if (answer.hasNonNull("reasoning")) line.set("reasoning",answer.get("reasoning"));
        if (answer.has("task")) {
            var proposal=line.putObject("proposal");
            proposal.set("task",answer.get("task"));
            proposal.set("items",answer.get("items"));
            proposal.set("rowVersion",body.get("rowVersion"));
            proposal.set("revisionId",body.get("revisionId"));
            proposal.set("layers",body.get("layers"));
        }
        String version=UUID.randomUUID().toString();
        if (previous.version().isEmpty()) {
            try {
                db.jdbc().update("INSERT INTO documentChat(documentId,userId,turnVersion,historyJson) VALUES(?,?,?,?)",
                    doc,user,version,db.json(lines));
            } catch (DuplicateKeyException collision) { throw conflict(); }
        } else if (db.jdbc().update("UPDATE documentChat SET turnVersion=?,historyJson=? WHERE documentId=? AND userId=? AND turnVersion=?",
                version,db.json(lines),doc,user,previous.version()) != 1) throw conflict();
        return version;
    }

    public void clear(String doc,String user,String version) {
        if (db.jdbc().update("DELETE FROM documentChat WHERE documentId=? AND userId=? AND turnVersion=?",doc,user,version)!=1)
            throw conflict();
    }

    private static ApiFailure conflict() {
        return new ApiFailure(409,"chatConflict","会话已变化，请重新加载后再发送。");
    }
}
