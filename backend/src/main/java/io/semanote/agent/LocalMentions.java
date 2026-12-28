package io.semanote.agent;

import com.hankcs.hanlp.HanLP;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Set;

/** Offline hints only. No accepted labels or source strings in the in-memory cache. */
final class LocalMentions {
    private static final Set<String> TASKS = Set.of("ner", "relations", "events", "segmentation", "pos", "keywords", "errors");
    private static final LinkedHashMap<String, List<Hint>> CACHE = new LinkedHashMap<>(64, .75f, true);
    record Hint(int start, int end, String label) {}

    static void enrich(ObjectNode envelope) {
        JsonNode request = envelope.path("request");
        String mode = request.path("mode").asText("hybrid");
        boolean localOnly = "local".equals(mode);
        boolean hybrid = "hybrid".equals(mode);
        if ((!localOnly && !hybrid) || !"annotate".equals(envelope.path("action").asText()) ||
                (!localOnly && !envelope.path("remoteConsent").asBoolean(false))) return;
        for (JsonNode task : request.path("tasks")) {
            if (!(localOnly ? !"paragraphs".equals(task.asText()) : TASKS.contains(task.asText())) || "success".equals(envelope.path("previousResponse")
                    .path("layers").path(task.asText()).path("status").asText())) continue;
            String text = request.path("text").asText("");
            if (text.isBlank() || text.codePointCount(0, text.length()) > 10000) return;
            var local = envelope.putObject("localNlp");
            var stages = local.putObject("stages");
            var tasks = new HashSet<String>();
            request.path("tasks").forEach(requested -> tasks.add(requested.asText()));
            boolean ready = false;
            if (tasks.contains("segmentation") || tasks.contains("pos")) {
                ready |= runStage(local, stages, "tokens", () -> lexicalTokens(local, text));
            }
            if (tasks.contains("keywords")) {
                ready |= runStage(local, stages, "keywords", () -> keywords(local, text));
            }
            // Keep the existing entity evidence pass, including for local-rule
            // layers. A cache miss/fault is independent of lexical and keyword evidence.
            ready |= runStage(local, stages, "rows", () -> entityRows(local, text));
            local.put("engine", ready ? "hanlp-portable-1.8.6" : "unavailable");
            return;
        }
    }

    private static boolean runStage(ObjectNode local, ObjectNode stages, String key, Runnable action) {
        try {
            action.run();
            stages.put(key, "ready");
            return true;
        } catch (RuntimeException | LinkageError unavailable) {
            // Never expose a partial array or treat a failed stage as a valid empty answer.
            // No library error text: it can contain the user's source material.
            local.remove(key);
            if ("rows".equals(key)) local.remove("hit");
            if ("keywords".equals(key)) local.remove("keywordPhrases");
            stages.put(key, "unavailable");
            return false;
        }
    }

    private static void lexicalTokens(ObjectNode local, String text) {
        com.hankcs.hanlp.utility.Predefine.logger.setLevel(java.util.logging.Level.OFF);
        var tokens = local.putArray("tokens");
        for (var term : HanLP.newSegment().enableCustomDictionary(false).seg(text))
            tokens.addArray().add(term.word).add(String.valueOf(term.nature));
    }

    private static void keywords(ObjectNode local, String text) {
        com.hankcs.hanlp.utility.Predefine.logger.setLevel(java.util.logging.Level.OFF);
        var keywords = local.putArray("keywords");
        HanLP.extractKeyword(text, 15).forEach(keywords::add);
        if ("1".equals(System.getenv().getOrDefault("SMARK_LOCAL_KEYWORD_RANKER", System.getenv("SEMANOTE_LOCAL_KEYWORD_RANKER"))) &&
                text.codePointCount(0, text.length()) <= 1280) {
            // Phrases are lexical voting evidence only; they must not replace
            // the classic fallback if the optional extractor fails.
            try {
                var phrases = local.putArray("keywordPhrases");
                HanLP.extractPhrase(text, 20).stream().filter(text::contains).forEach(phrases::add);
            } catch (RuntimeException | LinkageError unavailable) {
                local.remove("keywordPhrases");
            }
        }
    }

    private static void entityRows(ObjectNode local, String text) {
        final String key;
        try {
            key = HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256")
                    .digest(text.getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException unavailable) {
            throw new IllegalStateException("Local entity cache digest unavailable", unavailable);
        }
        List<Hint> hints;
        synchronized (CACHE) { hints = CACHE.get(key); }
        local.put("hit", hints != null);
        if (hints == null) {
            hints = analyze(text);
            synchronized (CACHE) {
                CACHE.put(key, hints);
                if (CACHE.size() > 64) CACHE.remove(CACHE.keySet().iterator().next());
            }
        }
        var rows = local.putArray("rows");
        for (Hint h : hints) rows.addArray().add(h.start()).add(h.end()).add(h.label());
    }

    private static List<Hint> analyze(String text) {
        // Library diagnostics may contain user text. Expose only the engine status.
        com.hankcs.hanlp.utility.Predefine.logger.setLevel(java.util.logging.Level.OFF);
        var segment = HanLP.newSegment().enableCustomDictionary(false).enableOffset(true)
                .enableNameRecognize(true).enablePlaceRecognize(true).enableOrganizationRecognize(true);
        var hints = new ArrayList<Hint>();
        int previous = 0, offset = 0;
        for (var term : segment.seg(text)) {
            int index = term.offset;
            if (index < previous || !text.startsWith(term.word, index)) continue;
            String tag = String.valueOf(term.nature);
            String label = tag.startsWith("nr") ? "PERSON" : tag.startsWith("ns") ? "LOCATION" :
                    tag.startsWith("nt") ? "ORGANIZATION" : tag.equals("t") ? "TIME" : null;
            int length = term.word.codePointCount(0, term.word.length());
            if (label == null || length < 2 || length > 64) continue;
            offset += text.codePointCount(previous, index);
            previous = index;
            hints.add(new Hint(offset, offset + length, label));
        }
        return List.copyOf(hints);
    }
}
