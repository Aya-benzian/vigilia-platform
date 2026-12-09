package com.vigilia.transaction.entity;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Table;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.UUID;

@Entity
@Table(name = "checkout_sessions", schema = "transaction")
public class CheckoutSessionEntity {
    @Id
    @Column(name = "id", nullable = false, updatable = false)
    private UUID id;

    @Column(name = "merchant_id", nullable = false, updatable = false)
    private UUID merchantId;

    @Column(name = "external_order_id", nullable = false, updatable = false, length = 120)
    private String externalOrderId;

    @Column(name = "description", nullable = false, length = 200)
    private String description;

    @Column(name = "amount", nullable = false, precision = 18, scale = 2, updatable = false)
    private BigDecimal amount;

    @Column(name = "currency", nullable = false, length = 3, updatable = false)
    private String currency;

    @Column(name = "return_url", nullable = false, length = 2048)
    private String returnUrl;

    @Column(name = "status", nullable = false, length = 32)
    private String status;

    @Column(name = "transaction_id")
    private UUID transactionId;

    @Column(name = "customer_id")
    private UUID customerId;

    @Column(name = "expires_at", nullable = false, updatable = false)
    private Instant expiresAt;

    @Column(name = "created_at", nullable = false, updatable = false)
    private Instant createdAt;

    @Column(name = "updated_at", nullable = false)
    private Instant updatedAt;

    protected CheckoutSessionEntity() { }

    public CheckoutSessionEntity(UUID id, UUID merchantId, String externalOrderId, String description,
                                 BigDecimal amount, String currency, String returnUrl,
                                 Instant expiresAt) {
        this.id = id;
        this.merchantId = merchantId;
        this.externalOrderId = externalOrderId;
        this.description = description;
        this.amount = amount;
        this.currency = currency;
        this.returnUrl = returnUrl;
        this.status = "CREATED";
        this.expiresAt = expiresAt;
        this.createdAt = Instant.now();
        this.updatedAt = this.createdAt;
    }

    public UUID getId() { return id; }
    public UUID getMerchantId() { return merchantId; }
    public String getExternalOrderId() { return externalOrderId; }
    public String getDescription() { return description; }
    public BigDecimal getAmount() { return amount; }
    public String getCurrency() { return currency; }
    public String getReturnUrl() { return returnUrl; }
    public String getStatus() { return status; }
    public void setStatus(String status) { this.status = status; this.updatedAt = Instant.now(); }
    public UUID getTransactionId() { return transactionId; }
    public void setTransactionId(UUID transactionId) { this.transactionId = transactionId; this.updatedAt = Instant.now(); }
    public UUID getCustomerId() { return customerId; }
    public void setCustomerId(UUID customerId) { this.customerId = customerId; this.updatedAt = Instant.now(); }
    public Instant getExpiresAt() { return expiresAt; }
    public Instant getCreatedAt() { return createdAt; }
    public Instant getUpdatedAt() { return updatedAt; }
}
