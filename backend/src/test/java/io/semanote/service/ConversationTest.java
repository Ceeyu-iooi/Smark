package io.semanote.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import io.semanote.api.ApiFailure;
import io.semanote.data.ConversationStore.ThreadView;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

class ConversationTest {
    @Test void branchesNeverShareMessagesOrConsumeEachOthersContextWindow() {
        var lines = new ObjectMapper().createArrayNode();
        for (int i=0; i<30; i++) {
            lines.addObject().put("endpoint","a").put("revision","r").put("role","user")
                .put("thread",i%2==0?"first":"second").put("text","q"+i);
            lines.addObject().put("role","assistant").put("text","a"+i);
        }
        var view=new ThreadView("version",lines);
        assertTrue(view.context("a","r").isEmpty());
        var window=view.context("a","r","first");
        assertEquals(24,window.size());
        assertEquals("q6",window.get(0).path("text").asText());
        assertEquals("a28",window.get(23).path("text").asText());
        assertFalse(window.toString().contains("q29"));
    }
    @Test void contextNeverCrossesProviderOrRevisionOrReplaysReasoning() {
        ArrayNode lines=new ObjectMapper().createArrayNode();
        for (int i=0; i<15; i++) {
            lines.addObject().put("role","user").put("revision","r").put("endpoint","a").put("text","q"+i);
            lines.addObject().put("role","assistant").put("text","ok").put("reasoning","private");
        }
        var view=new ThreadView("v",lines);
        assertThrows(ApiFailure.class,()->view.check("old"));
        assertEquals(24,view.context("a","r").size());
        assertFalse(view.context("a","r").toString().contains("private"));
        assertTrue(view.context("b","r").isEmpty());
        assertTrue(view.context("a","new").isEmpty());

        ((com.fasterxml.jackson.databind.node.ObjectNode)lines.get(28)).put("endpoint","b");
        assertTrue(view.context("a","r").isEmpty());
        assertEquals(2,view.context("b","r").size());
    }
}
