package com.vigilia.risk.repository;

import com.vigilia.risk.entity.ReviewCustomerInteractionEntity;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import jakarta.persistence.LockModeType;
import java.util.List;
import java.util.UUID;

public interface ReviewCustomerInteractionRepository extends JpaRepository<ReviewCustomerInteractionEntity, UUID> {
    List<ReviewCustomerInteractionEntity> findByCustomerIdOrderByCreatedAtDesc(UUID customerId);
    List<ReviewCustomerInteractionEntity> findByInteractionTypeOrderByCreatedAtDesc(String type);
    List<ReviewCustomerInteractionEntity> findByInteractionTypeAndStatusOrderByCreatedAtDesc(String type, String status);
    List<ReviewCustomerInteractionEntity> findByAnalystIdOrderByCreatedAtDesc(UUID analystId);
    boolean existsByCaseIdAndInteractionTypeAndStatus(UUID caseId, String interactionType, String status);
    boolean existsByCaseIdAndInteractionTypeAndStatusAndExpiresAtAfter(UUID caseId, String interactionType, String status, java.time.Instant now);
    List<ReviewCustomerInteractionEntity> findByCaseIdOrderByCreatedAtDesc(UUID caseId);
    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("SELECT i FROM ReviewCustomerInteractionEntity i WHERE i.id = :id")
    java.util.Optional<ReviewCustomerInteractionEntity> findByIdForUpdate(@Param("id") UUID id);
}
