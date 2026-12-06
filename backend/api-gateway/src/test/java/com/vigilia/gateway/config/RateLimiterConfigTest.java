package com.vigilia.gateway.config;

import com.vigilia.gateway.exception.RateLimiterUnavailableException;
import com.vigilia.gateway.filter.ResilientRedisRateLimiter;
import com.vigilia.gateway.filter.TrustedProxyIpResolver;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.cloud.gateway.filter.ratelimit.KeyResolver;
import org.springframework.cloud.gateway.filter.ratelimit.RedisRateLimiter;
import org.springframework.cloud.gateway.support.ConfigurationService;
import org.springframework.data.redis.RedisConnectionFailureException;
import org.springframework.data.redis.core.ReactiveStringRedisTemplate;
import org.springframework.data.redis.core.script.RedisScript;
import org.springframework.mock.http.server.reactive.MockServerHttpRequest;
import org.springframework.mock.web.server.MockServerWebExchange;
import reactor.core.publisher.Flux;
import reactor.test.StepVerifier;

import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.util.Arrays;
import java.util.List;
import java.util.Set;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyList;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

class RateLimiterConfigTest {

    private RateLimiterConfig config;
    private TrustedProxyIpResolver trustedProxyIpResolver;
    private KeyResolver userOrIpKeyResolver;
    private KeyResolver ipKeyResolver;

    @BeforeEach
    void setUp() {
        config = new RateLimiterConfig();
        trustedProxyIpResolver = config.trustedProxyIpResolver(List.of("10.244.0.0/16", "172.20.0.5"));
        userOrIpKeyResolver = config.userOrIpKeyResolver(trustedProxyIpResolver);
        ipKeyResolver = config.ipKeyResolver(trustedProxyIpResolver);
    }

    @Test
    @DisplayName("userOrIpKeyResolver retourne user:<id> quand X-User-Id est présent")
    void userOrIpKeyResolverUsesUserIdWhenPresent() {
        MockServerHttpRequest request = MockServerHttpRequest.post("/api/v1/transactions")
                .header("X-User-Id", "  user-123  ")
                .remoteAddress(new InetSocketAddress("198.51.100.10", 12345))
                .build();

        StepVerifier.create(userOrIpKeyResolver.resolve(MockServerWebExchange.from(request)))
                .expectNext("user:user-123")
                .verifyComplete();
    }

    @Test
    @DisplayName("Client direct avec faux X-Real-IP ou faux X-Forwarded-For : headers ignorés, remoteAddress utilisé")
    void directClientCannotSpoofXRealIpOrXForwardedFor() {
        MockServerHttpRequest directWithFakeHeaders = MockServerHttpRequest.post("/api/v1/auth/login")
                .header("X-Real-IP", "1.2.3.4")
                .header("X-Forwarded-For", "5.6.7.8, 9.10.11.12")
                .remoteAddress(new InetSocketAddress("203.0.113.55", 54321))
                .build();

        StepVerifier.create(ipKeyResolver.resolve(MockServerWebExchange.from(directWithFakeHeaders)))
                .expectNext("ip:203.0.113.55")
                .verifyComplete();

        StepVerifier.create(userOrIpKeyResolver.resolve(MockServerWebExchange.from(directWithFakeHeaders)))
                .expectNext("ip:203.0.113.55")
                .verifyComplete();
    }

    @Test
    @DisplayName("Proxy de confiance : extrait X-Real-IP ou épluche X-Forwarded-For de droite à gauche")
    void trustedProxyExtractsValidClientIp() {
        MockServerHttpRequest fromNginx = MockServerHttpRequest.post("/api/v1/auth/login")
                .header("X-Real-IP", "198.51.100.42")
                .header("X-Forwarded-For", "1.1.1.1, 198.51.100.42")
                .remoteAddress(new InetSocketAddress("172.20.0.5", 41234))
                .build();

        StepVerifier.create(ipKeyResolver.resolve(MockServerWebExchange.from(fromNginx)))
                .expectNext("ip:198.51.100.42")
                .verifyComplete();

        MockServerHttpRequest multiHopIngress = MockServerHttpRequest.get("/api/v1/customers/me")
                .header("X-Forwarded-For", "8.8.8.8, 198.51.100.77, 10.244.3.12")
                .remoteAddress(new InetSocketAddress("10.244.1.9", 33210))
                .build();

        StepVerifier.create(userOrIpKeyResolver.resolve(MockServerWebExchange.from(multiHopIngress)))
                .expectNext("ip:198.51.100.77")
                .verifyComplete();
    }

