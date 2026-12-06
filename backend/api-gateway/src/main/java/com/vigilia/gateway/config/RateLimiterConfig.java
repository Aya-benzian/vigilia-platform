package com.vigilia.gateway.config;

import com.vigilia.gateway.filter.ResilientRedisRateLimiter;
import com.vigilia.gateway.filter.TrustedProxyIpResolver;
import io.micrometer.core.instrument.MeterRegistry;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.cloud.gateway.filter.ratelimit.KeyResolver;
import org.springframework.cloud.gateway.filter.ratelimit.RedisRateLimiter;
import org.springframework.cloud.gateway.support.ConfigurationService;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Primary;
import org.springframework.data.redis.core.ReactiveStringRedisTemplate;
import org.springframework.data.redis.core.script.RedisScript;
import org.springframework.http.server.reactive.ServerHttpRequest;
import org.springframework.util.StringUtils;
import reactor.core.publisher.Mono;

import java.util.List;
import java.util.Set;
import java.util.stream.Collectors;

/**
 * Distributed Rate Limiting configuration for Spring Cloud Gateway using Redis.
 * Provides per-user (with IP fallback) and strict IP-based {@link KeyResolver} beans,
 * trusted-proxy-verified client IP resolution, and a hybrid fail-closed/fail-open
 * {@link ResilientRedisRateLimiter}.
 */
@Configuration
public class RateLimiterConfig {

    private static final String USER_ID_HEADER = "X-User-Id";

    @Bean
    public TrustedProxyIpResolver trustedProxyIpResolver(
            @Value("${vigilia.ratelimit.trusted-proxies:}") List<String> trustedProxies) {
        return new TrustedProxyIpResolver(trustedProxies);
    }

    /**
     * Resolves rate-limit buckets by verified {@code X-User-Id} (injected by
     * {@code JwtAuthenticationGatewayFilter} after {@code CorrelationIdFilter} strips
     * client-supplied identity headers), falling back to client IP when unauthenticated.
     */
    @Bean(name = "userOrIpKeyResolver")
    @Primary
    public KeyResolver userOrIpKeyResolver(TrustedProxyIpResolver ipResolver) {
        return exchange -> {
            ServerHttpRequest request = exchange.getRequest();
            String userId = request.getHeaders().getFirst(USER_ID_HEADER);
            if (StringUtils.hasText(userId)) {
                return Mono.just("user:" + userId.trim());
            }
            return Mono.just("ip:" + ipResolver.resolveClientIp(request));
        };
    }

    /**
     * Always resolves rate-limit buckets by client IP, ignoring {@code X-User-Id}.
     * Used for unauthenticated/public endpoints such as {@code /api/v1/auth/**}.
     */
    @Bean(name = "ipKeyResolver")
    public KeyResolver ipKeyResolver(TrustedProxyIpResolver ipResolver) {
        return exchange -> Mono.just("ip:" + ipResolver.resolveClientIp(exchange.getRequest()));
    }

    /**
     * Replaces Spring Cloud Gateway's default {@link RedisRateLimiter} with a resilient variant
     * applying fail-closed on Auth &amp; Transactions and fail-open on other routes.
     */
    @Bean
    @Primary
    public RedisRateLimiter resilientRedisRateLimiter(
            ReactiveStringRedisTemplate redisTemplate,
            @Qualifier(RedisRateLimiter.REDIS_SCRIPT_NAME) RedisScript<List<Long>> redisScript,
            ConfigurationService configurationService,
            @Value("${vigilia.ratelimit.fail-closed-routes:auth-service-route,transaction-service-route}")
            List<String> failClosedRoutes,
            ObjectProvider<MeterRegistry> meterRegistryProvider) {
        Set<String> normalizedRoutes = failClosedRoutes.stream()
                .filter(StringUtils::hasText)
                .map(String::trim)
                .collect(Collectors.toUnmodifiableSet());
        return new ResilientRedisRateLimiter(
                redisTemplate,
                redisScript,
                configurationService,
                normalizedRoutes,
                meterRegistryProvider.getIfAvailable());
    }
}
