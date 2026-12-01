package com.vigilia.risk.dto;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.List;
import java.util.UUID;

/**
 * Aggregated real-time payload for the Human Analyst Overview workspace.
 * All fields are computed directly from PostgreSQL (risk schema).
 */
public class AnalystOverviewResponse {

    private OverviewKpis kpis;
    private int trendDays;
    private List<TrendPoint> trendPoints;
    private List<WorkloadPoint> workload7d;
    private List<PriorityCaseItem> priorityQueue;
    private List<RecentActivityItem> recentActivity;
    private Instant generatedAt;

    public OverviewKpis getKpis() { return kpis; }
    public void setKpis(OverviewKpis kpis) { this.kpis = kpis; }

    public int getTrendDays() { return trendDays; }
    public void setTrendDays(int trendDays) { this.trendDays = trendDays; }

    public List<TrendPoint> getTrendPoints() { return trendPoints; }
    public void setTrendPoints(List<TrendPoint> trendPoints) { this.trendPoints = trendPoints; }

    public List<WorkloadPoint> getWorkload7d() { return workload7d; }
    public void setWorkload7d(List<WorkloadPoint> workload7d) { this.workload7d = workload7d; }

    public List<PriorityCaseItem> getPriorityQueue() { return priorityQueue; }
    public void setPriorityQueue(List<PriorityCaseItem> priorityQueue) { this.priorityQueue = priorityQueue; }

    public List<RecentActivityItem> getRecentActivity() { return recentActivity; }
    public void setRecentActivity(List<RecentActivityItem> recentActivity) { this.recentActivity = recentActivity; }

    public Instant getGeneratedAt() { return generatedAt; }
    public void setGeneratedAt(Instant generatedAt) { this.generatedAt = generatedAt; }

    public static class OverviewKpis {
        private long criticalCasesCount;
        private long overdueCasesCount;
        private long myClaimedCasesCount;
        private long openCasesCount;
        private long totalActiveCasesCount;
        private long resolvedTodayCount;
        private long resolvedYesterdayCount;
        private long totalResolvedCount;
        private long totalCasesCount;
        private double resolutionRatePct;
        private double slaCompliancePct;
        private long totalEvaluatedCount;
        private long approvedEvaluationsCount;
        private long pendingEvaluationsCount;
        private long rejectedEvaluationsCount;
        private String modelVersion;
        private long ambiguousActiveCount;
        private long highRiskActiveCount;
        private long transferActiveCount;
        private long purchaseActiveCount;

        public long getCriticalCasesCount() { return criticalCasesCount; }
        public void setCriticalCasesCount(long criticalCasesCount) { this.criticalCasesCount = criticalCasesCount; }

        public long getOverdueCasesCount() { return overdueCasesCount; }
        public void setOverdueCasesCount(long overdueCasesCount) { this.overdueCasesCount = overdueCasesCount; }

        public long getMyClaimedCasesCount() { return myClaimedCasesCount; }
        public void setMyClaimedCasesCount(long myClaimedCasesCount) { this.myClaimedCasesCount = myClaimedCasesCount; }

        public long getOpenCasesCount() { return openCasesCount; }
        public void setOpenCasesCount(long openCasesCount) { this.openCasesCount = openCasesCount; }

        public long getTotalActiveCasesCount() { return totalActiveCasesCount; }
        public void setTotalActiveCasesCount(long totalActiveCasesCount) { this.totalActiveCasesCount = totalActiveCasesCount; }

        public long getResolvedTodayCount() { return resolvedTodayCount; }
        public void setResolvedTodayCount(long resolvedTodayCount) { this.resolvedTodayCount = resolvedTodayCount; }

        public long getResolvedYesterdayCount() { return resolvedYesterdayCount; }
        public void setResolvedYesterdayCount(long resolvedYesterdayCount) { this.resolvedYesterdayCount = resolvedYesterdayCount; }

