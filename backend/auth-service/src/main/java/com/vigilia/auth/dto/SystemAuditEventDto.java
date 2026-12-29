package com.vigilia.auth.dto;

import java.time.Instant;
import java.util.UUID;

public record SystemAuditEventDto(
        UUID id,
        Instant occurredAt,
        String service,
        String actor,
        String eventType,
        String outcome,
        String sourceIp,
        String correlationId,
        String detail) {
}
