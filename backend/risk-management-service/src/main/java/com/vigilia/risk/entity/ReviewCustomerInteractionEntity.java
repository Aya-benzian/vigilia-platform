package com.vigilia.risk.entity;

import jakarta.persistence.*;
import com.fasterxml.jackson.annotation.JsonIgnore;
import java.time.Instant;
import java.util.UUID;

@Entity
@Table(name = "review_customer_interactions")
public class ReviewCustomerInteractionEntity {
    @Id @GeneratedValue(strategy = GenerationType.UUID)
    private UUID id;
    @Column(name = "case_id") private UUID caseId;
    @Column(name = "transaction_id", nullable = false) private UUID transactionId;
    @Column(name = "customer_id", nullable = false) private UUID customerId;
    @Column(name = "analyst_id") private UUID analystId;
    @Column(name = "interaction_type", nullable = false) private String interactionType;
    @Column(nullable = false) private String status;
    @Column(name = "verification_method", nullable = false, length = 24) private String verificationMethod = "NOT_APPLICABLE";
    @Column(name = "analyst_message") private String analystMessage;
    @Column(name = "customer_message") private String customerMessage;
    @Column(name = "customer_response") private String customerResponse;
    @Column(name = "resolution_message") private String resolutionMessage;
    @JsonIgnore @Column(name = "otp_hash") private String otpHash;
    @Column(name = "expires_at") private Instant expiresAt;
    @Column(name = "failed_attempts", nullable = false) private int failedAttempts;
    @Column(name = "created_at", nullable = false, updatable = false) private Instant createdAt = Instant.now();
    @Column(name = "responded_at") private Instant respondedAt;
    @Column(name = "resolved_at") private Instant resolvedAt;

    public UUID getId(){return id;} public UUID getCaseId(){return caseId;} public void setCaseId(UUID v){caseId=v;}
    public UUID getTransactionId(){return transactionId;} public void setTransactionId(UUID v){transactionId=v;}
    public UUID getCustomerId(){return customerId;} public void setCustomerId(UUID v){customerId=v;}
    public UUID getAnalystId(){return analystId;} public void setAnalystId(UUID v){analystId=v;}
    public String getInteractionType(){return interactionType;} public void setInteractionType(String v){interactionType=v;}
    public String getStatus(){return status;} public void setStatus(String v){status=v;}
    public String getVerificationMethod(){return verificationMethod;} public void setVerificationMethod(String v){verificationMethod=v;}
    public String getAnalystMessage(){return analystMessage;} public void setAnalystMessage(String v){analystMessage=v;}
    public String getCustomerMessage(){return customerMessage;} public void setCustomerMessage(String v){customerMessage=v;}
    public String getCustomerResponse(){return customerResponse;} public void setCustomerResponse(String v){customerResponse=v;}
    public String getResolutionMessage(){return resolutionMessage;} public void setResolutionMessage(String v){resolutionMessage=v;}
    public String getOtpHash(){return otpHash;} public void setOtpHash(String v){otpHash=v;}
    public Instant getExpiresAt(){return expiresAt;} public void setExpiresAt(Instant v){expiresAt=v;}
    public int getFailedAttempts(){return failedAttempts;} public void setFailedAttempts(int v){failedAttempts=v;}
    public Instant getCreatedAt(){return createdAt;} public void setCreatedAt(Instant v){createdAt=v;} public Instant getRespondedAt(){return respondedAt;} public void setRespondedAt(Instant v){respondedAt=v;}
    public Instant getResolvedAt(){return resolvedAt;} public void setResolvedAt(Instant v){resolvedAt=v;}
}
