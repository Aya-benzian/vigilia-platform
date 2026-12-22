package com.vigilia.auth.service;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.MediaType;
import org.springframework.http.client.SimpleClientHttpRequestFactory;
import org.springframework.stereotype.Service;
import org.springframework.web.client.RestClient;

import java.util.List;
import java.util.Map;
import java.time.Duration;
import java.util.concurrent.CompletableFuture;

@Service
public class PasswordResetEmailService {
    private static final Logger log = LoggerFactory.getLogger(PasswordResetEmailService.class);
    private final boolean enabled;
    private final String apiUrl;
    private final String apiKey;
    private final String senderEmail;
    private final String senderName;
    private final String appBaseUrl;
    private final RestClient client;

    public PasswordResetEmailService(RestClient.Builder builder,
            @Value("${brevo.enabled:false}") boolean enabled,
            @Value("${brevo.api.url:https://api.brevo.com/v3/smtp/email}") String apiUrl,
            @Value("${brevo.api.key:}") String apiKey,
            @Value("${brevo.sender.email:}") String senderEmail,
            @Value("${brevo.sender.name:Vigilia Security}") String senderName,
            @Value("${app.base-url:http://localhost:8087}") String appBaseUrl) {
        this.enabled = enabled;
        this.apiUrl = apiUrl;
        this.apiKey = apiKey == null ? "" : apiKey.trim();
        this.senderEmail = senderEmail == null ? "" : senderEmail.trim();
        this.senderName = senderName == null || senderName.isBlank() ? "Vigilia Security" : senderName.trim();
        this.appBaseUrl = trimTrailingSlashes(appBaseUrl);
        SimpleClientHttpRequestFactory requestFactory = new SimpleClientHttpRequestFactory();
        requestFactory.setConnectTimeout(Duration.ofSeconds(4));
        requestFactory.setReadTimeout(Duration.ofSeconds(8));
        this.client = builder.clone().requestFactory(requestFactory).build();
    }

    private String trimTrailingSlashes(String value) {
        if (value == null) return "";
        int end = value.length();
        while (end > 0 && value.charAt(end - 1) == '/') end--;
        return value.substring(0, end);
    }

    public void sendAsync(String email, String rawToken) {
        CompletableFuture.runAsync(() -> send(email, rawToken));
    }

    private boolean send(String email, String rawToken) {
        if (!enabled || apiKey.isBlank() || senderEmail.isBlank() || appBaseUrl.isBlank()) {
            log.warn("Password reset email is not configured; request cannot be delivered");
            return false;
        }
        String resetUrl = appBaseUrl + "/login.html?resetToken=" + rawToken;
        String html = "<div style=\"font-family:Arial,sans-serif;max-width:560px;margin:auto;padding:32px;color:#172b4d\">"
                + "<div style=\"font-size:24px;font-weight:700;color:#0d2137\">Vigilia</div>"
                + "<h1 style=\"font-size:24px;margin:28px 0 12px\">Reset your password</h1>"
                + "<p style=\"line-height:1.6;color:#56687a\">We received a request to reset the password for your Vigilia account. Use the secure link below to choose a new password. This link expires in 30 minutes and can only be used once.</p>"
                + "<p style=\"margin:28px 0\"><a href=\"" + escapeHtml(resetUrl) + "\" style=\"display:inline-block;padding:14px 24px;background:#0d2137;color:#fff;text-decoration:none;border-radius:8px;font-weight:600\">Reset password</a></p>"
                + "<p style=\"line-height:1.6;color:#728394;font-size:13px\">If you did not request this change, you can safely ignore this email. Your password will remain unchanged. For your security, do not forward this link.</p>"
                + "</div>";
        try {
            client.post().uri(apiUrl).contentType(MediaType.APPLICATION_JSON).header("api-key", apiKey)
                    .body(Map.of("sender", Map.of("name", senderName, "email", senderEmail),
                            "to", List.of(Map.of("email", email)),
                            "subject", "Reset your Vigilia password", "htmlContent", html))
                    .retrieve().toBodilessEntity();
            return true;
        } catch (Exception ex) {
            log.warn("Password reset email delivery failed: {}", ex.getMessage());
            return false;
        }
    }

    private String escapeHtml(String value) {
        return value.replace("&", "&amp;").replace("\"", "&quot;").replace("<", "&lt;").replace(">", "&gt;");
    }
}
