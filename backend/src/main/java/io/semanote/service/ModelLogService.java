package io.semanote.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

/** Metadata files are written atomically by the independent Node agent. */
@Service
public class ModelLogService {
    @org.springframework.beans.factory.annotation.Autowired
    private org.springframework.jdbc.core.JdbcTemplate jdbc;
    private final Path directory;
    private final ObjectMapper mapper;
    private final Map<Path, JsonNode> completed = new java.util.HashMap<>();

    private static final java.time.format.DateTimeFormatter SET_TIME =
            java.time.format.DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm").withZone(ZoneId.of("Asia/Shanghai"));
    private static String formatSetTime(String raw) {
        if (raw == null || raw.isBlank()) return "";
        try { return SET_TIME.format(Instant.parse(raw)); }
        catch (java.time.DateTimeException ignored) { return raw; }
    }
    private record LogSnapshot(List<JsonNode> rows, int unreadable) {}
    private synchronized LogSnapshot readRows() {
        List<JsonNode> rows = new ArrayList<>();
        int unreadable = 0;
        try {
            if (!Files.isDirectory(directory)) {
                completed.clear();
                return new LogSnapshot(rows, unreadable);
            }
            try (var paths = Files.list(directory)) {
                var files = paths.filter(path -> path.getFileName().toString().matches("[a-f0-9-]{36}\\.json")).toList();
                completed.keySet().retainAll(new java.util.HashSet<>(files));
                for (Path file : files) {
                    JsonNode stored = completed.get(file);
                    if (stored != null) { rows.add(stored); continue; }
                    try {
                        if (Files.size(file) > 65536) { unreadable++; continue; }
                        JsonNode parsed = mapper.readTree(Files.readAllBytes(file));
                        if (!(parsed instanceof com.fasterxml.jackson.databind.node.ObjectNode row)) { unreadable++; continue; }
                        if (!"local".equals(row.path("cache").asText())) {
                            var tokens = row.path("cachedTokens");
                            row.put("cache", !DeepSeekPricing.count(tokens) ? "unknown" : tokens.asLong() > 0 ? "hit" : "miss");
                        }
                        rows.add(row);
                        if (!"running".equals(row.path("state").asText())) completed.put(file, row);
                    } catch (java.io.IOException failure) { unreadable++; }
                }
            }
        } catch (java.io.IOException failure) {
            throw new io.semanote.api.ApiFailure(500, "logsUnavailable", "调用记录暂不可读。");
        }
        return new LogSnapshot(rows, unreadable);
    }
    public ModelLogService(ObjectMapper mapper,@Value("${smark.project-root}") String root){this.mapper=mapper;directory=Path.of(root).resolve(System.getenv().getOrDefault("SMARK_RUNTIME_ROOT", System.getenv().getOrDefault("SEMANOTE_RUNTIME_ROOT", "profile/runtime"))).resolve("model-logs");}
    // MySQL JSON strings use utf8mb4_bin, while the connection uses utf8mb4_0900_bin.
    // Classify the extracted fields here so no implicit collation comparison is needed.
    static String datasetKey(String batchId, String kind) {
        if (batchId != null && !batchId.isBlank() && !"null".equals(batchId)) return batchId;
        return "corpus".equals(kind) ? "corpus" : "manual";
    }

    /** Lightweight dashboard response: no row identifiers, document titles or log payloads. */
    public Map<String,Object> activityHours() {
        var snapshot = readRows();
        long[][] hourly = new long[168][7];
        for (var row : snapshot.rows()) addHour(hourly, row, DeepSeekPricing.value(row));
        return Map.of("hours", hourly, "unreadableCount", snapshot.unreadable());
    }

