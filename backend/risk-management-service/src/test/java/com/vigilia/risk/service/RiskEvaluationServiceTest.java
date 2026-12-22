package com.vigilia.risk.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.vigilia.risk.dto.RiskEvaluationRequest;
import com.vigilia.risk.dto.RiskEvaluationResponse;
import com.vigilia.risk.dto.RiskStatus;
import com.vigilia.risk.dto.TransactionType;
import com.vigilia.risk.entity.DecisionPolicyEntity;
import com.vigilia.risk.entity.RiskEvaluationEntity;
import com.vigilia.risk.repository.DecisionPolicyRepository;
import com.vigilia.risk.repository.OutboxEventRepository;
import com.vigilia.risk.repository.ReviewCaseRepository;
import com.vigilia.risk.repository.RiskEvaluationRepository;
import com.vigilia.risk.service.MlPredictionClient.MlPredictionResponse;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.Optional;
import java.util.UUID;

import com.fasterxml.jackson.core.JsonProcessingException;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.*;

@ExtendWith(MockitoExtension.class)
@DisplayName("RiskEvaluationService unit tests")
class RiskEvaluationServiceTest {

    @Mock
    private RiskEvaluationRepository evaluationRepository;
    @Mock
    private DecisionPolicyRepository policyRepository;
    @Mock
    private ReviewCaseRepository reviewCaseRepository;
    @Mock
    private OutboxEventRepository outboxRepository;
    @Mock
    private CustomerActivityService customerActivityService;
    @Mock
    private MlPredictionClient mlClient;

    private RiskEvaluationService service;

    @BeforeEach
    void setUp() {
        ObjectMapper objectMapper = new ObjectMapper();
        objectMapper.findAndRegisterModules();
        service = new RiskEvaluationService(
                evaluationRepository, policyRepository, reviewCaseRepository,
                outboxRepository, customerActivityService, mlClient, objectMapper);
    }

    // -------------------------------------------------------------------------
    // Helpers
    // -------------------------------------------------------------------------

    private RiskEvaluationRequest buildRequest(BigDecimal amount) {
        RiskEvaluationRequest req = new RiskEvaluationRequest();
        req.setTransactionId(UUID.randomUUID());
        req.setCustomerId(UUID.randomUUID());
        req.setTransactionType(TransactionType.PURCHASE);
        req.setAmount(amount);
        req.setCurrency("USD");
        req.setTimestamp(Instant.now());
        req.setCustomerAge(35);
        req.setCustomerGender("M");
        req.setCustomerLatitude(40.71);
        req.setCustomerLongitude(-74.01);
        req.setCityPopulation(8000000);
        req.setMerchantCategory("shopping_net");
        req.setMerchantLatitude(40.71);
        req.setMerchantLongitude(-74.00);
        return req;
    }

    private DecisionPolicyEntity buildPolicy() {
        DecisionPolicyEntity p = new DecisionPolicyEntity();
        p.setId(UUID.randomUUID());
        p.setTransactionType("PURCHASE");
        p.setRejectThreshold(new BigDecimal("0.70"));
        p.setApproveThreshold(new BigDecimal("0.30"));
        p.setUncertaintyThreshold(new BigDecimal("0.50"));
        p.setMaxAmountHardLimit(new BigDecimal("5000.00"));
        p.setVelocityHardCap1h(15);
        p.setIsActive(true);
        return p;
    }

    private MlPredictionResponse buildMlResponse(double probability, double uncertainty) {
        MlPredictionResponse ml = new MlPredictionResponse();
        ml.setModelName("purchase-fraud-model");
        ml.setModelVersion("1.0.0");
        ml.setFraudProbability(probability);
        ml.setUncertainty(uncertainty);
        ml.setLabel(probability >= 0.5 ? "FRAUD" : "LEGITIMATE");
        ml.setInferenceMs(150.0);
        return ml;
    }

    private RiskEvaluationEntity savedEntity(RiskEvaluationRequest req, String decision, String reason) {
        RiskEvaluationEntity e = new RiskEvaluationEntity();
        e.setId(UUID.randomUUID());
        e.setTransactionId(req.getTransactionId());
        e.setTransactionType("PURCHASE");
        e.setDecision(decision);
        e.setDecisionReason(reason);
        e.setMlStatus("SUCCESS");
        e.setCreatedAt(Instant.now());
        return e;
    }

    // -------------------------------------------------------------------------
    // Tests
    // -------------------------------------------------------------------------

    @Test
    @DisplayName("Idempotency: returns cached result when evaluation already exists")
    void evaluate_idempotent_returnsExistingResult() {
        RiskEvaluationRequest req = buildRequest(new BigDecimal("100.00"));
        RiskEvaluationEntity existing = savedEntity(req, "APPROVED", "POLICY_APPROVE");

        when(evaluationRepository.existsByTransactionId(req.getTransactionId())).thenReturn(true);
        when(evaluationRepository.findByTransactionId(req.getTransactionId()))
                .thenReturn(Optional.of(existing));

        RiskEvaluationResponse response = service.evaluate(req);

        assertThat(response.getDecision()).isEqualTo(RiskStatus.APPROVED);
        verify(mlClient, never()).predict(any());
        verify(outboxRepository, never()).save(any());
    }

    @Test
    @DisplayName("Hard limit: amount > 5000 → REJECTED / HARD_LIMIT")
    void evaluate_hardLimit_rejects() {
        RiskEvaluationRequest req = buildRequest(new BigDecimal("10000.00"));
        DecisionPolicyEntity policy = buildPolicy();

        when(evaluationRepository.existsByTransactionId(any())).thenReturn(false);
        when(policyRepository.findByTransactionTypeAndIsActiveTrue("PURCHASE"))
                .thenReturn(Optional.of(policy));
        when(evaluationRepository.save(any())).thenAnswer(inv -> {
            RiskEvaluationEntity e = inv.getArgument(0);
            e.setId(UUID.randomUUID());
            e.setCreatedAt(Instant.now());
            return e;
        });

        RiskEvaluationResponse response = service.evaluate(req);

        assertThat(response.getDecision()).isEqualTo(RiskStatus.REJECTED);
        assertThat(response.getDecisionReason()).isEqualTo("HARD_LIMIT");
        verify(mlClient, never()).predict(any());
        verify(reviewCaseRepository, never()).save(any());
    }