    @Test
    @DisplayName("RemoteAddress sans proxy et fallback sûr sur headers absents ou invalides / XFF malformé")
    void safeFallbacksForMissingOrMalformedHeaders() {
        // RemoteAddress sans proxy
        MockServerHttpRequest noHeaders = MockServerHttpRequest.post("/api/v1/auth/login")
                .header("X-User-Id", "attacker-ignored")
                .remoteAddress(new InetSocketAddress("192.0.2.44", 54321))
                .build();
        StepVerifier.create(ipKeyResolver.resolve(MockServerWebExchange.from(noHeaders)))
                .expectNext("ip:192.0.2.44")
                .verifyComplete();

        // Trusted proxy avec X-Real-IP invalide -> fallback remoteAddress
        MockServerHttpRequest invalidRealIp = MockServerHttpRequest.post("/api/v1/auth/login")
                .header("X-Real-IP", "not-an-ip")
                .remoteAddress(new InetSocketAddress("172.20.0.5", 41234))
                .build();
        StepVerifier.create(ipKeyResolver.resolve(MockServerWebExchange.from(invalidRealIp)))
                .expectNext("ip:172.20.0.5")
                .verifyComplete();

        // Trusted proxy avec chaîne X-Forwarded-For malformée -> aucun contournement, fallback remoteAddress
        MockServerHttpRequest malformedXff = MockServerHttpRequest.post("/api/v1/auth/login")
                .header("X-Forwarded-For", "198.51.100.9, 999.999.999.999")
                .remoteAddress(new InetSocketAddress("10.244.1.9", 41234))
                .build();
        StepVerifier.create(ipKeyResolver.resolve(MockServerWebExchange.from(malformedXff)))
                .expectNext("ip:10.244.1.9")
                .verifyComplete();

        // Sans remoteAddress -> unknown
        MockServerHttpRequest withoutAddr = MockServerHttpRequest.post("/api/v1/auth/login")
                .header("X-Real-IP", "1.2.3.4")
                .build();
        StepVerifier.create(ipKeyResolver.resolve(MockServerWebExchange.from(withoutAddr)))
                .expectNext("ip:unknown")
                .verifyComplete();
    }

    @Test
    @DisplayName("TrustedProxyIpResolver vide par défaut ignore tous les headers de transfert")
    void emptyTrustedProxiesRejectsAllForwardingHeaders() {
        TrustedProxyIpResolver strictResolver = config.trustedProxyIpResolver(List.of());
        KeyResolver strictIpResolver = config.ipKeyResolver(strictResolver);

        MockServerHttpRequest request = MockServerHttpRequest.post("/api/v1/auth/login")
                .header("X-Real-IP", "198.51.100.99")
                .header("X-Forwarded-For", "198.51.100.99")
                .remoteAddress(new InetSocketAddress("10.244.1.9", 41234))
                .build();

        StepVerifier.create(strictIpResolver.resolve(MockServerWebExchange.from(request)))
                .expectNext("ip:10.244.1.9")
                .verifyComplete();
    }

