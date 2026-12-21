package com.vigilia.risk.integration;

import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import com.vigilia.risk.dto.RiskEvaluationRequest;
import com.vigilia.risk.dto.RiskStatus;
import com.vigilia.risk.dto.TransactionType;
import com.vigilia.risk.entity.DecisionPolicyEntity;
import com.vigilia.risk.entity.RiskEvaluationEntity;
import com.vigilia.risk.repository.DecisionPolicyRepository;
import com.vigilia.risk.repository.OutboxEventRepository;
import com.vigilia.risk.repository.ReviewCaseRepository;
import com.vigilia.risk.repository.RiskEvaluationRepository;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;

import java.io.IOException;
import java.io.OutputStream;
import java.math.BigDecimal;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicReference;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.is;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * End-to-end wire contract integration test: Backend RiskEvaluationController →
 * RiskEvaluationService → Purchase/TransferFeatureCalculator → real MlPredictionClient
 * (RestClient + Jackson) → simulated embedded HTTP/1.1 FastAPI stub server implementing M2 schemas.py.
 *
 * Scope note: this suite validates real Backend HTTP/TCP serialization, deserialization,
 * timeouts, and fallback handling against a simulated embedded HttpServer (not a live Python
 * M2 FastAPI runtime container).
 *
 * Verifies real JSON serialization/deserialization without mocking MlPredictionClient:
 *  - purchase-v2 (29 features) and transfer-v2 (22 features) payloads
 *  - Blank merchantCategory normalization to "unknown" (avoids M2 HTTP 422)
 *  - Decimal inference_ms deserialization as Double & rounded DB persistence
 *  - Split Conformal Prediction fields (prediction_set, conformal_status, is_ambiguous)
 *  - RFC 7807 error responses (409, 422, 500, 503), malformed payloads & socket read timeouts → PENDING_REVIEW fallback
 *  - SHAP /explain failure resilience
 */
@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("test")
@DisplayName("Backend ↔ M2 ML Serving real HTTP contract integration tests")
class MlServingContractIntegrationTest {

    @FunctionalInterface
    interface MockEndpointHandler {
        StubResponse handle(String path, Map<String, Object> requestBody) throws Exception;
    }

    record StubResponse(int statusCode, String contentType, String jsonBody, long delayMs) {
        StubResponse(int statusCode, String contentType, String jsonBody) {
            this(statusCode, contentType, jsonBody, 0L);
        }
    }

    private static HttpServer server;
    private static int serverPort;
    private static final ObjectMapper STUB_MAPPER = new ObjectMapper();
    private static final AtomicReference<MockEndpointHandler> ACTIVE_HANDLER = new AtomicReference<>();
    private static final Map<String, Map<String, Object>> CAPTURED_REQUESTS = new ConcurrentHashMap<>();

    @Autowired
    private MockMvc mockMvc;

    @Autowired
    private ObjectMapper objectMapper;

    @Autowired
    private RiskEvaluationRepository evaluationRepository;

    @Autowired
    private DecisionPolicyRepository policyRepository;

    @Autowired
    private ReviewCaseRepository reviewCaseRepository;

    @Autowired
    private OutboxEventRepository outboxEventRepository;

    @BeforeAll
    static void startEmbeddedFastApiStub() throws IOException {
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        serverPort = server.getAddress().getPort();
        server.setExecutor(Executors.newCachedThreadPool());
        server.createContext("/", MlServingContractIntegrationTest::dispatch);
        server.start();
    }

    @AfterAll
    static void stopEmbeddedFastApiStub() {
        if (server != null) {
            server.stop(0);
        }
    }

    @DynamicPropertySource
    static void registerMlServerProperties(DynamicPropertyRegistry registry) {
        registry.add("risk.ml.url", () -> "http://127.0.0.1:" + serverPort);
        registry.add("risk.ml.timeout-ms", () -> "350");
        registry.add("risk.ml.connect-timeout-ms", () -> "500");
    }

