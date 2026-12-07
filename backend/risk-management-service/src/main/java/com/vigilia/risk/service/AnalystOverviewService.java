package com.vigilia.risk.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.vigilia.risk.dto.AnalystOverviewResponse;
import com.vigilia.risk.dto.AnalystOverviewResponse.OverviewKpis;
import com.vigilia.risk.dto.AnalystOverviewResponse.PriorityCaseItem;
import com.vigilia.risk.dto.AnalystOverviewResponse.RecentActivityItem;
import com.vigilia.risk.dto.AnalystOverviewResponse.TrendPoint;
import com.vigilia.risk.dto.AnalystOverviewResponse.WorkloadPoint;
import com.vigilia.risk.entity.ReviewCaseEntity;
import com.vigilia.risk.entity.ReviewDecisionEntity;
import com.vigilia.risk.entity.RiskEvaluationEntity;
import com.vigilia.risk.repository.ReviewCaseRepository;
import com.vigilia.risk.repository.ReviewDecisionRepository;
import com.vigilia.risk.repository.RiskEvaluationRepository;
import org.springframework.data.domain.PageRequest;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

/**
 * Aggregates real-time operational data for the Analyst Overview dashboard
 * directly from PostgreSQL (risk.review_cases, risk.review_decisions, risk.risk_evaluations).
 */
@Service
public class AnalystOverviewService {

    private static final List<String> ACTIVE_CASE_STATUSES = List.of("OPEN", "WAITING_FOR_CUSTOMER", "CLAIMED");
    private static final int TREND_BUCKETS = 7;
    private static final int WORKLOAD_DAYS = 7;

    private final ReviewCaseRepository caseRepository;
    private final ReviewDecisionRepository decisionRepository;
    private final RiskEvaluationRepository evaluationRepository;
    private final ObjectMapper objectMapper;

    public AnalystOverviewService(
            ReviewCaseRepository caseRepository,
            ReviewDecisionRepository decisionRepository,
            RiskEvaluationRepository evaluationRepository,
            ObjectMapper objectMapper) {
        this.caseRepository = caseRepository;
        this.decisionRepository = decisionRepository;
        this.evaluationRepository = evaluationRepository;
        this.objectMapper = objectMapper;
    }

    @Transactional(readOnly = true)
    public AnalystOverviewResponse getOverview(int days, UUID analystId) {
        int safeDays = normalizeTrendDays(days);
        Instant now = Instant.now();

        AnalystOverviewResponse response = new AnalystOverviewResponse();
        response.setKpis(buildKpis(now, analystId));
        response.setTrendDays(safeDays);
        response.setTrendPoints(buildTrendPoints(now, safeDays));
        response.setWorkload7d(buildWorkload7d(now));
        response.setPriorityQueue(buildPriorityQueue());
        response.setRecentActivity(buildRecentActivity());
        response.setGeneratedAt(now);
        return response;
    }

