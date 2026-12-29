package com.vigilia.auth.controller;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.vigilia.auth.dto.SystemAuditEventDto;
import com.vigilia.auth.entity.OutboxEventEntity;
import com.vigilia.auth.repository.OutboxEventRepository;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.data.domain.PageImpl;
import org.springframework.data.domain.Pageable;
import org.springframework.data.domain.Sort;

import java.time.Instant;
import java.util.List;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

@ExtendWith(MockitoExtension.class)
class SystemAuditControllerTest {

    @Mock
    private OutboxEventRepository outboxEventRepository;

    private SystemAuditController controller;

    @BeforeEach
    void setUp() {
        controller = new SystemAuditController(outboxEventRepository, new ObjectMapper());
    }

    @Test
    void mapsSecurityEventsAndUsesRequestedPageBounds() {
        UUID eventId = UUID.randomUUID();
        Instant occurredAt = Instant.parse("2026-12-28T20:00:00Z");
        OutboxEventEntity event = event(
                eventId,
                "LOGIN_FAILED",
                "user-1",
                "{\"email\":\"aya@example.com\",\"reason\":\"bad password\",\"ipAddress\":\"192.0.2.4\"}",
                "trace-123",
                occurredAt);
        ArgumentCaptor<Pageable> pageable = ArgumentCaptor.forClass(Pageable.class);
        when(outboxEventRepository.findByAggregateTypeOrderByCreatedAtDesc(eq("USER"), any(Pageable.class)))
                .thenAnswer(invocation -> new PageImpl<>(List.of(event), invocation.getArgument(1), 1));

        SystemAuditEventDto mapped = controller.getSecurityEvents(2, 25).getData().getContent().get(0);

        assertEquals(eventId, mapped.id());
        assertEquals(occurredAt, mapped.occurredAt());
        assertEquals("Authentication", mapped.service());
        assertEquals("aya@example.com", mapped.actor());
        assertEquals("LOGIN_FAILED", mapped.eventType());
        assertEquals("Failed", mapped.outcome());
        assertEquals("192.0.2.4", mapped.sourceIp());
        assertEquals("trace-123", mapped.correlationId());
        assertEquals("bad password", mapped.detail());

        verify(outboxEventRepository).findByAggregateTypeOrderByCreatedAtDesc(eq("USER"), pageable.capture());
        assertEquals(2, pageable.getValue().getPageNumber());
        assertEquals(25, pageable.getValue().getPageSize());
        assertEquals(Sort.Direction.DESC, pageable.getValue().getSort().getOrderFor("createdAt").getDirection());
    }

    @Test
    void appliesFallbackActorsOutcomesAndDetailsForSecurityAlerts() {
        OutboxEventEntity locked = event(
                UUID.randomUUID(),
                "ACCOUNT_LOCKED",
                "aggregate-locked",
                "{\"userId\":\"user-locked\",\"ipAddress\":\" \"}",
                null,
                Instant.parse("2026-12-28T20:01:00Z"));
        OutboxEventEntity reused = event(
                UUID.randomUUID(),
                "TOKEN_REUSED",
                "aggregate-reused",
                "{\"email\":\"\"}",
                "trace-reused",
                Instant.parse("2026-12-28T20:02:00Z"));
        OutboxEventEntity recorded = event(
                UUID.randomUUID(),
                "USER_UPDATED",
                "aggregate-recorded",
                "not-json",
                null,
                Instant.parse("2026-12-28T20:03:00Z"));
        when(outboxEventRepository.findByAggregateTypeOrderByCreatedAtDesc(eq("USER"), any(Pageable.class)))
                .thenReturn(new PageImpl<>(List.of(locked, reused, recorded)));

        List<SystemAuditEventDto> events = controller.getSecurityEvents(0, 20).getData().getContent();

        assertEquals("user-locked", events.get(0).actor());
        assertEquals("Security alert", events.get(0).outcome());
        assertEquals("Account locked after repeated failed sign-in attempts", events.get(0).detail());
        assertNull(events.get(0).sourceIp());

        assertEquals("aggregate-reused", events.get(1).actor());
        assertEquals("Security alert", events.get(1).outcome());
        assertEquals("A revoked refresh token was reused", events.get(1).detail());

        assertEquals("aggregate-recorded", events.get(2).actor());
        assertEquals("Recorded", events.get(2).outcome());
        assertNull(events.get(2).sourceIp());
        assertNull(events.get(2).detail());
    }

    @Test
    void clampsNegativePageAndOversizedPageSize() {
        ArgumentCaptor<Pageable> pageable = ArgumentCaptor.forClass(Pageable.class);
        when(outboxEventRepository.findByAggregateTypeOrderByCreatedAtDesc(eq("USER"), any(Pageable.class)))
                .thenReturn(new PageImpl<>(List.of()));

        controller.getSecurityEvents(-4, 0);
        controller.getSecurityEvents(3, 500);

        verify(outboxEventRepository, org.mockito.Mockito.times(2))
                .findByAggregateTypeOrderByCreatedAtDesc(eq("USER"), pageable.capture());
        assertEquals(0, pageable.getAllValues().get(0).getPageNumber());
        assertEquals(1, pageable.getAllValues().get(0).getPageSize());
        assertEquals(3, pageable.getAllValues().get(1).getPageNumber());
        assertEquals(100, pageable.getAllValues().get(1).getPageSize());
    }

    private OutboxEventEntity event(
            UUID id,
            String eventType,
            String aggregateId,
            String payload,
            String traceId,
            Instant createdAt) {
        OutboxEventEntity event = new OutboxEventEntity("USER", aggregateId, eventType, payload, traceId);
        event.setId(id);
        event.setCreatedAt(createdAt);
        return event;
    }
}
