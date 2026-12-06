package com.vigilia.gateway.filter;

import com.fasterxml.jackson.core.JsonProcessingException;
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
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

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

    @Test
    @DisplayName("setComplete sur 200 OK appelle super.setComplete() sans corps d'erreur")
    void testSetCompleteOnOkResponsePassesThrough() {
        MockServerHttpRequest request = MockServerHttpRequest.get("/api/v1/customers/me").build();
        MockServerWebExchange exchange = MockServerWebExchange.from(request);

        GatewayFilterChain chain = ex -> {
            ex.getResponse().setStatusCode(HttpStatus.OK);
            return ex.getResponse().setComplete();
        };

        StepVerifier.create(filter.filter(exchange, chain))
                .verifyComplete();

        assertEquals(HttpStatus.OK, exchange.getResponse().getStatusCode());
        assertNull(exchange.getResponse().getHeaders().getContentType());
    }

    @Test
    @DisplayName("Résolution correlationId depuis response header, request header, ou UUID généré + fallback JSON")
    void testCorrelationIdFallbackBranchesAndSerializationFallback() throws Exception {
        // 1. Response header fallback
        MockServerWebExchange respHeaderExchange = MockServerWebExchange.from(
                MockServerHttpRequest.post("/api/v1/auth/login").build());
        respHeaderExchange.getResponse().getHeaders().set("X-Correlation-Id", "corr-from-resp");
        StepVerifier.create(filter.filter(respHeaderExchange, ex -> {
            ex.getResponse().setStatusCode(HttpStatus.TOO_MANY_REQUESTS);
            return ex.getResponse().setComplete();
        })).verifyComplete();
        assertEquals("corr-from-resp", respHeaderExchange.getResponse().getHeaders().getFirst("X-Correlation-Id"));

        // 2. Request header fallback (blank attribute ignored)
        MockServerWebExchange reqHeaderExchange = MockServerWebExchange.from(
                MockServerHttpRequest.post("/api/v1/auth/login")
                        .header("X-Correlation-Id", "corr-from-req")
                        .build());
        reqHeaderExchange.getAttributes().put("X-Correlation-Id", "   ");
        StepVerifier.create(filter.filter(reqHeaderExchange, ex -> {
            ex.getResponse().setStatusCode(HttpStatus.TOO_MANY_REQUESTS);
            return ex.getResponse().setComplete();
        })).verifyComplete();
        assertEquals("corr-from-req", reqHeaderExchange.getResponse().getHeaders().getFirst("X-Correlation-Id"));

        // 3. Generated UUID + ObjectMapper JsonProcessingException fallback
        ObjectMapper failingMapper = mock(ObjectMapper.class);
        when(failingMapper.writeValueAsBytes(any())).thenThrow(new JsonProcessingException("mock failure") {});
        RateLimitResponseFilter fallbackFilter = new RateLimitResponseFilter(failingMapper);

        MockServerWebExchange uuidExchange = MockServerWebExchange.from(
                MockServerHttpRequest.post("/api/v1/auth/login").build());
        StepVerifier.create(fallbackFilter.filter(uuidExchange, ex -> {
            ex.getResponse().setStatusCode(HttpStatus.TOO_MANY_REQUESTS);
            return ex.getResponse().setComplete();
        })).verifyComplete();

        String generatedId = uuidExchange.getResponse().getHeaders().getFirst("X-Correlation-Id");
        assertNotNull(generatedId);
        assertFalse(generatedId.isBlank());
        String body = uuidExchange.getResponse().getBodyAsString().block();
        assertNotNull(body);
        assertTrue(body.contains("\"code\":\"RATE_LIMIT_EXCEEDED\""));
        assertTrue(body.contains("\"status\":429"));
    }
}
