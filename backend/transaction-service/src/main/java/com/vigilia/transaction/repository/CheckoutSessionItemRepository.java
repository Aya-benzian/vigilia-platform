package com.vigilia.transaction.repository;

import com.vigilia.transaction.entity.CheckoutSessionItemEntity;
import org.springframework.data.jpa.repository.JpaRepository;

import java.util.List;
import java.util.UUID;

public interface CheckoutSessionItemRepository extends JpaRepository<CheckoutSessionItemEntity, UUID> {
    List<CheckoutSessionItemEntity> findBySessionIdOrderByPositionAsc(UUID sessionId);
}
