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
}
