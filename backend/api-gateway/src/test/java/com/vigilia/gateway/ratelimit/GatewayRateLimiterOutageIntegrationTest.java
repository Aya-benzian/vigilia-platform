package com.vigilia.gateway.ratelimit;

import com.sun.net.httpserver.HttpServer;
import com.vigilia.gateway.security.JwksClient;
import io.jsonwebtoken.Jwts;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.MethodOrderer;
import org.junit.jupiter.api.Order;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestMethodOrder;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.actuate.observability.AutoConfigureObservability;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.reactive.server.WebTestClient;
import org.testcontainers.containers.GenericContainer;
import org.testcontainers.utility.DockerImageName;

import java.io.IOException;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.interfaces.RSAPrivateKey;
import java.security.interfaces.RSAPublicKey;
import java.time.Duration;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.Date;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;

@Tag("integration")
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
@AutoConfigureObservability
@TestMethodOrder(MethodOrderer.OrderAnnotation.class)
class GatewayRateLimiterOutageIntegrationTest {

    static final GenericContainer<?> REDIS = new GenericContainer<>(DockerImageName.parse("redis:7-alpine"))
            .withExposedPorts(6379);

    private static HttpServer mockDownstream;
    private static int mockDownstreamPort;

    static {
        REDIS.start();
        try {
            mockDownstream = HttpServer.create(new InetSocketAddress(0), 0);
            mockDownstream.createContext("/", exchange -> {
                byte[] response = "{\"status\":\"ok\"}".getBytes(StandardCharsets.UTF_8);
                exchange.getResponseHeaders().add("Content-Type", "application/json");
                exchange.sendResponseHeaders(200, response.length);
                try (OutputStream os = exchange.getResponseBody()) {
                    os.write(response);
                }
            });
            mockDownstream.start();
            mockDownstreamPort = mockDownstream.getAddress().getPort();
        } catch (IOException e) {
            throw new IllegalStateException("Failed to start downstream stub server", e);
        }
    }

    @AfterAll
    static void tearDown() {
        if (mockDownstream != null) {
            mockDownstream.stop(0);
        }
        if (REDIS.isRunning()) {
            REDIS.stop();
        }
    }

    @DynamicPropertySource
    static void registerProperties(DynamicPropertyRegistry registry) {
        String baseUrl = "http://localhost:" + mockDownstreamPort;
        registry.add("spring.data.redis.host", REDIS::getHost);
        registry.add("spring.data.redis.port", () -> REDIS.getMappedPort(6379));
        registry.add("spring.data.redis.password", () -> "");
        registry.add("spring.data.redis.timeout", () -> "500ms");
        registry.add("spring.data.redis.connect-timeout", () -> "500ms");
        // Keep trusted-proxies empty (default) to verify direct client header spoofing protection end-to-end
        registry.add("AUTH_SERVICE_URL", () -> baseUrl);
        registry.add("TRANSACTION_SERVICE_URL", () -> baseUrl);
        registry.add("CUSTOMER_SERVICE_URL", () -> baseUrl);
        registry.add("RISK_SERVICE_URL", () -> baseUrl);
        registry.add("NOTIFICATION_SERVICE_URL", () -> baseUrl);
    }

    @Autowired
    private WebTestClient webTestClient;

    @Autowired
    private JwksClient jwksClient;

    private RSAPrivateKey privateKey;
    private final String keyId = "outage-kid-1";

    @BeforeEach
    void setUpKeys() throws Exception {
        this.webTestClient = this.webTestClient.mutate()
                .responseTimeout(Duration.ofSeconds(15))
                .build();
        KeyPairGenerator kpg = KeyPairGenerator.getInstance("RSA");
        kpg.initialize(2048);
        KeyPair kp = kpg.generateKeyPair();
        this.privateKey = (RSAPrivateKey) kp.getPrivate();
        jwksClient.cacheKey(keyId, (RSAPublicKey) kp.getPublic());
    }

    private String signToken(String userId) {
        return Jwts.builder()
                .header().keyId(keyId).type("JWT").and()
                .subject(userId)
                .issuer("vigilia-auth")
                .claim("email", userId + "@vigilia.test")
                .claim("role", "CUSTOMER")
                .issuedAt(Date.from(Instant.now()))
                .expiration(Date.from(Instant.now().plus(10, ChronoUnit.MINUTES)))
                .signWith(privateKey, Jwts.SIG.RS256)
                .compact();
    }