    @Test
    @DisplayName("Velocity cap: too many transactions in 1h → REJECTED / VELOCITY_EXCEEDED")
    void evaluate_velocityCap_rejects() {
        RiskEvaluationRequest req = buildRequest(new BigDecimal("50.00"));
        DecisionPolicyEntity policy = buildPolicy();

        when(evaluationRepository.existsByTransactionId(any())).thenReturn(false);
        when(policyRepository.findByTransactionTypeAndIsActiveTrue("PURCHASE"))
                .thenReturn(Optional.of(policy));
        when(customerActivityService.countTransactionsInLastHour(req.getCustomerId())).thenReturn(20L);
        when(evaluationRepository.save(any())).thenAnswer(inv -> {
            RiskEvaluationEntity e = inv.getArgument(0);
            e.setId(UUID.randomUUID());
            e.setCreatedAt(Instant.now());
            return e;
        });

        RiskEvaluationResponse response = service.evaluate(req);

        assertThat(response.getDecision()).isEqualTo(RiskStatus.REJECTED);
        assertThat(response.getDecisionReason()).isEqualTo("VELOCITY_EXCEEDED");
        verify(mlClient, never()).predict(any());
    }

    @Test
    @DisplayName("ML failure → PENDING_REVIEW / FALLBACK_ML_FAILURE (never APPROVED)")
    void evaluate_mlFailure_pendingReview() {
        RiskEvaluationRequest req = buildRequest(new BigDecimal("200.00"));
        DecisionPolicyEntity policy = buildPolicy();

        when(evaluationRepository.existsByTransactionId(any())).thenReturn(false);
        when(policyRepository.findByTransactionTypeAndIsActiveTrue("PURCHASE"))
                .thenReturn(Optional.of(policy));
        when(customerActivityService.countTransactionsInLastHour(any())).thenReturn(0L);
        when(mlClient.predict(any())).thenReturn(null);
        when(evaluationRepository.save(any())).thenAnswer(inv -> {
            RiskEvaluationEntity e = inv.getArgument(0);
            e.setId(UUID.randomUUID());
            e.setCreatedAt(Instant.now());
            return e;
        });
        when(reviewCaseRepository.save(any())).thenAnswer(inv -> inv.getArgument(0));

        RiskEvaluationResponse response = service.evaluate(req);

        assertThat(response.getDecision()).isEqualTo(RiskStatus.PENDING_REVIEW);
        assertThat(response.getDecisionReason()).isEqualTo("FALLBACK_ML_FAILURE");
        verify(reviewCaseRepository).save(any());
    }

    @Test
    @DisplayName("High uncertainty → PENDING_REVIEW / UNCERTAINTY")
    void evaluate_highUncertainty_pendingReview() {
        RiskEvaluationRequest req = buildRequest(new BigDecimal("300.00"));
        DecisionPolicyEntity policy = buildPolicy();
        MlPredictionResponse ml = buildMlResponse(0.45, 0.80); // uncertainty > 0.50 threshold

        when(evaluationRepository.existsByTransactionId(any())).thenReturn(false);
        when(policyRepository.findByTransactionTypeAndIsActiveTrue("PURCHASE"))
                .thenReturn(Optional.of(policy));
        when(customerActivityService.countTransactionsInLastHour(any())).thenReturn(0L);
        when(mlClient.predict(any())).thenReturn(ml);
        when(evaluationRepository.save(any())).thenAnswer(inv -> {
            RiskEvaluationEntity e = inv.getArgument(0);
            e.setId(UUID.randomUUID());
            e.setCreatedAt(Instant.now());
            return e;
        });
        when(reviewCaseRepository.save(any())).thenAnswer(inv -> inv.getArgument(0));

        RiskEvaluationResponse response = service.evaluate(req);

        assertThat(response.getDecision()).isEqualTo(RiskStatus.PENDING_REVIEW);
        assertThat(response.getDecisionReason()).isEqualTo("UNCERTAINTY");
    }

    @Test
    @DisplayName("High probability → REJECTED / POLICY_REJECT")
    void evaluate_highProbability_rejected() {
        RiskEvaluationRequest req = buildRequest(new BigDecimal("150.00"));
        DecisionPolicyEntity policy = buildPolicy();
        MlPredictionResponse ml = buildMlResponse(0.85, 0.10); // above rejectThreshold=0.70

        when(evaluationRepository.existsByTransactionId(any())).thenReturn(false);
        when(policyRepository.findByTransactionTypeAndIsActiveTrue("PURCHASE"))
                .thenReturn(Optional.of(policy));
        when(customerActivityService.countTransactionsInLastHour(any())).thenReturn(0L);
        when(mlClient.predict(any())).thenReturn(ml);
        when(evaluationRepository.save(any())).thenAnswer(inv -> {
            RiskEvaluationEntity e = inv.getArgument(0);
            e.setId(UUID.randomUUID());
            e.setFraudProbability(BigDecimal.valueOf(ml.getFraud_probability()));
            e.setUncertainty(BigDecimal.valueOf(ml.getUncertainty()));
            e.setModelVersion(ml.getModel_version());
            e.setCreatedAt(Instant.now());
            return e;
        });

        RiskEvaluationResponse response = service.evaluate(req);

        assertThat(response.getDecision()).isEqualTo(RiskStatus.REJECTED);
        assertThat(response.getDecisionReason()).isEqualTo("POLICY_REJECT");
        verify(reviewCaseRepository, never()).save(any());
    }

    @Test
    @DisplayName("Low probability → APPROVED / POLICY_APPROVE")
    void evaluate_lowProbability_approved() {
        RiskEvaluationRequest req = buildRequest(new BigDecimal("50.00"));
        DecisionPolicyEntity policy = buildPolicy();
        MlPredictionResponse ml = buildMlResponse(0.05, 0.10); // below approveThreshold=0.30

        when(evaluationRepository.existsByTransactionId(any())).thenReturn(false);
        when(policyRepository.findByTransactionTypeAndIsActiveTrue("PURCHASE"))
                .thenReturn(Optional.of(policy));
        when(customerActivityService.countTransactionsInLastHour(any())).thenReturn(0L);
        when(mlClient.predict(any())).thenReturn(ml);
        when(evaluationRepository.save(any())).thenAnswer(inv -> {
            RiskEvaluationEntity e = inv.getArgument(0);
            e.setId(UUID.randomUUID());
            e.setFraudProbability(BigDecimal.valueOf(ml.getFraud_probability()));
            e.setUncertainty(BigDecimal.valueOf(ml.getUncertainty()));
            e.setModelVersion(ml.getModel_version());
            e.setCreatedAt(Instant.now());
            return e;
        });

        RiskEvaluationResponse response = service.evaluate(req);

        assertThat(response.getDecision()).isEqualTo(RiskStatus.APPROVED);
        assertThat(response.getDecisionReason()).isEqualTo("POLICY_APPROVE");
        verify(reviewCaseRepository, never()).save(any());
    }

