package io.smark.api;

import io.smark.service.CollaborationService;
import jakarta.servlet.*;
import jakarta.servlet.http.*;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;
import org.springframework.core.annotation.Order;
import org.springframework.web.filter.OncePerRequestFilter;

/** Reject unauthenticated APIs and reserve workspace administration for administrators. */
@Component
@Order(20)
public class SessionFilter extends OncePerRequestFilter {
    private static final class RateWindow {
        long start;
        int count;
        RateWindow(long start) { this.start = start; }
    }

    private final CollaborationService collaboration;
    private final String managedToken;
    private final Map<String, RateWindow> loginWindows = new ConcurrentHashMap<>();

    public SessionFilter(CollaborationService collaboration,
                         @Value("${smark.managed-token:}") String managedToken) {
        this.collaboration = collaboration;
        this.managedToken = managedToken == null ? "" : managedToken;
    }

    private boolean allowLogin(HttpServletRequest request) {
        String key = request.getRemoteAddr();
        if (key == null || key.isBlank()) key = "unknown";
        long now = System.currentTimeMillis();
        if (loginWindows.size() > 1024) {
            loginWindows.entrySet().removeIf(entry -> now - entry.getValue().start > 60_000);
        }
        if (loginWindows.size() >= 4096 && !loginWindows.containsKey(key)) return false;
        RateWindow window = loginWindows.computeIfAbsent(key, ignored -> new RateWindow(now));
        synchronized (window) {
            if (now - window.start > 60_000) {
                window.start = now;
                window.count = 0;
            }
            return ++window.count <= 30;
        }
    }

    private boolean hasValidManagedToken(HttpServletRequest request) {
        if (managedToken.isBlank()) return false;
        String supplied = request.getHeader("X-Semanote-Managed-Token");
        return supplied != null && MessageDigest.isEqual(
                managedToken.getBytes(StandardCharsets.UTF_8),
                supplied.getBytes(StandardCharsets.UTF_8));
    }

    @Override protected void doFilterInternal(HttpServletRequest request,HttpServletResponse response,FilterChain chain) throws ServletException,IOException {
        String path=request.getServletPath();
        if(!collaboration.enabled || !path.startsWith("/api/")){chain.doFilter(request,response);return;}
        response.setHeader("Cache-Control","no-store");
        if(path.equals("/api/v1/health")){chain.doFilter(request,response);return;}
        if(path.equals("/api/v1/shutdown") && hasValidManagedToken(request)){chain.doFilter(request,response);return;}
        if(path.equals("/api/v1/auth/login")){
            if(!allowLogin(request)){reject(response,429,"登录尝试较多，请稍后重试。");return;}
            chain.doFilter(request,response);return;
        }
        var user=collaboration.authenticate(request);
        if(user==null){reject(response,401,"请登录后继续。");return;}
        // Shared workspace functions are available to every authenticated member.
        // Assignment dispatch and account administration enforce roles in the service.
        chain.doFilter(request,response);
    }
    private void reject(HttpServletResponse response,int status,String message) throws IOException {
        response.setStatus(status);response.setContentType("application/json;charset=UTF-8");
        response.getWriter().write("{\"error\":{\"code\":\"accessDenied\",\"message\":\""+message+"\"}}");
    }
}
