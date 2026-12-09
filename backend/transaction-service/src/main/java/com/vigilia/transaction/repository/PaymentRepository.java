package com.vigilia.transaction.repository;

import com.vigilia.transaction.entity.PaymentEntity;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.stereotype.Repository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.util.List;
import java.util.Optional;
import java.util.UUID;

@Repository
public interface PaymentRepository extends JpaRepository<PaymentEntity, UUID> {

    Optional<PaymentEntity> findByTransactionId(UUID transactionId);

    Optional<PaymentEntity> findByPaymentSessionId(String paymentSessionId);

    List<PaymentEntity> findByMerchantId(UUID merchantId);

    @Query("SELECT p FROM PaymentEntity p, TransactionEntity t " +
            "WHERE p.transactionId = t.id AND p.merchantId = :merchantId " +
            "ORDER BY t.createdAt DESC")
    List<PaymentEntity> findRecentByMerchantId(@Param("merchantId") UUID merchantId,
                                               org.springframework.data.domain.Pageable pageable);
}