    @Test
    @DisplayName("Ambiguous zone (between thresholds) → PENDING_REVIEW / AMBIGUOUS_ZONE")
    void evaluate_ambiguousZone_pendingReview() {
        RiskEvaluationRequest req = buildRequest(new BigDecimal("100.00"));
        DecisionPolicyEntity policy = buildPolicy();
        // 0.50 is between approveThreshold=0.30 and rejectThreshold=0.70 and
        // uncertainty < 0.50
        MlPredictionResponse ml = buildMlResponse(0.50, 0.20);

        when(evaluationRepository.existsByTransactionId(any())).thenReturn(false);
        when(policyRepository.findByTransactionTypeAndIsActiveTrue("PURCHASE"))
                .thenReturn(Optional.of(policy));
        when(customerActivityService.countTransactionsInLastHour(any())).thenReturn(0L);
        when(mlClient.predict(any())).thenReturn(ml);
        when(evaluationRepository.save(any())).thenAnswer(inv -> {
            RiskEvaluationEntity e = inv.getArgument(0);
            e.setId(UUID.randomUUID());
            e.setCreatedAt(Instant.now());
            return e;
        });
        when(reviewCaseRepository.save(any())).thenAnswer(inv -> inv.getArgument(0));

        RiskEvaluationResponse response = service.evaluate(req);

        assertThat(response.getDecision()).isEqualTo(RiskStatus.PENDING_REVIEW);
        assertThat(response.getDecisionReason()).isEqualTo("AMBIGUOUS_ZONE");
    }

    @Test
    @DisplayName("Outbox event is published after each evaluation")
    void evaluate_publishesOutboxEvent() {
        RiskEvaluationRequest req = buildRequest(new BigDecimal("50.00"));
        DecisionPolicyEntity policy = buildPolicy();
        MlPredictionResponse ml = buildMlResponse(0.05, 0.10);

        when(evaluationRepository.existsByTransactionId(any())).thenReturn(false);
        when(policyRepository.findByTransactionTypeAndIsActiveTrue("PURCHASE"))
                .thenReturn(Optional.of(policy));
        when(customerActivityService.countTransactionsInLastHour(any())).thenReturn(0L);
        when(mlClient.predict(any())).thenReturn(ml);
        when(evaluationRepository.save(any())).thenAnswer(inv -> {
            RiskEvaluationEntity e = inv.getArgument(0);
            e.setId(UUID.randomUUID());
            e.setFraudProbability(BigDecimal.valueOf(ml.getFraud_probability()));
            e.setUncertainty(BigDecimal.valueOf(ml.getUncertainty()));
            e.setModelVersion(ml.getModel_version());
            e.setCreatedAt(Instant.now());
            return e;
        });

        service.evaluate(req);

        verify(outboxRepository).save(any());
    }

    @Test
    @DisplayName("No active policy: uses hardcoded defaults (30/70/50 thresholds)")
    void evaluate_noPolicyFallsBackToDefaults() {
        RiskEvaluationRequest req = buildRequest(new BigDecimal("100.00"));
        MlPredictionResponse ml = buildMlResponse(0.05, 0.10);

        when(evaluationRepository.existsByTransactionId(any())).thenReturn(false);
        when(policyRepository.findByTransactionTypeAndIsActiveTrue("PURCHASE"))
                .thenReturn(Optional.empty());
        when(customerActivityService.countTransactionsInLastHour(any())).thenReturn(0L);
        when(mlClient.predict(any())).thenReturn(ml);
        when(evaluationRepository.save(any())).thenAnswer(inv -> {
            RiskEvaluationEntity e = inv.getArgument(0);
            e.setId(UUID.randomUUID());
            e.setFraudProbability(BigDecimal.valueOf(0.05));
            e.setUncertainty(BigDecimal.valueOf(0.10));
            e.setModelVersion("1.0.0");
            e.setCreatedAt(Instant.now());
            return e;
        });

        RiskEvaluationResponse response = service.evaluate(req);

        // 0.05 < 0.30 (default approve threshold) → APPROVED
        assertThat(response.getDecision()).isEqualTo(RiskStatus.APPROVED);
    }

    @Test
    @DisplayName("E6: Outbox serialization failure throws IllegalStateException and never persists outbox")
    void evaluate_outboxSerializationFailure_throwsIllegalStateException() throws Exception {
        RiskEvaluationRequest req = buildRequest(new BigDecimal("50.00"));
        DecisionPolicyEntity policy = buildPolicy();
        MlPredictionResponse ml = buildMlResponse(0.05, 0.10);

        ObjectMapper failingMapper = mock(ObjectMapper.class);
        when(failingMapper.writeValueAsString(any())).thenThrow(new JsonProcessingException("Serialization error") {
        });

        RiskEvaluationService serviceWithFailingMapper = new RiskEvaluationService(
                evaluationRepository, policyRepository, reviewCaseRepository,
                outboxRepository, customerActivityService, mlClient, failingMapper);

        when(evaluationRepository.existsByTransactionId(any())).thenReturn(false);
        when(policyRepository.findByTransactionTypeAndIsActiveTrue("PURCHASE"))
                .thenReturn(Optional.of(policy));
        when(customerActivityService.countTransactionsInLastHour(any())).thenReturn(0L);
        when(mlClient.predict(any())).thenReturn(ml);
        when(evaluationRepository.save(any())).thenAnswer(inv -> {
            RiskEvaluationEntity e = inv.getArgument(0);
            e.setId(UUID.randomUUID());
            e.setCreatedAt(Instant.now());
            return e;
        });

        assertThatThrownBy(() -> serviceWithFailingMapper.evaluate(req))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("Cannot serialize outbox event");

        // Atomicity guarantee: outbox event is never persisted if serialization failed
        verify(outboxRepository, never()).save(any());
    }

    // =========================================================================
    // Phase 1 (E2, E5) and Phase 2 (E4) tests
    // =========================================================================

