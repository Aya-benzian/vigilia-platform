package com.vigilia.gateway.filter;

import org.springframework.beans.factory.ObjectProvider;
import org.springframework.boot.actuate.endpoint.annotation.Endpoint;
import org.springframework.boot.actuate.endpoint.annotation.ReadOperation;
import org.springframework.data.redis.connection.ReactiveRedisConnectionFactory;
import org.springframework.stereotype.Component;
import reactor.core.publisher.Mono;

import java.time.Duration;
import java.util.LinkedHashMap;
import java.util.Map;

/**
 * Dedicated Actuator endpoint ({@code /actuator/ratelimit}) exposing Redis rate-limiter
 * connectivity separately from {@code /actuator/health} and {@code /actuator/health/readiness},
 * so Redis outages remain observable without marking the Gateway pod non-ready for fail-open routes.
 */
@Component
@Endpoint(id = "ratelimit")
public class RateLimitStatusEndpoint {

    private final ObjectProvider<ResilientRedisRateLimiter> rateLimiterProvider;
    private final ObjectProvider<ReactiveRedisConnectionFactory> redisConnectionFactoryProvider;
    private final ObjectProvider<TrustedProxyIpResolver> ipResolverProvider;

    public RateLimitStatusEndpoint(
            ObjectProvider<ResilientRedisRateLimiter> rateLimiterProvider,
            ObjectProvider<ReactiveRedisConnectionFactory> redisConnectionFactoryProvider,
            ObjectProvider<TrustedProxyIpResolver> ipResolverProvider) {
        this.rateLimiterProvider = rateLimiterProvider;
        this.redisConnectionFactoryProvider = redisConnectionFactoryProvider;
        this.ipResolverProvider = ipResolverProvider;
    }

    @ReadOperation
    public Mono<Map<String, Object>> status() {
        ReactiveRedisConnectionFactory factory = redisConnectionFactoryProvider.getIfAvailable();
        Mono<String> redisPing = factory == null
                ? Mono.just("UNKNOWN")
                : Mono.usingWhen(
                        Mono.fromSupplier(factory::getReactiveConnection),
                        conn -> conn.ping().timeout(Duration.ofSeconds(1)).map(pong -> "UP"),
                        conn -> Mono.fromRunnable(conn::close))
                .onErrorReturn("DOWN");

        return redisPing.map(pingState -> {
            Map<String, Object> details = new LinkedHashMap<>();
            ResilientRedisRateLimiter limiter = rateLimiterProvider.getIfAvailable();
            TrustedProxyIpResolver ipResolver = ipResolverProvider.getIfAvailable();

            details.put("redis", pingState);
            details.put("lastObservedAvailable", limiter == null || limiter.isRedisAvailable());
            details.put("failClosedRoutes", limiter != null ? limiter.getFailClosedRouteIds() : java.util.Set.of());
            details.put("trustedProxiesCount", ipResolver != null ? ipResolver.getTrustedProxyCount() : 0);
            return details;
        });
    }
}
