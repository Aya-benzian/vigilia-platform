package com.vigilia.transaction.dto;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.UUID;

public record MerchantPaymentResponse(
        UUID transactionId,
        String productName,
        BigDecimal amount,
        String currency,
        String status,
        Instant createdAt) { }
