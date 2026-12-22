package com.vigilia.risk.service;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.vigilia.risk.entity.OutboxEventEntity;
import com.vigilia.risk.entity.ReviewCaseEntity;
import com.vigilia.risk.entity.RiskEvaluationEntity;
import com.vigilia.risk.repository.OutboxEventRepository;
import com.vigilia.risk.repository.ReviewCaseRepository;
import com.vigilia.risk.repository.RiskEvaluationRepository;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

/**
 * Repairs transactions left in PENDING_REVIEW by older fallback paths that could
 * hold funds without persisting the matching risk evaluation and analyst case.
 */
@Service
public class MissingReviewCaseReconciler {

    private static final Logger log = LoggerFactory.getLogger(MissingReviewCaseReconciler.class);
    private static final String FIND_MISSING_CASES = """
            SELECT t.id, t.transaction_type, t.customer_id, t.amount, t.currency
            FROM transaction.transactions t
            LEFT JOIN risk.review_cases rc ON rc.transaction_id = t.id
            WHERE t.status = 'PENDING_REVIEW' AND rc.id IS NULL
            ORDER BY t.created_at
            LIMIT 100
            FOR UPDATE OF t SKIP LOCKED
            """;
    private static final String FIND_UNAPPLIED_DECISIONS = """
            SELECT t.id AS transaction_id, rc.id AS case_id, rd.decision,
                   rd.reason_code, rd.notes, rd.analyst_id, rd.created_at
            FROM transaction.transactions t
            JOIN risk.review_cases rc ON rc.transaction_id = t.id
            JOIN risk.review_decisions rd ON rd.case_id = rc.id
            LEFT JOIN risk.outbox_events o
              ON o.aggregate_id = t.id::text AND o.event_type = 'REVIEW_DECISION_COMPLETED'
            WHERE t.status = 'PENDING_REVIEW'
              AND rc.status IN ('RESOLVED', 'DECISION_PENDING')
              AND o.id IS NULL
            ORDER BY rd.created_at
            LIMIT 100
            FOR UPDATE OF t SKIP LOCKED
            """;

    private final JdbcTemplate jdbcTemplate;
    private final RiskEvaluationRepository evaluationRepository;
    private final ReviewCaseRepository caseRepository;
    private final OutboxEventRepository outboxRepository;
    private final ObjectMapper objectMapper;
    private final int reviewSlaHours;

    @Value("${risk.review.default-analyst-id:}")
    private String defaultAnalystId;

    public MissingReviewCaseReconciler(
            JdbcTemplate jdbcTemplate,
            RiskEvaluationRepository evaluationRepository,
            ReviewCaseRepository caseRepository,
            OutboxEventRepository outboxRepository,
            ObjectMapper objectMapper,
            @Value("${risk.review.sla-hours:4}") int reviewSlaHours) {
        this.jdbcTemplate = jdbcTemplate;
        this.evaluationRepository = evaluationRepository;
        this.caseRepository = caseRepository;
        this.outboxRepository = outboxRepository;
        this.objectMapper = objectMapper;
        this.reviewSlaHours = reviewSlaHours;
    }