    private OverviewKpis buildKpis(Instant now, UUID analystId) {
        OverviewKpis kpis = new OverviewKpis();

        Instant urgentDeadline = now.plus(Duration.ofMinutes(30));
        LocalDate todayUtc = LocalDate.ofInstant(now, ZoneOffset.UTC);
        Instant startOfToday = todayUtc.atStartOfDay(ZoneOffset.UTC).toInstant();
        Instant startOfYesterday = todayUtc.minusDays(1).atStartOfDay(ZoneOffset.UTC).toInstant();

        long criticalCount = caseRepository.countCriticalOrUrgentCases(urgentDeadline);
        long overdueCount = caseRepository.countOverdueCases(now);
        long openCount = caseRepository.countByStatus("OPEN");
        long activeCount = caseRepository.countByStatusIn(ACTIVE_CASE_STATUSES);
        long myClaimedCount = analystId != null
                ? caseRepository.countByStatusAndAssignedAnalystId("CLAIMED", analystId)
                : 0L;

        long resolvedToday = caseRepository.countByStatusAndResolvedAtGreaterThanEqual("RESOLVED", startOfToday);
        long resolvedYesterday = caseRepository.countByStatusAndResolvedAtGreaterThanEqualAndResolvedAtLessThan(
                "RESOLVED", startOfYesterday, startOfToday);
        long totalResolved = caseRepository.countByStatus("RESOLVED");
        long totalCases = caseRepository.count();
        long slaCompliantResolved = caseRepository.countSlaCompliantResolvedCases();

        double resolutionRatePct = totalCases > 0 ? round1((double) totalResolved * 100.0 / totalCases) : 0.0;
        double slaCompliancePct = totalResolved > 0 ? round1((double) slaCompliantResolved * 100.0 / totalResolved) : 0.0;

        long totalEvaluated = evaluationRepository.count();
        long approvedEvaluations = evaluationRepository.countByDecision("APPROVED");
        long pendingEvaluations = evaluationRepository.countByDecision("PENDING_REVIEW");
        long rejectedEvaluations = evaluationRepository.countByDecision("REJECTED");
        List<String> modelVersions = evaluationRepository.findLatestModelVersions(PageRequest.of(0, 1));

        kpis.setCriticalCasesCount(criticalCount);
        kpis.setOverdueCasesCount(overdueCount);
        kpis.setMyClaimedCasesCount(myClaimedCount);
        kpis.setOpenCasesCount(openCount);
        kpis.setTotalActiveCasesCount(activeCount);
        kpis.setResolvedTodayCount(resolvedToday);
        kpis.setResolvedYesterdayCount(resolvedYesterday);
        kpis.setTotalResolvedCount(totalResolved);
        kpis.setTotalCasesCount(totalCases);
        kpis.setResolutionRatePct(resolutionRatePct);
        kpis.setSlaCompliancePct(slaCompliancePct);
        kpis.setTotalEvaluatedCount(totalEvaluated);
        kpis.setApprovedEvaluationsCount(approvedEvaluations);
        kpis.setPendingEvaluationsCount(pendingEvaluations);
        kpis.setRejectedEvaluationsCount(rejectedEvaluations);
        kpis.setModelVersion(modelVersions.isEmpty() ? null : modelVersions.get(0));

        long ambiguousActive = 0L;
        long highRiskActive = 0L;
        long transferActive = 0L;
        long purchaseActive = 0L;
        for (ReviewCaseEntity rc : caseRepository.findByStatusIn(ACTIVE_CASE_STATUSES)) {
            RiskEvaluationEntity eval = rc.getRiskEvaluation();
            double uncertainty = (eval != null && eval.getUncertainty() != null)
                    ? eval.getUncertainty().doubleValue() : 0.0;
            String reason = (eval != null && eval.getDecisionReason() != null)
                    ? eval.getDecisionReason() : "";
            boolean isAmbiguous = uncertainty >= 0.15
                    || reason.contains("UNCERTAINTY")
                    || reason.contains("AMBIGUOUS");
            if (isAmbiguous) {
                ambiguousActive++;
            } else {
                highRiskActive++;
            }

            String txType = (eval != null && eval.getTransactionType() != null)
                    ? eval.getTransactionType() : "";
            if ("PURCHASE".equalsIgnoreCase(txType)) {
                purchaseActive++;
            } else {
                transferActive++;
            }
        }
        kpis.setAmbiguousActiveCount(ambiguousActive);
        kpis.setHighRiskActiveCount(highRiskActive);
        kpis.setTransferActiveCount(transferActive);
        kpis.setPurchaseActiveCount(purchaseActive);

        return kpis;
    }

    private List<TrendPoint> buildTrendPoints(Instant now, int days) {
        LocalDate todayUtc = LocalDate.ofInstant(now, ZoneOffset.UTC);
        Instant windowEnd = todayUtc.plusDays(1).atStartOfDay(ZoneOffset.UTC).toInstant();
        Instant windowStart = todayUtc.minusDays(days - 1L).atStartOfDay(ZoneOffset.UTC).toInstant();

        long totalMillis = Duration.between(windowStart, windowEnd).toMillis();
        long bucketMillis = Math.max(1L, totalMillis / TREND_BUCKETS);

        long[] totalBuckets = new long[TREND_BUCKETS];
        long[] resolvedBuckets = new long[TREND_BUCKETS];

        List<Object[]> evalRows = evaluationRepository.findCreatedAtAndDecisionSince(windowStart);
        for (Object[] row : evalRows) {
            Instant createdAt = (Instant) row[0];
            String decision = (String) row[1];
            if (createdAt == null) continue;
            int idx = bucketIndex(createdAt, windowStart, bucketMillis, TREND_BUCKETS);
            if (idx >= 0) {
                totalBuckets[idx]++;
                if ("APPROVED".equalsIgnoreCase(decision) || "REJECTED".equalsIgnoreCase(decision)) {
                    resolvedBuckets[idx]++;
                }
            }
        }

        List<Instant> decisionTimes = decisionRepository.findCreatedAtSince(windowStart);
        for (Instant decidedAt : decisionTimes) {
            if (decidedAt == null) continue;
            int idx = bucketIndex(decidedAt, windowStart, bucketMillis, TREND_BUCKETS);
            if (idx >= 0) {
                resolvedBuckets[idx]++;
            }
        }

        List<TrendPoint> points = new ArrayList<>(TREND_BUCKETS);
        for (int i = 0; i < TREND_BUCKETS; i++) {
            Instant bStart = windowStart.plusMillis(i * bucketMillis);
            Instant bEnd = (i == TREND_BUCKETS - 1) ? windowEnd : windowStart.plusMillis((i + 1) * bucketMillis);
            points.add(new TrendPoint(bStart, bEnd, totalBuckets[i], resolvedBuckets[i]));
        }
        return points;
    }

