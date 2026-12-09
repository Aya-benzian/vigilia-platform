package com.vigilia.risk.service;

import com.vigilia.risk.entity.ReviewCaseEntity;
import com.vigilia.risk.repository.ReviewCaseRepository;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.client.RestClient;

import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;

/** Sends a single email-capable notification to each assigned analyst after a case SLA expires. */
@Service
public class ReviewSlaAlertService {

    private static final Logger log = LoggerFactory.getLogger(ReviewSlaAlertService.class);
    private static final String EVENT_TYPE = "REVIEW_SLA_EXPIRED";

    private final ReviewCaseRepository cases;
    private final RestClient notifications;

    public ReviewSlaAlertService(
            ReviewCaseRepository cases,
            RestClient.Builder builder,
            @Value("${notification.service.url:http://localhost:8085}") String notificationUrl) {
        this.cases = cases;
        this.notifications = builder.clone().baseUrl(notificationUrl).build();
    }

    @Scheduled(fixedDelayString = "${risk.review.sla-alert-delay-ms:60000}")
    @Transactional
    public void alertExpiredAssignedCases() {
        Instant now = Instant.now();
        List<ReviewCaseEntity> expiredCases = cases.findExpiredUnnotifiedAssignedCasesForUpdate(now);
        for (ReviewCaseEntity reviewCase : expiredCases) {
            UUID analystId = reviewCase.getAssignedAnalystId();
            UUID eventId = UUID.nameUUIDFromBytes((EVENT_TYPE + ":" + reviewCase.getId()).getBytes(StandardCharsets.UTF_8));
            try {
                notifications.post().uri("/api/v1/notifications").body(Map.of(
                        "eventId", eventId,
                        "eventType", EVENT_TYPE,
                        "timestamp", now,
                        "customerId", analystId,
                        "transactionId", reviewCase.getTransactionId(),
                        "channel", "IN_APP",
                        "title", "Review case SLA expired",
                        "message", "Your assigned review case " + reviewCase.getId() + " has passed its SLA deadline.",
                        "metadata", Map.of(
                                "severity", "WARNING",
                                "caseId", reviewCase.getId().toString(),
                                "actionUrl", "/analyst/case-investigation.html?caseId=" + reviewCase.getId())))
                        .retrieve().toBodilessEntity();
                reviewCase.setSlaExpiredNotifiedAt(now);
                cases.save(reviewCase);
            } catch (Exception ex) {
                log.warn("Could not notify analyst about expired review SLA [caseId={}, analystId={}]: {}",
                        reviewCase.getId(), analystId, ex.getMessage());
            }
        }
    }
}
