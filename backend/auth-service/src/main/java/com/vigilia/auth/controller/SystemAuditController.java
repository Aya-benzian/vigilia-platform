package com.vigilia.auth.controller;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.vigilia.auth.dto.ApiResponse;
import com.vigilia.auth.dto.SystemAuditEventDto;
import com.vigilia.auth.entity.OutboxEventEntity;
import com.vigilia.auth.repository.OutboxEventRepository;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageRequest;
import org.springframework.data.domain.Sort;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1/auth/admin/audit/events")
public class SystemAuditController {

    private final OutboxEventRepository outboxEventRepository;
    private final ObjectMapper objectMapper;

    public SystemAuditController(OutboxEventRepository outboxEventRepository, ObjectMapper objectMapper) {
        this.outboxEventRepository = outboxEventRepository;
        this.objectMapper = objectMapper;
    }

    @GetMapping
    @PreAuthorize("hasRole('ADMIN')")
    public ApiResponse<Page<SystemAuditEventDto>> getSecurityEvents(
            @RequestParam(defaultValue = "0") int page,
            @RequestParam(defaultValue = "20") int size) {
        int safePage = Math.max(0, page);
        int safeSize = Math.min(100, Math.max(1, size));
        Page<SystemAuditEventDto> events = outboxEventRepository
                .findByAggregateTypeOrderByCreatedAtDesc("USER", PageRequest.of(
                        safePage, safeSize, Sort.by(Sort.Direction.DESC, "createdAt")))
                .map(this::toAuditEvent);
        return ApiResponse.success(events);
    }

    private SystemAuditEventDto toAuditEvent(OutboxEventEntity event) {
        JsonNode payload = readPayload(event.getPayload());
        String eventType = event.getEventType();
        String actor = text(payload, "email");
        if (actor == null) actor = text(payload, "userId");
        if (actor == null) actor = event.getAggregateId();

        String outcome = switch (eventType) {
            case "LOGIN_FAILED" -> "Failed";
            case "ACCOUNT_LOCKED", "TOKEN_REUSED" -> "Security alert";
            default -> "Recorded";
        };
        String detail = text(payload, "reason");
        if (detail == null && "ACCOUNT_LOCKED".equals(eventType)) {
            detail = "Account locked after repeated failed sign-in attempts";
        }
        if (detail == null && "TOKEN_REUSED".equals(eventType)) {
            detail = "A revoked refresh token was reused";
        }

        return new SystemAuditEventDto(
                event.getId(),
                event.getCreatedAt(),
                "Authentication",
                actor,
                eventType,
                outcome,
                text(payload, "ipAddress"),
                event.getTraceId(),
                detail);
    }

    private JsonNode readPayload(String rawPayload) {
        try {
            return objectMapper.readTree(rawPayload);
        } catch (Exception ignored) {
            return objectMapper.createObjectNode();
        }
    }

    private String text(JsonNode payload, String field) {
        JsonNode value = payload.path(field);
        return value.isMissingNode() || value.isNull() || value.asText().isBlank() ? null : value.asText();
    }
}
