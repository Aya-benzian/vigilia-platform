package com.vigilia.risk.service;

import com.vigilia.risk.entity.ReviewCaseEntity;
import com.vigilia.risk.entity.ReviewCustomerInteractionEntity;
import com.vigilia.risk.entity.RiskEvaluationEntity;
import com.vigilia.risk.repository.ReviewCaseRepository;
import com.vigilia.risk.repository.ReviewCustomerInteractionRepository;
import com.vigilia.risk.repository.RiskEvaluationRepository;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpMethod;
import org.springframework.test.web.client.MockRestServiceServer;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.web.client.RestClient;

import java.util.List;
import java.util.Optional;
import java.util.UUID;
import java.time.Instant;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.method;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.header;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.requestTo;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withAccepted;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withServiceUnavailable;

class ReviewCustomerInteractionServiceTest {

    @Test
    void requestConfirmation_createsInAppRequestWithoutEmailDelivery() {
        UUID caseId = UUID.randomUUID();
        UUID transactionId = UUID.randomUUID();
        UUID customerId = UUID.randomUUID();
        UUID analystId = UUID.randomUUID();
        ReviewCustomerInteractionRepository interactions = mock(ReviewCustomerInteractionRepository.class);
        ReviewCaseRepository cases = mock(ReviewCaseRepository.class);
        RiskEvaluationRepository evaluations = mock(RiskEvaluationRepository.class);
        ReviewCaseEntity reviewCase = new ReviewCaseEntity();
        RiskEvaluationEntity evaluation = new RiskEvaluationEntity();
        reviewCase.setId(caseId);
        reviewCase.setTransactionId(transactionId);
        reviewCase.setRiskEvaluation(evaluation);
        evaluation.setCustomerId(customerId);
        when(cases.findByIdForUpdate(caseId)).thenReturn(Optional.of(reviewCase));
        when(interactions.existsByCaseIdAndInteractionTypeAndStatus(any(), any(), any()))
                .thenReturn(false);
        when(interactions.save(any())).thenAnswer(invocation -> {
            ReviewCustomerInteractionEntity saved = invocation.getArgument(0);
            if (saved.getId() == null) ReflectionTestUtils.setField(saved, "id", UUID.randomUUID());
            return saved;
        });

        RestClient.Builder builder = RestClient.builder();
        MockRestServiceServer server = MockRestServiceServer.bindTo(builder).build();
        server.expect(requestTo("http://notification.test/api/v1/notifications"))
                .andExpect(method(HttpMethod.POST))
                .andRespond(withAccepted());

        ReviewCustomerInteractionService service = new ReviewCustomerInteractionService(
                interactions, cases, evaluations, builder, "http://notification.test");

        ReviewCustomerInteractionEntity result = service.requestConfirmation(caseId, analystId, "Confirm this transfer please");

        assertThat(result.getStatus()).isEqualTo("AWAITING_CUSTOMER");
        assertThat(result.getVerificationMethod()).isEqualTo("IN_APP_AUTH");
        assertThat(result.getOtpHash()).isNull();
        assertThat(reviewCase.getStatus()).isEqualTo("WAITING_FOR_CUSTOMER");
        assertThat(reviewCase.getSlaPausedAt()).isNotNull();
        verify(interactions).save(result);
        server.verify();
    }

    @Test
    void requestConfirmation_rejectsDuplicatePendingInAppRequest() {
        UUID caseId = UUID.randomUUID();
        ReviewCustomerInteractionRepository interactions = mock(ReviewCustomerInteractionRepository.class);
        ReviewCaseRepository cases = mock(ReviewCaseRepository.class);
        RiskEvaluationRepository evaluations = mock(RiskEvaluationRepository.class);
        ReviewCaseEntity reviewCase = new ReviewCaseEntity();
        reviewCase.setId(caseId);
        when(cases.findByIdForUpdate(caseId)).thenReturn(Optional.of(reviewCase));
        when(interactions.existsByCaseIdAndInteractionTypeAndStatus(caseId, "CONFIRMATION", "AWAITING_CUSTOMER"))
                .thenReturn(true);

        ReviewCustomerInteractionService service = new ReviewCustomerInteractionService(
                interactions, cases, evaluations, RestClient.builder(), "http://notification.test");

        org.assertj.core.api.Assertions.assertThatThrownBy(() ->
                service.requestConfirmation(caseId, UUID.randomUUID(), "Please confirm this transfer"))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("already pending");
        org.mockito.Mockito.verify(interactions, org.mockito.Mockito.never()).save(any());
    }

