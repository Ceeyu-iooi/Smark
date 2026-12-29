package io.smark.api;

import java.util.concurrent.atomic.AtomicBoolean;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import static org.junit.jupiter.api.Assertions.*;

class LocalOriginFilterTest {
    private boolean passes(String configured, String host, String origin, String fetchSite) throws Exception {
        return passes(new LocalOriginFilter(configured, "", ""), host, origin, fetchSite);
    }
    private boolean passes(LocalOriginFilter filter, String host, String origin, String fetchSite) throws Exception {
        var request = new MockHttpServletRequest("POST", "/api/v1/documents");
        request.setLocalPort(8080); request.addHeader("Host", host);
        if (origin != null) request.addHeader("Origin", origin);
        if (fetchSite != null) request.addHeader("Sec-Fetch-Site", fetchSite);
        var response = new MockHttpServletResponse();
        var passed = new AtomicBoolean(false);
        filter.doFilter(request, response, (incoming, outgoing) -> passed.set(true));
        return passed.get();
    }
    @Test void loopbackRemainsAvailableByDefault() throws Exception {
        assertTrue(passes("", "127.0.0.1:8080", "http://127.0.0.1:8080", "same-origin"));
        assertFalse(passes("", "192.168.1.20:8080", "http://192.168.1.20:8080", "same-origin"));
    }
    @Test void configuredLanAllowsItsOwnOriginOnly() throws Exception {
        assertTrue(passes("192.168.1.20", "192.168.1.20:8080", "http://192.168.1.20:8080", "same-origin"));
        assertFalse(passes("192.168.1.20", "192.168.1.21:8080", "http://192.168.1.21:8080", "same-origin"));
        assertFalse(passes("192.168.1.20", "192.168.1.20:8080", "https://example.com", "cross-site"));
        assertFalse(passes("192.168.1.20", "example.com:8080", null, null));
    }
    @Test void publicAddressesAndHostnamesCannotExpandTheAllowlist() {
        assertThrows(IllegalArgumentException.class, () -> new LocalOriginFilter("example.com", "", ""));
        assertThrows(IllegalArgumentException.class, () -> new LocalOriginFilter("8.8.8.8", "", ""));
    }
    @Test void oldAndNewPublicOriginsAreIndependent() throws Exception {
        var filter = new LocalOriginFilter("", "https://old.example", "https://new.example");
        for (String host : new String[]{"old.example", "new.example"}) {
            assertTrue(passes(filter, host, "https://" + host, "same-origin"));
            assertTrue(passes(filter, host, null, null));
            assertFalse(passes(filter, host, "http://" + host, null));
            assertFalse(passes(filter, host, "http://localhost:8080", null));
            assertFalse(passes(filter, host, "https://" + host, "cross-site"));
        }
        assertFalse(passes(filter, "old.example", "https://new.example", "same-site"));
        assertFalse(passes(filter, "new.example", "https://old.example", "same-site"));
        assertFalse(passes(filter, "localhost:8080", "https://new.example", null));
        assertFalse(passes(filter, "other.example", null, null));
    }
    @Test void customInstallationsAndNonDefaultPortsStayExact() throws Exception {
        var filter = new LocalOriginFilter("", "https://private.example:8443", "");
        assertTrue(passes(filter, "private.example:8443", "https://private.example:8443", "same-origin"));
        assertFalse(passes(filter, "private.example", "https://private.example", "same-origin"));
        assertFalse(passes(filter, "smark.ceeyuiooi.com", null, null));
    }
    @Test void malformedOrWildcardPublicOriginsFailAtStartup() {
        for (String value : new String[]{"https://*.example", "https://old.example/path", "http://old.example",
                "https://name@old.example", "https://old.example?q=1", "https://old.example#part"}) {
            assertThrows(IllegalArgumentException.class, () -> new LocalOriginFilter("", "", value));
        }
    }
}
