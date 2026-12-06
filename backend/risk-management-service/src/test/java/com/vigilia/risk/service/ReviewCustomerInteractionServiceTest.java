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

import java.util.Optional;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.method;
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
        server.verify();
    }
}
