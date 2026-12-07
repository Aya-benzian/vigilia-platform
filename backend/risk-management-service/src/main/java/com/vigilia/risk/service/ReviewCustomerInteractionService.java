package com.vigilia.risk.service;

import com.vigilia.risk.entity.ReviewCaseEntity;
import com.vigilia.risk.entity.ReviewCustomerInteractionEntity;
import com.vigilia.risk.exception.ResourceNotFoundException;
import com.vigilia.risk.repository.ReviewCaseRepository;
import com.vigilia.risk.repository.ReviewCustomerInteractionRepository;
import com.vigilia.risk.repository.RiskEvaluationRepository;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.web.client.RestClient;
import java.time.Instant;
import java.util.List;
import java.util.UUID;

@Service
public class ReviewCustomerInteractionService {
    private final ReviewCustomerInteractionRepository interactions;
    private final ReviewCaseRepository cases;
    private final RiskEvaluationRepository evaluations;
    private final RestClient notifications;
    public ReviewCustomerInteractionService(ReviewCustomerInteractionRepository interactions, ReviewCaseRepository cases, RiskEvaluationRepository evaluations,
                                            RestClient.Builder builder, @Value("${notification.service.url:http://localhost:8085}") String notificationUrl) {
        this.interactions = interactions; this.cases = cases; this.evaluations = evaluations;
        this.notifications = builder.clone().baseUrl(notificationUrl).build();
    }

    @Transactional
    public ReviewCustomerInteractionEntity requestConfirmation(UUID caseId, UUID analystId, String message) {
        ReviewCaseEntity rc = cases.findByIdForUpdate(caseId).orElseThrow(() -> new ResourceNotFoundException("Review case not found: " + caseId));
        if (List.of("RESOLVED", "DECISION_PENDING", "ESCALATED").contains(rc.getStatus())) throw new IllegalStateException("Case is already decided");
        // In-app confirmation requests do not expire. Checking expiresAt > now
        // would never match their NULL expiresAt and would allow duplicates.
        if (interactions.existsByCaseIdAndInteractionTypeAndStatus(caseId, "CONFIRMATION", "AWAITING_CUSTOMER")) throw new IllegalStateException("A customer confirmation request is already pending");
        UUID customerId = rc.getRiskEvaluation().getCustomerId();
        if (customerId == null) throw new IllegalStateException("Customer identity is unavailable for this case");
        ReviewCustomerInteractionEntity i = new ReviewCustomerInteractionEntity();
        i.setCaseId(caseId); i.setTransactionId(rc.getTransactionId()); i.setCustomerId(customerId); i.setAnalystId(analystId);
        i.setInteractionType("CONFIRMATION"); i.setStatus("AWAITING_CUSTOMER"); i.setAnalystMessage(message.trim());
        i.setVerificationMethod("IN_APP_AUTH");
        i.setExpiresAt(null);
        rc.setStatus("WAITING_FOR_CUSTOMER"); cases.save(rc);
        ReviewCustomerInteractionEntity saved = interactions.save(i);
        notifications.post().uri("/api/v1/notifications").body(java.util.Map.of(
                "eventId", UUID.randomUUID(), "eventType", "REVIEW_CUSTOMER_CONFIRMATION_REQUESTED", "customerId", customerId,
                "transactionId", rc.getTransactionId(), "channel", "IN_APP", "title", "Confirm a transfer",
                "message", message.trim(), "metadata", java.util.Map.of("interactionId", saved.getId().toString(), "actionUrl", "/customer/review-center.html")))
                .retrieve().toBodilessEntity();
        return saved;
    }

    @Transactional(readOnly = true)
    public List<ReviewCustomerInteractionEntity> customerItems(UUID customerId) { return interactions.findByCustomerIdOrderByCreatedAtDesc(customerId); }

    @Transactional(readOnly = true)
    public List<ReviewCustomerInteractionEntity> caseItems(UUID caseId) {
        if (!cases.existsById(caseId)) throw new ResourceNotFoundException("Review case not found: " + caseId);
        return interactions.findByCaseIdOrderByCreatedAtDesc(caseId);
    }

