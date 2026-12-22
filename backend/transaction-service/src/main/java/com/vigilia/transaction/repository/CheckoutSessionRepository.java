package com.vigilia.transaction.repository;

import com.vigilia.transaction.entity.CheckoutSessionEntity;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import org.springframework.transaction.annotation.Transactional;

import java.util.Optional;
import java.util.UUID;

public interface CheckoutSessionRepository extends JpaRepository<CheckoutSessionEntity, UUID> {
    Optional<CheckoutSessionEntity> findByMerchantIdAndExternalOrderId(UUID merchantId, String externalOrderId);

    @Modifying
    @Transactional
    @Query("UPDATE CheckoutSessionEntity s SET s.status = 'PROCESSING' WHERE s.id = :id AND s.status = 'CREATED' AND s.expiresAt > CURRENT_TIMESTAMP")
    int claimForPayment(@Param("id") UUID id);
}
