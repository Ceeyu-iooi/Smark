package io.smark.api;

import io.smark.service.CollaborationService;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockFilterChain;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.web.bind.annotation.PostMapping;

import java.util.Arrays;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.mock;

class SelfRegistrationClosedTest {
  @Test void controllerKeepsLoginAndAdminCreationButDoesNotMapPublicRegistration() {
    var paths = Arrays.stream(CollaborationController.class.getDeclaredMethods())
      .map(method -> method.getAnnotation(PostMapping.class))
      .filter(mapping -> mapping != null)
      .flatMap(mapping -> Arrays.stream(mapping.value())).toList();
    assertTrue(paths.contains("/auth/login"));
    assertTrue(paths.contains("/users"));
    assertFalse(paths.contains("/auth/register"));
  }

  @Test void unauthenticatedRegistrationDoesNotPassSessionFilter() throws Exception {
    var service = new CollaborationService(null, mock(PlatformTransactionManager.class), true, "");
    var filter = new SessionFilter(service, "");
    var response = new MockHttpServletResponse();
    var chain = new MockFilterChain();
    var req = new MockHttpServletRequest("POST", "/api/v1/auth/register");
    req.setServletPath("/api/v1/auth/register");
    filter.doFilter(req, response, chain);
    assertEquals(401, response.getStatus());
    assertNull(chain.getRequest());
    var login = new MockHttpServletRequest("POST", "/api/v1/auth/login");
    login.setServletPath("/api/v1/auth/login");
    var loginChain = new MockFilterChain();
    filter.doFilter(login, new MockHttpServletResponse(), loginChain);
    assertSame(login, loginChain.getRequest());
  }
}
