package com.vigilia.risk.service;

import com.vigilia.risk.dto.RiskEvaluationRequest;
import com.vigilia.risk.dto.TransactionType;
import com.vigilia.risk.entity.CustomerActivityEntity;
import com.vigilia.risk.repository.CustomerActivityRepository;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.when;

@ExtendWith(MockitoExtension.class)
class TransferFeatureCalculatorTest {
    @Mock private CustomerActivityRepository activityRepository;
    private TransferFeatureCalculator calculator;

    @BeforeEach
    void setUp() {
        calculator = new TransferFeatureCalculator(activityRepository);
        when(activityRepository.countTransferSentInWindow(any(), any(), any())).thenReturn(0L);
        when(activityRepository.countInboundToRecipientInWindow(any(), any(), any())).thenReturn(0L);
        when(activityRepository.countDistinctSendersToRecipientInWindow(any(), any(), any())).thenReturn(0L);
    }

    private RiskEvaluationRequest request(String amount, double balance, String recipient) {
        RiskEvaluationRequest request = new RiskEvaluationRequest();
        request.setTransactionId(UUID.randomUUID());
        request.setCustomerId(UUID.randomUUID());
        request.setTransactionType(TransactionType.TRANSFER);
        request.setAmount(new BigDecimal(amount));
        request.setTimestamp(Instant.parse("2026-12-01T12:00:00Z"));
        request.setRecipientId(recipient);
        request.setSenderBalance(balance);
        return request;
    }

    @Test
    void emptyHistoryNewRecipientZeroBalanceAndAmountPrecisionMatchContract() {
        when(activityRepository.findTransferHistoryBefore(any(), any())).thenReturn(List.of());

        Map<String, Object> features = calculator.compute(request("12.34", 0.0, "recipient-new"));

        assertThat(features).hasSize(22);
        assertThat(features.get("amount")).isEqualTo(12.34);
        assertThat(features.get("is_new_recipient")).isEqualTo(1);
        assertThat(features.get("pair_transfer_count")).isEqualTo(0);
        assertThat(features.get("amount_to_balance_ratio")).isEqualTo(12.34);
        // Matches Training's zero-balance definition: drain is zero when no positive balance exists.
        assertThat(features.get("balance_drain_pct")).isEqualTo(0.0);
        assertThat(features.get("cold_start_drain_interaction")).isEqualTo(0.0);
    }

    @Test
    void knownRecipientAndPartialOrTotalDrainAreCalculated() {
        String recipient = "recipient-known";
        RiskEvaluationRequest partialRequest = request("25.00", 100.0, recipient);
        CustomerActivityEntity past = new CustomerActivityEntity();
        past.setCustomerId(partialRequest.getCustomerId());
        past.setTransactionId(UUID.randomUUID());
        past.setTransactionType("TRANSFER");
        past.setAmount(new BigDecimal("25.00"));
        past.setCounterpartyId(recipient);
        past.setOccurredAt(Instant.parse("2026-11-30T12:00:00Z"));
        when(activityRepository.findTransferHistoryBefore(any(), any())).thenReturn(List.of(past));

        Map<String, Object> partial = calculator.compute(partialRequest);
        Map<String, Object> total = calculator.compute(request("100.00", 100.0, recipient));

        assertThat(partial.get("is_new_recipient")).isEqualTo(0);
        assertThat(partial.get("pair_transfer_count")).isEqualTo(1);
        assertThat(partial.get("balance_drain_pct")).isEqualTo(0.25);
        assertThat(total.get("balance_drain_pct")).isEqualTo(1.0);
    }
}
