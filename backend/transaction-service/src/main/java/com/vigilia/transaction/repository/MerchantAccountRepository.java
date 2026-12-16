package com.vigilia.transaction.repository;

import com.vigilia.transaction.entity.MerchantAccountEntity;
import jakarta.persistence.LockModeType;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import org.springframework.stereotype.Repository;

import java.util.List;
import java.util.Optional;
import java.util.UUID;

@Repository
public interface MerchantAccountRepository extends JpaRepository<MerchantAccountEntity, UUID> {
    Optional<MerchantAccountEntity> findByMerchantIdAndCurrency(UUID merchantId, String currency);
    List<MerchantAccountEntity> findByMerchantIdOrderByCurrencyAsc(UUID merchantId);

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("SELECT a FROM MerchantAccountEntity a WHERE a.merchantId = :merchantId AND a.currency = :currency")
    Optional<MerchantAccountEntity> findByMerchantIdAndCurrencyForUpdate(
            @Param("merchantId") UUID merchantId, @Param("currency") String currency);
}
