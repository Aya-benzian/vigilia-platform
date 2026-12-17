package com.vigilia.transaction.entity;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.Table;

import java.math.BigDecimal;
import java.util.UUID;

/** Immutable catalog snapshot displayed for a hosted checkout session. */
@Entity
@Table(name = "checkout_session_items", schema = "transaction")
public class CheckoutSessionItemEntity {

    @Id
    @GeneratedValue(strategy = GenerationType.UUID)
    @Column(name = "id", nullable = false, updatable = false)
    private UUID id;

    @Column(name = "session_id", nullable = false, updatable = false)
    private UUID sessionId;

    @Column(name = "position", nullable = false, updatable = false)
    private int position;

    @Column(name = "product_id", length = 100, updatable = false)
    private String productId;

    @Column(name = "name", nullable = false, length = 200, updatable = false)
    private String name;

    @Column(name = "quantity", nullable = false, updatable = false)
    private int quantity;

    @Column(name = "unit_amount", nullable = false, precision = 18, scale = 2, updatable = false)
    private BigDecimal unitAmount;

    @Column(name = "image_url", length = 2048, updatable = false)
    private String imageUrl;

    protected CheckoutSessionItemEntity() { }

    public CheckoutSessionItemEntity(UUID sessionId, int position, String productId, String name,
                                     int quantity, BigDecimal unitAmount, String imageUrl) {
        this.sessionId = sessionId;
        this.position = position;
        this.productId = productId;
        this.name = name;
        this.quantity = quantity;
        this.unitAmount = unitAmount;
        this.imageUrl = imageUrl;
    }

    public UUID getId() { return id; }
    public UUID getSessionId() { return sessionId; }
    public int getPosition() { return position; }
    public String getProductId() { return productId; }
    public String getName() { return name; }
    public int getQuantity() { return quantity; }
    public BigDecimal getUnitAmount() { return unitAmount; }
    public String getImageUrl() { return imageUrl; }
}