    @Test
    void requestConfirmation_failsWhenCustomerNotificationCannotBeCreated() {
        UUID caseId = UUID.randomUUID();
        ReviewCaseEntity reviewCase = new ReviewCaseEntity();
        reviewCase.setId(caseId);
        reviewCase.setTransactionId(UUID.randomUUID());
        RiskEvaluationEntity evaluation = new RiskEvaluationEntity();
        evaluation.setCustomerId(UUID.randomUUID());
        reviewCase.setRiskEvaluation(evaluation);
        ReviewCaseRepository cases = mock(ReviewCaseRepository.class);
        ReviewCustomerInteractionRepository interactions = mock(ReviewCustomerInteractionRepository.class);
        when(cases.findByIdForUpdate(caseId)).thenReturn(Optional.of(reviewCase));
        when(interactions.existsByCaseIdAndInteractionTypeAndStatus(caseId, "CONFIRMATION", "AWAITING_CUSTOMER"))
                .thenReturn(false);
        when(interactions.save(any())).thenAnswer(invocation -> {
            ReviewCustomerInteractionEntity saved = invocation.getArgument(0);
            if (saved.getId() == null) ReflectionTestUtils.setField(saved, "id", UUID.randomUUID());
            return saved;
        });

        RestClient.Builder builder = RestClient.builder();
        MockRestServiceServer server = MockRestServiceServer.bindTo(builder).build();
        server.expect(requestTo("http://notification.test/api/v1/notifications"))
                .andExpect(method(HttpMethod.POST))
                .andRespond(withServiceUnavailable());
        ReviewCustomerInteractionService service = new ReviewCustomerInteractionService(
                interactions, cases, mock(RiskEvaluationRepository.class), builder, "http://notification.test");

        org.assertj.core.api.Assertions.assertThatThrownBy(() ->
                service.requestConfirmation(caseId, UUID.randomUUID(), "Please confirm this transfer"))
                .isInstanceOf(org.springframework.web.client.HttpServerErrorException.class);
        server.verify();
    }

    @Test
    void respond_acceptsAuthenticatedInAppReplyWhenNoEmailCodeWasDelivered() {
        UUID interactionId = UUID.randomUUID();
        UUID customerId = UUID.randomUUID();
        UUID caseId = UUID.randomUUID();
        UUID analystId = UUID.randomUUID();
        ReviewCustomerInteractionRepository interactions = mock(ReviewCustomerInteractionRepository.class);
        ReviewCaseRepository cases = mock(ReviewCaseRepository.class);
        RiskEvaluationRepository evaluations = mock(RiskEvaluationRepository.class);
        ReviewCaseEntity reviewCase = new ReviewCaseEntity();
        reviewCase.setId(caseId);
        reviewCase.setStatus("WAITING_FOR_CUSTOMER");
        Instant originalSlaDueAt = Instant.now().plusSeconds(600);
        Instant slaPausedAt = Instant.now().minusSeconds(300);
        reviewCase.setSlaDueAt(originalSlaDueAt);
        reviewCase.setSlaPausedAt(slaPausedAt);
        ReviewCustomerInteractionEntity interaction = new ReviewCustomerInteractionEntity();
        interaction.setTransactionId(UUID.randomUUID());
        interaction.setCustomerId(customerId);
        interaction.setCaseId(caseId);
        interaction.setAnalystId(analystId);
        interaction.setInteractionType("CONFIRMATION");
        interaction.setVerificationMethod("IN_APP_AUTH");
        interaction.setStatus("AWAITING_CUSTOMER");
        interaction.setExpiresAt(null);
        when(interactions.findByIdForUpdate(interactionId)).thenReturn(Optional.of(interaction));
        when(interactions.save(any())).thenAnswer(invocation -> invocation.getArgument(0));
        when(cases.findByIdForUpdate(caseId)).thenReturn(Optional.of(reviewCase));

        RestClient.Builder builder = RestClient.builder();
        MockRestServiceServer server = MockRestServiceServer.bindTo(builder).build();
        server.expect(requestTo("http://notification.test/api/v1/notifications"))
                .andExpect(method(HttpMethod.POST))
                .andRespond(withAccepted());

        ReviewCustomerInteractionService service = new ReviewCustomerInteractionService(
                interactions, cases, evaluations, builder, "http://notification.test");

        ReviewCustomerInteractionEntity result = service.respond(interactionId, customerId, "CONFIRMED", "");

        assertThat(result.getStatus()).isEqualTo("ANSWERED");
        assertThat(result.getCustomerResponse()).isEqualTo("CONFIRMED");
        assertThat(result.getRespondedAt()).isNotNull();
        assertThat(reviewCase.getStatus()).isEqualTo("CLAIMED");
        assertThat(reviewCase.getAssignedAnalystId()).isEqualTo(analystId);
        assertThat(reviewCase.getClaimedAt()).isNotNull();
        assertThat(reviewCase.getSlaPausedAt()).isNull();
        assertThat(reviewCase.getSlaDueAt()).isEqualTo(originalSlaDueAt.plus(
                java.time.Duration.between(slaPausedAt, result.getRespondedAt())));
        server.verify();
    }

