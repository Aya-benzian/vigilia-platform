package com.vigilia.risk.service;

import com.sun.net.httpserver.HttpServer;
import com.vigilia.risk.entity.ReviewCaseEntity;
import com.vigilia.risk.repository.ReviewCaseRepository;
import org.junit.jupiter.api.Test;
import org.springframework.web.client.RestClient;

import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class ReviewSlaAlertServiceTest {

    @Test
    void notifiesAssignedAnalystAndMarksCaseAfterSuccessfulDelivery() throws Exception {
        CountDownLatch received = new CountDownLatch(1);
        AtomicReference<String> body = new AtomicReference<>();
        HttpServer server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/api/v1/notifications", exchange -> {
            body.set(new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8));
            exchange.sendResponseHeaders(202, -1);
            exchange.close();
            received.countDown();
        });
        server.start();
        try {
            ReviewCaseRepository cases = mock(ReviewCaseRepository.class);
            UUID caseId = UUID.randomUUID();
            UUID analystId = UUID.randomUUID();
            ReviewCaseEntity reviewCase = new ReviewCaseEntity();
            reviewCase.setId(caseId);
            reviewCase.setAssignedAnalystId(analystId);
            reviewCase.setTransactionId(UUID.randomUUID());
            when(cases.findExpiredUnnotifiedAssignedCasesForUpdate(any())).thenReturn(List.of(reviewCase));
            var service = new ReviewSlaAlertService(cases, RestClient.builder(),
                    "http://127.0.0.1:" + server.getAddress().getPort());

            service.alertExpiredAssignedCases();

            assertThat(received.await(5, TimeUnit.SECONDS)).isTrue();
            assertThat(body.get()).contains("REVIEW_SLA_EXPIRED").contains(analystId.toString());
            assertThat(reviewCase.getSlaExpiredNotifiedAt()).isNotNull();
            verify(cases).save(reviewCase);
        } finally {
            server.stop(0);
        }
    }

    @Test
    void notificationFailureLeavesCaseEligibleForRetry() throws Exception {
        HttpServer server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/api/v1/notifications", exchange -> {
            exchange.sendResponseHeaders(503, -1);
            exchange.close();
        });
        server.start();
        try {
            ReviewCaseRepository cases = mock(ReviewCaseRepository.class);
            ReviewCaseEntity reviewCase = new ReviewCaseEntity();
            reviewCase.setId(UUID.randomUUID());
            reviewCase.setAssignedAnalystId(UUID.randomUUID());
            reviewCase.setTransactionId(UUID.randomUUID());
            when(cases.findExpiredUnnotifiedAssignedCasesForUpdate(any())).thenReturn(List.of(reviewCase));
            var service = new ReviewSlaAlertService(cases, RestClient.builder(),
                    "http://127.0.0.1:" + server.getAddress().getPort());

            service.alertExpiredAssignedCases();

            assertThat(reviewCase.getSlaExpiredNotifiedAt()).isNull();
            verify(cases, never()).save(any());
        } finally {
            server.stop(0);
        }
    }
}