    @Test
    @DisplayName("Severe transfer balance drain → PENDING_REVIEW / HIGH_RISK_BALANCE_DRAIN")
    void evaluate_severeBalanceDrain_pendingReview() {
        RiskEvaluationRequest req = buildRequest(new BigDecimal("800.00"));
        req.setTransactionType(TransactionType.TRANSFER);
        req.setRecipientId("rec-drain");
        req.setSenderBalance(1000.0); // Exactly 80% of the available balance.

        DecisionPolicyEntity policy = buildPolicy();
        policy.setTransactionType("TRANSFER");
        MlPredictionResponse ml = buildMlResponse(0.05, 0.05);

        when(evaluationRepository.existsByTransactionId(any())).thenReturn(false);
        when(policyRepository.findByTransactionTypeAndIsActiveTrue("TRANSFER"))
                .thenReturn(Optional.of(policy));
        when(customerActivityService.countTransactionsInLastHour(any())).thenReturn(0L);
        when(mlClient.predict(any())).thenReturn(ml);
        when(evaluationRepository.save(any())).thenAnswer(inv -> {
            RiskEvaluationEntity e = inv.getArgument(0);
            e.setId(UUID.randomUUID());
            e.setCreatedAt(Instant.now());
            return e;
        });
        when(reviewCaseRepository.save(any())).thenAnswer(inv -> inv.getArgument(0));

        RiskEvaluationResponse response = service.evaluate(req);

        assertThat(response.getDecision()).isEqualTo(RiskStatus.PENDING_REVIEW);
        assertThat(response.getDecisionReason()).isEqualTo("HIGH_RISK_BALANCE_DRAIN");
        verify(reviewCaseRepository).save(argThat(review -> "CRITICAL".equals(review.getPriority())));
    }

    @Test
    @DisplayName("E4: TRANSFER calls ML model (transfer-v2), evaluates fraud probability, and writes audit/outbox")
    void evaluate_transfer_callsMl_andEvaluatesNormally() {
        RiskEvaluationRequest req = buildRequest(new BigDecimal("150.00"));
        req.setTransactionType(TransactionType.TRANSFER);
        req.setRecipientId("rec-999");
        req.setSenderBalance(1000.0);

        DecisionPolicyEntity policy = buildPolicy();
        policy.setTransactionType("TRANSFER");

        MlPredictionResponse ml = buildMlResponse(0.05, 0.05);
        ml.setModelName("transfer-fraud-model");

        when(evaluationRepository.existsByTransactionId(any())).thenReturn(false);
        when(policyRepository.findByTransactionTypeAndIsActiveTrue("TRANSFER"))
                .thenReturn(Optional.of(policy));
        when(customerActivityService.countTransactionsInLastHour(any())).thenReturn(1L);
        when(mlClient.predict(any())).thenReturn(ml);

        ArgumentCaptor<RiskEvaluationEntity> evalCaptor = ArgumentCaptor.forClass(RiskEvaluationEntity.class);
        when(evaluationRepository.save(evalCaptor.capture())).thenAnswer(inv -> {
            RiskEvaluationEntity e = inv.getArgument(0);
            e.setId(UUID.randomUUID());
            e.setCreatedAt(Instant.now());
            return e;
        });

        RiskEvaluationResponse response = service.evaluate(req);

        // 1. Un TRANSFER déclenche maintenant un appel ML
        verify(mlClient).predict(req);

        // 2. Avec probabilité faible, la décision est APPROVED
        assertThat(response.getDecision()).isEqualTo(RiskStatus.APPROVED);
        assertThat(response.getDecisionReason()).isEqualTo("POLICY_APPROVE");

        // 3. Écritures d'audit et d'outbox cohérentes
        verify(outboxRepository).save(any());

        RiskEvaluationEntity saved = evalCaptor.getValue();
        assertThat(saved.getTransactionType()).isEqualTo("TRANSFER");
        assertThat(saved.getMlStatus()).isEqualTo("SUCCESS");
        assertThat(saved.getDecision()).isEqualTo(RiskStatus.APPROVED.name());
        assertThat(saved.getDecisionReason()).isEqualTo("POLICY_APPROVE");
    }

    @Test
    @DisplayName("E4: TRANSFER ML failure falls back to PENDING_REVIEW and opens review case")
    void evaluate_transfer_mlFailure_fallsBackToPendingReview() {
        RiskEvaluationRequest req = buildRequest(new BigDecimal("150.00"));
        req.setTransactionType(TransactionType.TRANSFER);

        DecisionPolicyEntity policy = buildPolicy();
        policy.setTransactionType("TRANSFER");

        when(evaluationRepository.existsByTransactionId(any())).thenReturn(false);
        when(policyRepository.findByTransactionTypeAndIsActiveTrue("TRANSFER"))
                .thenReturn(Optional.of(policy));
        when(customerActivityService.countTransactionsInLastHour(any())).thenReturn(1L);
        when(mlClient.predict(any())).thenReturn(null);

        ArgumentCaptor<RiskEvaluationEntity> evalCaptor = ArgumentCaptor.forClass(RiskEvaluationEntity.class);
        when(evaluationRepository.save(evalCaptor.capture())).thenAnswer(inv -> {
            RiskEvaluationEntity e = inv.getArgument(0);
            e.setId(UUID.randomUUID());
            e.setCreatedAt(Instant.now());
            return e;
        });
        when(reviewCaseRepository.save(any())).thenAnswer(inv -> inv.getArgument(0));

        RiskEvaluationResponse response = service.evaluate(req);

        verify(mlClient).predict(req);
        assertThat(response.getDecision()).isEqualTo(RiskStatus.PENDING_REVIEW);
        assertThat(response.getDecisionReason()).isEqualTo("FALLBACK_ML_FAILURE");
        verify(reviewCaseRepository).save(any());
        verify(outboxRepository).save(any());
    }

    @Test
    @DisplayName("E4: TRANSFER hard limit check is applied before fallback")
    void evaluate_transfer_hardLimitExceeded_rejectsWithoutMl() {
        RiskEvaluationRequest req = buildRequest(new BigDecimal("9999.00"));
        req.setTransactionType(TransactionType.TRANSFER);

        DecisionPolicyEntity policy = buildPolicy();
        policy.setTransactionType("TRANSFER");
        policy.setMaxAmountHardLimit(new BigDecimal("5000.00"));

        when(evaluationRepository.existsByTransactionId(any())).thenReturn(false);
        when(policyRepository.findByTransactionTypeAndIsActiveTrue("TRANSFER"))
                .thenReturn(Optional.of(policy));
        when(evaluationRepository.save(any())).thenAnswer(inv -> {
            RiskEvaluationEntity e = inv.getArgument(0);
            e.setId(UUID.randomUUID());
            e.setCreatedAt(Instant.now());
            return e;
        });

        RiskEvaluationResponse response = service.evaluate(req);

        assertThat(response.getDecision()).isEqualTo(RiskStatus.REJECTED);
        assertThat(response.getDecisionReason()).isEqualTo("HARD_LIMIT");
        verify(mlClient, never()).predict(any());
        verify(reviewCaseRepository, never()).save(any());
        verify(outboxRepository).save(any());
    }

