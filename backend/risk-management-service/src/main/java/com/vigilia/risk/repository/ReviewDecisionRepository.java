package com.vigilia.risk.repository;

import com.vigilia.risk.entity.ReviewDecisionEntity;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.EntityGraph;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import org.springframework.stereotype.Repository;

import java.time.Instant;
import java.util.List;
import java.util.UUID;

@Repository
public interface ReviewDecisionRepository extends JpaRepository<ReviewDecisionEntity, UUID> {

    @EntityGraph(attributePaths = {"reviewCase", "reviewCase.riskEvaluation"})
    List<ReviewDecisionEntity> findByReviewCaseIdOrderByCreatedAtDesc(UUID caseId);

    @Override
    @EntityGraph(attributePaths = {"reviewCase", "reviewCase.riskEvaluation", "reviewCase.transaction"})
    Page<ReviewDecisionEntity> findAll(Pageable pageable);

    @EntityGraph(attributePaths = {"reviewCase", "reviewCase.riskEvaluation"})
    List<ReviewDecisionEntity> findTop10ByOrderByCreatedAtDesc();

    @Query("SELECT rd.createdAt FROM ReviewDecisionEntity rd WHERE rd.createdAt >= :since")
    List<Instant> findCreatedAtSince(@Param("since") Instant since);
}
