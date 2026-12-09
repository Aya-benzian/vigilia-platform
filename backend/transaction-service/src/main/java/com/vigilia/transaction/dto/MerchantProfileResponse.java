package com.vigilia.transaction.dto;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.UUID;

public record MerchantProfileResponse(
        UUID id,
        UUID ownerUserId,
        String merchantCode,
        String name,
        String category,
        String country,
        String status,
        String currency,
        BigDecimal availableBalance,
        Instant updatedAt) { }
