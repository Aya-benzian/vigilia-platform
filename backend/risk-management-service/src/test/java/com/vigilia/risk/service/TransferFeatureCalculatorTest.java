package com.vigilia.risk.service;

import com.vigilia.risk.dto.RiskEvaluationRequest;
import com.vigilia.risk.dto.TransactionType;
import com.vigilia.risk.entity.CustomerActivityEntity;
import com.vigilia.risk.repository.CustomerActivityRepository;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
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
import static org.assertj.core.data.Offset.offset;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

@ExtendWith(MockitoExtension.class)
@DisplayName("TransferFeatureCalculator unit tests (transfer-v2 edge cases)")
class TransferFeatureCalculatorTest {

    @Mock
    private CustomerActivityRepository activityRepository;

    private TransferFeatureCalculator calculator;

    @BeforeEach
    void setUp() {
        calculator = new TransferFeatureCalculator(activityRepository);
    }

    private RiskEvaluationRequest baseTransfer(UUID senderId, BigDecimal amount, String recipientId, Double balance) {
        RiskEvaluationRequest req = new RiskEvaluationRequest();
        req.setTransactionId(UUID.randomUUID());
        req.setCustomerId(senderId);
        req.setTransactionType(TransactionType.TRANSFER);
        req.setAmount(amount);
        req.setCurrency("EUR");
        req.setTimestamp(Instant.parse("2026-06-15T14:30:00Z"));
        req.setRecipientId(recipientId);
        req.setSenderBalance(balance);
        return req;
    }

    private CustomerActivityEntity pastTransfer(UUID senderId, String recipientId, BigDecimal amount, Instant occurredAt) {
        CustomerActivityEntity e = new CustomerActivityEntity();
        e.setId(UUID.randomUUID());
        e.setCustomerId(senderId);
        e.setTransactionId(UUID.randomUUID());
        e.setTransactionType("TRANSFER");
        e.setAmount(amount);
        e.setCounterpartyId(recipientId);
        e.setFinalStatus("APPROVED");
        e.setOccurredAt(occurredAt);
        return e;
    }

    @Test
    @DisplayName("Solde nul / negatif / NaN / Infini: balance_drain_pct=0.0 et amount_to_balance_ratio=amount/1.0 sans NaN")
    void zeroNullNegativeAndNonFiniteBalance_produceSafeFiniteFeatures() {
        UUID senderId = UUID.randomUUID();
        when(activityRepository.findTransferHistoryBefore(eq(senderId), any())).thenReturn(List.of());

        for (Double balance : new Double[]{null, 0.0, -250.0, Double.NaN, Double.POSITIVE_INFINITY, Double.NEGATIVE_INFINITY}) {
            RiskEvaluationRequest req = baseTransfer(senderId, new BigDecimal("125.50"), "rec-1", balance);
            Map<String, Object> f = calculator.compute(req);

            assertThat(f).hasSize(22);
            assertThat((Double) f.get("amount_to_balance_ratio")).isCloseTo(125.50, offset(1e-6));
            assertThat((Double) f.get("balance_drain_pct")).isEqualTo(0.0);
            assertThat((Double) f.get("cold_start_drain_interaction")).isEqualTo(0.0);
        }
    }

    @Test
    @DisplayName("Drainage partiel et total: calcule balance_drain_pct exact et borne a 1.0 si depassement")
    void partialAndTotalDrain_computesExactAndBoundedRatio() {
        UUID senderId = UUID.randomUUID();
        when(activityRepository.findTransferHistoryBefore(eq(senderId), any())).thenReturn(List.of());

        // Partial 45% drain
        Map<String, Object> partial = calculator.compute(baseTransfer(senderId, new BigDecimal("450.00"), "rec-new", 1000.0));
        assertThat((Double) partial.get("amount_to_balance_ratio")).isCloseTo(0.45, offset(1e-6));
        assertThat((Double) partial.get("balance_drain_pct")).isCloseTo(0.45, offset(1e-6));
        assertThat((Double) partial.get("cold_start_drain_interaction")).isCloseTo(0.45, offset(1e-6));

        // Total 100% drain
        Map<String, Object> total = calculator.compute(baseTransfer(senderId, new BigDecimal("1000.00"), "rec-new", 1000.0));
        assertThat((Double) total.get("amount_to_balance_ratio")).isCloseTo(1.0, offset(1e-6));
        assertThat((Double) total.get("balance_drain_pct")).isCloseTo(1.0, offset(1e-6));
        assertThat((Double) total.get("cold_start_drain_interaction")).isCloseTo(1.0, offset(1e-6));

        // Over-balance transfer clamps drain pct to 1.0 (matches np.clip)
        Map<String, Object> over = calculator.compute(baseTransfer(senderId, new BigDecimal("1500.00"), "rec-new", 1000.0));
        assertThat((Double) over.get("amount_to_balance_ratio")).isCloseTo(1.5, offset(1e-6));
        assertThat((Double) over.get("balance_drain_pct")).isEqualTo(1.0);
    }

