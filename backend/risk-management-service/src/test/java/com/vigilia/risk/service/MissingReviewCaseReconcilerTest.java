package com.vigilia.risk.service;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.vigilia.risk.entity.OutboxEventEntity;
import com.vigilia.risk.entity.ReviewCaseEntity;
import com.vigilia.risk.entity.RiskEvaluationEntity;
import com.vigilia.risk.repository.OutboxEventRepository;
import com.vigilia.risk.repository.ReviewCaseRepository;
import com.vigilia.risk.repository.RiskEvaluationRepository;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowMapper;
import org.springframework.test.util.ReflectionTestUtils;

import java.math.BigDecimal;
import java.sql.ResultSet;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

@ExtendWith(MockitoExtension.class)
class MissingReviewCaseReconcilerTest {

    @Mock
    private JdbcTemplate jdbcTemplate;

    @Mock
    private RiskEvaluationRepository evaluationRepository;

    @Mock
    private ReviewCaseRepository caseRepository;

    @Mock
    private OutboxEventRepository outboxRepository;

    private ObjectMapper objectMapper;
    private MissingReviewCaseReconciler reconciler;

    @BeforeEach
    void setUp() {
        objectMapper = new ObjectMapper();
        reconciler = new MissingReviewCaseReconciler(
                jdbcTemplate, evaluationRepository, caseRepository, outboxRepository, objectMapper, 4);
    }

    @Test
    @SuppressWarnings("unchecked")
    void createCasesForPendingTransactions_createsFallbackEvaluationCaseAndRequeuesUnappliedDecision() throws Exception {
        UUID missingTxId = UUID.randomUUID();
        UUID missingCustomerId = UUID.randomUUID();
        UUID decidedTxId = UUID.randomUUID();
        UUID decidedCaseId = UUID.randomUUID();
        UUID analystId = UUID.randomUUID();
        Instant resolvedAt = Instant.parse("2026-12-06T12:00:00Z");

        ResultSet pendingRs = mock(ResultSet.class);
        when(pendingRs.getObject("id", UUID.class)).thenReturn(missingTxId);
        when(pendingRs.getString("transaction_type")).thenReturn("TRANSFER");
        when(pendingRs.getObject("customer_id", UUID.class)).thenReturn(missingCustomerId);
        when(pendingRs.getBigDecimal("amount")).thenReturn(new BigDecimal("250.00"));
        when(pendingRs.getString("currency")).thenReturn("EUR");

        ResultSet decisionRs = mock(ResultSet.class);
        when(decisionRs.getObject("transaction_id", UUID.class)).thenReturn(decidedTxId);
        when(decisionRs.getObject("case_id", UUID.class)).thenReturn(decidedCaseId);
        when(decisionRs.getString("decision")).thenReturn("APPROVED");
        when(decisionRs.getString("reason_code")).thenReturn("VERIFIED_CLIENT");
        when(decisionRs.getString("notes")).thenReturn("Confirmed by analyst");
        when(decisionRs.getObject("analyst_id", UUID.class)).thenReturn(analystId);
        when(decisionRs.getTimestamp("created_at")).thenReturn(Timestamp.from(resolvedAt));

        when(jdbcTemplate.query(anyString(), any(RowMapper.class))).thenAnswer(invocation -> {
            String sql = invocation.getArgument(0);
            RowMapper<?> mapper = invocation.getArgument(1);
            if (sql.contains("rc.id IS NULL")) {
                return List.of(mapper.mapRow(pendingRs, 0));
            }
            return List.of(mapper.mapRow(decisionRs, 0));
        });

        when(evaluationRepository.findByTransactionId(missingTxId)).thenReturn(Optional.empty());
        when(evaluationRepository.save(any(RiskEvaluationEntity.class))).thenAnswer(inv -> inv.getArgument(0));
        when(caseRepository.save(any(ReviewCaseEntity.class))).thenAnswer(inv -> inv.getArgument(0));
        when(outboxRepository.save(any(OutboxEventEntity.class))).thenAnswer(inv -> inv.getArgument(0));

        reconciler.createCasesForPendingTransactions();

        ArgumentCaptor<RiskEvaluationEntity> evalCaptor = ArgumentCaptor.forClass(RiskEvaluationEntity.class);
        verify(evaluationRepository).save(evalCaptor.capture());
        assertThat(evalCaptor.getValue().getMlStatus()).isEqualTo("FALLBACK");
        assertThat(evalCaptor.getValue().getDecision()).isEqualTo("PENDING_REVIEW");

        ArgumentCaptor<ReviewCaseEntity> caseCaptor = ArgumentCaptor.forClass(ReviewCaseEntity.class);
        verify(caseRepository).save(caseCaptor.capture());
        assertThat(caseCaptor.getValue().getTransactionId()).isEqualTo(missingTxId);
        assertThat(caseCaptor.getValue().getStatus()).isEqualTo("OPEN");
        assertThat(caseCaptor.getValue().getPriority()).isEqualTo("HIGH");

        ArgumentCaptor<OutboxEventEntity> outboxCaptor = ArgumentCaptor.forClass(OutboxEventEntity.class);
        verify(outboxRepository).save(outboxCaptor.capture());
        assertThat(outboxCaptor.getValue().getEventType()).isEqualTo("REVIEW_DECISION_COMPLETED");
        assertThat(outboxCaptor.getValue().getAggregateId()).isEqualTo(decidedTxId.toString());
        assertThat(outboxCaptor.getValue().getPayload()).contains("VERIFIED_CLIENT");
    }