    @Test
    @DisplayName("E4: TRANSFER velocity cap check is applied before fallback")
    void evaluate_transfer_velocityExceeded_rejectsWithoutMl() {
        RiskEvaluationRequest req = buildRequest(new BigDecimal("200.00"));
        req.setTransactionType(TransactionType.TRANSFER);

        DecisionPolicyEntity policy = buildPolicy();
        policy.setTransactionType("TRANSFER");
        policy.setVelocityHardCap1h(10);

        when(evaluationRepository.existsByTransactionId(any())).thenReturn(false);
        when(policyRepository.findByTransactionTypeAndIsActiveTrue("TRANSFER"))
                .thenReturn(Optional.of(policy));
        when(customerActivityService.countTransactionsInLastHour(req.getCustomerId())).thenReturn(15L);
        when(evaluationRepository.save(any())).thenAnswer(inv -> {
            RiskEvaluationEntity e = inv.getArgument(0);
            e.setId(UUID.randomUUID());
            e.setCreatedAt(Instant.now());
            return e;
        });

        RiskEvaluationResponse response = service.evaluate(req);

        assertThat(response.getDecision()).isEqualTo(RiskStatus.REJECTED);
        assertThat(response.getDecisionReason()).isEqualTo("VELOCITY_EXCEEDED");
        verify(mlClient, never()).predict(any());
        verify(reviewCaseRepository, never()).save(any());
        verify(outboxRepository).save(any());
    }

    @Test
    @DisplayName("E2: Persists feature_spec_version = 1.0 and sanitized features JSON excluding gender")
    void evaluate_e2_persistsFeatureSpecVersionAndSanitizedFeaturesWithoutGender() {
        RiskEvaluationRequest req = buildRequest(new BigDecimal("80.00"));
        req.setCustomerGender("F"); // Must NOT be persisted in features JSON
        req.setCustomerAge(42);
        req.setMerchantCategory("groceries");
        req.setCityPopulation(250000);

        DecisionPolicyEntity policy = buildPolicy();
        MlPredictionResponse ml = buildMlResponse(0.05, 0.05);

        when(evaluationRepository.existsByTransactionId(any())).thenReturn(false);
        when(policyRepository.findByTransactionTypeAndIsActiveTrue("PURCHASE"))
                .thenReturn(Optional.of(policy));
        when(customerActivityService.countTransactionsInLastHour(any())).thenReturn(0L);
        when(mlClient.predict(any())).thenReturn(ml);

        ArgumentCaptor<RiskEvaluationEntity> evalCaptor = ArgumentCaptor.forClass(RiskEvaluationEntity.class);
        when(evaluationRepository.save(evalCaptor.capture())).thenAnswer(inv -> {
            RiskEvaluationEntity e = inv.getArgument(0);
            e.setId(UUID.randomUUID());
            e.setCreatedAt(Instant.now());
            return e;
        });

        RiskEvaluationResponse response = service.evaluate(req);

        assertThat(response.getDecision()).isEqualTo(RiskStatus.APPROVED);

        RiskEvaluationEntity saved = evalCaptor.getValue();
        assertThat(saved.getFeatureSpecVersion()).isEqualTo("1.0");
        assertThat(saved.getFeatures()).isNotNull();

        // Verify features JSON contains expected evaluation features
        assertThat(saved.getFeatures()).contains("\"amt\":80.00");
        assertThat(saved.getFeatures()).contains("\"category\":\"groceries\"");
        assertThat(saved.getFeatures()).contains("\"customer_age\":42");
        assertThat(saved.getFeatures()).contains("\"city_pop\":250000");

        // Verify gender and protected/unnecessary fields are strictly excluded
        assertThat(saved.getFeatures()).doesNotContain("gender");
        assertThat(saved.getFeatures()).doesNotContain("customerGender");
    }

    @Test
    @DisplayName("E5: Validates decimal inference_ms (Double), rounds to Integer for persistence, ignores null/negative/NaN/Infinity/overflow")
    void evaluate_e5_inferenceMsValidatedAndPersistedAsInteger() {
        RiskEvaluationRequest req = buildRequest(new BigDecimal("70.00"));
        DecisionPolicyEntity policy = buildPolicy();

        // Valid decimal inference_ms (e.g. 84.6 ms -> rounds to 85 Integer)
        MlPredictionResponse mlValid = buildMlResponse(0.05, 0.05);
        mlValid.setInference_ms(84.6);

        when(evaluationRepository.existsByTransactionId(any())).thenReturn(false);
        when(policyRepository.findByTransactionTypeAndIsActiveTrue("PURCHASE"))
                .thenReturn(Optional.of(policy));
        when(customerActivityService.countTransactionsInLastHour(any())).thenReturn(0L);
        when(mlClient.predict(any())).thenReturn(mlValid);

        ArgumentCaptor<RiskEvaluationEntity> evalCaptor = ArgumentCaptor.forClass(RiskEvaluationEntity.class);
        when(evaluationRepository.save(evalCaptor.capture())).thenAnswer(inv -> {
            RiskEvaluationEntity e = inv.getArgument(0);
            e.setId(UUID.randomUUID());
            e.setCreatedAt(Instant.now());
            return e;
        });

        service.evaluate(req);

        RiskEvaluationEntity saved = evalCaptor.getValue();
        assertThat(saved.getInferenceMs()).isEqualTo(85);
        assertThat(saved.getInferenceMs()).isInstanceOf(Integer.class);

        // Invalid values: null, negative, NaN, +/-Infinity, and > Integer.MAX_VALUE overflow
        for (Double invalidValue : new Double[]{null, -10.0, Double.NaN, Double.POSITIVE_INFINITY, Double.NEGATIVE_INFINITY, 1e15}) {
            RiskEvaluationRequest reqInvalid = buildRequest(new BigDecimal("75.00"));
            MlPredictionResponse mlInvalid = buildMlResponse(0.05, 0.05);
            mlInvalid.setInference_ms(invalidValue);

            when(mlClient.predict(any())).thenReturn(mlInvalid);

            service.evaluate(reqInvalid);

            RiskEvaluationEntity savedInvalid = evalCaptor.getValue();
            assertThat(savedInvalid.getInferenceMs()).isNull();
        }
    }

