package io.smark.agent;

import static org.junit.jupiter.api.Assertions.*;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;

class LocalMentionsTest {
    @Test void portableModelUsesCodePointsAndOnlyStoresPositions() {
        var mapper = new ObjectMapper();
        var input = mapper.createObjectNode().put("action", "annotate").put("remoteConsent", true);
        String text = "🌿张三在北京工作。\r\n李四也在北京工作。";
        var request = input.putObject("request").put("text", text);
        request.putArray("tasks").add("ner");
        LocalMentions.enrich(input);
        var local = input.path("localNlp");
        assertEquals("hanlp-portable-1.8.6", local.path("engine").asText());
        int count = 0;
        for (var hint : local.path("rows")) {
            String word = text.substring(text.offsetByCodePoints(0, hint.get(0).asInt()),
                    text.offsetByCodePoints(0, hint.get(1).asInt()));
            if (word.equals("北京") && hint.get(2).asText().equals("LOCATION")) count++;
        }
        assertEquals(2, count);
        assertFalse(local.toString().contains("北京"));
        LocalMentions.enrich(input);
        assertTrue(input.path("localNlp").path("hit").asBoolean());
    }
    @Test void hybridKeywordPreparationRespectsModeAndConsent() {
        var mapper = new ObjectMapper();
        var input = mapper.createObjectNode().put("action", "annotate").put("remoteConsent", false);
        var request = input.putObject("request").put("mode","hybrid").put("text","科研团队调试光纤传感器。");
        request.putArray("tasks").add("keywords");
        LocalMentions.enrich(input);
        assertFalse(input.has("localNlp"));
        input.put("remoteConsent",true);
        request.put("mode","model");
        LocalMentions.enrich(input);
        assertFalse(input.has("localNlp"));
        request.put("mode","hybrid");
        LocalMentions.enrich(input);
        var local=input.path("localNlp");
        assertTrue(local.path("keywords").size()>0);
        assertFalse(local.has("tokens"));
    }
    @Test void localModeRunsHanlpThroughActualNodeBridgeWithoutConsent() {
        var mapper = new ObjectMapper();
        var input = mapper.createObjectNode().put("action", "annotate").put("remoteConsent", false);
        var request = input.putObject("request").put("mode","local").put("requestId","mode-test")
                .put("revisionId","mode-revision").put("text","张三今天在北京市工作。");
        request.putArray("tasks").add("keywords").add("pos").add("ner").add("paragraphs");
        var project = java.nio.file.Path.of("").toAbsolutePath();
        if (!java.nio.file.Files.exists(project.resolve("agent/bridge.mjs"))) project = project.getParent();
        var output = new AgentBridge(mapper,project.toString(),"node").invoke(input,true);
        assertEquals("success", output.path("status").asText(),output.toPrettyString());
        assertEquals(0,output.path("execution").path("networkCalls").asInt(-1));
        assertTrue(output.path("layers").path("pos").path("result").path("items").size()>0);
        assertTrue(output.path("layers").path("keywords").path("result").path("items").size()>0);
    }
    @Test void localKeywordOnlyCapsActualHanlpOutputWithoutLosingTheLayer() {
        var mapper = new ObjectMapper();
        var input = mapper.createObjectNode().put("action", "annotate").put("remoteConsent", false);
        var request = input.putObject("request").put("mode","local").put("requestId","long-keywords")
                .put("revisionId","keyword-revision").put("text",
                    "科研团队在实验室调试卫星天线、光纤传感器和数据采集系统，记录振动、温度与辐射。"
                    + "工程师在控制中心检查频谱、信道、误差和噪声，分析算法、模型、通信、信号、带宽、功率及延迟。"
                    + "学生整理实验报告、建立数据库、比较滤波器和放大器，观察电路、电流、电压及电阻。");
        request.putArray("tasks").add("keywords");
        LocalMentions.enrich(input);
        assertTrue(input.path("localNlp").path("keywords").size() > 10,"fixture must reproduce tooManyKeywords");
        var project = java.nio.file.Path.of("").toAbsolutePath();
        if (!java.nio.file.Files.exists(project.resolve("agent/bridge.mjs"))) project = project.getParent();
        var output = new AgentBridge(mapper,project.toString(),"node").invoke(input,true);
        var layer = output.path("layers").path("keywords");
        assertEquals("success",layer.path("status").asText(),output.toPrettyString());
        assertEquals(10,layer.path("result").path("items").size());
        assertEquals(0,output.path("execution").path("networkCalls").asInt(-1));
    }
}
