package com.vigilia.transaction.dto;

import jakarta.validation.constraints.DecimalMin;
import jakarta.validation.constraints.Digits;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Positive;
import jakarta.validation.constraints.Size;

import java.math.BigDecimal;

/** Display snapshot of one store item; the session amount remains authoritative. */
public record CheckoutItemRequest(
        @Size(max = 100) String productId,
        @NotBlank @Size(max = 200) String name,
        @NotNull @Positive Integer quantity,
        @NotNull @DecimalMin("0.00") @Digits(integer = 16, fraction = 2) BigDecimal unitAmount,
        @Size(max = 2048) String imageUrl) { }
