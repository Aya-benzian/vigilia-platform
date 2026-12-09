package com.vigilia.transaction.dto;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.UUID;

public record CheckoutSessionResponse(
        UUID id,
        String merchantName,
        String merchantCategory,
        String externalOrderId,
        String description,
        BigDecimal amount,
        String currency,
        String status,
        UUID transactionId,
        Instant createdAt,
        Instant expiresAt,
        String checkoutUrl,
        String returnUrl,
        java.util.List<CheckoutItemResponse> items) { }
