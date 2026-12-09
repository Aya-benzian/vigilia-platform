package com.vigilia.transaction.dto;

import java.math.BigDecimal;

public record CheckoutItemResponse(
        String productId,
        String name,
        int quantity,
        BigDecimal unitAmount,
        String imageUrl) { }