    @Test
    void reopenReportCallsTransactionServiceAndReassignsReviewCase() {
        UUID reportId = UUID.randomUUID();
        UUID transactionId = UUID.randomUUID();
        UUID analystId = UUID.randomUUID();
        ReviewCustomerInteractionRepository interactions = mock(ReviewCustomerInteractionRepository.class);
        ReviewCaseRepository cases = mock(ReviewCaseRepository.class);
        RiskEvaluationRepository evaluations = mock(RiskEvaluationRepository.class);
        ReviewCustomerInteractionEntity report = new ReviewCustomerInteractionEntity();
        ReflectionTestUtils.setField(report, "id", reportId);
        report.setTransactionId(transactionId);
        report.setInteractionType("CUSTOMER_REPORT");
        report.setStatus("OPEN");
        when(interactions.findByIdForUpdate(reportId)).thenReturn(Optional.of(report));

        RestClient.Builder builder = RestClient.builder();
        MockRestServiceServer server = MockRestServiceServer.bindTo(builder).build();
        server.expect(requestTo("http://transaction.test/internal/transactions/" + transactionId + "/reopen-review"))
                .andExpect(method(HttpMethod.POST))
                .andExpect(header("X-Internal-Service-Token", "internal-token"))
                .andRespond(withAccepted());

        RiskEvaluationEntity evaluation = new RiskEvaluationEntity();
        when(evaluations.findByTransactionId(transactionId)).thenReturn(Optional.of(evaluation));
        when(cases.findByTransactionIdForUpdate(transactionId)).thenReturn(Optional.empty());
        when(cases.save(any())).thenAnswer(invocation -> invocation.getArgument(0));
        var service = new ReviewCustomerInteractionService(interactions, cases, evaluations, builder,
                "http://notification.test", "http://transaction.test", "internal-token", 6);

        ReviewCaseEntity reopened = service.reopenRejectedReport(reportId, analystId);

        assertThat(reopened.getStatus()).isEqualTo("CLAIMED");
        assertThat(reopened.getPriority()).isEqualTo("HIGH");
        assertThat(reopened.getAssignedAnalystId()).isEqualTo(analystId);
        assertThat(evaluation.getDecision()).isEqualTo("PENDING_REVIEW");
        assertThat(evaluation.getDecisionReason()).isEqualTo("CUSTOMER_REPORT_REVIEW");
        server.verify();
    }

    @Test
    void queryAndReportLifecycle_coversCreationListingResolutionAndValidation() {
        UUID customerId = UUID.randomUUID();
        UUID analystId = UUID.randomUUID();
        UUID txId = UUID.randomUUID();
        UUID caseId = UUID.randomUUID();
        UUID reportId = UUID.randomUUID();

        ReviewCustomerInteractionRepository interactions = mock(ReviewCustomerInteractionRepository.class);
        ReviewCaseRepository cases = mock(ReviewCaseRepository.class);
        RiskEvaluationRepository evaluations = mock(RiskEvaluationRepository.class);

        RiskEvaluationEntity eval = new RiskEvaluationEntity();
        eval.setCustomerId(customerId);
        when(evaluations.findByTransactionId(txId)).thenReturn(Optional.of(eval));
        when(interactions.save(any())).thenAnswer(inv -> {
            ReviewCustomerInteractionEntity e = inv.getArgument(0);
            if (ReflectionTestUtils.getField(e, "id") == null) ReflectionTestUtils.setField(e, "id", reportId);
            return e;
        });

        RestClient.Builder builder = RestClient.builder();
        MockRestServiceServer server = MockRestServiceServer.bindTo(builder).build();
        server.expect(requestTo("http://notification.test/api/v1/notifications"))
                .andExpect(method(HttpMethod.POST))
                .andRespond(withServiceUnavailable());

        ReviewCustomerInteractionService service = new ReviewCustomerInteractionService(
                interactions, cases, evaluations, builder, "http://notification.test");

        ReviewCustomerInteractionEntity created = service.createReport(customerId, txId, "  Unauthorized transfer  ");
        assertThat(created.getInteractionType()).isEqualTo("CUSTOMER_REPORT");
        assertThat(created.getStatus()).isEqualTo("OPEN");
        assertThat(created.getCustomerMessage()).isEqualTo("Unauthorized transfer");

        assertThatThrownBy(() -> service.createReport(UUID.randomUUID(), txId, "Not mine"))
                .isInstanceOf(SecurityException.class);
        when(evaluations.findByTransactionId(any())).thenReturn(Optional.empty());
        assertThatThrownBy(() -> service.createReport(customerId, UUID.randomUUID(), "Missing tx"))
                .isInstanceOf(com.vigilia.risk.exception.ResourceNotFoundException.class);

        when(interactions.findByCustomerIdOrderByCreatedAtDesc(customerId)).thenReturn(List.of(created));
        assertThat(service.customerItems(customerId)).hasSize(1);

        when(cases.existsById(caseId)).thenReturn(true);
        when(interactions.findByCaseIdOrderByCreatedAtDesc(caseId)).thenReturn(List.of(created));
        assertThat(service.caseItems(caseId)).hasSize(1);
        when(cases.existsById(caseId)).thenReturn(false);
        assertThatThrownBy(() -> service.caseItems(caseId))
                .isInstanceOf(com.vigilia.risk.exception.ResourceNotFoundException.class);

        when(interactions.findByInteractionTypeAndStatusOrderByCreatedAtDesc("CUSTOMER_REPORT", "OPEN"))
                .thenReturn(List.of(created));
        assertThat(service.analystItems()).hasSize(1);

        when(interactions.findById(reportId)).thenReturn(Optional.of(created));
        ReviewCustomerInteractionEntity resolved = service.resolveReport(reportId, analystId, "  Refund processed  ");
        assertThat(resolved.getStatus()).isEqualTo("RESOLVED");
        assertThat(resolved.getResolutionMessage()).isEqualTo("Refund processed");
        server.verify();

        assertThatThrownBy(() -> service.resolveReport(reportId, analystId, "Again"))
                .isInstanceOf(IllegalStateException.class);
    }