    private static void dispatch(HttpExchange exchange) throws IOException {
        String path = exchange.getRequestURI().getPath();
        byte[] rawBytes = exchange.getRequestBody().readAllBytes();
        Map<String, Object> bodyMap = STUB_MAPPER.readValue(rawBytes, new TypeReference<>() {});
        CAPTURED_REQUESTS.put(path, bodyMap);

        StubResponse res;
        try {
            MockEndpointHandler handler = ACTIVE_HANDLER.get();
            res = handler != null
                    ? handler.handle(path, bodyMap)
                    : new StubResponse(503, "application/problem+json",
                    "{\"code\":\"MODEL_NOT_READY\",\"status\":503,\"detail\":\"No stub handler\"}");
            if (res.delayMs() > 0) {
                Thread.sleep(res.delayMs());
            }
        } catch (InterruptedException ie) {
            Thread.currentThread().interrupt();
            res = new StubResponse(500, "application/json", "{\"detail\":\"interrupted\"}");
        } catch (Exception ex) {
            res = new StubResponse(500, "application/json", "{\"detail\":\"" + ex.getMessage() + "\"}");
        }

        byte[] payload = res.jsonBody().getBytes(StandardCharsets.UTF_8);
        exchange.getResponseHeaders().set("Content-Type", res.contentType());
        exchange.sendResponseHeaders(res.statusCode(), payload.length);
        try (OutputStream os = exchange.getResponseBody()) {
            os.write(payload);
        }
    }

    @BeforeEach
    void setUp() {
        CAPTURED_REQUESTS.clear();
        ACTIVE_HANDLER.set(null);
        reviewCaseRepository.deleteAll();
        outboxEventRepository.deleteAll();
        evaluationRepository.deleteAll();
        policyRepository.deleteAll();

        savePolicy("PURCHASE", "0.70", "0.30", "0.50");
        savePolicy("TRANSFER", "0.65", "0.25", "0.50");
    }

    private void savePolicy(String txType, String reject, String approve, String uncertainty) {
        DecisionPolicyEntity p = new DecisionPolicyEntity();
        p.setTransactionType(txType);
        p.setVersion(1);
        p.setRejectThreshold(new BigDecimal(reject));
        p.setApproveThreshold(new BigDecimal(approve));
        p.setUncertaintyThreshold(new BigDecimal(uncertainty));
        p.setMlTimeoutMs(350);
        p.setMaxAmountHardLimit(new BigDecimal("5000.00"));
        p.setVelocityHardCap1h(15);
        p.setIsActive(true);
        policyRepository.save(p);
    }

    private RiskEvaluationRequest purchaseRequest(UUID txId, String merchantCategory) {
        RiskEvaluationRequest req = new RiskEvaluationRequest();
        req.setTransactionId(txId);
        req.setCustomerId(UUID.randomUUID());
        req.setTransactionType(TransactionType.PURCHASE);
        req.setAmount(new BigDecimal("95.00"));
        req.setCurrency("EUR");
        req.setTimestamp(Instant.parse("2026-06-15T14:30:00Z"));
        req.setMerchantCategory(merchantCategory);
        req.setCustomerAge(34);
        req.setCityPopulation(120000);
        req.setCustomerLatitude(48.8566);
        req.setCustomerLongitude(2.3522);
        req.setMerchantLatitude(48.8600);
        req.setMerchantLongitude(2.3500);
        return req;
    }

    private RiskEvaluationRequest transferRequest(UUID txId) {
        RiskEvaluationRequest req = new RiskEvaluationRequest();
        req.setTransactionId(txId);
        req.setCustomerId(UUID.randomUUID());
        req.setTransactionType(TransactionType.TRANSFER);
        req.setAmount(new BigDecimal("150.00"));
        req.setCurrency("EUR");
        req.setTimestamp(Instant.parse("2026-06-15T14:30:00Z"));
        req.setRecipientId("rec-contract-1");
        req.setSenderBalance(5000.0);
        return req;
    }

