package com.vigilia.gateway.filter;

import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.cloud.gateway.support.ConfigurationService;
import org.springframework.data.redis.core.ReactiveStringRedisTemplate;
import org.springframework.data.redis.core.script.RedisScript;
import reactor.test.StepVerifier;

import java.util.List;
import java.util.Set;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.mock;

class ResilientRedisRateLimiterTest {

    @Test
    @DisplayName("handleRedisFailure avec routeId null et TrustedProxyIpResolver.parseIpLiteral cas limites")
    @SuppressWarnings("unchecked")
    void nullRouteIdAndParseIpLiteralEdgeCases() {
        ReactiveStringRedisTemplate redisTemplate = mock(ReactiveStringRedisTemplate.class);
        RedisScript<List<Long>> script = mock(RedisScript.class);
        ConfigurationService configurationService = mock(ConfigurationService.class);
        SimpleMeterRegistry meterRegistry = new SimpleMeterRegistry();

        ResilientRedisRateLimiter limiter = new ResilientRedisRateLimiter(
                redisTemplate, script, configurationService, Set.of("auth-service-route"), meterRegistry);

        StepVerifier.create(limiter.handleRedisFailure(null, new RuntimeException("boom")))
                .assertNext(response -> assertTrue(response.isAllowed()))
                .verifyComplete();

        assertEquals(1.0, meterRegistry.get(ResilientRedisRateLimiter.REDIS_ERROR_METRIC)
                .tag("route", "unknown")
                .tag("policy", "fail-open")
                .counter()
                .count());

        assertNull(TrustedProxyIpResolver.parseIpLiteral(null));
        assertNull(TrustedProxyIpResolver.parseIpLiteral("  "));
        assertNull(TrustedProxyIpResolver.parseIpLiteral("[]"));
    }
}