    @Test
    void respondAndRequestConfirmation_validateOwnershipStateAndFallbackOpenCase() {
        UUID interactionId = UUID.randomUUID();
        UUID customerId = UUID.randomUUID();
        UUID caseId = UUID.randomUUID();

        ReviewCustomerInteractionRepository interactions = mock(ReviewCustomerInteractionRepository.class);
        ReviewCaseRepository cases = mock(ReviewCaseRepository.class);
        RiskEvaluationRepository evaluations = mock(RiskEvaluationRepository.class);
        ReviewCustomerInteractionService service = new ReviewCustomerInteractionService(
                interactions, cases, evaluations, RestClient.builder(), "http://notification.test");

        ReviewCustomerInteractionEntity interaction = new ReviewCustomerInteractionEntity();
        interaction.setCustomerId(customerId);
        interaction.setCaseId(caseId);
        interaction.setStatus("AWAITING_CUSTOMER");
        interaction.setVerificationMethod("IN_APP_AUTH");

        ReviewCaseEntity reviewCase = new ReviewCaseEntity();
        reviewCase.setId(caseId);
        reviewCase.setStatus("WAITING_FOR_CUSTOMER");

        when(interactions.findByIdForUpdate(interactionId)).thenReturn(Optional.of(interaction));
        when(cases.findByIdForUpdate(caseId)).thenReturn(Optional.of(reviewCase));
        when(interactions.save(any())).thenAnswer(inv -> inv.getArgument(0));

        assertThatThrownBy(() -> service.respond(interactionId, UUID.randomUUID(), "CONFIRMED", ""))
                .isInstanceOf(SecurityException.class);
        assertThatThrownBy(() -> service.respond(interactionId, customerId, "MAYBE", ""))
                .isInstanceOf(IllegalArgumentException.class);

        ReviewCustomerInteractionEntity answered = service.respond(interactionId, customerId, "DISPUTED", "No");
        assertThat(answered.getStatus()).isEqualTo("ANSWERED");
        assertThat(reviewCase.getStatus()).isEqualTo("OPEN");

        assertThatThrownBy(() -> service.respond(interactionId, customerId, "CONFIRMED", ""))
                .isInstanceOf(IllegalStateException.class);

        interaction.setStatus("AWAITING_CUSTOMER");
        interaction.setVerificationMethod("EMAIL_OTP");
        assertThatThrownBy(() -> service.respond(interactionId, customerId, "CONFIRMED", ""))
                .isInstanceOf(IllegalStateException.class);

        ReviewCaseEntity decided = new ReviewCaseEntity();
        decided.setId(caseId);
        decided.setStatus("RESOLVED");
        when(cases.findByIdForUpdate(caseId)).thenReturn(Optional.of(decided));
        assertThatThrownBy(() -> service.requestConfirmation(caseId, UUID.randomUUID(), "Confirm"))
                .isInstanceOf(IllegalStateException.class);

        ReviewCaseEntity noCustomer = new ReviewCaseEntity();
        noCustomer.setId(caseId);
        noCustomer.setStatus("OPEN");
        noCustomer.setRiskEvaluation(new RiskEvaluationEntity());
        when(cases.findByIdForUpdate(caseId)).thenReturn(Optional.of(noCustomer));
        assertThatThrownBy(() -> service.requestConfirmation(caseId, UUID.randomUUID(), "Confirm"))
                .isInstanceOf(IllegalStateException.class);
    }
}
