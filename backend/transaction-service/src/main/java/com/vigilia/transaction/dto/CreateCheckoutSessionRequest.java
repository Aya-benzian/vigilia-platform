package com.vigilia.transaction.dto;

import jakarta.validation.constraints.DecimalMin;
import jakarta.validation.constraints.Digits;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import jakarta.validation.Valid;

import java.math.BigDecimal;
import java.util.List;

public record CreateCheckoutSessionRequest(
        @NotBlank @Size(max = 120) String externalOrderId,
        @NotBlank @Size(max = 200) String description,
        @NotNull @DecimalMin(value = "0.01") @Digits(integer = 16, fraction = 2) BigDecimal amount,
        @NotBlank @Pattern(regexp = "^[A-Za-z]{3}$") String currency,
        @NotBlank @Size(max = 2048) String returnUrl,
        @Size(min = 1, max = 100) List<@Valid CheckoutItemRequest> items) { }
