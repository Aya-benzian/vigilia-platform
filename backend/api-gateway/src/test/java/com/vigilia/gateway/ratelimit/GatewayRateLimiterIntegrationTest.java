package com.vigilia.gateway.ratelimit;

import com.sun.net.httpserver.HttpServer;
import com.vigilia.gateway.security.JwksClient;
import io.jsonwebtoken.Jwts;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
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
import java.util.ArrayList;
import java.util.Date;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.function.IntFunction;

import static org.junit.jupiter.api.Assertions.*;

@Tag("integration")
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
@AutoConfigureObservability
class GatewayRateLimiterIntegrationTest {

    static final GenericContainer<?> REDIS = new GenericContainer<>(DockerImageName.parse("redis:7-alpine"))
            .withExposedPorts(6379);

    private static HttpServer mockDownstream;
    private static int mockDownstreamPort;

    static {
        REDIS.start();
        try {
            mockDownstream = HttpServer.create(new InetSocketAddress(0), 0);
            mockDownstream.createContext("/", exchange -> {
                String forwardedUserId = exchange.getRequestHeaders().getFirst("X-User-Id");
                String safeUserId = forwardedUserId != null ? forwardedUserId.replace("\"", "") : "";
                String body = "{\"status\":\"ok\",\"forwardedUserId\":\"" + safeUserId + "\"}";
                byte[] response = body.getBytes(StandardCharsets.UTF_8);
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
    static void stopMockDownstream() {
        if (mockDownstream != null) {
            mockDownstream.stop(0);
        }
    }

    @DynamicPropertySource
    static void registerProperties(DynamicPropertyRegistry registry) {
        String baseUrl = "http://localhost:" + mockDownstreamPort;
        registry.add("spring.data.redis.host", REDIS::getHost);
        registry.add("spring.data.redis.port", () -> REDIS.getMappedPort(6379));
        registry.add("spring.data.redis.password", () -> "");
        // Allow local test client (127.0.0.1) as trusted proxy so each test isolates its simulated client IP
        registry.add("vigilia.ratelimit.trusted-proxies", () -> "127.0.0.1/32,::1/128");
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
    private final String keyId = "integration-kid-1";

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
    @DisplayName("Auth /api/v1/auth/login (5 req/s, burst 10) : dépassement retourne 429 JSON ApiErrorResponse")
    void authBurstExceedsLimitReturns429() throws Exception {
        webTestClient.post()
                .uri("/api/v1/auth/login")
                .header("X-Real-IP", "198.51.100.1")
                .exchange()
                .expectStatus().isOk()
                .expectHeader().valueEquals("X-RateLimit-Replenish-Rate", "5")
                .expectHeader().valueEquals("X-RateLimit-Burst-Capacity", "10");

        String clientIp = "198.51.100.10";
        List<Integer> statuses = fireConcurrentRequests(16, i ->
                webTestClient.post()
                        .uri("/api/v1/auth/login")
                        .header("X-Real-IP", clientIp)
                        .exchange()
                        .returnResult(String.class)
                        .getStatus()
                        .value()
        );

        long tooManyCount = statuses.stream().filter(s -> s == 429).count();
        assertTrue(tooManyCount >= 4, "Expected HTTP 429 responses after burst=10, got " + tooManyCount);

        webTestClient.post()
                .uri("/api/v1/auth/login")
                .header("X-Real-IP", clientIp)
                .header("X-Correlation-Id", "corr-auth-burst-429")
                .exchange()
                .expectStatus().isEqualTo(HttpStatus.TOO_MANY_REQUESTS)
                .expectHeader().valueEquals("X-RateLimit-Remaining", "0")
                .expectHeader().valueEquals("X-RateLimit-Burst-Capacity", "10")
                .expectHeader().valueEquals("X-RateLimit-Replenish-Rate", "5")
                .expectHeader().valueEquals("X-Correlation-Id", "corr-auth-burst-429")
                .expectBody()
                .jsonPath("$.code").isEqualTo("RATE_LIMIT_EXCEEDED")
                .jsonPath("$.status").isEqualTo(429)
                .jsonPath("$.correlationId").isEqualTo("corr-auth-burst-429");
    }

    @Test
    @DisplayName("JWKS /.well-known/jwks.json reste accessible sans aucune limitation")
    void jwksRouteIsNotRateLimited() {
        String clientIp = "198.51.100.20";

        for (int i = 0; i < 15; i++) {
            webTestClient.get()
                    .uri("/.well-known/jwks.json")
                    .header("X-Real-IP", clientIp)
                    .exchange()
                    .expectStatus().isOk()
                    .expectHeader().doesNotExist("X-RateLimit-Remaining");
        }
    }

    @Test
    @DisplayName("Transactions (10 req/s, burst 20) : compteurs indépendants par utilisateur et protection anti-usurpation X-User-Id")
    void transactionRateLimitIsolatedPerUserAndAntiSpoofed() throws Exception {
        String sharedIp = "198.51.100.30";
        String userA = UUID.randomUUID().toString();
        String userB = UUID.randomUUID().toString();
        String tokenA = signToken(userA);
        String tokenB = signToken(userB);

        // Client injecting fake X-User-Id without JWT is rejected 401
        webTestClient.post()
                .uri("/api/v1/transactions")
                .header("X-User-Id", userB)
                .header("X-Real-IP", sharedIp)
                .exchange()
                .expectStatus().isUnauthorized();

        // Client injecting fake X-User-Id WITH valid JWT for userA gets X-User-Id replaced with userA
        webTestClient.post()
                .uri("/api/v1/transactions")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + tokenA)
                .header("X-User-Id", userB)
                .header("X-Real-IP", sharedIp)
                .exchange()
                .expectStatus().isOk()
                .expectHeader().valueEquals("X-RateLimit-Replenish-Rate", "10")
                .expectHeader().valueEquals("X-RateLimit-Burst-Capacity", "20")
                .expectBody()
                .jsonPath("$.forwardedUserId").isEqualTo(userA);

        List<Integer> statuses = fireConcurrentRequests(28, i ->
                webTestClient.post()
                        .uri("/api/v1/transactions")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + tokenA)
                        .header("X-Real-IP", sharedIp)
                        .exchange()
                        .returnResult(String.class)
                        .getStatus()
                        .value()
        );

        long tooManyCount = statuses.stream().filter(s -> s == 429).count();
        assertTrue(tooManyCount >= 1, "Expected HTTP 429 responses for userA, got " + tooManyCount);

        webTestClient.post()
                .uri("/api/v1/transactions")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + tokenA)
                .header("X-Real-IP", sharedIp)
                .exchange()
                .expectStatus().isEqualTo(HttpStatus.TOO_MANY_REQUESTS)
                .expectHeader().valueEquals("X-RateLimit-Remaining", "0")
                .expectBody()
                .jsonPath("$.code").isEqualTo("RATE_LIMIT_EXCEEDED");

        // User B from the exact same IP still has an independent bucket
        webTestClient.post()
                .uri("/api/v1/transactions")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + tokenB)
                .header("X-Real-IP", sharedIp)
                .exchange()
                .expectStatus().isOk()
                .expectHeader().value("X-RateLimit-Remaining", val -> assertTrue(Integer.parseInt(val) >= 0))
                .expectBody()
                .jsonPath("$.forwardedUserId").isEqualTo(userB);
    }

    @Test
    @DisplayName("Customers, Risk et Notifications : 20 req/s, burst 40 et dépassement à 429")
    void standardRoutesEnforce20RpsAnd40Burst() throws Exception {
        assertRouteBurstLimit("/api/v1/customers/me", "20", "40");
        assertRouteBurstLimit("/api/v1/risk/stats", "20", "40");
        assertRouteBurstLimit("/api/v1/notifications", "20", "40");
    }

    @Test
    @DisplayName("Actuator health/readiness, /actuator/ratelimit et métriques Prometheus")
    void actuatorAndPrometheusExposeRateLimiterStatus() {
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
                .jsonPath("$.redis").isEqualTo("UP")
                .jsonPath("$.lastObservedAvailable").isEqualTo(true);

        webTestClient.get()
                .uri("/actuator/prometheus")
                .exchange()
                .expectStatus().isOk()
                .expectBody(String.class)
                .value(body -> assertTrue(body.contains("vigilia_gateway_ratelimit_redis_up")));
    }

    private void assertRouteBurstLimit(String path, String expectedReplenish, String expectedBurst) throws Exception {
        String userId = UUID.randomUUID().toString();
        String token = signToken(userId);
        String clientIp = "198.51.100.40";

        webTestClient.get()
                .uri(path)
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + token)
                .header("X-Real-IP", clientIp)
                .exchange()
                .expectStatus().isOk()
                .expectHeader().valueEquals("X-RateLimit-Replenish-Rate", expectedReplenish)
                .expectHeader().valueEquals("X-RateLimit-Burst-Capacity", expectedBurst);

        List<Integer> statuses = fireConcurrentRequests(80, i ->
                webTestClient.get()
                        .uri(path)
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + token)
                        .header("X-Real-IP", clientIp)
                        .exchange()
                        .returnResult(String.class)
                        .getStatus()
                        .value()
        );

        long tooManyCount = statuses.stream().filter(s -> s == 429).count();
        assertTrue(tooManyCount >= 1, "Expected HTTP 429 on " + path + " above burst " + expectedBurst);
    }

    private List<Integer> fireConcurrentRequests(int count, IntFunction<Integer> task)
            throws Exception {
        try (ExecutorService pool = Executors.newFixedThreadPool(Math.min(count, 32))) {
            List<CompletableFuture<Integer>> futures = new ArrayList<>(count);
            for (int i = 0; i < count; i++) {
                final int idx = i;
                futures.add(CompletableFuture.supplyAsync(() -> task.apply(idx), pool));
            }
            CompletableFuture.allOf(futures.toArray(new CompletableFuture[0])).join();
            List<Integer> results = new ArrayList<>(count);
            for (CompletableFuture<Integer> future : futures) {
                results.add(future.get());
            }
            return results;
        }
    }
}
