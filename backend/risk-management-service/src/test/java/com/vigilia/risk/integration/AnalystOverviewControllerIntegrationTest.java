package com.vigilia.risk.integration;

import com.vigilia.risk.entity.DecisionPolicyEntity;
import com.vigilia.risk.entity.ReviewCaseEntity;
import com.vigilia.risk.entity.ReviewDecisionEntity;
import com.vigilia.risk.entity.RiskEvaluationEntity;
import com.vigilia.risk.repository.DecisionPolicyRepository;
import com.vigilia.risk.repository.OutboxEventRepository;
import com.vigilia.risk.repository.ReviewCaseRepository;
import com.vigilia.risk.repository.ReviewDecisionRepository;
import com.vigilia.risk.repository.ReviewNoteRepository;
import com.vigilia.risk.repository.RiskEvaluationRepository;
import com.vigilia.risk.service.MlPredictionClient;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.http.MediaType;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;

import java.math.BigDecimal;
import java.time.Duration;
import java.time.Instant;
import java.util.UUID;

import static org.hamcrest.Matchers.hasSize;
import static org.hamcrest.Matchers.is;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("test")
@DisplayName("AnalystOverviewController integration tests")
class AnalystOverviewControllerIntegrationTest {

    @Autowired
    private MockMvc mockMvc;

    @Autowired
    private RiskEvaluationRepository evaluationRepository;

    @Autowired
    private ReviewCaseRepository reviewCaseRepository;

    @Autowired
    private ReviewDecisionRepository decisionRepository;

    @Autowired
    private ReviewNoteRepository noteRepository;

    @Autowired
    private OutboxEventRepository outboxEventRepository;

    @Autowired
    private DecisionPolicyRepository policyRepository;

    @MockitoBean
    private MlPredictionClient mlPredictionClient;

    @BeforeEach
    void cleanUp() {
        decisionRepository.deleteAll();
        noteRepository.deleteAll();
        reviewCaseRepository.deleteAll();
        outboxEventRepository.deleteAll();
        evaluationRepository.deleteAll();
        policyRepository.deleteAll();
    }

    private DecisionPolicyEntity savePolicy() {
        DecisionPolicyEntity p = new DecisionPolicyEntity();
        p.setTransactionType("PURCHASE");
        p.setVersion(1);
        p.setRejectThreshold(new BigDecimal("0.70"));
        p.setApproveThreshold(new BigDecimal("0.30"));
        p.setUncertaintyThreshold(new BigDecimal("0.50"));
        p.setMaxAmountHardLimit(new BigDecimal("5000.00"));
        p.setVelocityHardCap1h(15);
        p.setIsActive(true);
        return policyRepository.save(p);
    }

    private RiskEvaluationEntity saveEval(DecisionPolicyEntity policy, UUID customerId, String type, String decision, String reason, double prob, String featuresJson) {
        RiskEvaluationEntity e = new RiskEvaluationEntity();
        e.setTransactionId(UUID.randomUUID());
        e.setTransactionType(type);
        e.setCustomerId(customerId);
        e.setModelName("vigilia-purchase-v2");
        e.setModelVersion("2.0.0");
        e.setFraudProbability(BigDecimal.valueOf(prob));
        e.setUncertainty(new BigDecimal("0.18000"));
        e.setMlStatus("SUCCESS");
        e.setPolicy(policy);
        e.setDecision(decision);
        e.setDecisionReason(reason);
        e.setFeatures(featuresJson);
        return evaluationRepository.save(e);
    }