    @Test
    @SuppressWarnings("unchecked")
    void createCasesForPendingTransactions_reusesExistingEvaluationAndHandlesSerializationErrors() throws Exception {
        UUID existingTxId = UUID.randomUUID();
        UUID customerId = UUID.randomUUID();
        RiskEvaluationEntity existingEval = new RiskEvaluationEntity();
        existingEval.setTransactionId(existingTxId);
        existingEval.setCustomerId(customerId);

        ResultSet pendingRs = mock(ResultSet.class);
        when(pendingRs.getObject("id", UUID.class)).thenReturn(existingTxId);
        when(pendingRs.getString("transaction_type")).thenReturn("PURCHASE");
        when(pendingRs.getObject("customer_id", UUID.class)).thenReturn(customerId);
        when(pendingRs.getBigDecimal("amount")).thenReturn(new BigDecimal("99.00"));
        when(pendingRs.getString("currency")).thenReturn("USD");

        when(jdbcTemplate.query(anyString(), any(RowMapper.class))).thenAnswer(invocation -> {
            String sql = invocation.getArgument(0);
            RowMapper<?> mapper = invocation.getArgument(1);
            if (sql.contains("rc.id IS NULL")) {
                return List.of(mapper.mapRow(pendingRs, 0));
            }
            return List.of();
        });
        when(evaluationRepository.findByTransactionId(existingTxId)).thenReturn(Optional.of(existingEval));

        reconciler.createCasesForPendingTransactions();

        verify(evaluationRepository, never()).save(any());
        verify(caseRepository).save(any(ReviewCaseEntity.class));

        ObjectMapper failingMapper = mock(ObjectMapper.class);
        when(failingMapper.writeValueAsString(any())).thenThrow(new JsonProcessingException("boom") {});
        MissingReviewCaseReconciler failingReconciler = new MissingReviewCaseReconciler(
                jdbcTemplate, evaluationRepository, caseRepository, outboxRepository, failingMapper, 4);
        when(evaluationRepository.findByTransactionId(existingTxId)).thenReturn(Optional.empty());

        assertThatThrownBy(failingReconciler::createCasesForPendingTransactions)
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("fallback review evaluation");
    }

    @Test
    @SuppressWarnings("unchecked")
    void createCasesForPendingTransactions_throwsWhenRecoveredDecisionSerializationFails() throws Exception {
        UUID decidedTxId = UUID.randomUUID();
        UUID decidedCaseId = UUID.randomUUID();
        UUID analystId = UUID.randomUUID();

        ResultSet decisionRs = mock(ResultSet.class);
        when(decisionRs.getObject("transaction_id", UUID.class)).thenReturn(decidedTxId);
        when(decisionRs.getObject("case_id", UUID.class)).thenReturn(decidedCaseId);
        when(decisionRs.getString("decision")).thenReturn("REJECTED");
        when(decisionRs.getString("reason_code")).thenReturn("VELOCITY_RISK");
        when(decisionRs.getString("notes")).thenReturn("Rejected");
        when(decisionRs.getObject("analyst_id", UUID.class)).thenReturn(analystId);
        when(decisionRs.getTimestamp("created_at")).thenReturn(Timestamp.from(Instant.now()));

        when(jdbcTemplate.query(anyString(), any(RowMapper.class))).thenAnswer(invocation -> {
            String sql = invocation.getArgument(0);
            RowMapper<?> mapper = invocation.getArgument(1);
            if (sql.contains("rc.id IS NULL")) {
                return List.of();
            }
            return List.of(mapper.mapRow(decisionRs, 0));
        });

        ObjectMapper failingMapper = mock(ObjectMapper.class);
        when(failingMapper.writeValueAsString(any())).thenThrow(new JsonProcessingException("boom") {});
        MissingReviewCaseReconciler failingReconciler = new MissingReviewCaseReconciler(
                jdbcTemplate, evaluationRepository, caseRepository, outboxRepository, failingMapper, 4);

        assertThatThrownBy(failingReconciler::createCasesForPendingTransactions)
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("recovered analyst decision");
    }

    @Test
    @SuppressWarnings("unchecked")
    void assignsReconciledCaseToConfiguredDefaultAnalyst() throws Exception {
        UUID transactionId = UUID.randomUUID();
        UUID customerId = UUID.randomUUID();
        UUID analystId = UUID.randomUUID();
        ResultSet row = mock(ResultSet.class);
        when(row.getObject("id", UUID.class)).thenReturn(transactionId);
        when(row.getString("transaction_type")).thenReturn("PURCHASE");
        when(row.getObject("customer_id", UUID.class)).thenReturn(customerId);
        when(row.getBigDecimal("amount")).thenReturn(new BigDecimal("25.00"));
        when(row.getString("currency")).thenReturn("EUR");
        when(jdbcTemplate.query(anyString(), any(RowMapper.class))).thenAnswer(invocation -> {
            String sql = invocation.getArgument(0);
            RowMapper<?> mapper = invocation.getArgument(1);
            return sql.contains("rc.id IS NULL") ? List.of(mapper.mapRow(row, 0)) : List.of();
        });
        when(evaluationRepository.findByTransactionId(transactionId)).thenReturn(Optional.of(new RiskEvaluationEntity()));
        when(caseRepository.save(any(ReviewCaseEntity.class))).thenAnswer(invocation -> invocation.getArgument(0));
        ReflectionTestUtils.setField(reconciler, "defaultAnalystId", " " + analystId + " ");

        reconciler.createCasesForPendingTransactions();

        ArgumentCaptor<ReviewCaseEntity> captor = ArgumentCaptor.forClass(ReviewCaseEntity.class);
        verify(caseRepository).save(captor.capture());
        assertThat(captor.getValue().getStatus()).isEqualTo("CLAIMED");
        assertThat(captor.getValue().getAssignedAnalystId()).isEqualTo(analystId);
        assertThat(captor.getValue().getSlaDueAt()).isAfter(Instant.now());
    }
}

