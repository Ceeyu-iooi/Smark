package io.semanote.agent;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;

/** Local stdin only. Reuse the same HanLP extraction as a workspace request. */
public final class CorpusHints {
    public static void main(String[] args) throws Exception {
        System.setOut(new java.io.PrintStream(System.out, true, StandardCharsets.UTF_8));
        var json = new ObjectMapper();
        var input = new BufferedReader(new InputStreamReader(System.in, StandardCharsets.UTF_8));
        for (String line; (line = input.readLine()) != null;) {
            var message = (ObjectNode) json.readTree(line);
            LocalMentions.enrich(message);
            System.out.println(json.writeValueAsString(message.path("localNlp")));
        }
    }
}
