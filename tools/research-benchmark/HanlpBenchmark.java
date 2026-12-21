package io.semanote.agent;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.io.PrintWriter;
import java.nio.charset.StandardCharsets;

/** Calls the application's unmodified Java enrichment step, no database or Spring server needed. */
public final class HanlpBenchmark {
    public static void main(String[] args) throws Exception {
        var mapper = new ObjectMapper();
        var lines = new BufferedReader(new InputStreamReader(System.in, StandardCharsets.UTF_8));
        var output = new PrintWriter(System.out, true, StandardCharsets.UTF_8);
        for (String line; (line = lines.readLine()) != null;) {
            ObjectNode envelope = (ObjectNode) mapper.readTree(line);
            long start = System.nanoTime();
            LocalMentions.enrich(envelope);
            ObjectNode result = mapper.createObjectNode();
            result.set("nlp", envelope.path("localNlp"));
            result.put("durationMs", (System.nanoTime() - start) / 1_000_000.0);
            output.println(mapper.writeValueAsString(result));
        }
    }
}
