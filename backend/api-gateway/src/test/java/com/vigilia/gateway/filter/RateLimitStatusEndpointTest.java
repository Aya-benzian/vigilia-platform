package com.vigilia.gateway.filter;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.data.redis.connection.ReactiveRedisConnection;
import org.springframework.data.redis.connection.ReactiveRedisConnectionFactory;
import reactor.core.publisher.Mono;
import reactor.test.StepVerifier;

import java.util.List;
import java.util.Set;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

class RateLimitStatusEndpointTest {

    @SuppressWarnings("unchecked")
    private <T> ObjectProvider<T> providerOf(T value) {
        ObjectProvider<T> provider = mock(ObjectProvider.class);
        when(provider.getIfAvailable()).thenReturn(value);
        return provider;
    }

    @Test
    @DisplayName("/actuator/ratelimit retourne UP quand Redis répond PONG")
    void statusReturnsUpWhenRedisPingsPong() {
        ReactiveRedisConnectionFactory factory = mock(ReactiveRedisConnectionFactory.class);
        ReactiveRedisConnection connection = mock(ReactiveRedisConnection.class);
        when(factory.getReactiveConnection()).thenReturn(connection);
        when(connection.ping()).thenReturn(Mono.just("PONG"));

        ResilientRedisRateLimiter limiter = mock(ResilientRedisRateLimiter.class);
        when(limiter.isRedisAvailable()).thenReturn(true);
        when(limiter.getFailClosedRouteIds()).thenReturn(Set.of("auth-service-route", "transaction-service-route"));

        TrustedProxyIpResolver ipResolver = new TrustedProxyIpResolver(List.of("10.0.0.0/8"));
        RateLimitStatusEndpoint endpoint = new RateLimitStatusEndpoint(
                providerOf(limiter), providerOf(factory), providerOf(ipResolver));

        StepVerifier.create(endpoint.status())
                .assertNext(details -> {
                    assertEquals("UP", details.get("redis"));
                    assertEquals(true, details.get("lastObservedAvailable"));
                    assertEquals(Set.of("auth-service-route", "transaction-service-route"),
                            details.get("failClosedRoutes"));
                    assertEquals(1, details.get("trustedProxiesCount"));
                })
                .verifyComplete();
    }

    @Test
    @DisplayName("/actuator/ratelimit retourne DOWN quand le ping Redis échoue")
    void statusReturnsDownWhenRedisPingFails() {
        ReactiveRedisConnectionFactory factory = mock(ReactiveRedisConnectionFactory.class);
        ReactiveRedisConnection connection = mock(ReactiveRedisConnection.class);
        when(factory.getReactiveConnection()).thenReturn(connection);
        when(connection.ping()).thenReturn(Mono.error(new RuntimeException("Connection refused")));

        ResilientRedisRateLimiter limiter = mock(ResilientRedisRateLimiter.class);
        when(limiter.isRedisAvailable()).thenReturn(false);
        when(limiter.getFailClosedRouteIds()).thenReturn(Set.of("auth-service-route"));

        RateLimitStatusEndpoint endpoint = new RateLimitStatusEndpoint(
                providerOf(limiter), providerOf(factory), providerOf(new TrustedProxyIpResolver(List.of())));

        StepVerifier.create(endpoint.status())
                .assertNext(details -> {
                    assertEquals("DOWN", details.get("redis"));
                    assertEquals(false, details.get("lastObservedAvailable"));
                    assertEquals(0, details.get("trustedProxiesCount"));
                })
                .verifyComplete();
    }

    @Test
    @DisplayName("/actuator/ratelimit gère l'absence de factory, limiter ou ipResolver (UNKNOWN)")
    void statusHandlesMissingBeansGracefully() {
        RateLimitStatusEndpoint endpoint = new RateLimitStatusEndpoint(
                providerOf(null), providerOf(null), providerOf(null));

        StepVerifier.create(endpoint.status())
                .assertNext(details -> {
                    assertEquals("UNKNOWN", details.get("redis"));
                    assertEquals(true, details.get("lastObservedAvailable"));
                    assertEquals(Set.of(), details.get("failClosedRoutes"));
                    assertEquals(0, details.get("trustedProxiesCount"));
                })
                .verifyComplete();
    }
}