    @Test
    @DisplayName("ResilientRedisRateLimiter applique fail-closed sur Auth & Transactions et fail-open sur Customers/Risk/Notifications")
    @SuppressWarnings("unchecked")
    void resilientRateLimiterHybridOutageBehavior() {
        ReactiveStringRedisTemplate redisTemplate = mock(ReactiveStringRedisTemplate.class);
        RedisScript<List<Long>> script = mock(RedisScript.class);
        ConfigurationService configurationService = mock(ConfigurationService.class);
        SimpleMeterRegistry meterRegistry = new SimpleMeterRegistry();

        when(redisTemplate.execute(any(RedisScript.class), anyList(), anyList()))
                .thenReturn(Flux.error(new RedisConnectionFailureException("Redis down")));

        ResilientRedisRateLimiter rateLimiter = new ResilientRedisRateLimiter(
                redisTemplate,
                script,
                configurationService,
                Set.of("auth-service-route", "transaction-service-route"),
                meterRegistry
        );

        for (String routeId : List.of(
                "auth-service-route",
                "transaction-service-route",
                "customer-service-route",
                "risk-service-route",
                "notification-service-route")) {
            rateLimiter.getConfig().put(routeId,
                    new RedisRateLimiter.Config().setReplenishRate(10).setBurstCapacity(20).setRequestedTokens(1));
        }

        // Fail-closed routes
        StepVerifier.create(rateLimiter.isAllowed("auth-service-route", "ip:10.0.0.1"))
                .expectError(RateLimiterUnavailableException.class)
                .verify();
        StepVerifier.create(rateLimiter.isAllowed("transaction-service-route", "user:u-1"))
                .expectError(RateLimiterUnavailableException.class)
                .verify();

        // Fail-open routes
        StepVerifier.create(rateLimiter.isAllowed("customer-service-route", "user:u-1"))
                .assertNext(response -> assertTrue(response.isAllowed()))
                .verifyComplete();
        StepVerifier.create(rateLimiter.isAllowed("risk-service-route", "user:u-1"))
                .assertNext(response -> assertTrue(response.isAllowed()))
                .verifyComplete();
        StepVerifier.create(rateLimiter.isAllowed("notification-service-route", "user:u-1"))
                .assertNext(response -> assertTrue(response.isAllowed()))
                .verifyComplete();

        assertFalse(rateLimiter.isRedisAvailable());
        assertEquals(0.0, meterRegistry.get(ResilientRedisRateLimiter.REDIS_UP_GAUGE).gauge().value());
        assertEquals(1.0, meterRegistry.get(ResilientRedisRateLimiter.REDIS_ERROR_METRIC)
                .tag("route", "auth-service-route").tag("policy", "fail-closed").counter().count());
        assertEquals(1.0, meterRegistry.get(ResilientRedisRateLimiter.REDIS_ERROR_METRIC)
                .tag("route", "transaction-service-route").tag("policy", "fail-closed").counter().count());
        assertEquals(1.0, meterRegistry.get(ResilientRedisRateLimiter.REDIS_ERROR_METRIC)
                .tag("route", "customer-service-route").tag("policy", "fail-open").counter().count());
        assertEquals(1.0, meterRegistry.get(ResilientRedisRateLimiter.REDIS_ERROR_METRIC)
                .tag("route", "risk-service-route").tag("policy", "fail-open").counter().count());
        assertEquals(1.0, meterRegistry.get(ResilientRedisRateLimiter.REDIS_ERROR_METRIC)
                .tag("route", "notification-service-route").tag("policy", "fail-open").counter().count());
    }

