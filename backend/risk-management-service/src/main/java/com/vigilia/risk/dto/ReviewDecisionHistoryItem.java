package com.vigilia.risk.dto;

import com.vigilia.risk.entity.ReviewDecisionEntity;

import java.math.BigDecimal;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.UUID;

/** Scalar, serialization-safe view of a persisted analyst decision. */
public record ReviewDecisionHistoryItem(
        UUID id,
        UUID caseId,
        UUID transactionId,
        UUID analystId,
        String decision,
        String reasonCode,
        String notes,
        Instant createdAt,
        String transactionType,
        BigDecimal fraudProbability,
        String evaluationDecision,
        Long decisionElapsedSeconds,
        BigDecimal amount,
        String currency,
        String mlStatus,
        List<ShapContribution> shapValues,
        List<String> predictionSet,
        String conformalStatus,
        Boolean isAmbiguous) {

    public static ReviewDecisionHistoryItem from(ReviewDecisionEntity entity) {
        var reviewCase = entity.getReviewCase();
        var evaluation = reviewCase.getRiskEvaluation();
        Instant openedAt = reviewCase.getOpenedAt();
        var transaction = reviewCase.getTransaction();
        long duration = openedAt == null || entity.getCreatedAt().isBefore(openedAt)
                ? -1L
                : Duration.between(openedAt, entity.getCreatedAt()).toSeconds();
        return new ReviewDecisionHistoryItem(
                entity.getId(),
                reviewCase.getId(),
                reviewCase.getTransactionId(),
                entity.getAnalystId(),
                entity.getDecision(),
                entity.getReasonCode(),
                entity.getNotes(),
                entity.getCreatedAt(),
                evaluation.getTransactionType(),
                evaluation.getFraudProbability(),
                evaluation.getDecision(),
                duration < 0 ? null : duration,
                transaction != null ? transaction.getAmount() : null,
                transaction != null ? transaction.getCurrency() : null,
                evaluation.getMlStatus(),
                evaluation.getShapValues(),
                evaluation.getPredictionSet(),
                evaluation.getConformalStatus(),
                evaluation.getIsAmbiguous());
    }
}
