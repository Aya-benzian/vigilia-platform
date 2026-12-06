package com.vigilia.gateway.filter;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.cloud.gateway.filter.GatewayFilterChain;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.mock.http.server.reactive.MockServerHttpRequest;
import org.springframework.mock.web.server.MockServerWebExchange;
import reactor.core.publisher.Mono;
import reactor.test.StepVerifier;

import java.nio.charset.StandardCharsets;

import static org.junit.jupiter.api.Assertions.*;

class RateLimitResponseFilterTest {

    private RateLimitResponseFilter filter;
    private ObjectMapper objectMapper;

    @BeforeEach
    void setUp() {
        objectMapper = new ObjectMapper();
        filter = new RateLimitResponseFilter(objectMapper);
    }

    @Test
    @DisplayName("HTTP 429 converti en JSON ApiErrorResponse avec X-Correlation-Id et en-têtes X-RateLimit-* préservés")
    void testTooManyRequestsProducesJsonApiErrorResponse() throws Exception {
        MockServerHttpRequest request = MockServerHttpRequest.post("/api/v1/auth/login").build();
        MockServerWebExchange exchange = MockServerWebExchange.from(request);
        exchange.getAttributes().put("X-Correlation-Id", "corr-rl-429");

        GatewayFilterChain chain = ex -> {
            ex.getResponse().setStatusCode(HttpStatus.TOO_MANY_REQUESTS);
            ex.getResponse().getHeaders().add("X-RateLimit-Remaining", "0");
            ex.getResponse().getHeaders().add("X-RateLimit-Burst-Capacity", "10");
            ex.getResponse().getHeaders().add("X-RateLimit-Replenish-Rate", "5");
            return ex.getResponse().setComplete();
        };

        StepVerifier.create(filter.filter(exchange, chain))
                .verifyComplete();

        assertEquals(HttpStatus.TOO_MANY_REQUESTS, exchange.getResponse().getStatusCode());
        assertEquals(MediaType.APPLICATION_JSON, exchange.getResponse().getHeaders().getContentType());
        assertEquals("corr-rl-429", exchange.getResponse().getHeaders().getFirst("X-Correlation-Id"));
        assertEquals("0", exchange.getResponse().getHeaders().getFirst("X-RateLimit-Remaining"));
        assertEquals("10", exchange.getResponse().getHeaders().getFirst("X-RateLimit-Burst-Capacity"));
        assertEquals("5", exchange.getResponse().getHeaders().getFirst("X-RateLimit-Replenish-Rate"));

        String body = exchange.getResponse().getBodyAsString().block();
        assertNotNull(body);
        JsonNode json = objectMapper.readTree(body);
        assertEquals(RateLimitResponseFilter.RATE_LIMIT_EXCEEDED_CODE, json.get("code").asText());
        assertEquals(429, json.get("status").asInt());
        assertEquals("corr-rl-429", json.get("correlationId").asText());
        assertFalse(json.get("timestamp").asText().isBlank());
    }

    @Test
    @DisplayName("Réponse 200 OK inchangée par RateLimitResponseFilter")
    void testOkResponseNotAltered() {
        MockServerHttpRequest request = MockServerHttpRequest.get("/api/v1/customers/me").build();
        MockServerWebExchange exchange = MockServerWebExchange.from(request);

        GatewayFilterChain chain = ex -> {
            ex.getResponse().setStatusCode(HttpStatus.OK);
            byte[] payload = "{\"ok\":true}".getBytes(StandardCharsets.UTF_8);
            return ex.getResponse().writeWith(Mono.just(ex.getResponse().bufferFactory().wrap(payload)));
        };

        StepVerifier.create(filter.filter(exchange, chain))
                .verifyComplete();

        assertEquals(HttpStatus.OK, exchange.getResponse().getStatusCode());
        assertEquals("{\"ok\":true}", exchange.getResponse().getBodyAsString().block());
    }
}