    @Test
    @DisplayName("GET /api/v1/risk/reviews/overview returns zeroes and empty arrays when DB is empty")
    void getOverview_emptyDatabase_returnsZeroesAndEmptyLists() throws Exception {
        mockMvc.perform(get("/api/v1/risk/reviews/overview")
                        .contentType(MediaType.APPLICATION_JSON))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.kpis.criticalCasesCount", is(0)))
                .andExpect(jsonPath("$.data.kpis.myClaimedCasesCount", is(0)))
                .andExpect(jsonPath("$.data.kpis.openCasesCount", is(0)))
                .andExpect(jsonPath("$.data.kpis.resolvedTodayCount", is(0)))
                .andExpect(jsonPath("$.data.kpis.resolutionRatePct", is(0.0)))
                .andExpect(jsonPath("$.data.kpis.totalEvaluatedCount", is(0)))
                .andExpect(jsonPath("$.data.kpis.ambiguousActiveCount", is(0)))
                .andExpect(jsonPath("$.data.kpis.highRiskActiveCount", is(0)))
                .andExpect(jsonPath("$.data.kpis.transferActiveCount", is(0)))
                .andExpect(jsonPath("$.data.kpis.purchaseActiveCount", is(0)))
                .andExpect(jsonPath("$.data.trendDays", is(7)))
                .andExpect(jsonPath("$.data.trendPoints", hasSize(7)))
                .andExpect(jsonPath("$.data.workload7d", hasSize(7)))
                .andExpect(jsonPath("$.data.priorityQueue", hasSize(0)))
                .andExpect(jsonPath("$.data.recentActivity", hasSize(0)));
    }

    @Test
    @DisplayName("GET /api/v1/risk/reviews/overview aggregates live cases, decisions, and priority sorting")
    void getOverview_withLiveData_returnsAccurateMetricsAndQueue() throws Exception {
        DecisionPolicyEntity policy = savePolicy();
        UUID analystId = UUID.randomUUID();
        UUID customerId = UUID.randomUUID();
        Instant now = Instant.now();

        // 1. Approved evaluation
        saveEval(policy, customerId, "PURCHASE", "APPROVED", "POLICY_APPROVE", 0.08, "{\"amt\":45.50}");

        // 2. Open CRITICAL case (due in 15 min)
        RiskEvaluationEntity critEval = saveEval(policy, customerId, "TRANSFER", "PENDING_REVIEW", "HIGH_RISK_BALANCE_DRAIN", 0.91, "{\"amt\":1850.00}");
        ReviewCaseEntity critCase = new ReviewCaseEntity();
        critCase.setTransactionId(critEval.getTransactionId());
        critCase.setRiskEvaluation(critEval);
        critCase.setStatus("OPEN");
        critCase.setPriority("CRITICAL");
        critCase.setSlaDueAt(now.plus(Duration.ofMinutes(15)));
        critCase = reviewCaseRepository.save(critCase);

        // 3. Claimed MEDIUM case assigned to analystId
        RiskEvaluationEntity claimedEval = saveEval(policy, customerId, "PURCHASE", "PENDING_REVIEW", "UNCERTAINTY", 0.55, "{\"amt\":320.00}");
        ReviewCaseEntity claimedCase = new ReviewCaseEntity();
        claimedCase.setTransactionId(claimedEval.getTransactionId());
        claimedCase.setRiskEvaluation(claimedEval);
        claimedCase.setStatus("CLAIMED");
        claimedCase.setPriority("MEDIUM");
        claimedCase.setAssignedAnalystId(analystId);
        claimedCase.setClaimedAt(now.minus(Duration.ofMinutes(5)));
        claimedCase.setSlaDueAt(now.plus(Duration.ofHours(3)));
        reviewCaseRepository.save(claimedCase);

        // 4. Resolved case today (within SLA)
        RiskEvaluationEntity resolvedEval = saveEval(policy, customerId, "PURCHASE", "PENDING_REVIEW", "AMBIGUOUS_ZONE", 0.48, "{\"amt\":210.00}");
        ReviewCaseEntity resolvedCase = new ReviewCaseEntity();
        resolvedCase.setTransactionId(resolvedEval.getTransactionId());
        resolvedCase.setRiskEvaluation(resolvedEval);
        resolvedCase.setStatus("RESOLVED");
        resolvedCase.setPriority("MEDIUM");
        resolvedCase.setAssignedAnalystId(analystId);
        resolvedCase.setSlaDueAt(now.plus(Duration.ofHours(2)));
        resolvedCase.setResolvedAt(now.minus(Duration.ofMinutes(2)));
        resolvedCase = reviewCaseRepository.save(resolvedCase);

        ReviewDecisionEntity decision = new ReviewDecisionEntity();
        decision.setReviewCase(resolvedCase);
        decision.setAnalystId(analystId);
        decision.setDecision("APPROVED");
        decision.setReasonCode("VERIFIED_CUSTOMER");
        decisionRepository.save(decision);

        mockMvc.perform(get("/api/v1/risk/reviews/overview?days=30")
                        .header("X-User-Id", analystId.toString())
                        .contentType(MediaType.APPLICATION_JSON))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.kpis.criticalCasesCount", is(1)))
                .andExpect(jsonPath("$.data.kpis.myClaimedCasesCount", is(1)))
                .andExpect(jsonPath("$.data.kpis.openCasesCount", is(1)))
                .andExpect(jsonPath("$.data.kpis.totalActiveCasesCount", is(2)))
                .andExpect(jsonPath("$.data.kpis.resolvedTodayCount", is(1)))
                .andExpect(jsonPath("$.data.kpis.totalResolvedCount", is(1)))
                .andExpect(jsonPath("$.data.kpis.totalCasesCount", is(3)))
                .andExpect(jsonPath("$.data.kpis.resolutionRatePct", is(33.3)))
                .andExpect(jsonPath("$.data.kpis.slaCompliancePct", is(100.0)))
                .andExpect(jsonPath("$.data.kpis.totalEvaluatedCount", is(4)))
                .andExpect(jsonPath("$.data.kpis.modelVersion", is("2.0.0")))
                .andExpect(jsonPath("$.data.kpis.ambiguousActiveCount", is(2)))
                .andExpect(jsonPath("$.data.kpis.highRiskActiveCount", is(0)))
                .andExpect(jsonPath("$.data.kpis.transferActiveCount", is(1)))
                .andExpect(jsonPath("$.data.kpis.purchaseActiveCount", is(1)))
                .andExpect(jsonPath("$.data.trendDays", is(30)))
                .andExpect(jsonPath("$.data.priorityQueue", hasSize(2)))
                .andExpect(jsonPath("$.data.priorityQueue[0].caseId", is(critCase.getId().toString())))
                .andExpect(jsonPath("$.data.priorityQueue[0].priority", is("CRITICAL")))
                .andExpect(jsonPath("$.data.priorityQueue[0].amount", is(1850.00)))
                .andExpect(jsonPath("$.data.recentActivity", hasSize(4)))
                .andExpect(jsonPath("$.data.recentActivity[0].eventType", is("ANALYST_DECISION")));
    }