    @Test
    @DisplayName("TrustedProxyIpResolver : IPv6, CIDR partiel (/25), entrées invalides et cas limites")
    void trustedProxyIpResolverCidrAndEdgeCases() throws Exception {
        // Null list and blank entry skipped
        TrustedProxyIpResolver nullListResolver = new TrustedProxyIpResolver(null);
        assertEquals(0, nullListResolver.getTrustedProxyCount());
        assertEquals("unknown", nullListResolver.resolveClientIp(null));
        assertFalse(nullListResolver.isTrustedProxy(null));

        // Partial-byte CIDR (/25) + IPv6 CIDR (fd00::/8) + blank entry
        TrustedProxyIpResolver resolver = new TrustedProxyIpResolver(
                Arrays.asList("  ", "192.168.1.0/25", "fd00::/8", "10.244.0.0/16"));
        assertEquals(3, resolver.getTrustedProxyCount());
        assertTrue(resolver.isTrustedProxy(InetAddress.getByName("192.168.1.10")));
        assertFalse(resolver.isTrustedProxy(InetAddress.getByName("192.168.1.200")));
        assertTrue(resolver.isTrustedProxy(InetAddress.getByName("fd00::1")));
        assertFalse(resolver.isTrustedProxy(InetAddress.getByName("2001:db8::1")));

        // Bracketed IPv6 in X-Real-IP from trusted IPv6 proxy, plus empty XFF segments and trusted-only XFF
        MockServerHttpRequest bracketedIpv6 = MockServerHttpRequest.get("/api/v1/customers/me")
                .header("X-Real-IP", "[2001:db8::1]")
                .remoteAddress(new InetSocketAddress("fd00::1", 443))
                .build();
        assertEquals("2001:db8:0:0:0:0:0:1", resolver.resolveClientIp(bracketedIpv6));

        // X-Real-IP is itself a trusted proxy -> falls back to XFF with empty comma segment
        MockServerHttpRequest trustedRealIpAndXff = MockServerHttpRequest.get("/api/v1/customers/me")
                .header("X-Real-IP", "10.244.0.5")
                .header("X-Forwarded-For", "198.51.100.88, , 10.244.0.9")
                .remoteAddress(new InetSocketAddress("192.168.1.10", 443))
                .build();
        assertEquals("198.51.100.88", resolver.resolveClientIp(trustedRealIpAndXff));

        // All XFF hops are trusted -> falls back to tcpIp
        MockServerHttpRequest allTrustedXff = MockServerHttpRequest.get("/api/v1/customers/me")
                .header("X-Forwarded-For", "10.244.0.5, 192.168.1.20")
                .remoteAddress(new InetSocketAddress("192.168.1.10", 443))
                .build();
        assertEquals("192.168.1.10", resolver.resolveClientIp(allTrustedXff));

        // Unresolved remoteSocket uses getHostString()
        MockServerHttpRequest unresolvedSocket = MockServerHttpRequest.get("/api/v1/auth/login")
                .remoteAddress(InetSocketAddress.createUnresolved("untrusted-client.local", 8080))
                .build();
        assertEquals("untrusted-client.local", resolver.resolveClientIp(unresolvedSocket));

        // Bracketed empty "[]" and blank X-Real-IP from trusted proxy fall back safely to tcpIp
        MockServerHttpRequest emptyBracketRealIp = MockServerHttpRequest.get("/api/v1/customers/me")
                .header("X-Real-IP", "[]")
                .remoteAddress(new InetSocketAddress("192.168.1.10", 443))
                .build();
        assertEquals("192.168.1.10", resolver.resolveClientIp(emptyBracketRealIp));

        MockServerHttpRequest blankRealIp = MockServerHttpRequest.get("/api/v1/customers/me")
                .header("X-Real-IP", "  ")
                .remoteAddress(new InetSocketAddress("192.168.1.10", 443))
                .build();
        assertEquals("192.168.1.10", resolver.resolveClientIp(blankRealIp));

        // Invalid CIDR / IP syntax throws IllegalArgumentException
        assertThrows(IllegalArgumentException.class, () -> new TrustedProxyIpResolver(List.of("invalid-ip/24")));
        assertThrows(IllegalArgumentException.class, () -> new TrustedProxyIpResolver(List.of("10.0.0.0/abc")));
        assertThrows(IllegalArgumentException.class, () -> new TrustedProxyIpResolver(List.of("10.0.0.0/33")));
        assertThrows(IllegalArgumentException.class, () -> new TrustedProxyIpResolver(List.of("10.0.0.0/-1")));
        assertThrows(IllegalArgumentException.class, () -> new TrustedProxyIpResolver(List.of("foo:bar")));
    }

    @Test
    @DisplayName("ResilientRedisRateLimiter : erreur synchrone, paramètres null et retour normal")
    @SuppressWarnings("unchecked")
    void resilientRateLimiterSyncErrorNullArgsAndSuccess() {
        ReactiveStringRedisTemplate redisTemplate = mock(ReactiveStringRedisTemplate.class);
        RedisScript<List<Long>> script = mock(RedisScript.class);
        ConfigurationService configurationService = mock(ConfigurationService.class);

        // Constructor with null failClosedRouteIds and null MeterRegistry
        ResilientRedisRateLimiter nullSafeLimiter = new ResilientRedisRateLimiter(
                redisTemplate, script, configurationService, null, null);
        assertTrue(nullSafeLimiter.getFailClosedRouteIds().isEmpty());
        nullSafeLimiter.getConfig().put("customer-service-route",
                new RedisRateLimiter.Config().setReplenishRate(20).setBurstCapacity(40).setRequestedTokens(1));

        // Synchronous exception thrown from redisTemplate.execute -> handled by onErrorResume
        when(redisTemplate.execute(any(RedisScript.class), anyList(), anyList()))
                .thenThrow(new RedisConnectionFailureException("Sync failure"));
        StepVerifier.create(nullSafeLimiter.isAllowed("customer-service-route", "user:u-1"))
                .assertNext(response -> assertTrue(response.isAllowed()))
                .verifyComplete();
        assertFalse(nullSafeLimiter.isRedisAvailable());

        // Successful Redis execution resets redisAvailable to true
        when(redisTemplate.execute(any(RedisScript.class), anyList(), anyList()))
                .thenReturn(Flux.just(List.of(1L, 39L)));
        StepVerifier.create(nullSafeLimiter.isAllowed("customer-service-route", "user:u-1"))
                .assertNext(response -> {
                    assertTrue(response.isAllowed());
                    assertEquals("39", response.getHeaders().get("X-RateLimit-Remaining"));
                })
                .verifyComplete();
        assertTrue(nullSafeLimiter.isRedisAvailable());
    }
}
