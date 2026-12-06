package com.vigilia.customer.dto;

import java.util.UUID;

/** Minimal internal mapping from a public customer account number to its wallet owner. */
public record CustomerAccountResolutionResponse(UUID userId, String accountNumber) {}