    private List<WorkloadPoint> buildWorkload7d(Instant now) {
        LocalDate todayUtc = LocalDate.ofInstant(now, ZoneOffset.UTC);
        Instant windowStart = todayUtc.minusDays(WORKLOAD_DAYS - 1L).atStartOfDay(ZoneOffset.UTC).toInstant();
        long dayMillis = Duration.ofDays(1).toMillis();

        long[] handled = new long[WORKLOAD_DAYS];
        long[] critical = new long[WORKLOAD_DAYS];

        List<Instant> decisionTimes = decisionRepository.findCreatedAtSince(windowStart);
        for (Instant decidedAt : decisionTimes) {
            if (decidedAt == null) continue;
            int idx = bucketIndex(decidedAt, windowStart, dayMillis, WORKLOAD_DAYS);
            if (idx >= 0) {
                handled[idx]++;
            }
        }

        List<Object[]> caseRows = caseRepository.findOpenedAtPriorityAndProbSince(windowStart);
        for (Object[] row : caseRows) {
            Instant openedAt = (Instant) row[0];
            String priority = (String) row[1];
            BigDecimal prob = (BigDecimal) row[2];
            if (openedAt == null) continue;
            boolean isCritical = "CRITICAL".equalsIgnoreCase(priority)
                    || (prob != null && prob.doubleValue() >= 0.75);
            if (isCritical) {
                int idx = bucketIndex(openedAt, windowStart, dayMillis, WORKLOAD_DAYS);
                if (idx >= 0) {
                    critical[idx]++;
                }
            }
        }

        List<WorkloadPoint> points = new ArrayList<>(WORKLOAD_DAYS);
        for (int i = 0; i < WORKLOAD_DAYS; i++) {
            Instant dayInstant = todayUtc.minusDays(WORKLOAD_DAYS - 1L - i).atStartOfDay(ZoneOffset.UTC).toInstant();
            points.add(new WorkloadPoint(dayInstant, handled[i], critical[i]));
        }
        return points;
    }

    private List<PriorityCaseItem> buildPriorityQueue() {
        List<ReviewCaseEntity> activeCases = caseRepository.findByStatusIn(ACTIVE_CASE_STATUSES);
        return activeCases.stream()
                .sorted(Comparator
                        .comparingInt((ReviewCaseEntity rc) -> priorityRank(rc.getPriority()))
                        .thenComparing(ReviewCaseEntity::getSlaDueAt, Comparator.nullsLast(Comparator.naturalOrder())))
                .limit(10)
                .map(this::toPriorityCaseItem)
                .toList();
    }