    @Transactional
    public ReviewCustomerInteractionEntity respond(UUID id, UUID customerId, String answer, String message) {
        ReviewCustomerInteractionEntity i = interactions.findByIdForUpdate(id).orElseThrow(() -> new ResourceNotFoundException("Request not found"));
        if (!i.getCustomerId().equals(customerId)) throw new SecurityException("Request does not belong to this customer");
        if (!"AWAITING_CUSTOMER".equals(i.getStatus())) throw new IllegalStateException("This request is no longer awaiting a response");
        if (!"IN_APP_AUTH".equals(i.getVerificationMethod())) {
            throw new IllegalStateException("This request has no supported verification method");
        }
        if (!"CONFIRMED".equals(answer) && !"DISPUTED".equals(answer)) throw new IllegalArgumentException("Response must be CONFIRMED or DISPUTED");
        i.setCustomerResponse(answer); i.setCustomerMessage(message == null ? "" : message.trim()); i.setRespondedAt(Instant.now()); i.setStatus("ANSWERED");
        if (i.getCaseId() != null) cases.findByIdForUpdate(i.getCaseId()).ifPresent(rc -> {
            if ("WAITING_FOR_CUSTOMER".equals(rc.getStatus())) {
                UUID assignedAnalystId = rc.getAssignedAnalystId() != null ? rc.getAssignedAnalystId() : i.getAnalystId();
                if (assignedAnalystId == null) {
                    rc.setStatus("OPEN");
                } else {
                    rc.setAssignedAnalystId(assignedAnalystId);
                    rc.setClaimedAt(Instant.now());
                    rc.setStatus("CLAIMED");
                }
                cases.save(rc);
            }
        });
        ReviewCustomerInteractionEntity saved = interactions.save(i);
        if (i.getAnalystId() != null) {
            notifications.post().uri("/api/v1/notifications").body(java.util.Map.of(
                    "eventId", UUID.randomUUID(), "eventType", "REVIEW_CUSTOMER_RESPONDED", "customerId", i.getAnalystId(),
                    "transactionId", i.getTransactionId(), "channel", "IN_APP", "title", "Customer responded to a transfer check",
                    "message", "A customer response is ready for your review.", "metadata", java.util.Map.of(
                            "caseId", String.valueOf(i.getCaseId()), "actionUrl", "/analyst/case-investigation.html?caseId=" + i.getCaseId())))
                    .retrieve().toBodilessEntity();
        }
        return saved;
    }

    @Transactional
    public ReviewCustomerInteractionEntity createReport(UUID customerId, UUID transactionId, String message) {
        var evaluation = evaluations.findByTransactionId(transactionId).orElseThrow(() -> new ResourceNotFoundException("Transaction not found"));
        if (!customerId.equals(evaluation.getCustomerId())) throw new SecurityException("Transaction does not belong to this customer");
        ReviewCustomerInteractionEntity i = new ReviewCustomerInteractionEntity(); i.setTransactionId(transactionId); i.setCustomerId(customerId);
        i.setInteractionType("CUSTOMER_REPORT"); i.setStatus("OPEN"); i.setCustomerMessage(message.trim());
        return interactions.save(i);
    }

    @Transactional(readOnly = true)
    public List<ReviewCustomerInteractionEntity> analystItems() { return interactions.findByInteractionTypeAndStatusOrderByCreatedAtDesc("CUSTOMER_REPORT", "OPEN"); }

    @Transactional
    public ReviewCustomerInteractionEntity resolveReport(UUID id, UUID analystId, String response) {
        ReviewCustomerInteractionEntity i = interactions.findById(id).orElseThrow(() -> new ResourceNotFoundException("Report not found"));
        if (!"CUSTOMER_REPORT".equals(i.getInteractionType()) || !"OPEN".equals(i.getStatus())) throw new IllegalStateException("Report is already resolved");
        i.setAnalystId(analystId); i.setResolutionMessage(response.trim()); i.setStatus("RESOLVED"); i.setResolvedAt(Instant.now());
        ReviewCustomerInteractionEntity saved = interactions.save(i);
        try {
            notifications.post().uri("/api/v1/notifications").body(java.util.Map.of(
                    "eventId", UUID.randomUUID(), "eventType", "CUSTOMER_REPORT_RESOLVED", "customerId", i.getCustomerId(),
                    "transactionId", i.getTransactionId(), "channel", "IN_APP", "title", "Your transaction report was reviewed",
                    "message", response.trim(), "metadata", java.util.Map.of("interactionId", i.getId().toString(), "actionUrl", "/customer/review-center.html")))
                    .retrieve().toBodilessEntity();
        } catch (Exception ex) { org.slf4j.LoggerFactory.getLogger(getClass()).warn("Could not create customer report resolution notification: {}", ex.getMessage()); }
        return saved;
    }

}
