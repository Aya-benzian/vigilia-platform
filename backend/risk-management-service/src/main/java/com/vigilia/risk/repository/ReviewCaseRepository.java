package com.vigilia.risk.repository;

import com.vigilia.risk.entity.ReviewCaseEntity;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.EntityGraph;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import org.springframework.stereotype.Repository;

import jakarta.persistence.LockModeType;
import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

@Repository
public interface ReviewCaseRepository extends JpaRepository<ReviewCaseEntity, UUID> {

    @EntityGraph(attributePaths = {"riskEvaluation"})
    Optional<ReviewCaseEntity> findByTransactionId(UUID transactionId);

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("SELECT rc FROM ReviewCaseEntity rc WHERE rc.transactionId = :transactionId")
    Optional<ReviewCaseEntity> findByTransactionIdForUpdate(@Param("transactionId") UUID transactionId);

    /** Pessimistic lock for analyst claim to avoid concurrent assignment. */
    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("SELECT rc FROM ReviewCaseEntity rc WHERE rc.id = :id")
    Optional<ReviewCaseEntity> findByIdForUpdate(@Param("id") UUID id);

    @EntityGraph(attributePaths = {"riskEvaluation"})
    Page<ReviewCaseEntity> findByStatus(String status, Pageable pageable);

    @EntityGraph(attributePaths = {"riskEvaluation"})
    Page<ReviewCaseEntity> findByStatusIn(List<String> statuses, Pageable pageable);

    @EntityGraph(attributePaths = {"riskEvaluation"})
    Page<ReviewCaseEntity> findByStatusAndAssignedAnalystId(String status, UUID analystId, Pageable pageable);

    @EntityGraph(attributePaths = {"riskEvaluation"})
    List<ReviewCaseEntity> findByStatusIn(List<String> statuses);

    @EntityGraph(attributePaths = {"riskEvaluation"})
    List<ReviewCaseEntity> findTop10ByOrderByOpenedAtDesc();

    long countByStatus(String status);

    long countByStatusIn(List<String> statuses);

    long countByStatusAndAssignedAnalystId(String status, UUID analystId);

    @Query("SELECT COUNT(rc) FROM ReviewCaseEntity rc WHERE rc.status IN ('OPEN', 'CLAIMED') AND (rc.priority = 'CRITICAL' OR rc.slaDueAt <= :deadline)")
    long countCriticalOrUrgentCases(@Param("deadline") Instant deadline);

    @Query("SELECT COUNT(rc) FROM ReviewCaseEntity rc WHERE rc.status IN ('OPEN', 'CLAIMED') AND rc.slaDueAt < :now")
    long countOverdueCases(@Param("now") Instant now);

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("SELECT rc FROM ReviewCaseEntity rc WHERE rc.status = 'CLAIMED' AND rc.assignedAnalystId IS NOT NULL "
            + "AND rc.slaPausedAt IS NULL AND rc.slaDueAt <= :now AND rc.slaExpiredNotifiedAt IS NULL "
            + "AND rc.slaExpiryAlertSuppressedAt IS NULL")
    List<ReviewCaseEntity> findExpiredUnnotifiedAssignedCasesForUpdate(@Param("now") Instant now);

    long countByStatusAndResolvedAtGreaterThanEqual(String status, Instant start);

    long countByStatusAndResolvedAtGreaterThanEqualAndResolvedAtLessThan(String status, Instant start, Instant end);

    @Query("SELECT COUNT(rc) FROM ReviewCaseEntity rc WHERE rc.status = 'RESOLVED' AND rc.resolvedAt IS NOT NULL AND rc.resolvedAt <= rc.slaDueAt")
    long countSlaCompliantResolvedCases();

    @Query("SELECT rc.openedAt, rc.priority, rc.riskEvaluation.fraudProbability FROM ReviewCaseEntity rc WHERE rc.openedAt >= :since")
    List<Object[]> findOpenedAtPriorityAndProbSince(@Param("since") Instant since);

    @Override
    @EntityGraph(attributePaths = {"riskEvaluation"})
    Optional<ReviewCaseEntity> findById(UUID id);
}
