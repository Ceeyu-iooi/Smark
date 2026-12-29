package io.smark.api;

import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

class ShutdownLoopbackTest {
    @Test void onlyLiteralNumericLoopbackAddressesPassWithoutDnsLookup() {
        assertTrue(ShutdownController.isLoopbackIp("127.0.0.1"));
        assertTrue(ShutdownController.isLoopbackIp("127.0.1.1"));
        assertTrue(ShutdownController.isLoopbackIp("::1"));
        assertTrue(ShutdownController.isLoopbackIp("0:0:0:0:0:0:0:1"));
        assertFalse(ShutdownController.isLoopbackIp("192.168.1.50"));
        assertFalse(ShutdownController.isLoopbackIp("127.0.0.256"));
        assertFalse(ShutdownController.isLoopbackIp("localhost"));
        assertFalse(ShutdownController.isLoopbackIp(""));
        assertFalse(ShutdownController.isLoopbackIp(null));
    }
}
