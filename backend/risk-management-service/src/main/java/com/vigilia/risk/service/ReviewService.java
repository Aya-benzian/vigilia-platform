package com.vigilia.risk.service;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.vigilia.risk.dto.AnalystDecisionRequest;
import com.vigilia.risk.dto.AnalystDecisionReasonCode;
import com.vigilia.risk.dto.RiskStatus;
import com.vigilia.risk.dto.ReviewDecisionHistoryItem;
import com.vigilia.risk.entity.OutboxEventEntity;
import com.vigilia.risk.entity.ReviewCaseEntity;
import com.vigilia.risk.entity.ReviewDecisionEntity;
import com.vigilia.risk.entity.ReviewNoteEntity;
import com.vigilia.risk.exception.ResourceNotFoundException;
import com.vigilia.risk.repository.OutboxEventRepository;
import com.vigilia.risk.repository.ReviewCaseRepository;
import com.vigilia.risk.repository.ReviewDecisionRepository;
import com.vigilia.risk.repository.ReviewNoteRepository;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.slf4j.MDC;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.Instant;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Service for the analyst review workflow.
 *
 * Supported operations:
 * - List open review cases (with pagination)
 * - Claim a case (assign to analyst, pessimistic lock)
 * - Submit a final decision (APPROVED | REJECTED)
 * - Add investigation notes
 *
 * All mutations publish an outbox event so the Transaction Service can react.
 */
@Service
public class ReviewService {

    private static final Logger log = LoggerFactory.getLogger(ReviewService.class);
    private static final Pattern LEGACY_REASON_PATTERN = Pattern.compile("^\\[([A-Za-z0-9_-]{1,50})]\\s*(.*)$", Pattern.DOTALL);

    private final ReviewCaseRepository caseRepository;
    private final ReviewDecisionRepository decisionRepository;
    private final ReviewNoteRepository noteRepository;
    private final OutboxEventRepository outboxRepository;
    private final ObjectMapper objectMapper;

    public ReviewService(ReviewCaseRepository caseRepository,
                         ReviewDecisionRepository decisionRepository,
                         ReviewNoteRepository noteRepository,
                         OutboxEventRepository outboxRepository,
                         ObjectMapper objectMapper) {
        this.caseRepository = caseRepository;
        this.decisionRepository = decisionRepository;
        this.noteRepository = noteRepository;
        this.outboxRepository = outboxRepository;
        this.objectMapper = objectMapper;
    }

    // -------------------------------------------------------------------------
    // Queries
    // -------------------------------------------------------------------------

    @Transactional(readOnly = true)
    public Page<ReviewCaseEntity> listOpenCases(Pageable pageable) {
        return caseRepository.findByStatusIn(List.of("OPEN", "WAITING_FOR_CUSTOMER", "CLAIMED"), pageable);
    }

    @Transactional(readOnly = true)
    public Page<ReviewDecisionEntity> listDecisions(Pageable pageable) {
        return decisionRepository.findAll(pageable);
    }

    @Transactional(readOnly = true)
    public Page<ReviewDecisionHistoryItem> listDecisionHistory(Pageable pageable) {
        return decisionRepository.findAll(pageable).map(ReviewDecisionHistoryItem::from);
    }

    @Transactional(readOnly = true)
    public ReviewCaseEntity getCase(UUID caseId) {
        return caseRepository.findById(caseId)
                .orElseThrow(() -> new ResourceNotFoundException("Review case not found: " + caseId));
    }

    // -------------------------------------------------------------------------
    // Mutations
    // -------------------------------------------------------------------------

    /**
     * Claims a case for an analyst. Uses pessimistic locking to prevent
     * concurrent claims by two analysts.
     */
    @Transactional
    public ReviewCaseEntity claimCase(UUID caseId, UUID analystId) {
        ReviewCaseEntity reviewCase = caseRepository.findByIdForUpdate(caseId)
                .orElseThrow(() -> new ResourceNotFoundException("Review case not found: " + caseId));

        if (isDecisionFinal(reviewCase.getStatus())) {
            throw new IllegalStateException("Case " + caseId + " is no longer available for review");
        }
        if (analystId.equals(reviewCase.getAssignedAnalystId())) {
            log.info("[REVIEW] Case {} already claimed by analyst {}", caseId, analystId);
            return reviewCase;
        }

        reviewCase.setAssignedAnalystId(analystId);
        reviewCase.setStatus("CLAIMED");
        reviewCase.setClaimedAt(Instant.now());

        ReviewCaseEntity saved = caseRepository.save(reviewCase);
        log.info("[REVIEW] Case {} claimed by analyst {}", caseId, analystId);
        return saved;
    }

