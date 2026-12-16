package com.vigilia.transaction.controller;

import com.vigilia.transaction.dto.ApiResponse;
import com.vigilia.transaction.dto.CreateMerchantRequest;
import com.vigilia.transaction.dto.MerchantPaymentResponse;
import com.vigilia.transaction.dto.MerchantProfileResponse;
import com.vigilia.transaction.exception.ForbiddenException;
import com.vigilia.transaction.exception.UnauthorizedException;
import com.vigilia.transaction.security.SecurityContextHelper;
import com.vigilia.transaction.service.MerchantAccountService;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.CrossOrigin;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;
import java.util.UUID;

@RestController
@CrossOrigin(origins = {"http://localhost:8087", "http://127.0.0.1:8087", "http://localhost:5173", "http://localhost:3000"})
public class MerchantController {

    private final MerchantAccountService merchantAccountService;
    private final SecurityContextHelper securityContextHelper;

    public MerchantController(MerchantAccountService merchantAccountService,
                              SecurityContextHelper securityContextHelper) {
        this.merchantAccountService = merchantAccountService;
        this.securityContextHelper = securityContextHelper;
    }

    /** Staff provisions a profile after granting its owner the MERCHANT role in auth-service. */
    @PostMapping("/api/v1/merchants")
    public ResponseEntity<ApiResponse<MerchantProfileResponse>> createMerchant(
            @Valid @RequestBody CreateMerchantRequest request,
            HttpServletRequest servletRequest) {
        if (!securityContextHelper.hasAdminRole(servletRequest)) {
            throw new ForbiddenException("Only an administrator can provision merchant profiles");
        }
        MerchantProfileResponse profile = merchantAccountService.createMerchant(request);
        return ResponseEntity.status(HttpStatus.CREATED)
                .body(ApiResponse.of(profile));
    }

    @GetMapping("/api/v1/merchant/me")
    public ResponseEntity<ApiResponse<MerchantProfileResponse>> getMyProfile(HttpServletRequest request) {
        UUID userId = requireMerchantUser(request);
        return ResponseEntity.ok(ApiResponse.of(merchantAccountService.getMyProfile(userId)));
    }

    @GetMapping("/api/v1/merchant/me/payments")
    public ResponseEntity<ApiResponse<List<MerchantPaymentResponse>>> getMyPayments(HttpServletRequest request) {
        UUID userId = requireMerchantUser(request);
        return ResponseEntity.ok(ApiResponse.of(merchantAccountService.listMyPayments(userId)));
    }

    private UUID requireMerchantUser(HttpServletRequest request) {
        if (!securityContextHelper.hasRole(request, "MERCHANT")) {
            throw new ForbiddenException("Merchant access is required");
        }
        UUID userId = securityContextHelper.resolveCurrentUserId(request);
        if (userId == null) throw new UnauthorizedException("Merchant identity is missing");
        return userId;
    }
}
