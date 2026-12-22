package com.vigilia.transaction.controller;

import com.vigilia.transaction.dto.CreateMerchantRequest;
import com.vigilia.transaction.exception.ForbiddenException;
import com.vigilia.transaction.exception.UnauthorizedException;
import com.vigilia.transaction.security.SecurityContextHelper;
import com.vigilia.transaction.service.MerchantAccountService;
import jakarta.servlet.http.HttpServletRequest;
import org.junit.jupiter.api.Test;

import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

class MerchantControllerTest {
    private final MerchantAccountService service = mock(MerchantAccountService.class);
    private final SecurityContextHelper security = mock(SecurityContextHelper.class);
    private final MerchantController controller = new MerchantController(service, security);

    @Test
    void provisioningRequiresAdmin() {
        HttpServletRequest request = mock(HttpServletRequest.class);
        when(security.hasAdminRole(request)).thenReturn(false);
        assertThatThrownBy(() -> controller.createMerchant(new CreateMerchantRequest(), request))
                .isInstanceOf(ForbiddenException.class);
        when(security.hasAdminRole(request)).thenReturn(true);
        assertThat(controller.createMerchant(new CreateMerchantRequest(), request).getStatusCode().value()).isEqualTo(201);
    }

    @Test
    void profileAndPaymentsRequireMerchantIdentity() {
        HttpServletRequest request = mock(HttpServletRequest.class);
        when(security.hasRole(request, "MERCHANT")).thenReturn(true);
        when(security.resolveCurrentUserId(request)).thenReturn(UUID.randomUUID());
        assertThat(controller.getMyProfile(request).getStatusCode().value()).isEqualTo(200);
        assertThat(controller.getMyPayments(request).getStatusCode().value()).isEqualTo(200);

        when(security.resolveCurrentUserId(request)).thenReturn(null);
        assertThatThrownBy(() -> controller.getMyProfile(request)).isInstanceOf(UnauthorizedException.class);
        when(security.hasRole(request, "MERCHANT")).thenReturn(false);
        assertThatThrownBy(() -> controller.getMyPayments(request)).isInstanceOf(ForbiddenException.class);
    }
}