    @Test
    @DisplayName("Nouveau destinataire (null, vide, espaces, ou inconnu) vs historique vide")
    void newRecipientAndEmptyHistory_appliesColdStartDefaultsWithoutBlankDbQueries() {
        UUID senderId = UUID.randomUUID();
        when(activityRepository.findTransferHistoryBefore(eq(senderId), any())).thenReturn(List.of());

        for (String blankRecipient : new String[]{null, "", "   "}) {
            Map<String, Object> f = calculator.compute(baseTransfer(senderId, new BigDecimal("80.00"), blankRecipient, 500.0));
            assertThat(f.get("is_new_recipient")).isEqualTo(1);
            assertThat(f.get("pair_transfer_count")).isEqualTo(0);
            assertThat(f.get("recipient_share")).isEqualTo(0.0);
            assertThat(f.get("days_since_last_pair_transfer")).isEqualTo(30.0);
            assertThat(f.get("distinct_recipients_30d")).isEqualTo(0);
            assertThat(f.get("history_length")).isEqualTo(0);
            assertThat(f.get("sender_avg_amount")).isEqualTo(0.0);
            assertThat(f.get("sender_std_amount")).isEqualTo(0.0);
            assertThat(f.get("sender_max_amount")).isEqualTo(0.0);
            assertThat((Double) f.get("amount_to_avg_ratio")).isCloseTo(80.0, offset(1e-6));
            assertThat(f.get("sender_amount_zscore")).isEqualTo(0.0);
        }

        verify(activityRepository, never()).countInboundToRecipientInWindow(any(), any(), any());
        verify(activityRepository, never()).countDistinctSendersToRecipientInWindow(any(), any(), any());
    }

    @Test
    @DisplayName("Destinataire connu (meme avec espaces autour): met a jour pair_transfer_count, share, recency et cold_start_drain_interaction=0")
    void knownRecipient_computesRelationshipFeaturesAndZeroInteraction() {
        UUID senderId = UUID.randomUUID();
        Instant txTime = Instant.parse("2026-06-15T14:30:00Z");

        CustomerActivityEntity t1 = pastTransfer(senderId, "rec-known", new BigDecimal("100.00"), txTime.minusSeconds(10 * 86400L));
        CustomerActivityEntity t2 = pastTransfer(senderId, "rec-other", new BigDecimal("200.00"), txTime.minusSeconds(5 * 86400L));
        CustomerActivityEntity t3 = pastTransfer(senderId, "rec-known", new BigDecimal("300.00"), txTime.minusSeconds(2 * 86400L));

        when(activityRepository.findTransferHistoryBefore(eq(senderId), eq(txTime)))
                .thenReturn(List.of(t1, t2, t3));
        when(activityRepository.countInboundToRecipientInWindow(eq("rec-known"), any(), eq(txTime)))
                .thenReturn(3L);
        when(activityRepository.countDistinctSendersToRecipientInWindow(eq("rec-known"), any(), eq(txTime)))
                .thenReturn(2L);

        Map<String, Object> f = calculator.compute(baseTransfer(senderId, new BigDecimal("500.00"), "  rec-known  ", 500.0));

        assertThat(f.get("is_new_recipient")).isEqualTo(0);
        assertThat(f.get("pair_transfer_count")).isEqualTo(2);
        assertThat((Double) f.get("recipient_share")).isCloseTo(2.0 / 3.0, offset(1e-6));
        assertThat((Double) f.get("days_since_last_pair_transfer")).isCloseTo(2.0, offset(1e-6));
        assertThat(f.get("distinct_recipients_30d")).isEqualTo(2);
        assertThat(f.get("recipient_inbound_count_24h")).isEqualTo(3);
        assertThat(f.get("recipient_unique_senders_24h")).isEqualTo(2);
        assertThat(f.get("history_length")).isEqualTo(3);
        // Even at 100% balance drain, known recipient zeroes out cold_start_drain_interaction
        assertThat((Double) f.get("balance_drain_pct")).isEqualTo(1.0);
        assertThat((Double) f.get("cold_start_drain_interaction")).isEqualTo(0.0);
    }

    @Test
    @DisplayName("Arrondis des montants: conserve la precision decimale (centimes) sans NaN ni perte sur les ratios")
    void decimalAmountPrecisionAndNegativeGuard_preserveFiniteValues() {
        UUID senderId = UUID.randomUUID();
        when(activityRepository.findTransferHistoryBefore(eq(senderId), any())).thenReturn(List.of());

        Map<String, Object> decimal = calculator.compute(baseTransfer(senderId, new BigDecimal("199.995"), "rec-1", 250.00));
        assertThat((Double) decimal.get("amount")).isCloseTo(199.995, offset(1e-9));
        assertThat((Double) decimal.get("log_amount")).isCloseTo(Math.log1p(199.995), offset(1e-9));
        assertThat((Double) decimal.get("balance_drain_pct")).isCloseTo(199.995 / 250.00, offset(1e-9));

        Map<String, Object> negativeSafe = calculator.compute(baseTransfer(senderId, new BigDecimal("-10.00"), "rec-1", 100.0));
        assertThat((Double) negativeSafe.get("amount")).isEqualTo(0.0);
        assertThat((Double) negativeSafe.get("log_amount")).isEqualTo(0.0);
    }
}
