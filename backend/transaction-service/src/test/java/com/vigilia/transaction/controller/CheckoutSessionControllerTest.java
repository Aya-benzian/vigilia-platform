package com.vigilia.transaction.controller;

import com.vigilia.transaction.dto.CreateCheckoutSessionRequest;
import com.vigilia.transaction.exception.ForbiddenException;
import com.vigilia.transaction.exception.UnauthorizedException;
import com.vigilia.transaction.security.SecurityContextHelper;
import com.vigilia.transaction.service.CheckoutSessionService;
import jakarta.servlet.http.HttpServletRequest;
import org.junit.jupiter.api.Test;

import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

class CheckoutSessionControllerTest {
    private final CheckoutSessionService service = mock(CheckoutSessionService.class);
    private final SecurityContextHelper security = mock(SecurityContextHelper.class);
    private final CheckoutSessionController controller = new CheckoutSessionController(service, security);

    @Test
    void createRequiresMerchantAndReturnsCreated() {
        HttpServletRequest request = mock(HttpServletRequest.class);
        UUID owner = UUID.randomUUID();
        when(security.hasRole(request, "MERCHANT")).thenReturn(true);
        when(security.resolveCurrentUserId(request)).thenReturn(owner);
        var response = controller.create(mock(CreateCheckoutSessionRequest.class), request);
        assertThat(response.getStatusCode().value()).isEqualTo(201);
    }

    @Test
    void getAllowsCustomersAndRejectsOtherRoles() {
        HttpServletRequest request = mock(HttpServletRequest.class);
        UUID userId = UUID.randomUUID();
        UUID sessionId = UUID.randomUUID();
        when(security.requireCurrentUserId(request)).thenReturn(userId);
        when(security.hasRole(request, "MERCHANT")).thenReturn(false);
        when(security.hasRole(request, "CUSTOMER")).thenReturn(true);
        controller.get(sessionId, request);
        when(security.hasRole(request, "CUSTOMER")).thenReturn(false);
        assertThatThrownBy(() -> controller.get(sessionId, request)).isInstanceOf(ForbiddenException.class);
    }

    @Test
    void payRequiresCustomerIdentityAndUsesForwardedClientIp() {
        HttpServletRequest request = mock(HttpServletRequest.class);
        UUID customerId = UUID.randomUUID();
        UUID sessionId = UUID.randomUUID();
        when(security.hasRole(request, "CUSTOMER")).thenReturn(true);
        when(security.resolveCurrentUserId(request)).thenReturn(customerId);
        when(request.getHeader("X-Forwarded-For")).thenReturn("192.0.2.4, 10.0.0.1");
        controller.pay(sessionId, request);
        org.mockito.Mockito.verify(service).pay(sessionId, customerId, "192.0.2.4");

        when(request.getHeader("X-Forwarded-For")).thenReturn(null);
        when(request.getRemoteAddr()).thenReturn("192.0.2.8");
        controller.pay(sessionId, request);
        org.mockito.Mockito.verify(service).pay(sessionId, customerId, "192.0.2.8");

        when(security.resolveCurrentUserId(request)).thenReturn(null);
        assertThatThrownBy(() -> controller.pay(sessionId, request)).isInstanceOf(UnauthorizedException.class);
    }
}
