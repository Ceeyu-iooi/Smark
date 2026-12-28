package io.semanote.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import static org.junit.jupiter.api.Assertions.*;

class ModelLogServiceTest {
    @TempDir Path root;
    @Test void taskSeriesCombinesCallsBeforePaginationAndPreservesUnknownUsage() throws Exception {
        Path dir = root.resolve("profile/runtime/model-logs"); Files.createDirectories(dir);
        Files.writeString(dir.resolve("00000000-0000-0000-0000-000000000001.json"), "{\"id\":\"a\",\"jobId\":\"job-one\",\"startedAt\":\"2026-01-02\",\"cache\":\"miss\",\"promptTokens\":100,\"completionTokens\":20,\"cachedTokens\":40}");
        Files.writeString(dir.resolve("00000000-0000-0000-0000-000000000002.json"), "{\"id\":\"b\",\"jobId\":\"job-one\",\"startedAt\":\"2026-01-01\",\"cache\":\"local\"}");
        Files.writeString(dir.resolve("00000000-0000-0000-0000-000000000003.json"), "{\"id\":\"c\",\"jobId\":\"job-two\",\"startedAt\":\"2025-12-01\",\"cache\":\"miss\",\"promptTokens\":null,\"completionTokens\":null}");
        Map<?,?> response = (Map<?,?>) new ModelLogService(new ObjectMapper(), root.toString()).list("","","","","",1,1,"time");
        List<?> series = (List<?>) response.get("taskSeries"); assertEquals(2, series.size());
        assertEquals(100L, ((Map<?,?>) response.get("summary")).get("measuredInput"));
        assertEquals(40L, ((Map<?,?>) response.get("summary")).get("measuredHits"));
        Map<?,?> first = (Map<?,?>) series.get(0); assertEquals(100L,first.get("promptTokens")); assertEquals(1L,first.get("localHits"));
        Map<?,?> second = (Map<?,?>) series.get(1); assertNull(second.get("promptTokens")); assertNull(second.get("cachedTokens"));
        assertEquals(1, ((List<?>) response.get("rows")).size());
        List<?> days = (List<?>) response.get("dailySeries");
        assertEquals(3, days.size());
        assertNull(((Map<?,?>) days.get(0)).get("promptTokens"));
        assertEquals(1L, ((Map<?,?>) days.get(1)).get("localHits"));
        assertEquals(40L, ((Map<?,?>) days.get(2)).get("cachedTokens"));
    }

    @Test void dailySeriesUsesShanghaiDateAndAggregatesAcrossPages() throws Exception {
        Path dir = root.resolve("profile/runtime/model-logs"); Files.createDirectories(dir);
        Files.writeString(dir.resolve("00000000-0000-0000-0000-000000000001.json"), "{\"startedAt\":\"2026-01-01T17:00:00Z\",\"cache\":\"miss\",\"promptTokens\":100,\"completionTokens\":20,\"cachedTokens\":50}");
        Files.writeString(dir.resolve("00000000-0000-0000-0000-000000000002.json"), "{\"startedAt\":\"2026-01-02T02:00:00Z\",\"cache\":\"miss\",\"promptTokens\":200,\"completionTokens\":30,\"cachedTokens\":100}");
        Map<?,?> response = (Map<?,?>) new ModelLogService(new ObjectMapper(), root.toString()).list("","","","","",1,1,"time");
        List<?> series = (List<?>) response.get("dailySeries"); assertEquals(1, series.size());
        Map<?,?> day = (Map<?,?>) series.get(0); assertEquals("2026-01-02", day.get("date"));
        assertEquals(300L, day.get("promptTokens")); assertEquals(150L, day.get("cachedTokens"));
    }

    @Test void ignoresNullJobIdInTaskSeriesAndSearchQuery() throws Exception {
        Path dir = root.resolve("profile/runtime/model-logs"); Files.createDirectories(dir);
        Files.writeString(dir.resolve("00000000-0000-0000-0000-000000000010.json"), "{\"id\":\"x\",\"jobId\":null,\"model\":\"m\",\"startedAt\":\"2026-01-02T01:00:00Z\",\"cache\":\"miss\",\"promptTokens\":10,\"completionTokens\":null}");
        Map<?,?> response = (Map<?,?>) new ModelLogService(new ObjectMapper(), root.toString()).list("","","","","",1,10,"time");
        assertTrue(((List<?>) response.get("taskSeries")).isEmpty());
        long[][] hourly = (long[][]) response.get("hourlySeries");
        for (long[] bin : hourly) {
            if (bin[4] == 0) assertEquals(0L, bin[0]);
        }
        Map<?,?> queried = (Map<?,?>) new ModelLogService(new ObjectMapper(), root.toString()).list("","","","","null",1,10,"time");
        assertTrue(((List<?>) queried.get("rows")).isEmpty());
    }

    @Test void dashboardExposesOnlyAggregateHoursAndMatchesFullLogView() throws Exception {
        Path dir = root.resolve("profile/runtime/model-logs"); Files.createDirectories(dir);
        ObjectMapper mapper = new ObjectMapper();
        // Friday 01:00 Shanghai; add a local hit that must not become a remote call.
        for (int i=1; i<=3; i++) {
            var row = mapper.createObjectNode().put("startedAt","2026-01-01T17:12:00Z").put("cache",i==3?"local":"miss");
            if(i!=2) row.put("promptTokens",12).put("completionTokens",8).put("durationMs",0);
            mapper.writeValue(dir.resolve("00000000-0000-0000-0000-%012d.json".formatted(i)).toFile(),row);
        }
        var service = new ModelLogService(mapper, root.toString()); var actual = service.activityHours();
        assertEquals(java.util.Set.of("hours","unreadableCount"),actual.keySet());
        var hours=(long[][])actual.get("hours"); assertEquals(168,hours.length);
        var bin=hours[5*24+1]; assertEquals(20,bin[0]); assertEquals(2,bin[3]); assertEquals(1,bin[4]);
        assertEquals(1,bin[6]); assertEquals(0,bin[2]); // measured zero, distinct from unreported
        Map<?,?> full=(Map<?,?>)service.list("","","","","",1,1,"time");
        assertTrue(java.util.Arrays.deepEquals(hours,(long[][])full.get("hourlySeries")));
    }

    @Test void keepsImportedCorpusAndManualSourcesDistinct() {
        assertEquals("batch-1", ModelLogService.datasetKey("batch-1", "import"));
        assertEquals("corpus", ModelLogService.datasetKey(null, "corpus"));
        assertEquals("manual", ModelLogService.datasetKey("null", "manual"));
        assertEquals("manual", ModelLogService.datasetKey(null, null));
    }
}