    @Test
    @DisplayName("GET /api/v1/risk/reviews/pending and /decisions serialize without LazyInitializationException")
    void pendingAndDecisions_serializeCleanlyWithPolicy() throws Exception {
        DecisionPolicyEntity policy = savePolicy();
        UUID customerId = UUID.randomUUID();
        RiskEvaluationEntity eval = saveEval(policy, customerId, "PURCHASE", "PENDING_REVIEW", "UNCERTAINTY", 0.51, "{\"amt\":199.00}");

        ReviewCaseEntity rc = new ReviewCaseEntity();
        rc.setTransactionId(eval.getTransactionId());
        rc.setRiskEvaluation(eval);
        rc.setStatus("OPEN");
        rc.setPriority("HIGH");
        rc.setSlaDueAt(Instant.now().plus(Duration.ofHours(2)));
        reviewCaseRepository.save(rc);

        mockMvc.perform(get("/api/v1/risk/reviews/pending")
                        .contentType(MediaType.APPLICATION_JSON))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.content", hasSize(1)))
                .andExpect(jsonPath("$.data.content[0].priority", is("HIGH")));

        mockMvc.perform(get("/api/v1/risk/reviews/decisions")
                        .contentType(MediaType.APPLICATION_JSON))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.content", hasSize(0)));
    }
}

