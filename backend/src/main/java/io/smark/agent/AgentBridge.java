package io.smark.agent;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.function.Consumer;
import java.io.ByteArrayOutputStream;
import java.io.BufferedInputStream;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;
import io.smark.api.ApiFailure;

/** Executes a fixed local program, with JSON through pipes and no command shell. */
@Component
public class AgentBridge {
    private static final ExecutorService IO_POOL = Executors.newVirtualThreadPerTaskExecutor();
    private final ObjectMapper mapper;
    private final Path projectRoot;
    private final String node;

    public AgentBridge(ObjectMapper mapper, @Value("${smark.project-root}") String projectRoot,
                       @Value("${smark.node:node}") String node) {
        this.mapper = mapper;
        this.projectRoot = Path.of(projectRoot).toAbsolutePath().normalize();
        this.node = node;
    }

    public JsonNode invoke(Object envelope, boolean remote) {
        return invoke(envelope, remote, event -> {});
    }

    public JsonNode invoke(Object envelope, boolean remote, Consumer<JsonNode> onProgress) {
        return invoke(envelope,remote,onProgress,null);
    }

    /** In chat mode closing stdin cancels the provider while allowing usage logs to finish. */
    public JsonNode invoke(Object envelope, boolean remote, Consumer<JsonNode> onProgress, Consumer<Runnable> register) {
        Process process = null;
        CompletableFuture<byte[]> output = null;
        try {
            if (remote) {
                com.fasterxml.jackson.databind.node.ObjectNode input = mapper.valueToTree(envelope);
                String mode = input.path("request").path("mode").asText("hybrid");
                if (!"model".equals(mode)) LocalMentions.enrich(input);
                envelope = input;
            }
            process = new ProcessBuilder(node, "agent/bridge.mjs", register == null ? "single" : "chat")
                    .directory(projectRoot.toFile()).redirectError(ProcessBuilder.Redirect.DISCARD).start();
            Process activeProcess = process;
            output = CompletableFuture.supplyAsync(() -> {
                try (var stream = new BufferedInputStream(activeProcess.getInputStream())) {
                    ByteArrayOutputStream line = new ByteArrayOutputStream();
                    byte[] result = new byte[0];
                    long total = 0;
                    for (int character; (character = stream.read()) != -1;) {
                        if (++total > 16 * 1024 * 1024) throw new IOException("Output limit");
                        if (character != '\n') { line.write(character); continue; }
                        byte[] bytes = line.toByteArray(); line.reset();
                        if (new String(bytes, StandardCharsets.UTF_8).isBlank()) continue;
                        JsonNode message = mapper.readTree(bytes);
                        if (message != null && "progress".equals(message.path("event").asText())) onProgress.accept(message);
                        else result = bytes;
                    }
                    if (line.size() > 0) {
                        byte[] trailing = line.toByteArray();
                        if (!new String(trailing, StandardCharsets.UTF_8).isBlank()) result = trailing;
                    }
                    return result;
                } catch (Exception exception) {
                    activeProcess.destroyForcibly();
                    throw new IllegalStateException(exception);
                }
            }, IO_POOL);
            try {
                var input = process.getOutputStream();
                input.write(mapper.writeValueAsBytes(envelope));
                if (register == null) input.close();
                else {
                    input.write(10);
                    input.flush();
                    register.accept(() -> {
                        try { input.close(); } catch (IOException ignored) { activeProcess.destroyForcibly(); }
                    });
                }
            } catch (IOException ignored) {
                // Child may exit early with a structured JSON error on stdout (e.g. inputTooLarge).
            }
            if (!process.waitFor(remote ? 4000 : 20, TimeUnit.SECONDS)) {
                process.destroyForcibly();
                awaitOutput(output);
                throw new ApiFailure(503, "agentTimeout", "调用超时，未自动重发；请核对后显式重试。");
            }
            byte[] bytes = output.get(5, TimeUnit.SECONDS);
            if (bytes.length > 8 * 1024 * 1024) throw new IOException("Output limit");
            JsonNode result = mapper.readTree(new String(bytes, StandardCharsets.UTF_8));
            if (process.exitValue() != 0 || result == null || result.has("error")) {
                throw new ApiFailure(400, "invalidAnnotation", result != null && result.has("error")
                        ? result.path("error").path("message").asText("标注未通过校验。") : "智能体未返回有效数据。");
            }
            return result;
        } catch (ApiFailure failure) { throw failure; }
        catch (Exception exception) {
            if (exception instanceof InterruptedException) Thread.currentThread().interrupt();
            if (process != null && process.isAlive()) process.destroyForcibly();
            awaitOutput(output);
            throw new ApiFailure(503, "agentUnavailable", "智能体暂不可用，请检查本地 Node.js 与模型配置。");
        } finally { if (process != null && process.isAlive()) process.destroyForcibly(); }
    }

    private static void awaitOutput(CompletableFuture<byte[]> output) {
        if (output == null) return;
        try { output.get(2, TimeUnit.SECONDS); }
        catch (InterruptedException interrupted) { Thread.currentThread().interrupt(); }
        catch (Exception ignored) { /* Process was forcibly terminated; ignore reader failure. */ }
    }
}