    @Scheduled(fixedDelayString = "${risk.review.case-reconcile-delay-ms:30000}")
    @Transactional
    public void createCasesForPendingTransactions() {
        List<PendingTransaction> missingCases = jdbcTemplate.query(
                FIND_MISSING_CASES, (rs, rowNum) -> readPendingTransaction(rs));

        for (PendingTransaction tx : missingCases) {
            // Existing evaluations are preserved; legacy transactions with no risk
            // record receive an explicit fallback evaluation for the audit trail.
            RiskEvaluationEntity evaluation = evaluationRepository.findByTransactionId(tx.id())
                    .orElseGet(() -> evaluationRepository.save(createFallbackEvaluation(tx)));

            ReviewCaseEntity reviewCase = new ReviewCaseEntity();
            reviewCase.setTransactionId(tx.id());
            reviewCase.setRiskEvaluation(evaluation);
            reviewCase.setPriority("HIGH");
            Instant openedAt = Instant.now();
            reviewCase.setSlaDueAt(openedAt.plus(reviewSlaHours, ChronoUnit.HOURS));
            UUID analystId = parseDefaultAnalystId();
            if (analystId == null) {
                reviewCase.setStatus("OPEN");
            } else {
                reviewCase.setAssignedAnalystId(analystId);
                reviewCase.setClaimedAt(openedAt);
                reviewCase.setStatus("CLAIMED");
            }
            caseRepository.save(reviewCase);

            log.warn("Created missing analyst review case for pending transaction [transactionId={}, amount={}]",
                    tx.id(), tx.amount());
        }

        List<UnappliedDecision> unappliedDecisions = jdbcTemplate.query(
                FIND_UNAPPLIED_DECISIONS, (rs, rowNum) -> new UnappliedDecision(
                        rs.getObject("transaction_id", UUID.class),
                        rs.getObject("case_id", UUID.class),
                        rs.getString("decision"),
                        rs.getString("reason_code"),
                        rs.getString("notes"),
                        rs.getObject("analyst_id", UUID.class),
                        rs.getTimestamp("created_at").toInstant()));
        for (UnappliedDecision decision : unappliedDecisions) {
            Map<String, Object> payload = new LinkedHashMap<>();
            payload.put("caseId", decision.caseId());
            payload.put("transactionId", decision.transactionId());
            payload.put("decision", decision.decision());
            payload.put("reasonCode", decision.reasonCode());
            payload.put("reason", decision.notes());
            payload.put("analystId", decision.analystId());
            payload.put("resolvedAt", decision.createdAt().toString());
            try {
                outboxRepository.save(new OutboxEventEntity(
                        "REVIEW_DECISION",
                        decision.transactionId().toString(),
                        "REVIEW_DECISION_COMPLETED",
                        objectMapper.writeValueAsString(payload),
                        null));
                log.warn("Requeued an unapplied analyst decision for pending transaction [transactionId={}, decision={}]",
                        decision.transactionId(), decision.decision());
            } catch (JsonProcessingException ex) {
                throw new IllegalStateException("Could not serialize recovered analyst decision", ex);
            }
        }
    }

    private UUID parseDefaultAnalystId() {
        if (defaultAnalystId == null || defaultAnalystId.isBlank()) return null;
        try {
            return UUID.fromString(defaultAnalystId.trim());
        } catch (IllegalArgumentException ex) {
            log.error("Invalid risk.review.default-analyst-id; reconciled review cases will remain unassigned");
            return null;
        }
    }

    private RiskEvaluationEntity createFallbackEvaluation(PendingTransaction tx) {
        RiskEvaluationEntity evaluation = new RiskEvaluationEntity();
        evaluation.setTransactionId(tx.id());
        evaluation.setTransactionType(tx.type());
        evaluation.setCustomerId(tx.customerId());
        evaluation.setMlStatus("FALLBACK");
        evaluation.setDecision("PENDING_REVIEW");
        evaluation.setDecisionReason("RISK_CASE_RECONCILIATION");
        Map<String, Object> features = new LinkedHashMap<>();
        features.put("amt", tx.amount());
        features.put("currency", tx.currency());
        features.put("review_reason", "Legacy pending transaction had no linked analyst case");
        try {
            evaluation.setFeatures(objectMapper.writeValueAsString(features));
        } catch (JsonProcessingException ex) {
            throw new IllegalStateException("Could not serialize fallback review evaluation", ex);
        }
        return evaluation;
    }

    private PendingTransaction readPendingTransaction(ResultSet rs) throws SQLException {
        return new PendingTransaction(
                rs.getObject("id", UUID.class),
                rs.getString("transaction_type"),
                rs.getObject("customer_id", UUID.class),
                rs.getBigDecimal("amount"),
                rs.getString("currency"));
    }

    private record PendingTransaction(UUID id, String type, UUID customerId,
                                      BigDecimal amount, String currency) {}

    private record UnappliedDecision(UUID transactionId, UUID caseId, String decision,
                                     String reasonCode, String notes, UUID analystId,
                                     Instant createdAt) {}
}