    @Test
    @DisplayName("Balance drain guardrail: TRANSFER draining >= 80% of balance routes to CRITICAL PENDING_REVIEW even if ML returns 0.0")
    void evaluate_transfer_severeBalanceDrain_routesToCriticalReview() {
        double senderBalance = 2693.49;
        BigDecimal[] drainAmounts = {
                new BigDecimal("2154.80"), // 80.0%
                new BigDecimal("2600.49"), // 96.5% (Aya repro case)
                new BigDecimal("2693.49")  // 100.0%
        };

        DecisionPolicyEntity policy = buildPolicy();
        policy.setTransactionType("TRANSFER");
        MlPredictionResponse mlCollapsedZero = buildMlResponse(0.0, 0.05);
        mlCollapsedZero.setModelName("transfer-fraud-model");

        when(evaluationRepository.existsByTransactionId(any())).thenReturn(false);
        when(policyRepository.findByTransactionTypeAndIsActiveTrue("TRANSFER"))
                .thenReturn(Optional.of(policy));
        when(customerActivityService.countTransactionsInLastHour(any())).thenReturn(0L);
        when(mlClient.predict(any())).thenReturn(mlCollapsedZero);
        when(evaluationRepository.save(any())).thenAnswer(inv -> {
            RiskEvaluationEntity e = inv.getArgument(0);
            e.setId(UUID.randomUUID());
            e.setCreatedAt(Instant.now());
            return e;
        });
        ArgumentCaptor<com.vigilia.risk.entity.ReviewCaseEntity> caseCaptor =
                ArgumentCaptor.forClass(com.vigilia.risk.entity.ReviewCaseEntity.class);
        when(reviewCaseRepository.save(caseCaptor.capture())).thenAnswer(inv -> inv.getArgument(0));

        for (BigDecimal amount : drainAmounts) {
            RiskEvaluationRequest req = buildRequest(amount);
            req.setTransactionType(TransactionType.TRANSFER);
            req.setSenderBalance(senderBalance);

            RiskEvaluationResponse response = service.evaluate(req);

            assertThat(response.getDecision()).isEqualTo(RiskStatus.PENDING_REVIEW);
            assertThat(response.getDecisionReason()).isEqualTo("HIGH_RISK_BALANCE_DRAIN");
            assertThat(caseCaptor.getValue().getPriority()).isEqualTo("CRITICAL");
        }
    }

    @Test
    @DisplayName("Balance drain guardrail: skipped for drain < 80%, trivial amount < 200, or zero/null balance")
    void evaluate_transfer_nonSevereOrTrivialDrain_usesNormalPolicyFlow() {
        DecisionPolicyEntity policy = buildPolicy();
        policy.setTransactionType("TRANSFER");
        MlPredictionResponse mlLow = buildMlResponse(0.05, 0.05);

        when(evaluationRepository.existsByTransactionId(any())).thenReturn(false);
        when(policyRepository.findByTransactionTypeAndIsActiveTrue("TRANSFER"))
                .thenReturn(Optional.of(policy));
        when(customerActivityService.countTransactionsInLastHour(any())).thenReturn(0L);
        when(mlClient.predict(any())).thenReturn(mlLow);
        when(evaluationRepository.save(any())).thenAnswer(inv -> {
            RiskEvaluationEntity e = inv.getArgument(0);
            e.setId(UUID.randomUUID());
            e.setCreatedAt(Instant.now());
            return e;
        });

        // 1. Drain < 80% (500 / 1000 = 50%)
        RiskEvaluationRequest moderateDrain = buildRequest(new BigDecimal("500.00"));
        moderateDrain.setTransactionType(TransactionType.TRANSFER);
        moderateDrain.setSenderBalance(1000.0);
        assertThat(service.evaluate(moderateDrain).getDecision()).isEqualTo(RiskStatus.APPROVED);

        // 2. Amount < 200 EUR even at 100% drain
        RiskEvaluationRequest trivialDrain = buildRequest(new BigDecimal("150.00"));
        trivialDrain.setTransactionType(TransactionType.TRANSFER);
        trivialDrain.setSenderBalance(150.0);
        assertThat(service.evaluate(trivialDrain).getDecision()).isEqualTo(RiskStatus.APPROVED);

        // 3. Zero sender balance
        RiskEvaluationRequest zeroBalance = buildRequest(new BigDecimal("250.00"));
        zeroBalance.setTransactionType(TransactionType.TRANSFER);
        zeroBalance.setSenderBalance(0.0);
        assertThat(service.evaluate(zeroBalance).getDecision()).isEqualTo(RiskStatus.APPROVED);

        // 4. Null sender balance
        RiskEvaluationRequest nullBalance = buildRequest(new BigDecimal("250.00"));
        nullBalance.setTransactionType(TransactionType.TRANSFER);
        nullBalance.setSenderBalance(null);
        assertThat(service.evaluate(nullBalance).getDecision()).isEqualTo(RiskStatus.APPROVED);

        verify(reviewCaseRepository, never()).save(any());
    }

    @Test
    @DisplayName("Conformal: AMBIGUOUS or EMPTY conformal prediction routes low-probability tx to PENDING_REVIEW / CONFORMAL_AMBIGUOUS")
    void evaluate_conformalAmbiguousOrEmpty_lowProbRoutesToPendingReview() {
        DecisionPolicyEntity policy = buildPolicy();
        when(evaluationRepository.existsByTransactionId(any())).thenReturn(false);
        when(policyRepository.findByTransactionTypeAndIsActiveTrue("PURCHASE")).thenReturn(Optional.of(policy));
        when(customerActivityService.countTransactionsInLastHour(any())).thenReturn(0L);
        when(evaluationRepository.save(any())).thenAnswer(inv -> {
            RiskEvaluationEntity e = inv.getArgument(0);
            e.setId(UUID.randomUUID());
            e.setCreatedAt(Instant.now());
            return e;
        });
        when(reviewCaseRepository.save(any())).thenAnswer(inv -> inv.getArgument(0));

        // 1. Conformal AMBIGUOUS: ["LEGITIMATE", "FRAUD"] with probability <= approveThreshold
        MlPredictionResponse mlAmbiguous = buildMlResponse(0.10, 0.0);
        mlAmbiguous.setUncertainty(null);
        mlAmbiguous.setPredictionSet(java.util.List.of("LEGITIMATE", "FRAUD"));
        mlAmbiguous.setConformalStatus("AMBIGUOUS");
        mlAmbiguous.setIsAmbiguous(true);
        when(mlClient.predict(any())).thenReturn(mlAmbiguous);

        RiskEvaluationResponse res1 = service.evaluate(buildRequest(new BigDecimal("80.00")));
        assertThat(res1.getDecision()).isEqualTo(RiskStatus.PENDING_REVIEW);
        assertThat(res1.getDecisionReason()).isEqualTo("CONFORMAL_AMBIGUOUS");

        // 2. Conformal EMPTY: [] with probability <= approveThreshold
        MlPredictionResponse mlEmpty = buildMlResponse(0.05, 0.0);
        mlEmpty.setUncertainty(null);
        mlEmpty.setPredictionSet(java.util.List.of());
        mlEmpty.setConformalStatus("EMPTY");
        mlEmpty.setIsAmbiguous(true);
        when(mlClient.predict(any())).thenReturn(mlEmpty);

        RiskEvaluationResponse res2 = service.evaluate(buildRequest(new BigDecimal("90.00")));
        assertThat(res2.getDecision()).isEqualTo(RiskStatus.PENDING_REVIEW);
        assertThat(res2.getDecisionReason()).isEqualTo("CONFORMAL_AMBIGUOUS");

        // The set itself remains ambiguous even if status and flag are missing/false.
        MlPredictionResponse inconsistentSet = buildMlResponse(0.05, 0.0);
        inconsistentSet.setUncertainty(null);
        inconsistentSet.setPredictionSet(java.util.List.of("LEGITIMATE", "FRAUD"));
        inconsistentSet.setConformalStatus(null);
        inconsistentSet.setIsAmbiguous(false);
        when(mlClient.predict(any())).thenReturn(inconsistentSet);
        RiskEvaluationResponse res3 = service.evaluate(buildRequest(new BigDecimal("95.00")));
        assertThat(res3.getDecision()).isEqualTo(RiskStatus.PENDING_REVIEW);
        assertThat(res3.getDecisionReason()).isEqualTo("CONFORMAL_AMBIGUOUS");

        verify(reviewCaseRepository, times(3)).save(any());
    }