    @Test
    @Order(1)
    @DisplayName("Client direct sans proxy de confiance : faux X-Real-IP et X-Forwarded-For ignorés")
    void directClientCannotBypassIpBucketWithSpoofedHeaders() {
        String firstRemaining = webTestClient.post()
                .uri("/api/v1/auth/login")
                .header("X-Real-IP", "203.0.113.101")
                .header("X-Forwarded-For", "203.0.113.101")
                .exchange()
                .expectStatus().isOk()
                .returnResult(String.class)
                .getResponseHeaders()
                .getFirst("X-RateLimit-Remaining");

        String secondRemaining = webTestClient.post()
                .uri("/api/v1/auth/login")
                .header("X-Real-IP", "203.0.113.202")
                .header("X-Forwarded-For", "203.0.113.202")
                .exchange()
                .expectStatus().isOk()
                .returnResult(String.class)
                .getResponseHeaders()
                .getFirst("X-RateLimit-Remaining");

        assertNotNull(firstRemaining);
        assertNotNull(secondRemaining);
        assertEquals(Integer.parseInt(firstRemaining) - 1, Integer.parseInt(secondRemaining),
                "Spoofed headers must not create separate buckets when remoteAddress is untrusted");
    }

    @Test
    @Order(2)
    @DisplayName("Panne Redis : fail-closed (503) sur Auth & Transactions, fail-open (200) sur Customers/Risk/Notifications")
    void hybridBehaviorWhenRedisIsUnavailable() {
        REDIS.stop();

        // 1. Auth -> FAIL-CLOSED (503)
        webTestClient.post()
                .uri("/api/v1/auth/login")
                .header("X-Correlation-Id", "corr-redis-down-auth")
                .exchange()
                .expectStatus().isEqualTo(HttpStatus.SERVICE_UNAVAILABLE)
                .expectHeader().valueEquals("X-Correlation-Id", "corr-redis-down-auth")
                .expectBody()
                .jsonPath("$.code").isEqualTo("SERVICE_UNAVAILABLE")
                .jsonPath("$.status").isEqualTo(503)
                .jsonPath("$.correlationId").isEqualTo("corr-redis-down-auth");

        String token = signToken(UUID.randomUUID().toString());

        // 2. Transactions -> FAIL-CLOSED (503)
        webTestClient.post()
                .uri("/api/v1/transactions")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + token)
                .header("X-Correlation-Id", "corr-redis-down-txn")
                .exchange()
                .expectStatus().isEqualTo(HttpStatus.SERVICE_UNAVAILABLE)
                .expectHeader().valueEquals("X-Correlation-Id", "corr-redis-down-txn")
                .expectBody()
                .jsonPath("$.code").isEqualTo("SERVICE_UNAVAILABLE")
                .jsonPath("$.status").isEqualTo(503)
                .jsonPath("$.correlationId").isEqualTo("corr-redis-down-txn");

        // 3. Customers, Risk, Notifications -> FAIL-OPEN (200)
        webTestClient.get()
                .uri("/api/v1/customers/me")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + token)
                .exchange()
                .expectStatus().isOk();

        webTestClient.get()
                .uri("/api/v1/risk/stats")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + token)
                .exchange()
                .expectStatus().isOk();

        webTestClient.get()
                .uri("/api/v1/notifications")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + token)
                .exchange()
                .expectStatus().isOk();

        // 4. Gateway readiness/health remains UP while /actuator/ratelimit and Prometheus report Redis DOWN
        webTestClient.get()
                .uri("/actuator/health")
                .exchange()
                .expectStatus().isOk()
                .expectBody()
                .jsonPath("$.status").isEqualTo("UP");

        webTestClient.get()
                .uri("/actuator/health/readiness")
                .exchange()
                .expectStatus().isOk()
                .expectBody()
                .jsonPath("$.status").isEqualTo("UP");

        webTestClient.get()
                .uri("/actuator/ratelimit")
                .exchange()
                .expectStatus().isOk()
                .expectBody()
                .jsonPath("$.redis").isEqualTo("DOWN")
                .jsonPath("$.lastObservedAvailable").isEqualTo(false);

        webTestClient.get()
                .uri("/actuator/prometheus")
                .exchange()
                .expectStatus().isOk()
                .expectBody(String.class)
                .value(body -> {
                    assertTrue(body.contains("vigilia_gateway_ratelimit_redis_errors_total"));
                    assertTrue(body.contains("vigilia_gateway_ratelimit_redis_up"));
                });
    }
}