    private static void addHour(long[][] hourly, JsonNode row, Double value) {
        if (!"local".equals(row.path("cache").asText())) {
            try {
                var stamp = Instant.parse(row.path("startedAt").asText()).atZone(ZoneId.of("Asia/Shanghai"));
                long[] bin = hourly[24 * (stamp.getDayOfWeek().getValue() % 7) + stamp.getHour()];
                boolean tokensKnown = row.path("promptTokens").isNumber() && row.path("completionTokens").isNumber();
                if (tokensKnown) {
                    bin[0] += row.path("promptTokens").asLong() + row.path("completionTokens").asLong();
                    bin[4]++;
                }
                if (value != null) { bin[1] += Math.round(value * 1_000_000); bin[5]++; }
                if (row.path("durationMs").isNumber()) { bin[2] += row.path("durationMs").asLong(); bin[6]++; }
                bin[3]++;
            } catch (java.time.DateTimeException ignored) { /* A date alone has no hour. */ }
        }
    }

    public Object list(String provider,String model,String state,String cache,String query,int page,int size,String sort){
        return list(provider,model,state,cache,query,page,size,sort,"","","");
    }

    private static Comparator<JsonNode> order(String sort) {
        var field = sort.replaceFirst("^-","");
        Comparator<JsonNode> comparator = switch (field) {
            case "duration" -> Comparator.comparingLong(row -> row.path("durationMs").asLong());
            case "input" -> Comparator.comparingLong(row -> row.path("promptTokens").asLong());
            case "cache" -> Comparator.comparingLong(row -> row.path("cachedTokens").asLong());
            case "model","provider","state" -> Comparator.comparing(row -> row.path(field).asText());
            default -> Comparator.comparing(row -> row.path("startedAt").asText());
        };
        return (sort.startsWith("-") ? comparator : comparator.reversed())
                .thenComparing(row -> row.path("id").asText());
    }

    // Weight only comparable receipts. A missing provider field is not a cache miss.
    private static void addCacheSample(Map<String,Object> target, List<JsonNode> rows) {
        long input = 0, hits = 0;
        for (var row : rows) {
            if ("local".equals(row.path("cache").asText())) continue;
            var prompt = row.path("promptTokens");
            var cached = row.path("cachedTokens");
            if (!prompt.isNumber() || !cached.isNumber() || prompt.asLong() <= 0
                    || cached.asLong() < 0 || cached.asLong() > prompt.asLong()) continue;
            input += prompt.asLong();
            hits += cached.asLong();
        }
        target.put("measuredInput", input);
        target.put("measuredHits", hits);
    }

