package com.vigilia.gateway.filter;

import com.vigilia.gateway.exception.RateLimiterUnavailableException;
import io.micrometer.core.instrument.Gauge;
import io.micrometer.core.instrument.MeterRegistry;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.cloud.gateway.filter.ratelimit.RedisRateLimiter;
import org.springframework.cloud.gateway.support.ConfigurationService;
import org.springframework.data.redis.core.ReactiveStringRedisTemplate;
import org.springframework.data.redis.core.script.RedisScript;
import reactor.core.publisher.Mono;

import java.util.Collections;
import java.util.List;
import java.util.Set;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Resilient {@link RedisRateLimiter} implementing a hybrid outage policy:
 * fail-closed (503 SERVICE_UNAVAILABLE) for configured critical routes (Auth and Transactions),
 * and fail-open (allow + log/metric) for non-critical routes so transient Redis outages
 * do not interrupt read/notification traffic.
 */
public class ResilientRedisRateLimiter extends RedisRateLimiter {

    private static final Logger log = LoggerFactory.getLogger(ResilientRedisRateLimiter.class);
    public static final String REDIS_ERROR_METRIC = "vigilia.gateway.ratelimit.redis.errors";
    public static final String REDIS_UP_GAUGE = "vigilia.gateway.ratelimit.redis.up";

    private final Set<String> failClosedRouteIds;
    private final MeterRegistry meterRegistry;
    private final AtomicBoolean redisAvailable = new AtomicBoolean(true);

    public ResilientRedisRateLimiter(
            ReactiveStringRedisTemplate redisTemplate,
            RedisScript<List<Long>> script,
            ConfigurationService configurationService,
            Set<String> failClosedRouteIds,
            MeterRegistry meterRegistry) {
        super(redisTemplate, script, configurationService);
        this.failClosedRouteIds = failClosedRouteIds != null
                ? Set.copyOf(failClosedRouteIds)
                : Collections.emptySet();
        this.meterRegistry = meterRegistry;
        if (meterRegistry != null) {
            Gauge.builder(REDIS_UP_GAUGE, redisAvailable, available -> available.get() ? 1.0 : 0.0)
                    .description("Availability of Redis for API Gateway distributed rate limiting (1=UP, 0=DOWN)")
                    .register(meterRegistry);
        }
    }

    public boolean isRedisAvailable() {
        return redisAvailable.get();
    }

    public Set<String> getFailClosedRouteIds() {
        return failClosedRouteIds;
    }

    @Override
    public Mono<Response> isAllowed(String routeId, String id) {
        return Mono.defer(() -> super.isAllowed(routeId, id))
                .flatMap(response -> {
                    // Spring Cloud Gateway's RedisRateLimiter catches Redis Lua failures internally
                    // and emits Response(allowed=true, X-RateLimit-Remaining=-1).
                    if (isRedisErrorFallbackResponse(response)) {
                        return handleRedisFailure(routeId,
                                new IllegalStateException("Redis rate limiter fallback detected (remaining=-1)"));
                    }
                    redisAvailable.set(true);
                    return Mono.just(response);
                })
                .onErrorResume(ex -> {
                    if (ex instanceof RateLimiterUnavailableException) {
                        return Mono.error(ex);
                    }
                    return handleRedisFailure(routeId, ex);
                });
    }

    private boolean isRedisErrorFallbackResponse(Response response) {
        if (response == null || response.getHeaders() == null) {
            return false;
        }
        return "-1".equals(response.getHeaders().get(getRemainingHeader()));
    }

    protected Mono<Response> handleRedisFailure(String routeId, Throwable ex) {
        redisAvailable.set(false);
        boolean failClosed = routeId != null && failClosedRouteIds.contains(routeId);
        recordErrorMetric(routeId, failClosed);

        if (failClosed) {
            log.error("Redis indisponible pour route fail-closed [routeId={}]: {}", routeId, ex.getMessage());
            return Mono.error(new RateLimiterUnavailableException(
                    "Service de limitation de débit temporairement indisponible pour la route " + routeId, ex));
        }

        log.warn("Redis indisponible — bascule fail-open [routeId={}]: {}", routeId, ex.getMessage());
        return Mono.just(new Response(true, Collections.emptyMap()));
    }

    private void recordErrorMetric(String routeId, boolean failClosed) {
        if (meterRegistry != null) {
            meterRegistry.counter(
                    REDIS_ERROR_METRIC,
                    "route", routeId != null ? routeId : "unknown",
                    "policy", failClosed ? "fail-closed" : "fail-open"
            ).increment();
        }
    }
}