    @Test
    @DisplayName("Conformal: ambiguity and FRAUD singleton go to review; LEGITIMATE singleton follows policy")
    void evaluate_conformalRespectsRejectThresholdAndApprovesSingleton() {
        DecisionPolicyEntity policy = buildPolicy();
        when(evaluationRepository.existsByTransactionId(any())).thenReturn(false);
        when(policyRepository.findByTransactionTypeAndIsActiveTrue("PURCHASE")).thenReturn(Optional.of(policy));
        when(customerActivityService.countTransactionsInLastHour(any())).thenReturn(0L);
        when(evaluationRepository.save(any())).thenAnswer(inv -> {
            RiskEvaluationEntity e = inv.getArgument(0);
            e.setId(UUID.randomUUID());
            e.setCreatedAt(Instant.now());
            return e;
        });

        // High probability >= rejectThreshold (0.85 >= 0.70) still REJECTED even if conformal_status=EMPTY
        MlPredictionResponse mlHighProbEmpty = buildMlResponse(0.85, 0.0);
        mlHighProbEmpty.setUncertainty(null);
        mlHighProbEmpty.setPredictionSet(java.util.List.of());
        mlHighProbEmpty.setConformalStatus("EMPTY");
        mlHighProbEmpty.setIsAmbiguous(true);
        when(mlClient.predict(any())).thenReturn(mlHighProbEmpty);

        RiskEvaluationResponse rejected = service.evaluate(buildRequest(new BigDecimal("200.00")));
        assertThat(rejected.getDecision()).isEqualTo(RiskStatus.REJECTED);
        assertThat(rejected.getDecisionReason()).isEqualTo("POLICY_REJECT");

        // Low probability with SINGLETON -> APPROVED
        MlPredictionResponse mlSingleton = buildMlResponse(0.002, 0.0);
        mlSingleton.setUncertainty(null);
        mlSingleton.setPredictionSet(java.util.List.of("LEGITIMATE"));
        mlSingleton.setConformalStatus("SINGLETON");
        mlSingleton.setIsAmbiguous(false);
        when(mlClient.predict(any())).thenReturn(mlSingleton);

        RiskEvaluationResponse approved = service.evaluate(buildRequest(new BigDecimal("40.00")));
        assertThat(approved.getDecision()).isEqualTo(RiskStatus.APPROVED);
        assertThat(approved.getDecisionReason()).isEqualTo("POLICY_APPROVE");

        MlPredictionResponse fraudSingleton = buildMlResponse(0.002, 0.0);
        fraudSingleton.setUncertainty(null);
        fraudSingleton.setPredictionSet(java.util.List.of("FRAUD"));
        fraudSingleton.setConformalStatus("SINGLETON");
        fraudSingleton.setIsAmbiguous(false);
        when(mlClient.predict(any())).thenReturn(fraudSingleton);

        RiskEvaluationResponse fraudReview = service.evaluate(buildRequest(new BigDecimal("45.00")));
        assertThat(fraudReview.getDecision()).isEqualTo(RiskStatus.PENDING_REVIEW);
        assertThat(fraudReview.getDecisionReason()).isEqualTo("CONFORMAL_FRAUD_SIGNAL");
        verify(reviewCaseRepository, times(1)).save(any());
    }

    @Test
    @DisplayName("Compatibility: persisted features JSON & customer_activity align with normalized merchantCategory")
    void evaluate_persistedCategoryMatchesNormalizedFeatureContract() {
        DecisionPolicyEntity policy = buildPolicy();
        when(evaluationRepository.existsByTransactionId(any())).thenReturn(false);
        when(policyRepository.findByTransactionTypeAndIsActiveTrue("PURCHASE")).thenReturn(Optional.of(policy));
        when(customerActivityService.countTransactionsInLastHour(any())).thenReturn(0L);
        when(mlClient.predict(any())).thenReturn(buildMlResponse(0.05, 0.05));

        ArgumentCaptor<RiskEvaluationEntity> evalCaptor = ArgumentCaptor.forClass(RiskEvaluationEntity.class);
        when(evaluationRepository.save(evalCaptor.capture())).thenAnswer(inv -> {
            RiskEvaluationEntity e = inv.getArgument(0);
            e.setId(UUID.randomUUID());
            e.setCreatedAt(Instant.now());
            return e;
        });

        // 1. Blank merchantCategory -> "category":"unknown" in features JSON and null in customer_activity
        RiskEvaluationRequest blankReq = buildRequest(new BigDecimal("60.00"));
        blankReq.setMerchantCategory("   ");
        service.evaluate(blankReq);

        assertThat(evalCaptor.getValue().getFeatures()).contains("\"category\":\"unknown\"");
        verify(customerActivityService).recordActivity(
                eq(blankReq.getCustomerId()), eq(blankReq.getTransactionId()), eq("PURCHASE"),
                eq(blankReq.getAmount()), isNull(), isNull(), any(), any(), eq("APPROVED"), any());

        // 2. Padded merchantCategory -> trimmed in both features JSON and customer_activity
        RiskEvaluationRequest paddedReq = buildRequest(new BigDecimal("65.00"));
        paddedReq.setMerchantCategory("  groceries  ");
        service.evaluate(paddedReq);

        assertThat(evalCaptor.getValue().getFeatures()).contains("\"category\":\"groceries\"");
        verify(customerActivityService).recordActivity(
                eq(paddedReq.getCustomerId()), eq(paddedReq.getTransactionId()), eq("PURCHASE"),
                eq(paddedReq.getAmount()), isNull(), eq("groceries"), any(), any(), eq("APPROVED"), any());
    }