    @Test
    @DisplayName("Real HTTP Purchase v2: normalizes blank merchantCategory, maps decimal inference_ms & Conformal SINGLETON")
    void purchaseContract_blankCategoryNormalized_decimalInferenceMsAndSingletonApproved() throws Exception {
        UUID txId = UUID.randomUUID();
        ACTIVE_HANDLER.set((path, body) -> {
            String reqId = String.valueOf(body.get("request_id"));
            if ("/predict/purchase".equals(path)) {
                return new StubResponse(200, "application/json", """
                        {
                          "request_id": "%s",
                          "label": null,
                          "fraud_probability": 0.0021,
                          "uncertainty": null,
                          "model_name": "purchase-fraud-model",
                          "model_version": "3",
                          "feature_spec_version": "purchase-v2",
                          "inference_ms": 12.65,
                          "prediction_set": ["LEGITIMATE"],
                          "conformal_status": "SINGLETON",
                          "is_ambiguous": false
                        }
                        """.formatted(reqId));
            }
            return new StubResponse(200, "application/json", """
                    {
                      "request_id": "%s",
                      "model_name": "purchase-fraud-model",
                      "model_version": "3",
                      "base_value": 0.04,
                      "contributions": [
                        {"feature": "amount", "value": 95.0, "shap": -0.02}
                      ]
                    }
                    """.formatted(reqId));
        });

        RiskEvaluationRequest req = purchaseRequest(txId, "   ");

        mockMvc.perform(post("/api/v1/risk/evaluate")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(req)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.decision", is(RiskStatus.APPROVED.name())))
                .andExpect(jsonPath("$.decisionReason", is("POLICY_APPROVE")))
                .andExpect(jsonPath("$.modelVersion", is("3")));

        Map<String, Object> predictBody = CAPTURED_REQUESTS.get("/predict/purchase");
        assertThat(predictBody).isNotNull();
        assertThat(predictBody.get("feature_spec_version")).isEqualTo("purchase-v2");
        assertThat(UUID.fromString((String) predictBody.get("request_id"))).isEqualTo(txId);

        @SuppressWarnings("unchecked")
        Map<String, Object> sentFeatures = (Map<String, Object>) predictBody.get("features");
        assertThat(sentFeatures).hasSize(29);
        assertThat(sentFeatures.get("merchant_category")).isEqualTo("unknown");

        RiskEvaluationEntity saved = evaluationRepository.findByTransactionId(txId).orElseThrow();
        assertThat(saved.getModelVersion()).isEqualTo("3");
        assertThat(saved.getFeatureSpecVersion()).isEqualTo("purchase-v2");
        assertThat(saved.getInferenceMs()).isEqualTo(13); // 12.65 rounded to nearest Integer
        assertThat(saved.getShapValues()).hasSize(1);
    }

    @Test
    @DisplayName("Real HTTP Transfer v2: Conformal AMBIGUOUS routes low probability to PENDING_REVIEW / CONFORMAL_AMBIGUOUS")
    void transferContract_conformalAmbiguous_routesToManualReview() throws Exception {
        UUID txId = UUID.randomUUID();
        ACTIVE_HANDLER.set((path, body) -> {
            String reqId = String.valueOf(body.get("request_id"));
            if ("/predict/transfer".equals(path)) {
                return new StubResponse(200, "application/json", """
                        {
                          "request_id": "%s",
                          "label": null,
                          "fraud_probability": 0.12,
                          "uncertainty": null,
                          "model_name": "transfer-fraud-model",
                          "model_version": "3",
                          "feature_spec_version": "transfer-v2",
                          "inference_ms": 8.4,
                          "prediction_set": ["LEGITIMATE", "FRAUD"],
                          "conformal_status": "AMBIGUOUS",
                          "is_ambiguous": true
                        }
                        """.formatted(reqId));
            }
            // SHAP explain failure (503) must not block the prediction or review case
            return new StubResponse(503, "application/problem+json",
                    "{\"code\":\"MODEL_NOT_READY\",\"status\":503,\"detail\":\"Explainer unavailable\"}");
        });

        mockMvc.perform(post("/api/v1/risk/evaluate")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(transferRequest(txId))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.decision", is(RiskStatus.PENDING_REVIEW.name())))
                .andExpect(jsonPath("$.decisionReason", is("CONFORMAL_AMBIGUOUS")))
                .andExpect(jsonPath("$.modelVersion", is("3")));

        Map<String, Object> transferBody = CAPTURED_REQUESTS.get("/predict/transfer");
        assertThat(transferBody).isNotNull();
        assertThat(transferBody.get("feature_spec_version")).isEqualTo("transfer-v2");

        @SuppressWarnings("unchecked")
        Map<String, Object> sentFeatures = (Map<String, Object>) transferBody.get("features");
        assertThat(sentFeatures).hasSize(22);

        RiskEvaluationEntity saved = evaluationRepository.findByTransactionId(txId).orElseThrow();
        assertThat(saved.getDecisionReason()).isEqualTo("CONFORMAL_AMBIGUOUS");
        assertThat(saved.getInferenceMs()).isEqualTo(8);
        assertThat(saved.getShapValues()).isNull();
        assertThat(reviewCaseRepository.count()).isEqualTo(1);
    }

    @Test
    @DisplayName("Real HTTP Purchase v2: Conformal EMPTY with high fraud_probability >= rejectThreshold remains REJECTED")
    void purchaseContract_conformalEmptyHighProbability_remainsRejected() throws Exception {
        UUID txId = UUID.randomUUID();
        ACTIVE_HANDLER.set((path, body) -> {
            String reqId = String.valueOf(body.get("request_id"));
            if ("/predict/purchase".equals(path)) {
                return new StubResponse(200, "application/json", """
                        {
                          "request_id": "%s",
                          "label": null,
                          "fraud_probability": 0.88,
                          "uncertainty": null,
                          "model_name": "purchase-fraud-model",
                          "model_version": "3",
                          "feature_spec_version": "purchase-v2",
                          "inference_ms": 0.75,
                          "prediction_set": [],
                          "conformal_status": "EMPTY",
                          "is_ambiguous": true
                        }
                        """.formatted(reqId));
            }
            return new StubResponse(503, "application/problem+json",
                    "{\"code\":\"MODEL_NOT_READY\",\"status\":503,\"detail\":\"skip\"}");
        });

        mockMvc.perform(post("/api/v1/risk/evaluate")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(purchaseRequest(txId, "shopping_net"))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.decision", is(RiskStatus.REJECTED.name())))
                .andExpect(jsonPath("$.decisionReason", is("POLICY_REJECT")));

        RiskEvaluationEntity saved = evaluationRepository.findByTransactionId(txId).orElseThrow();
        assertThat(saved.getInferenceMs()).isEqualTo(1); // 0.75 rounds to 1
        assertThat(reviewCaseRepository.count()).isZero();
    }

    @Test
    @DisplayName("Real HTTP RFC 7807 errors (422, 409, 503, 500) & read timeout safely fall back to PENDING_REVIEW")
    void httpErrorsAndTimeout_triggerSafePendingReviewFallback() throws Exception {
        record ErrorCase(int status, String code, long delayMs) {}
        ErrorCase[] cases = {
                new ErrorCase(422, "FEATURE_VALIDATION_ERROR", 0L),
                new ErrorCase(409, "FEATURE_SPEC_MISMATCH", 0L),
                new ErrorCase(503, "MODEL_NOT_READY", 0L),
                new ErrorCase(500, "INFERENCE_ERROR", 0L),
                new ErrorCase(200, "SLOW_TIMEOUT", 600L)
        };

        for (ErrorCase ec : cases) {
            UUID txId = UUID.randomUUID();
            ACTIVE_HANDLER.set((path, body) -> new StubResponse(
                    ec.status(),
                    "application/problem+json",
                    "{\"code\":\"" + ec.code() + "\",\"status\":" + ec.status() + ",\"detail\":\"Simulated failure\"}",
                    ec.delayMs()
            ));

            mockMvc.perform(post("/api/v1/risk/evaluate")
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(objectMapper.writeValueAsString(purchaseRequest(txId, "groceries"))))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.decision", is(RiskStatus.PENDING_REVIEW.name())))
                    .andExpect(jsonPath("$.decisionReason", is("FALLBACK_ML_FAILURE")));
        }

        assertThat(reviewCaseRepository.count()).isEqualTo(cases.length);
    }

    @Test
    @DisplayName("Simulated HTTP Transfer v2: Conformal SINGLETON approves low-probability transfer")
    void transferContract_conformalSingleton_approved() throws Exception {
        UUID txId = UUID.randomUUID();
        ACTIVE_HANDLER.set((path, body) -> {
            String reqId = String.valueOf(body.get("request_id"));
            if ("/predict/transfer".equals(path)) {
                return new StubResponse(200, "application/json", """
                        {
                          "request_id": "%s",
                          "label": null,
                          "fraud_probability": 0.000005,
                          "uncertainty": null,
                          "model_name": "transfer-fraud-model",
                          "model_version": "3",
                          "feature_spec_version": "transfer-v2",
                          "inference_ms": 4.2,
                          "prediction_set": ["LEGITIMATE"],
                          "conformal_status": "SINGLETON",
                          "is_ambiguous": false
                        }
                        """.formatted(reqId));
            }
            return new StubResponse(200, "application/json", """
                    {
                      "request_id": "%s",
                      "model_name": "transfer-fraud-model",
                      "model_version": "3",
                      "base_value": 0.02,
                      "contributions": [
                        {"feature": "amount", "value": 150.0, "shap": -0.01}
                      ]
                    }
                    """.formatted(reqId));
        });

        mockMvc.perform(post("/api/v1/risk/evaluate")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(transferRequest(txId))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.decision", is(RiskStatus.APPROVED.name())))
                .andExpect(jsonPath("$.decisionReason", is("POLICY_APPROVE")))
                .andExpect(jsonPath("$.modelVersion", is("3")));

        RiskEvaluationEntity saved = evaluationRepository.findByTransactionId(txId).orElseThrow();
        assertThat(saved.getFeatureSpecVersion()).isEqualTo("transfer-v2");
        assertThat(saved.getInferenceMs()).isEqualTo(4);
        assertThat(reviewCaseRepository.count()).isZero();
    }

    @Test
    @DisplayName("Simulated HTTP Purchase v2: Conformal AMBIGUOUS routes low-probability purchase to PENDING_REVIEW")
    void purchaseContract_conformalAmbiguous_routesToManualReview() throws Exception {
        UUID txId = UUID.randomUUID();
        ACTIVE_HANDLER.set((path, body) -> {
            String reqId = String.valueOf(body.get("request_id"));
            if ("/predict/purchase".equals(path)) {
                return new StubResponse(200, "application/json", """
                        {
                          "request_id": "%s",
                          "label": null,
                          "fraud_probability": 0.14,
                          "uncertainty": null,
                          "model_name": "purchase-fraud-model",
                          "model_version": "3",
                          "feature_spec_version": "purchase-v2",
                          "inference_ms": 9.8,
                          "prediction_set": ["LEGITIMATE", "FRAUD"],
                          "conformal_status": "AMBIGUOUS",
                          "is_ambiguous": true
                        }
                        """.formatted(reqId));
            }
            return new StubResponse(503, "application/problem+json",
                    "{\"code\":\"MODEL_NOT_READY\",\"status\":503,\"detail\":\"skip\"}");
        });

        mockMvc.perform(post("/api/v1/risk/evaluate")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(purchaseRequest(txId, "shopping_net"))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.decision", is(RiskStatus.PENDING_REVIEW.name())))
                .andExpect(jsonPath("$.decisionReason", is("CONFORMAL_AMBIGUOUS")));

        assertThat(reviewCaseRepository.count()).isEqualTo(1);
    }

    @Test
    @DisplayName("Simulated HTTP malformed responses (invalid JSON, empty body) trigger safe PENDING_REVIEW fallback")
    void malformedResponses_triggerSafePendingReviewFallback() throws Exception {
        StubResponse[] malformed = {
                new StubResponse(200, "application/json", "{not-valid-json"),
                new StubResponse(200, "application/json", ""),
                new StubResponse(200, "text/html", "<html><body>502 Bad Gateway</body></html>")
        };

        for (StubResponse bad : malformed) {
            UUID txId = UUID.randomUUID();
            ACTIVE_HANDLER.set((path, body) -> bad);

            mockMvc.perform(post("/api/v1/risk/evaluate")
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(objectMapper.writeValueAsString(purchaseRequest(txId, "groceries"))))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.decision", is(RiskStatus.PENDING_REVIEW.name())))
                    .andExpect(jsonPath("$.decisionReason", is("FALLBACK_ML_FAILURE")));
        }

        assertThat(reviewCaseRepository.count()).isEqualTo(malformed.length);
    }

    @Test
    @DisplayName("Simulated HTTP invalid fraud_probability: null falls back safely to PENDING_REVIEW / FALLBACK_ML_FAILURE")
    void nullFraudProbability_triggersSafePendingReviewFallback() throws Exception {
        UUID txId = UUID.randomUUID();
        ACTIVE_HANDLER.set((path, body) -> {
            String reqId = String.valueOf(body.get("request_id"));
            return new StubResponse(200, "application/json", """
                    {
                      "request_id": "%s",
                      "label": null,
                      "fraud_probability": null,
                      "uncertainty": null,
                      "model_name": "purchase-fraud-model",
                      "model_version": "3",
                      "feature_spec_version": "purchase-v2",
                      "inference_ms": 5.0
                    }
                    """.formatted(reqId));
        });

        mockMvc.perform(post("/api/v1/risk/evaluate")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(purchaseRequest(txId, "groceries"))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.decision", is(RiskStatus.PENDING_REVIEW.name())))
                .andExpect(jsonPath("$.decisionReason", is("FALLBACK_ML_FAILURE")));

        assertThat(reviewCaseRepository.count()).isEqualTo(1);
    }

    @Test
    @DisplayName("Simulated HTTP Conformal FRAUD singleton below approveThreshold routes to CONFORMAL_FRAUD_SIGNAL")
    void conformalFraudSingletonLowProb_neverAutoApproves() throws Exception {
        UUID txId = UUID.randomUUID();
        ACTIVE_HANDLER.set((path, body) -> {
            String reqId = String.valueOf(body.get("request_id"));
            if ("/predict/purchase".equals(path)) {
                return new StubResponse(200, "application/json", """
                        {
                          "request_id": "%s",
                          "label": null,
                          "fraud_probability": 0.18,
                          "uncertainty": null,
                          "model_name": "purchase-fraud-model",
                          "model_version": "3",
                          "feature_spec_version": "purchase-v2",
                          "inference_ms": 7.1,
                          "prediction_set": ["FRAUD"],
                          "conformal_status": "SINGLETON",
                          "is_ambiguous": false
                        }
                        """.formatted(reqId));
            }
            return new StubResponse(503, "application/problem+json",
                    "{\"code\":\"MODEL_NOT_READY\",\"status\":503,\"detail\":\"skip\"}");
        });

        mockMvc.perform(post("/api/v1/risk/evaluate")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(purchaseRequest(txId, "shopping_net"))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.decision", is(RiskStatus.PENDING_REVIEW.name())))
                .andExpect(jsonPath("$.decisionReason", is("CONFORMAL_FRAUD_SIGNAL")))
                .andExpect(jsonPath("$.conformalStatus", is("SINGLETON")))
                .andExpect(jsonPath("$.isAmbiguous", is(false)));

        assertThat(reviewCaseRepository.count()).isEqualTo(1);
    }
}