    /**
     * Submits a final analyst decision for a case.
     * Only APPROVED and REJECTED are accepted; PENDING_REVIEW is rejected.
     */
    @Transactional
    public ReviewDecisionEntity submitDecision(UUID caseId, AnalystDecisionRequest decisionRequest) {
        ReviewCaseEntity reviewCase = caseRepository.findByIdForUpdate(caseId)
                .orElseThrow(() -> new ResourceNotFoundException("Review case not found: " + caseId));

        if (isDecisionFinal(reviewCase.getStatus())) {
            throw new IllegalStateException("Case " + caseId + " already has a decision");
        }
        if ("WAITING_FOR_CUSTOMER".equals(reviewCase.getStatus())) {
            throw new IllegalStateException("This case is waiting for the customer to respond");
        }

        RiskStatus decision = decisionRequest.getDecision();
        if (decision == RiskStatus.PENDING_REVIEW) {
            throw new IllegalArgumentException("Analyst decision must be APPROVED or REJECTED, not PENDING_REVIEW");
        }

        // Parse analyst ID (free-text in the current contract, convert to UUID for storage)
        UUID analystId = parseAnalystId(decisionRequest.getAnalystId());

        ReviewDecisionEntity decisionEntity = new ReviewDecisionEntity();
        decisionEntity.setReviewCase(reviewCase);
        decisionEntity.setAnalystId(analystId);
        decisionEntity.setDecision(decision.name());
        String reason = decisionRequest.getReason().trim();
        String reasonCode = decisionRequest.getReasonCode();
        if (reasonCode == null || reasonCode.isBlank()) {
            Matcher legacyReason = LEGACY_REASON_PATTERN.matcher(reason);
            if (legacyReason.matches()) {
                reasonCode = legacyReason.group(1);
                reason = legacyReason.group(2).trim();
            } else {
                reasonCode = "ANALYST_REVIEW";
            }
        } else if (!AnalystDecisionReasonCode.isAllowed(reasonCode)) {
            throw new IllegalArgumentException("Unsupported analyst decision reason code: " + reasonCode);
        }
        decisionEntity.setReasonCode(reasonCode.trim());
        decisionEntity.setNotes(reason);
        decisionRepository.save(decisionEntity);

        // The downstream transaction and wallet changes have not happened yet.
        // The outbox relay marks this case RESOLVED only after Transaction Service
        // acknowledges successful, idempotent processing.
        reviewCase.setStatus("DECISION_PENDING");
        caseRepository.save(reviewCase);

        publishReviewDecisionEvent(reviewCase, decisionEntity);
        log.info("[REVIEW] Case {} resolved with {} by analyst {}", caseId, decision, analystId);
        return decisionEntity;
    }

    /** Finalizes the case after Transaction Service confirms the wallet update. */
    @Transactional
    public void markDecisionCompleted(UUID caseId) {
        ReviewCaseEntity reviewCase = caseRepository.findByIdForUpdate(caseId)
                .orElseThrow(() -> new ResourceNotFoundException("Review case not found: " + caseId));
        if ("DECISION_PENDING".equals(reviewCase.getStatus())) {
            reviewCase.setStatus("RESOLVED");
            reviewCase.setResolvedAt(Instant.now());
            caseRepository.save(reviewCase);
        }
    }

    /**
     * Adds an investigation note to a case.
     */
    @Transactional
    public ReviewNoteEntity addNote(UUID caseId, UUID analystId, String note) {
        ReviewCaseEntity reviewCase = caseRepository.findById(caseId)
                .orElseThrow(() -> new ResourceNotFoundException("Review case not found: " + caseId));

        if (isDecisionFinal(reviewCase.getStatus())) {
            throw new IllegalStateException("Cannot add note to case " + caseId + " after a decision");
        }

        ReviewNoteEntity noteEntity = new ReviewNoteEntity();
        noteEntity.setReviewCase(reviewCase);
        noteEntity.setAnalystId(analystId);
        noteEntity.setNote(note);
        ReviewNoteEntity saved = noteRepository.save(noteEntity);
        log.info("[REVIEW] Note added to case {} by analyst {}", caseId, analystId);
        return saved;
    }

    // -------------------------------------------------------------------------
    // Private helpers
    // -------------------------------------------------------------------------

    /**
     * Publishes a review decision outbox event so the Transaction Service can react.
     *
     * IMPORTANT: Serialization failure throws IllegalStateException (RuntimeException)
     * to trigger @Transactional rollback. The decision must never be committed
     * without its outbox event.
     *
     * @throws IllegalStateException if the payload cannot be serialized
     */
    private void publishReviewDecisionEvent(ReviewCaseEntity reviewCase, ReviewDecisionEntity decision) {
        Map<String, Object> payload = new HashMap<>();
        payload.put("caseId", reviewCase.getId().toString());
        payload.put("transactionId", reviewCase.getTransactionId().toString());
        payload.put("decision", decision.getDecision());
        payload.put("reasonCode", decision.getReasonCode());
        payload.put("reason", decision.getNotes());
        payload.put("analystId", decision.getAnalystId().toString());
        payload.put("resolvedAt", decision.getCreatedAt().toString());

        String jsonPayload;
        try {
            jsonPayload = objectMapper.writeValueAsString(payload);
        } catch (JsonProcessingException ex) {
            throw new IllegalStateException(
                    "[REVIEW] Cannot serialize outbox event for caseId=" + reviewCase.getId()
                    + "; rolling back transaction to preserve atomicity.", ex);
        }

        OutboxEventEntity outboxEvent = new OutboxEventEntity(
                "REVIEW_DECISION",
                reviewCase.getTransactionId().toString(),
                "REVIEW_DECISION_COMPLETED",
                jsonPayload,
                MDC.get("correlationId")
        );
        outboxRepository.save(outboxEvent);
    }

    private UUID parseAnalystId(String analystId) {
        try {
            return UUID.fromString(analystId);
        } catch (IllegalArgumentException ex) {
            // Analyst IDs may be strings (e.g., "analyst-01"); generate deterministic UUID
            return UUID.nameUUIDFromBytes(analystId.getBytes());
        }
    }

    private boolean isDecisionFinal(String status) {
        return "RESOLVED".equals(status) || "ESCALATED".equals(status) || "DECISION_PENDING".equals(status);
    }
}