    @Test
    @DisplayName("Invalid ML fraudProbability (null, NaN, out-of-bounds) falls back to PENDING_REVIEW / FALLBACK_ML_FAILURE")
    void evaluate_invalidFraudProbability_fallsBackSafelyToPendingReview() {
        DecisionPolicyEntity policy = buildPolicy();
        when(evaluationRepository.existsByTransactionId(any())).thenReturn(false);
        when(policyRepository.findByTransactionTypeAndIsActiveTrue("PURCHASE")).thenReturn(Optional.of(policy));
        when(customerActivityService.countTransactionsInLastHour(any())).thenReturn(0L);
        when(evaluationRepository.save(any())).thenAnswer(inv -> {
            RiskEvaluationEntity e = inv.getArgument(0);
            e.setId(UUID.randomUUID());
            e.setCreatedAt(Instant.now());
            return e;
        });
        when(reviewCaseRepository.save(any())).thenAnswer(inv -> inv.getArgument(0));

        for (Double invalidProb : new Double[]{null, Double.NaN, Double.POSITIVE_INFINITY, -0.05, 1.05}) {
            MlPredictionResponse invalidMl = buildMlResponse(0.05, 0.05);
            invalidMl.setFraudProbability(invalidProb);
            when(mlClient.predict(any())).thenReturn(invalidMl);

            RiskEvaluationResponse res = service.evaluate(buildRequest(new BigDecimal("100.00")));
            assertThat(res.getDecision()).isEqualTo(RiskStatus.PENDING_REVIEW);
            assertThat(res.getDecisionReason()).isEqualTo("FALLBACK_ML_FAILURE");
        }
    }

    @Test
    @DisplayName("Conformal: FRAUD singleton set [\"FRAUD\"] below rejectThreshold routes to HIGH PENDING_REVIEW (never APPROVED)")
    void evaluate_conformalFraudSingletonBelowRejectThreshold_routesToHighReview() {
        DecisionPolicyEntity policy = buildPolicy();
        when(evaluationRepository.existsByTransactionId(any())).thenReturn(false);
        when(policyRepository.findByTransactionTypeAndIsActiveTrue("PURCHASE")).thenReturn(Optional.of(policy));
        when(customerActivityService.countTransactionsInLastHour(any())).thenReturn(0L);
        when(evaluationRepository.save(any())).thenAnswer(inv -> {
            RiskEvaluationEntity e = inv.getArgument(0);
            e.setId(UUID.randomUUID());
            e.setCreatedAt(Instant.now());
            return e;
        });
        ArgumentCaptor<com.vigilia.risk.entity.ReviewCaseEntity> caseCaptor =
                ArgumentCaptor.forClass(com.vigilia.risk.entity.ReviewCaseEntity.class);
        when(reviewCaseRepository.save(caseCaptor.capture())).thenAnswer(inv -> inv.getArgument(0));

        MlPredictionResponse ml = buildMlResponse(0.20, 0.0); // <= approveThreshold 0.30, yet Conformal says ["FRAUD"]
        ml.setUncertainty(null);
        ml.setPredictionSet(java.util.List.of("FRAUD"));
        ml.setConformalStatus("SINGLETON");
        ml.setIsAmbiguous(false);
        when(mlClient.predict(any())).thenReturn(ml);

        RiskEvaluationResponse res = service.evaluate(buildRequest(new BigDecimal("85.00")));

        assertThat(res.getDecision()).isEqualTo(RiskStatus.PENDING_REVIEW);
        assertThat(res.getDecisionReason()).isEqualTo("CONFORMAL_FRAUD_SIGNAL");
        assertThat(res.getPredictionSet()).containsExactly("FRAUD");
        assertThat(res.getConformalStatus()).isEqualTo("SINGLETON");
        assertThat(res.getIsAmbiguous()).isFalse();
        assertThat(caseCaptor.getValue().getPriority()).isEqualTo("HIGH");
    }

    @Test
    @DisplayName("SHAP metadata (V7): records explanation_model_name and explanation_model_version when SHAP succeeds")
    void evaluate_recordsExplanationModelMetadataAndExact80PctDrain() {
        DecisionPolicyEntity policy = buildPolicy();
        policy.setTransactionType("TRANSFER");
        when(evaluationRepository.existsByTransactionId(any())).thenReturn(false);
        when(policyRepository.findByTransactionTypeAndIsActiveTrue("TRANSFER")).thenReturn(Optional.of(policy));
        when(customerActivityService.countTransactionsInLastHour(any())).thenReturn(0L);

        MlPredictionResponse ml = buildMlResponse(0.05, 0.0);
        ml.setFeatureSpecVersion("transfer-v2");
        when(mlClient.predict(any())).thenReturn(ml);
        when(mlClient.explain(any(), any())).thenReturn(new com.vigilia.risk.dto.MlExplanationResponse(
                "req-1", "transfer-fraud-model", "3", 0.01,
                java.util.List.of(new com.vigilia.risk.dto.ShapContribution("balance_drain_pct", 0.80, 0.12))));

        ArgumentCaptor<RiskEvaluationEntity> evalCaptor = ArgumentCaptor.forClass(RiskEvaluationEntity.class);
        when(evaluationRepository.save(evalCaptor.capture())).thenAnswer(inv -> {
            RiskEvaluationEntity e = inv.getArgument(0);
            e.setId(UUID.randomUUID());
            e.setCreatedAt(Instant.now());
            return e;
        });
        when(reviewCaseRepository.save(any())).thenAnswer(inv -> inv.getArgument(0));

        // 201.60 / 252.00 == exact 0.80 (avoids binary IEEE-754 under-rounding below 0.80)
        RiskEvaluationRequest req = buildRequest(new BigDecimal("201.60"));
        req.setTransactionType(TransactionType.TRANSFER);
        req.setSenderBalance(252.0);

        RiskEvaluationResponse res = service.evaluate(req);

        assertThat(res.getDecision()).isEqualTo(RiskStatus.PENDING_REVIEW);
        assertThat(res.getDecisionReason()).isEqualTo("HIGH_RISK_BALANCE_DRAIN");
        RiskEvaluationEntity saved = evalCaptor.getValue();
        assertThat(saved.getExplanationModelName()).isEqualTo("transfer-fraud-model");
        assertThat(saved.getExplanationModelVersion()).isEqualTo("3");
        assertThat(saved.getExplanationFeatureSpecVersion()).isEqualTo("transfer-v2");
    }
}