        public long getTotalResolvedCount() { return totalResolvedCount; }
        public void setTotalResolvedCount(long totalResolvedCount) { this.totalResolvedCount = totalResolvedCount; }

        public long getTotalCasesCount() { return totalCasesCount; }
        public void setTotalCasesCount(long totalCasesCount) { this.totalCasesCount = totalCasesCount; }

        public double getResolutionRatePct() { return resolutionRatePct; }
        public void setResolutionRatePct(double resolutionRatePct) { this.resolutionRatePct = resolutionRatePct; }

        public double getSlaCompliancePct() { return slaCompliancePct; }
        public void setSlaCompliancePct(double slaCompliancePct) { this.slaCompliancePct = slaCompliancePct; }

        public long getTotalEvaluatedCount() { return totalEvaluatedCount; }
        public void setTotalEvaluatedCount(long totalEvaluatedCount) { this.totalEvaluatedCount = totalEvaluatedCount; }

        public long getApprovedEvaluationsCount() { return approvedEvaluationsCount; }
        public void setApprovedEvaluationsCount(long approvedEvaluationsCount) { this.approvedEvaluationsCount = approvedEvaluationsCount; }

        public long getPendingEvaluationsCount() { return pendingEvaluationsCount; }
        public void setPendingEvaluationsCount(long pendingEvaluationsCount) { this.pendingEvaluationsCount = pendingEvaluationsCount; }

        public long getRejectedEvaluationsCount() { return rejectedEvaluationsCount; }
        public void setRejectedEvaluationsCount(long rejectedEvaluationsCount) { this.rejectedEvaluationsCount = rejectedEvaluationsCount; }

        public String getModelVersion() { return modelVersion; }
        public void setModelVersion(String modelVersion) { this.modelVersion = modelVersion; }

        public long getAmbiguousActiveCount() { return ambiguousActiveCount; }
        public void setAmbiguousActiveCount(long ambiguousActiveCount) { this.ambiguousActiveCount = ambiguousActiveCount; }

        public long getHighRiskActiveCount() { return highRiskActiveCount; }
        public void setHighRiskActiveCount(long highRiskActiveCount) { this.highRiskActiveCount = highRiskActiveCount; }

        public long getTransferActiveCount() { return transferActiveCount; }
        public void setTransferActiveCount(long transferActiveCount) { this.transferActiveCount = transferActiveCount; }

        public long getPurchaseActiveCount() { return purchaseActiveCount; }
        public void setPurchaseActiveCount(long purchaseActiveCount) { this.purchaseActiveCount = purchaseActiveCount; }
    }

    public static class TrendPoint {
        private Instant bucketStart;
        private Instant bucketEnd;
        private long totalCount;
        private long resolvedCount;

        public TrendPoint() {}

        public TrendPoint(Instant bucketStart, Instant bucketEnd, long totalCount, long resolvedCount) {
            this.bucketStart = bucketStart;
            this.bucketEnd = bucketEnd;
            this.totalCount = totalCount;
            this.resolvedCount = resolvedCount;
        }

        public Instant getBucketStart() { return bucketStart; }
        public void setBucketStart(Instant bucketStart) { this.bucketStart = bucketStart; }

        public Instant getBucketEnd() { return bucketEnd; }
        public void setBucketEnd(Instant bucketEnd) { this.bucketEnd = bucketEnd; }

        public long getTotalCount() { return totalCount; }
        public void setTotalCount(long totalCount) { this.totalCount = totalCount; }

        public long getResolvedCount() { return resolvedCount; }
        public void setResolvedCount(long resolvedCount) { this.resolvedCount = resolvedCount; }
    }

    public static class WorkloadPoint {
        private Instant date;
        private long handledCount;
        private long criticalCount;

        public WorkloadPoint() {}

        public WorkloadPoint(Instant date, long handledCount, long criticalCount) {
            this.date = date;
            this.handledCount = handledCount;
            this.criticalCount = criticalCount;
        }

