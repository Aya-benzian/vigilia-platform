package com.vigilia.risk.dto;

import java.time.Instant;
import java.util.UUID;

/** Stable response for an analyst action; deliberately avoids serializing JPA relationships. */
public class AnalystDecisionResponse {

    private final UUID id;
    private final UUID caseId;
    private final String decision;
    private final String reasonCode;
    private final String notes;
    private final Instant createdAt;
    private final String caseStatus;

    public AnalystDecisionResponse(UUID id, UUID caseId, String decision, String reasonCode,
                                   String notes, Instant createdAt, String caseStatus) {
        this.id = id;
        this.caseId = caseId;
        this.decision = decision;
        this.reasonCode = reasonCode;
        this.notes = notes;
        this.createdAt = createdAt;
        this.caseStatus = caseStatus;
    }

    public UUID getId() { return id; }
    public UUID getCaseId() { return caseId; }
    public String getDecision() { return decision; }
    public String getReasonCode() { return reasonCode; }
    public String getNotes() { return notes; }
    public Instant getCreatedAt() { return createdAt; }
    public String getCaseStatus() { return caseStatus; }
}
