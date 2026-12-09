package com.vigilia.transaction.repository;

import com.vigilia.transaction.entity.MerchantLedgerEntity;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.stereotype.Repository;

import java.util.Optional;
import java.util.UUID;

@Repository
public interface MerchantLedgerRepository extends JpaRepository<MerchantLedgerEntity, UUID> {
    Optional<MerchantLedgerEntity> findByMerchantAccountIdAndTransactionIdAndEntryType(
            UUID merchantAccountId, UUID transactionId, String entryType);
}
