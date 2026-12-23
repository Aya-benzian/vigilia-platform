package com.vigilia.risk.entity;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Table;

import java.math.BigDecimal;
import java.util.UUID;

/** Read-only transaction fields needed to display a persisted review decision. */
@Entity
@Table(name = "transactions", schema = "transaction")
public class TransactionHistoryEntity {

    @Id
    @Column(name = "id", insertable = false, updatable = false)
    private UUID id;

    @Column(name = "amount", insertable = false, updatable = false)
    private BigDecimal amount;

    @Column(name = "currency", length = 3, insertable = false, updatable = false)
    private String currency;

    protected TransactionHistoryEntity() {}

    public UUID getId() { return id; }
    public BigDecimal getAmount() { return amount; }
    public String getCurrency() { return currency; }
}