    public Object list(String provider,String model,String state,String cache,String query,int page,int size,
                       String sort,String dataset,String from,String until) {
        final Instant lower, upper;
        try {
            lower = from.isEmpty() ? Instant.MIN : Instant.parse(from);
            upper = until.isEmpty() ? Instant.MAX : Instant.parse(until);
        } catch (java.time.format.DateTimeParseException invalid) {
            throw new io.semanote.api.ApiFailure(400, "invalidRange", "请提供带时区的起止时间。");
        }
        if (!lower.isBefore(upper))
            throw new io.semanote.api.ApiFailure(400, "invalidRange", "结束时间须晚于开始时间。");
        var snapshot = readRows();
        Map<String,String> jobSets = new java.util.HashMap<>();
        Map<String,String> sets = new LinkedHashMap<>();
        if (jdbc != null && !snapshot.rows().isEmpty()) {
            jdbc.query("SELECT j.id, d.sourceJson->>'$.batchId', d.sourceJson->>'$.kind' FROM annotationJob j JOIN textDocument d ON j.documentId=d.id",
                    (org.springframework.jdbc.core.RowCallbackHandler) rs -> jobSets.put(rs.getString(1),datasetKey(rs.getString(2),rs.getString(3))));
            jdbc.query("SELECT id,fileName,createdAt FROM importBatch ORDER BY createdAt DESC",
                    (org.springframework.jdbc.core.RowCallbackHandler) rs -> sets.put(rs.getString(1),rs.getString(2)+" · "+formatSetTime(rs.getString(3))));
        }
        sets.put("corpus","内置示例");
        sets.put("manual","单独创建");
        sets.put("unknown","未关联文本");
        java.util.function.Function<JsonNode,String> group = row -> jobSets.getOrDefault(row.path("jobId").asText(""),"unknown");
        List<JsonNode> all = snapshot.rows();
        List<JsonNode> filtered=all.stream()
                .filter(row -> dataset.isEmpty() || dataset.equals(group.apply(row)))
                .filter(row -> {
                    if(from.isEmpty() && until.isEmpty()) return true;
                    try {
                        String time=row.path("startedAt").asText();
                        Instant call=time.length()==10 ? LocalDate.parse(time).atStartOfDay(ZoneId.of("Asia/Shanghai")).toInstant() : Instant.parse(time);
                        return !call.isBefore(lower) && call.isBefore(upper);
                    } catch(java.time.DateTimeException invalid) {return false;}
                })
                .filter(row->(provider.isEmpty()||provider.equals(row.path("provider").asText("")))&&(model.isEmpty()||model.equals(row.path("model").asText("")))&&(state.isEmpty()||state.equals(row.path("state").asText("")))&&(cache.isEmpty()||cache.equals(row.path("cache").asText(""))||("remote".equals(cache)&&!"local".equals(row.path("cache").asText(""))))&&(query.isEmpty()||(row.path("id").asText("")+row.path("jobId").asText("")+row.path("model").asText("")).contains(query))).sorted(order(sort)).toList();
        Map<String,Long> counts=new LinkedHashMap<>();for(String key:List.of("calls","localHits","failures","promptTokens","completionTokens","cachedTokens","durationMs","unknownUsage","unknownCacheUsage"))counts.put(key,0L);
        for(JsonNode row:filtered){boolean local="local".equals(row.path("cache").asText());counts.merge(local?"localHits":"calls",1L,Long::sum);if("failed".equals(row.path("state").asText()))counts.merge("failures",1L,Long::sum);if(!local&&(!row.path("promptTokens").isNumber()||!row.path("completionTokens").isNumber()))counts.merge("unknownUsage",1L,Long::sum);if(!local&&!row.path("cachedTokens").isNumber())counts.merge("unknownCacheUsage",1L,Long::sum);for(String key:List.of("promptTokens","completionTokens","cachedTokens","durationMs"))counts.merge(key,row.path(key).asLong(0),Long::sum);}
        int safeSize=Math.clamp(size,1,100),safePage=Math.max(1,page),start=(int)Math.min((long)(safePage-1)*safeSize,filtered.size());
        // Group the filtered call records by real job identity before applying table pagination.
        Map<String,List<JsonNode>> jobs = new LinkedHashMap<>();
        filtered.stream().filter(row -> !row.path("jobId").asText("").isBlank())
            .sorted(Comparator.comparing((JsonNode row) -> row.path("startedAt").asText("")).reversed())
            .forEach(row -> jobs.computeIfAbsent(row.path("jobId").asText(""), key -> new ArrayList<>()).add(row));
        List<Map<String,Object>> taskSeries = new ArrayList<>();
        for (var entry : jobs.entrySet()) {
            if (taskSeries.size() == 50) break;
            long prompt=0, completion=0, cached=0, localHits=0; boolean usageKnown=true, cacheKnown=true; int remote=0;
            for (JsonNode row : entry.getValue()) {
                if ("local".equals(row.path("cache").asText())) { localHits++; continue; }
                remote++;
                if (!row.path("promptTokens").isNumber() || !row.path("completionTokens").isNumber()) usageKnown=false;
                else { prompt+=row.path("promptTokens").asLong(); completion+=row.path("completionTokens").asLong(); }
                if (!row.path("cachedTokens").isNumber()) cacheKnown=false; else cached+=row.path("cachedTokens").asLong();
            }
            Map<String,Object> point = new LinkedHashMap<>();
            point.put("jobId",entry.getKey()); point.put("startedAt",entry.getValue().get(0).path("startedAt").asText());
            point.put("promptTokens",usageKnown ? prompt : null); point.put("completionTokens",usageKnown ? completion : null);
            point.put("cachedTokens",cacheKnown && usageKnown ? cached : null); point.put("remoteCalls",remote); point.put("localHits",localHits);
            taskSeries.add(point);
        }
        Map<String,List<JsonNode>> days = new TreeMap<>();
        for (JsonNode row : filtered) {
            try {
                String timestamp = row.path("startedAt").asText();
                String day = timestamp.length() == 10 ? LocalDate.parse(timestamp).toString() : Instant.parse(timestamp).atZone(ZoneId.of("Asia/Shanghai")).toLocalDate().toString();
                days.computeIfAbsent(day, key -> new ArrayList<>()).add(row);
            } catch (RuntimeException ignored) { /* Invalid timestamps cannot be placed on a date axis. */ }
        }
        List<Map<String,Object>> dailySeries = new ArrayList<>();
        for (var day : days.entrySet()) {
            long prompt=0, completion=0, cached=0, localHits=0; int remote=0; boolean usageKnown=true, cacheKnown=true;
            for (JsonNode row : day.getValue()) {
                if ("local".equals(row.path("cache").asText())) { localHits++; continue; }
                remote++;
                if (!row.path("promptTokens").isNumber() || !row.path("completionTokens").isNumber()) usageKnown=false;
                else { prompt+=row.path("promptTokens").asLong(); completion+=row.path("completionTokens").asLong(); }
                if (!row.path("cachedTokens").isNumber()) cacheKnown=false; else cached+=row.path("cachedTokens").asLong();
            }
            Map<String,Object> point = new LinkedHashMap<>(); point.put("date",day.getKey());
            // A missing usage receipt must not erase other measured calls on the same day.
            long known=day.getValue().stream().filter(r -> !"local".equals(r.path("cache").asText()))
                .mapToLong(r -> r.path("promptTokens").asLong(0)+r.path("completionTokens").asLong(0)).sum();
            if(usageKnown || known>0) point.put("knownTokens",known);
            point.put("promptTokens",usageKnown ? prompt : null); point.put("completionTokens",usageKnown ? completion : null);
            point.put("cachedTokens",usageKnown && cacheKnown ? cached : null); point.put("remoteCalls",remote); point.put("localHits",localHits);
            addCacheSample(point, day.getValue());
            dailySeries.add(point);
        }
        Map<String,Object> result = new LinkedHashMap<>();
        result.put("rows",filtered.subList(start,Math.min(start+safeSize,filtered.size()))); result.put("total",filtered.size()); result.put("page",safePage); result.put("size",safeSize); Map<String,Object> summary = new LinkedHashMap<>(counts);
        // Aggregate the full filtered set, independently of log pagination.
        // Per weekday and hour: tokens, micro-CNY, milliseconds, requests, known counts by metric.
        long[][] hourly = new long[168][7];
        long unpriced = 0;
        double equivalent = 0;
        for (JsonNode row : filtered) {
            var value = DeepSeekPricing.value(row);
            addHour(hourly, row, value);
            if (value == null) unpriced++;
            else equivalent += value;
        }
        addCacheSample(summary, filtered);
        summary.put("unpricedCalls", unpriced);
        summary.put("equivalentApiValue", counts.get("calls") > 0 && counts.get("calls") == unpriced ? null : equivalent);
        summary.put("pricingSource", DeepSeekPricing.source);
        Map<String,Long> modelTokens = new TreeMap<>(), setTokens = new TreeMap<>();
        for (var row : filtered) {
            if ("local".equals(row.path("cache").asText())) continue;
            long total = row.path("promptTokens").asLong()+row.path("completionTokens").asLong();
            modelTokens.merge(row.path("model").asText(),total,Long::sum);
            setTokens.merge(group.apply(row),total,Long::sum);
        }
        result.put("modelTokens",modelTokens);
        result.put("setTokens",setTokens);
        result.put("datasets",sets);
        result.put("summary",summary);
        result.put("providers",all.stream().map(row->row.path("provider").asText()).distinct().sorted().toList()); result.put("models",all.stream().map(row->row.path("model").asText()).distinct().sorted().toList());
        result.put("unreadableCount",snapshot.unreadable()); result.put("taskSeries",taskSeries); result.put("hourlySeries",hourly); result.put("dailySeries",dailySeries); return result;
    }
}
