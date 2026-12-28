package io.smark.service;

import io.smark.api.ApiFailure;

/**
 * Validated query options for {@code GET /api/v1/documents}.
 *
 * <p>The list endpoint has two response shapes so that older clients keep working:
 *
 * <ul>
 *   <li><b>legacy</b>: no query parameter at all → the historical JSON array of every visible
 *       document, each entry still carrying the full {@code searchText}. This is what the
 *       currently shipped Vue page and {@code tools/verify-web.mjs} expect, so it must not 500.</li>
 *   <li><b>paged</b>: any of {@code page/size/query/archived/source/fields} present → a page
 *       envelope {@code {rows,total,page,size,pageCount,hasMore}} without {@code searchText}.</li>
 * </ul>
 *
 * <p>All values are parsed here (controller stays thin) so the rules are unit-testable without a
 * database: {@code page>=1}, {@code 1<=size<=200}, {@code query} at most
 * {@link #MAX_QUERY_CODE_POINTS} Unicode code points, and closed enums for {@code archived},
 * {@code source} and {@code fields}. Invalid input is rejected with HTTP 400 instead of being
 * silently clamped, so a broken client is noticed.
 */
public record DocumentQuery(int page, int size, String query, Boolean archived, String source, String fields) {
    /**
     * The historical response shape: every visible document (archived included, because the old
     * front-end filtered locally) with its full text. {@code archived} is {@code null}, meaning
     * "no archive filter", which is exactly the pre-pagination behaviour.
     */
    public static DocumentQuery legacy() {
        return new DocumentQuery(1, MAX_PAGE_SIZE, "", null, "all", "full");
    }

    /** Hard ceiling for one page; keeps a single response body bounded. */
    public static final int MAX_PAGE_SIZE = 200;
    /** Default page size matches the existing front-end page (24 rows). */
    public static final int DEFAULT_PAGE_SIZE = 24;
    /** Keyword length ceiling; longer input is rejected rather than truncated. */
    public static final int MAX_QUERY_CODE_POINTS = 100;

    public static boolean isPaged(Integer page, Integer size, String query, String archived, String source, String fields) {
        return page != null || size != null || (query != null && !query.isBlank())
                || (archived != null && !archived.isBlank()) || (source != null && !source.isBlank())
                || (fields != null && !fields.isBlank());
    }

    public static DocumentQuery parse(Integer page, Integer size, String query, String archived, String source, String fields) {
        int resolvedPage = page == null ? 1 : page;
        if (resolvedPage < 1) throw new ApiFailure(400, "invalidPage", "页码需为不小于 1 的整数。");
        int resolvedSize = size == null ? DEFAULT_PAGE_SIZE : size;
        if (resolvedSize < 1 || resolvedSize > MAX_PAGE_SIZE)
            throw new ApiFailure(400, "invalidSize", "每页数量需为 1–" + MAX_PAGE_SIZE + "。");
        String resolvedQuery = query == null ? "" : query.strip();
        if (resolvedQuery.codePointCount(0, resolvedQuery.length()) > MAX_QUERY_CODE_POINTS)
            throw new ApiFailure(400, "invalidQuery", "搜索关键词不能超过 " + MAX_QUERY_CODE_POINTS + " 个字符。");
        Boolean resolvedArchived = parseArchived(archived);
        String resolvedSource = parseSource(source);
        String resolvedFields = parseFields(fields);
        return new DocumentQuery(resolvedPage, resolvedSize, resolvedQuery, resolvedArchived, resolvedSource, resolvedFields);
    }

    /** {@code archived} accepts the booleans Spring would bind; empty/absent means "only active". */
    private static Boolean parseArchived(String archived) {
        if (archived == null || archived.isBlank()) return Boolean.FALSE;
        String value = archived.strip().toLowerCase(java.util.Locale.ROOT);
        if (value.equals("true")) return Boolean.TRUE;
        if (value.equals("false")) return Boolean.FALSE;
        throw new ApiFailure(400, "invalidArchived", "归档筛选只能为 true 或 false。");
    }

    /** {@code source}: all | corpus | import | manual (import/manual = the text-document kinds). */
    private static String parseSource(String source) {
        if (source == null || source.isBlank()) return "all";
        String value = source.strip().toLowerCase(java.util.Locale.ROOT);
        if (java.util.Set.of("all", "corpus", "import", "manual").contains(value)) return value;
        throw new ApiFailure(400, "invalidSource", "来源筛选只能为 all、corpus、import 或 manual。");
    }

    /** {@code fields}: list (default, no full text) | full (legacy array with searchText). */
    private static String parseFields(String fields) {
        if (fields == null || fields.isBlank()) return "list";
        String value = fields.strip().toLowerCase(java.util.Locale.ROOT);
        if (value.equals("list") || value.equals("full")) return value;
        throw new ApiFailure(400, "invalidFields", "字段范围只能为 list 或 full。");
    }

    public boolean wantsFull() { return "full".equals(fields); }
    public int offset() { return (page - 1) * size; }

    /**
     * Escapes LIKE wildcards with {@code !} so the keyword is matched literally. The escape
     * character is declared in SQL as {@code ESCAPE '!'}; values are always bound as placeholders.
     */
    public static String likePattern(String keyword) {
        StringBuilder escaped = new StringBuilder(keyword.length() + 8).append('%');
        for (int index = 0; index < keyword.length(); index++) {
            char character = keyword.charAt(index);
            if (character == '!' || character == '%' || character == '_') escaped.append('!');
            escaped.append(character);
        }
        return escaped.append('%').toString();
    }
}