    private List<RecentActivityItem> buildRecentActivity() {
        Map<UUID, RecentActivityItem> byTx = new LinkedHashMap<>();

        List<ReviewDecisionEntity> decisions = decisionRepository.findTop10ByOrderByCreatedAtDesc();
        for (ReviewDecisionEntity d : decisions) {
            ReviewCaseEntity rc = d.getReviewCase();
            UUID txId = rc != null ? rc.getTransactionId() : d.getId();
            RecentActivityItem item = new RecentActivityItem();
            item.setEventType("ANALYST_DECISION");
            item.setCaseId(rc != null ? rc.getId() : null);
            item.setCaseNumber(rc != null ? formatCaseNumber(rc.getId()) : null);
            item.setTransactionId(txId);
            item.setDecision(d.getDecision());
            item.setReason(d.getReasonCode());
            item.setAnalystId(d.getAnalystId());
            item.setTimestamp(d.getCreatedAt());
            byTx.putIfAbsent(txId, item);
        }

        List<ReviewCaseEntity> cases = caseRepository.findTop10ByOrderByOpenedAtDesc();
        for (ReviewCaseEntity rc : cases) {
            UUID txId = rc.getTransactionId();
            if (byTx.containsKey(txId)) continue;
            RecentActivityItem item = new RecentActivityItem();
            boolean isClaimed = "CLAIMED".equalsIgnoreCase(rc.getStatus()) && rc.getClaimedAt() != null;
            item.setEventType(isClaimed ? "CASE_CLAIMED" : "CASE_OPENED");
            item.setCaseId(rc.getId());
            item.setCaseNumber(formatCaseNumber(rc.getId()));
            item.setTransactionId(txId);
            item.setDecision(rc.getStatus());
            item.setReason(rc.getRiskEvaluation() != null ? rc.getRiskEvaluation().getDecisionReason() : rc.getPriority());
            item.setAnalystId(rc.getAssignedAnalystId());
            item.setTimestamp(isClaimed ? rc.getClaimedAt() : rc.getOpenedAt());
            byTx.put(txId, item);
        }

        List<RiskEvaluationEntity> flaggedEvals = evaluationRepository
                .findTop10ByDecisionInOrderByCreatedAtDesc(List.of("REJECTED", "PENDING_REVIEW"));
        for (RiskEvaluationEntity ev : flaggedEvals) {
            UUID txId = ev.getTransactionId();
            if (byTx.containsKey(txId)) continue;
            RecentActivityItem item = new RecentActivityItem();
            item.setEventType("RISK_EVALUATION");
            item.setTransactionId(txId);
            item.setDecision(ev.getDecision());
            item.setReason(ev.getDecisionReason());
            item.setTimestamp(ev.getCreatedAt());
            byTx.put(txId, item);
        }

        if (byTx.size() < 5) {
            List<RiskEvaluationEntity> evals = evaluationRepository.findTop10ByOrderByCreatedAtDesc();
            for (RiskEvaluationEntity ev : evals) {
                UUID txId = ev.getTransactionId();
                if (byTx.containsKey(txId)) continue;
                RecentActivityItem item = new RecentActivityItem();
                item.setEventType("RISK_EVALUATION");
                item.setTransactionId(txId);
                item.setDecision(ev.getDecision());
                item.setReason(ev.getDecisionReason());
                item.setTimestamp(ev.getCreatedAt());
                byTx.put(txId, item);
            }
        }

        return byTx.values().stream()
                .filter(i -> i.getTimestamp() != null)
                .sorted(Comparator.comparing(RecentActivityItem::getTimestamp).reversed())
                .limit(5)
                .toList();
    }

    private PriorityCaseItem toPriorityCaseItem(ReviewCaseEntity rc) {
        RiskEvaluationEntity eval = rc.getRiskEvaluation();
        PriorityCaseItem item = new PriorityCaseItem();
        item.setCaseId(rc.getId());
        item.setCaseNumber(formatCaseNumber(rc.getId()));
        item.setTransactionId(rc.getTransactionId());
        item.setPriority(rc.getPriority());
        item.setStatus(rc.getStatus());
        item.setAssignedAnalystId(rc.getAssignedAnalystId());
        item.setSlaDueAt(rc.getSlaDueAt());
        item.setOpenedAt(rc.getOpenedAt());

        if (eval != null) {
            item.setTransactionType(eval.getTransactionType());
            item.setCustomerId(eval.getCustomerId());
            item.setAmount(extractAmountFromFeatures(eval.getFeatures()));
            item.setFraudProbability(eval.getFraudProbability() != null ? eval.getFraudProbability().doubleValue() : null);
            item.setUncertainty(eval.getUncertainty() != null ? eval.getUncertainty().doubleValue() : null);
            item.setDecision(eval.getDecision());
            item.setDecisionReason(eval.getDecisionReason());
        }
        return item;
    }

    private BigDecimal extractAmountFromFeatures(String featuresJson) {
        if (featuresJson == null || featuresJson.isBlank()) {
            return null;
        }
        try {
            JsonNode node = objectMapper.readTree(featuresJson);
            JsonNode amtNode = node.get("amt");
            if (amtNode != null && amtNode.isNumber()) {
                return amtNode.decimalValue();
            }
        } catch (Exception ignored) {
            // Best-effort extraction; frontend enriches with transaction-service
        }
        return null;
    }

    private int normalizeTrendDays(int days) {
        if (days == 30 || days == 90) {
            return days;
        }
        return 7;
    }

    private int bucketIndex(Instant timestamp, Instant windowStart, long bucketMillis, int numBuckets) {
        long offset = Duration.between(windowStart, timestamp).toMillis();
        if (offset < 0) return -1;
        int idx = (int) (offset / bucketMillis);
        return Math.min(numBuckets - 1, idx);
    }

    private int priorityRank(String priority) {
        if (priority == null) return 3;
        return switch (priority.toUpperCase()) {
            case "CRITICAL" -> 0;
            case "HIGH" -> 1;
            case "MEDIUM" -> 2;
            default -> 3;
        };
    }

    private String formatCaseNumber(UUID caseId) {
        if (caseId == null) return null;
        return "VG-" + caseId.toString().substring(0, 4).toUpperCase();
    }

    private double round1(double v) {
        return Math.round(v * 10.0) / 10.0;
    }
}

