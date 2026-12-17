package com.vigilia.auth.repository;

import com.vigilia.auth.entity.PasswordResetTokenEntity;
import jakarta.persistence.LockModeType;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.time.Instant;
import java.util.Optional;
import java.util.UUID;

public interface PasswordResetTokenRepository extends JpaRepository<PasswordResetTokenEntity, UUID> {
    boolean existsByUserIdAndCreatedAtAfter(UUID userId, Instant cutoff);
    Optional<PasswordResetTokenEntity> findByTokenHash(String hash);

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select t from PasswordResetTokenEntity t where t.tokenHash = :hash")
    Optional<PasswordResetTokenEntity> findForUpdateByTokenHash(@Param("hash") String hash);

    @org.springframework.data.jpa.repository.Modifying
    @Query("update PasswordResetTokenEntity t set t.usedAt = :now where t.userId = :userId and t.usedAt is null")
    void invalidateActiveForUser(@Param("userId") UUID userId, @Param("now") Instant now);
}
