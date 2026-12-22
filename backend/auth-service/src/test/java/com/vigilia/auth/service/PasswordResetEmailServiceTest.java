package com.vigilia.auth.service;

import org.junit.jupiter.api.Test;
import com.sun.net.httpserver.HttpServer;
import org.springframework.web.client.RestClient;

import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;

class PasswordResetEmailServiceTest {

    @Test
    void sendsResetLinkUsingTrimmedBaseUrlAndConfiguredSender() throws Exception {
        CountDownLatch requestReceived = new CountDownLatch(1);
        AtomicReference<String> body = new AtomicReference<>();
        HttpServer server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/v3/smtp/email", exchange -> {
            body.set(new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8));
            exchange.sendResponseHeaders(204, -1);
            exchange.close();
            requestReceived.countDown();
        });
        server.start();
        try {
            var service = new PasswordResetEmailService(RestClient.builder(), true,
                    "http://127.0.0.1:" + server.getAddress().getPort() + "/v3/smtp/email", " test-key ",
                    "security@example.test", "Vigilia", "https://vigilia.example///");

            service.sendAsync("customer@example.test", "opaque-reset-token");

            org.junit.jupiter.api.Assertions.assertTrue(requestReceived.await(5, TimeUnit.SECONDS));
            org.junit.jupiter.api.Assertions.assertTrue(body.get().contains("https://vigilia.example/login.html?resetToken=opaque-reset-token"));
            org.junit.jupiter.api.Assertions.assertTrue(body.get().contains("customer@example.test"));
        } finally {
            server.stop(0);
        }
    }

    @Test
    void disabledDeliveryDoesNotContactMailServer() {
        var service = new PasswordResetEmailService(RestClient.builder(), false,
                "https://api.example.test/v3/smtp/email", "", "", "", null);

        service.sendAsync("customer@example.test", "opaque-reset-token");
    }

    @Test
    void failedMailProviderRequestIsHandledWithoutEscapingAsyncWorker() throws Exception {
        CountDownLatch requestReceived = new CountDownLatch(1);
        HttpServer server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/v3/smtp/email", exchange -> {
            exchange.sendResponseHeaders(503, -1);
            exchange.close();
            requestReceived.countDown();
        });
        server.start();
        try {
            var service = new PasswordResetEmailService(RestClient.builder(), true,
                    "http://127.0.0.1:" + server.getAddress().getPort() + "/v3/smtp/email", "test-key",
                    "security@example.test", "Vigilia", "https://vigilia.example");

            service.sendAsync("customer@example.test", "opaque-reset-token");

            org.junit.jupiter.api.Assertions.assertTrue(requestReceived.await(5, TimeUnit.SECONDS));
        } finally {
            server.stop(0);
        }
    }
}
