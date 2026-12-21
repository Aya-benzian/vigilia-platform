package com.vigilia.risk.dto;

import java.time.Instant;
import java.util.List;
import java.util.UUID;

public class RiskEvaluationResponse {

    private UUID evaluationId;
    private UUID transactionId;
    private RiskStatus decision;
    private Double fraudProbability;
    private Double uncertainty;
    private String modelVersion;
    private String featureSpecVersion;
    private String decisionReason;
    private Instant evaluatedAt;
    private List<ShapContribution> shapValues;
    private List<String> predictionSet;
    private String conformalStatus;
    private Boolean isAmbiguous;

    public RiskEvaluationResponse() {}

    public RiskEvaluationResponse(UUID evaluationId, UUID transactionId, RiskStatus decision, Double fraudProbability, Double uncertainty, String modelVersion, String decisionReason, Instant evaluatedAt) {
        this.evaluationId = evaluationId;
        this.transactionId = transactionId;
        this.decision = decision;
        this.fraudProbability = fraudProbability;
        this.uncertainty = uncertainty;
        this.modelVersion = modelVersion;
        this.decisionReason = decisionReason;
        this.evaluatedAt = evaluatedAt;
    }

    public UUID getEvaluationId() { return evaluationId; }
    public void setEvaluationId(UUID evaluationId) { this.evaluationId = evaluationId; }

    public UUID getTransactionId() { return transactionId; }
    public void setTransactionId(UUID transactionId) { this.transactionId = transactionId; }

    public RiskStatus getDecision() { return decision; }
    public void setDecision(RiskStatus decision) { this.decision = decision; }

    public Double getFraudProbability() { return fraudProbability; }
    public void setFraudProbability(Double fraudProbability) { this.fraudProbability = fraudProbability; }

    public Double getUncertainty() { return uncertainty; }
    public void setUncertainty(Double uncertainty) { this.uncertainty = uncertainty; }

    public String getModelVersion() { return modelVersion; }
    public void setModelVersion(String modelVersion) { this.modelVersion = modelVersion; }

    public String getFeatureSpecVersion() { return featureSpecVersion; }
    public void setFeatureSpecVersion(String featureSpecVersion) { this.featureSpecVersion = featureSpecVersion; }

    public String getDecisionReason() { return decisionReason; }
    public void setDecisionReason(String decisionReason) { this.decisionReason = decisionReason; }

    public Instant getEvaluatedAt() { return evaluatedAt; }
    public void setEvaluatedAt(Instant evaluatedAt) { this.evaluatedAt = evaluatedAt; }

    public List<ShapContribution> getShapValues() { return shapValues; }
    public void setShapValues(List<ShapContribution> shapValues) { this.shapValues = shapValues; }

    public List<String> getPredictionSet() { return predictionSet; }
    public void setPredictionSet(List<String> predictionSet) { this.predictionSet = predictionSet; }

    public String getConformalStatus() { return conformalStatus; }
    public void setConformalStatus(String conformalStatus) { this.conformalStatus = conformalStatus; }

    public Boolean getIsAmbiguous() { return isAmbiguous; }
    public void setIsAmbiguous(Boolean isAmbiguous) { this.isAmbiguous = isAmbiguous; }
}
