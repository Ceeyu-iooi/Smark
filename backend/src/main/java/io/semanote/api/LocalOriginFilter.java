package io.semanote.api;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.net.InetAddress;
import java.net.URI;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;
import java.util.HashSet;
import java.util.Set;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.core.annotation.Order;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

/** Allow configured local/LAN authorities while rejecting cross-site writes and DNS rebinding. */
@Component
@Order(10)
public class LocalOriginFilter extends OncePerRequestFilter {
    private final Set<String> allowedHosts = new HashSet<>(Set.of("127.0.0.1", "localhost"));
    private final Map<String, String> publicAuthorities = new HashMap<>();

    public LocalOriginFilter(@Value("${smark.lan-hosts:}") String lanHosts,
                             @Value("${smark.public-origin:}") String publicOrigin,
                             @Value("${smark.canonical-origin:}") String canonicalOrigin) {
        addPublicOrigin(publicOrigin);
        addPublicOrigin(canonicalOrigin);
        for (String value : lanHosts.split(",")) {
            String host = value.strip();
            if (host.isEmpty()) continue;
            try {
                if (!host.matches("\\d{1,3}(\\.\\d{1,3}){3}") || !InetAddress.getByName(host).isSiteLocalAddress()) {
                    throw new IllegalArgumentException("LAN hosts must be private IPv4 addresses");
                }
            } catch (java.net.UnknownHostException exception) {
                throw new IllegalArgumentException("Invalid LAN IPv4 address");
            }
            allowedHosts.add(host);
        }
    }

    /** Register complete HTTPS origins, never a parent domain or wildcard. */
    private void addPublicOrigin(String origin) {
        if (origin.isBlank()) return;
        URI uri = URI.create(origin);
        if (!"https".equals(uri.getScheme()) || uri.getHost() == null ||
            uri.getUserInfo() != null || !uri.getRawPath().isEmpty() ||
            uri.getRawQuery() != null || uri.getRawFragment() != null ||
            uri.getPort() == 0 || uri.getPort() > 65535 || uri.getRawAuthority().endsWith(":")) {
            throw new IllegalArgumentException("Public origin must be an HTTPS origin");
        }
        String authority = uri.getRawAuthority().toLowerCase(Locale.ROOT);
        publicAuthorities.put(authority, "https://" + authority);
    }

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain) throws ServletException, IOException {
        String origin = request.getHeader("Origin");
        boolean writes = !Set.of("GET", "HEAD", "OPTIONS").contains(request.getMethod());
        Set<String> authorities = new HashSet<>();
        Set<String> allowedOrigins = new HashSet<>();
        if (request.getLocalPort() == 8081) allowedOrigins.addAll(Set.of("http://127.0.0.1:5173", "http://localhost:5173"));
        for (String allowedHost : allowedHosts) {
            String authority = allowedHost + ":" + request.getLocalPort();
            authorities.add(authority);
            allowedOrigins.add("http://" + authority);
        }
        String host = request.getHeader("Host");
        String authority = host == null ? "" : host.toLowerCase(Locale.ROOT);
        String expectedOrigin = publicAuthorities.get(authority);
        boolean allowedAuthority = expectedOrigin != null || authorities.contains(authority);
        // A write to one public host must not inherit permission from the other (or localhost).
        if (expectedOrigin != null) allowedOrigins = Set.of(expectedOrigin);
        if (!allowedAuthority || (writes && ((origin != null && !allowedOrigins.contains(origin)) || "cross-site".equals(request.getHeader("Sec-Fetch-Site"))))) {
            response.setStatus(403); response.setContentType("application/json;charset=UTF-8");
            response.getWriter().write("{\"error\":{\"code\":\"originRejected\",\"message\":\"请从已配置的文本工作台地址执行此操作。\"}}");
            return;
        }
        response.setHeader("X-Content-Type-Options", "nosniff");
        response.setHeader("Referrer-Policy", "no-referrer");
        chain.doFilter(request, response);
    }
}
