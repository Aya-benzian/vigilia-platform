package com.vigilia.notification.service;

import com.vigilia.notification.entity.NotificationEntity;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.sun.net.httpserver.HttpServer;
import org.junit.jupiter.api.Test;

import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.TimeUnit;

import static org.assertj.core.api.Assertions.assertThat;

class BrevoEmailServiceTest {

    private final ObjectMapper objectMapper = new ObjectMapper();

    @Test
    void sendsEscapedHtmlEmailUsingMetadataAddress() throws Exception {
        CountDownLatch requestReceived = new CountDownLatch(4);
        CopyOnWriteArrayList<String> requestBodies = new CopyOnWriteArrayList<>();
        HttpServer server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/smtp/email", exchange -> {
            requestBodies.add(new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8));
            exchange.sendResponseHeaders(201, -1);
            exchange.close();
            requestReceived.countDown();
        });
        server.start();

        try {
            BrevoEmailService service = new BrevoEmailService(
                    null,
                    true,
                    "http://127.0.0.1:" + server.getAddress().getPort() + "/smtp/email",
                    " test-api-key ",
                    " alerts@vigilia.test ",
                    "Vigilia Security",
                    "", "", "");
            for (String severity : new String[] {"CRITICAL", "WARNING", "SUCCESS", "INFO"}) {
                NotificationEntity notification = new NotificationEntity();
                notification.setId(UUID.randomUUID());
                notification.setUserId(UUID.randomUUID());
                notification.setCategory("SECURITY <alert>");
                notification.setSeverity(severity);
                notification.setTitle("<Account> locked");
                notification.setMessage("Review & confirm \"your identity\".");
                service.sendNotificationEmailAsync(notification, Map.of("email", " analyst@vigilia.test "));
            }

            assertThat(requestReceived.await(3, TimeUnit.SECONDS)).isTrue();
            var payload = objectMapper.readTree(requestBodies.get(0));
            assertThat(payload.path("to").get(0).path("email").asText()).isEqualTo("analyst@vigilia.test");
            assertThat(payload.path("subject").asText()).isEqualTo("[Vigilia] <Account> locked");
            String html = requestBodies.stream().map(body -> {
                try {
                    return objectMapper.readTree(body).path("htmlContent").asText();
                } catch (Exception e) {
                    throw new IllegalStateException(e);
                }
            }).reduce("", String::concat);
            assertThat(html)
                    .contains("background:#dc2626")
                    .contains("background:#d97706")
                    .contains("background:#059669")
                    .contains("background:#2563eb")
                    .contains("SECURITY &lt;alert&gt;")
                    .contains("&lt;Account&gt; locked")
                    .contains("Review &amp; confirm &quot;your identity&quot;.");
        } finally {
            server.stop(0);
        }
    }

    @Test
    void skipsEmailWhenDeliveryIsDisabledOrRequiredSettingsAreMissing() {
        NotificationEntity notification = new NotificationEntity();
        notification.setUserId(UUID.randomUUID());

        new BrevoEmailService(null, false, "http://127.0.0.1", "key", "sender@test", "Vigilia", "", "", "")
                .sendNotificationEmailAsync(notification, null);
        new BrevoEmailService(null, true, "http://127.0.0.1", " ", "sender@test", "Vigilia", "", "", "")
                .sendNotificationEmailAsync(notification, null);
        new BrevoEmailService(null, true, "http://127.0.0.1", "key", " ", "Vigilia", "", "", "")
                .sendNotificationEmailAsync(notification, null);
    }

    @Test
    void sendReviewVerificationCode_resolvesRecipientFromAuthOrCustomerAndHandlesFailures() throws Exception {
        UUID authUserId = UUID.randomUUID();
        UUID customerUserId = UUID.randomUUID();
        UUID syntheticUserId = UUID.randomUUID();
        UUID txId = UUID.randomUUID();
        CopyOnWriteArrayList<String> sentBodies = new CopyOnWriteArrayList<>();

        HttpServer server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/api/v1/auth/internal/users/", exchange -> {
            String path = exchange.getRequestURI().getPath();
            if (path.contains(authUserId.toString())) {
                byte[] resp = "{\"data\":{\"email\":\"real.user@vigilia.test\"}}".getBytes(StandardCharsets.UTF_8);
                exchange.getResponseHeaders().add("Content-Type", "application/json");
                exchange.sendResponseHeaders(200, resp.length);
                exchange.getResponseBody().write(resp);
            } else {
                exchange.sendResponseHeaders(404, -1);
            }
            exchange.close();
        });
        server.createContext("/internal/customers/", exchange -> {
            String path = exchange.getRequestURI().getPath();
            String email = path.contains(syntheticUserId.toString()) ? "user@example.com" : "fallback@vigilia.test";
            byte[] resp = ("{\"data\":{\"email\":\"" + email + "\"}}").getBytes(StandardCharsets.UTF_8);
            exchange.getResponseHeaders().add("Content-Type", "application/json");
            exchange.sendResponseHeaders(200, resp.length);
            exchange.getResponseBody().write(resp);
            exchange.close();
        });
        server.createContext("/smtp/email", exchange -> {
            sentBodies.add(new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8));
            exchange.sendResponseHeaders(201, -1);
            exchange.close();
        });
        server.createContext("/smtp/fail", exchange -> {
            exchange.sendResponseHeaders(500, -1);
            exchange.close();
        });
        server.start();

        try {
            String baseUrl = "http://127.0.0.1:" + server.getAddress().getPort();
            BrevoEmailService service = new BrevoEmailService(
                    null, true, baseUrl + "/smtp/email", "api-key", "alerts@vigilia.test", "Vigilia",
                    baseUrl, baseUrl, "internal-token");

            assertThat(service.sendReviewVerificationCode(authUserId, txId, "123456")).isTrue();
            assertThat(service.sendReviewVerificationCode(customerUserId, txId, "654321")).isTrue();
            assertThat(service.sendReviewVerificationCode(syntheticUserId, txId, "000000")).isFalse();
            assertThat(service.sendReviewVerificationCode(null, txId, "000000")).isFalse();
            assertThat(sentBodies).hasSize(2);
            assertThat(sentBodies.get(0)).contains("real.user@vigilia.test").contains("123456");
            assertThat(sentBodies.get(1)).contains("fallback@vigilia.test").contains("654321");

            BrevoEmailService disabled = new BrevoEmailService(
                    null, false, baseUrl + "/smtp/email", "api-key", "alerts@vigilia.test", "Vigilia",
                    baseUrl, baseUrl, "internal-token");
            assertThat(disabled.sendReviewVerificationCode(authUserId, txId, "123456")).isFalse();

            BrevoEmailService failing = new BrevoEmailService(
                    null, true, baseUrl + "/smtp/fail", "api-key", "alerts@vigilia.test", "Vigilia",
                    baseUrl, baseUrl, "internal-token");
            assertThat(failing.sendReviewVerificationCode(authUserId, txId, "123456")).isFalse();
        } finally {
            server.stop(0);
        }
    }
}
