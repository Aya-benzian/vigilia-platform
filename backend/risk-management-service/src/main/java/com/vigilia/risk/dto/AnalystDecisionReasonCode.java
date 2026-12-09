package com.vigilia.risk.dto;

import java.util.Set;
import java.util.Locale;

/** Reason codes offered by the analyst decision form. */
public final class AnalystDecisionReasonCode {

    private static final Set<String> ALLOWED = Set.of(
            "CUSTOMER_CONFIRMED",
            "CUSTOMER_DENIED",
            "IDENTITY_VERIFIED",
            "KNOWN_MERCHANT",
            "NORMAL_SPENDING_PATTERN",
            "FRAUD_INDICATORS",
            "SUSPICIOUS_PATTERN",
            "POLICY_VIOLATION",
            "INSUFFICIENT_EVIDENCE",
            "OTHER",
            // Keep codes already used by older clients/API integrations valid.
            "VERIFIED_CLIENT",
            "VELOCITY_RISK"
    );

    private AnalystDecisionReasonCode() {}

    public static boolean isAllowed(String code) {
        return code != null && ALLOWED.contains(code.trim().toUpperCase(Locale.ROOT));
    }
}
