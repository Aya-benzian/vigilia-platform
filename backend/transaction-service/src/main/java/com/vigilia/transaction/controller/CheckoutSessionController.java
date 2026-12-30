package com.vigilia.transaction.controller;

import com.vigilia.transaction.dto.CheckoutSessionResponse;
import com.vigilia.transaction.dto.CreateCheckoutSessionRequest;
import com.vigilia.transaction.exception.ForbiddenException;
import com.vigilia.transaction.exception.UnauthorizedException;
import com.vigilia.transaction.security.SecurityContextHelper;
import com.vigilia.transaction.service.CheckoutSessionService;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.CrossOrigin;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.UUID;

@RestController
@RequestMapping("/api/v1/checkout/sessions")
@CrossOrigin(origins = {
        "http://localhost:8087",
        "http://127.0.0.1:8087",
        "http://localhost:5173",
        "http://localhost:3000",
        "https://vigilia.8.233.204.138.nip.io",
        "https://vigilia.platform.internal"
})
public class CheckoutSessionController {
    private final CheckoutSessionService checkoutSessionService;
    private final SecurityContextHelper securityContextHelper;

    public CheckoutSessionController(CheckoutSessionService checkoutSessionService,
                                     SecurityContextHelper securityContextHelper) {
        this.checkoutSessionService = checkoutSessionService;
        this.securityContextHelper = securityContextHelper;
    }

    /** Called by the merchant's server using its Vigilia merchant login token. */
    @PostMapping
    public ResponseEntity<CheckoutSessionResponse> create(@Valid @RequestBody CreateCheckoutSessionRequest request,
                                                          HttpServletRequest servletRequest) {
        UUID merchantUserId = requireRoleUser(servletRequest, "MERCHANT");
        return ResponseEntity.status(HttpStatus.CREATED)
                .body(checkoutSessionService.create(merchantUserId, request));
    }

    /** Session IDs are unguessable; session details still require a Vigilia account. */
    @GetMapping("/{sessionId}")
    public CheckoutSessionResponse get(@PathVariable UUID sessionId, HttpServletRequest servletRequest) {
        UUID userId = securityContextHelper.requireCurrentUserId(servletRequest);
        boolean merchantRole = securityContextHelper.hasRole(servletRequest, "MERCHANT");
        if (!merchantRole && !securityContextHelper.hasRole(servletRequest, "CUSTOMER")) {
            throw new ForbiddenException("A customer or owning merchant account is required");
        }
        return checkoutSessionService.get(sessionId, userId, merchantRole);
    }

    /** A logged-in customer authorizes the fixed amount through the existing purchase/risk pipeline. */
    @PostMapping("/{sessionId}/pay")
    public CheckoutSessionResponse pay(@PathVariable UUID sessionId, HttpServletRequest servletRequest) {
        UUID customerId = requireRoleUser(servletRequest, "CUSTOMER");
        return checkoutSessionService.pay(sessionId, customerId, resolveClientIp(servletRequest));
    }

    private UUID requireRoleUser(HttpServletRequest request, String role) {
        if (!securityContextHelper.hasRole(request, role)) {
            throw new ForbiddenException(role + " access is required");
        }
        UUID userId = securityContextHelper.resolveCurrentUserId(request);
        if (userId == null) throw new UnauthorizedException("Authenticated user identity is missing");
        return userId;
    }

    private String resolveClientIp(HttpServletRequest request) {
        String forwarded = request.getHeader("X-Forwarded-For");
        if (forwarded != null && !forwarded.isBlank()) return forwarded.split(",")[0].trim();
        return request.getRemoteAddr();
    }
}