        public Instant getDate() { return date; }
        public void setDate(Instant date) { this.date = date; }

        public long getHandledCount() { return handledCount; }
        public void setHandledCount(long handledCount) { this.handledCount = handledCount; }

        public long getCriticalCount() { return criticalCount; }
        public void setCriticalCount(long criticalCount) { this.criticalCount = criticalCount; }
    }

    public static class PriorityCaseItem {
        private UUID caseId;
        private String caseNumber;
        private UUID transactionId;
        private String transactionType;
        private UUID customerId;
        private BigDecimal amount;
        private Double fraudProbability;
        private Double uncertainty;
        private String decision;
        private String decisionReason;
        private String priority;
        private String status;
        private UUID assignedAnalystId;
        private Instant slaDueAt;
        private Instant openedAt;

        public UUID getCaseId() { return caseId; }
        public void setCaseId(UUID caseId) { this.caseId = caseId; }

        public String getCaseNumber() { return caseNumber; }
        public void setCaseNumber(String caseNumber) { this.caseNumber = caseNumber; }

        public UUID getTransactionId() { return transactionId; }
        public void setTransactionId(UUID transactionId) { this.transactionId = transactionId; }

        public String getTransactionType() { return transactionType; }
        public void setTransactionType(String transactionType) { this.transactionType = transactionType; }

        public UUID getCustomerId() { return customerId; }
        public void setCustomerId(UUID customerId) { this.customerId = customerId; }

        public BigDecimal getAmount() { return amount; }
        public void setAmount(BigDecimal amount) { this.amount = amount; }

        public Double getFraudProbability() { return fraudProbability; }
        public void setFraudProbability(Double fraudProbability) { this.fraudProbability = fraudProbability; }

        public Double getUncertainty() { return uncertainty; }
        public void setUncertainty(Double uncertainty) { this.uncertainty = uncertainty; }

        public String getDecision() { return decision; }
        public void setDecision(String decision) { this.decision = decision; }

        public String getDecisionReason() { return decisionReason; }
        public void setDecisionReason(String decisionReason) { this.decisionReason = decisionReason; }

        public String getPriority() { return priority; }
        public void setPriority(String priority) { this.priority = priority; }

        public String getStatus() { return status; }
        public void setStatus(String status) { this.status = status; }

        public UUID getAssignedAnalystId() { return assignedAnalystId; }
        public void setAssignedAnalystId(UUID assignedAnalystId) { this.assignedAnalystId = assignedAnalystId; }

        public Instant getSlaDueAt() { return slaDueAt; }
        public void setSlaDueAt(Instant slaDueAt) { this.slaDueAt = slaDueAt; }

        public Instant getOpenedAt() { return openedAt; }
        public void setOpenedAt(Instant openedAt) { this.openedAt = openedAt; }
    }

    public static class RecentActivityItem {
        private String eventType;
        private UUID caseId;
        private String caseNumber;
        private UUID transactionId;
        private String decision;
        private String reason;
        private UUID analystId;
        private Instant timestamp;

        public String getEventType() { return eventType; }
        public void setEventType(String eventType) { this.eventType = eventType; }

        public UUID getCaseId() { return caseId; }
        public void setCaseId(UUID caseId) { this.caseId = caseId; }

        public String getCaseNumber() { return caseNumber; }
        public void setCaseNumber(String caseNumber) { this.caseNumber = caseNumber; }

        public UUID getTransactionId() { return transactionId; }
        public void setTransactionId(UUID transactionId) { this.transactionId = transactionId; }

        public String getDecision() { return decision; }
        public void setDecision(String decision) { this.decision = decision; }

        public String getReason() { return reason; }
        public void setReason(String reason) { this.reason = reason; }

        public UUID getAnalystId() { return analystId; }
        public void setAnalystId(UUID analystId) { this.analystId = analystId; }

        public Instant getTimestamp() { return timestamp; }
        public void setTimestamp(Instant timestamp) { this.timestamp = timestamp; }
    }
}

