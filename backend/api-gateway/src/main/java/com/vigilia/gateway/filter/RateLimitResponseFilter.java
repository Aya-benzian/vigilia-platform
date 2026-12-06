package com.vigilia.gateway.filter;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.vigilia.gateway.exception.ApiErrorResponse;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.cloud.gateway.filter.GatewayFilterChain;
import org.springframework.cloud.gateway.filter.GlobalFilter;
import org.springframework.core.Ordered;
import org.springframework.core.io.buffer.DataBuffer;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.server.reactive.ServerHttpResponse;
import org.springframework.http.server.reactive.ServerHttpResponseDecorator;
import org.springframework.stereotype.Component;
import org.springframework.web.server.ServerWebExchange;
import reactor.core.publisher.Mono;

import java.nio.charset.StandardCharsets;
import java.util.UUID;

/**
 * GlobalFilter normalizing HTTP 429 Too Many Requests responses emitted by Spring Cloud Gateway's
 * RequestRateLimiter into standardized {@link ApiErrorResponse} JSON payloads while preserving
 * {@code X-RateLimit-*} and {@code X-Correlation-Id} headers.
 */
@Component
public class RateLimitResponseFilter implements GlobalFilter, Ordered {

    private static final Logger log = LoggerFactory.getLogger(RateLimitResponseFilter.class);
    private static final String CORRELATION_ID_HEADER = "X-Correlation-Id";
    public static final String RATE_LIMIT_EXCEEDED_CODE = "RATE_LIMIT_EXCEEDED";
    public static final String RATE_LIMIT_EXCEEDED_MESSAGE =
            "Trop de requêtes effectuées. Veuillez réessayer ultérieurement.";

    private final ObjectMapper objectMapper;

    public RateLimitResponseFilter(ObjectMapper objectMapper) {
        this.objectMapper = objectMapper;
    }

    @Override
    public int getOrder() {
        // Runs after CorrelationIdFilter (HIGHEST_PRECEDENCE) and JwtAuthenticationGatewayFilter (+10),
        // and before route GatewayFilters (>= 0) so response decoration wraps RequestRateLimiter.
        return Ordered.HIGHEST_PRECEDENCE + 20;
    }

    @Override
    public Mono<Void> filter(ServerWebExchange exchange, GatewayFilterChain chain) {
        ServerHttpResponse originalResponse = exchange.getResponse();

        ServerHttpResponseDecorator decoratedResponse = new ServerHttpResponseDecorator(originalResponse) {
            @Override
            public Mono<Void> setComplete() {
                if (HttpStatus.TOO_MANY_REQUESTS.equals(getStatusCode()) && !isCommitted()) {
                    return writeRateLimitBody(exchange, getDelegate());
                }
                return super.setComplete();
            }
        };

        return chain.filter(exchange.mutate().response(decoratedResponse).build());
    }

    private Mono<Void> writeRateLimitBody(ServerWebExchange exchange, ServerHttpResponse delegate) {
        String correlationId = resolveCorrelationId(exchange, delegate);
        String path = exchange.getRequest().getURI().getPath();

        log.warn("Rate limit dépassé [path={}, correlationId={}]", path, correlationId);

        delegate.setStatusCode(HttpStatus.TOO_MANY_REQUESTS);
        delegate.getHeaders().setContentType(MediaType.APPLICATION_JSON);
        delegate.getHeaders().set(CORRELATION_ID_HEADER, correlationId);

        ApiErrorResponse errorResponse = new ApiErrorResponse(
                RATE_LIMIT_EXCEEDED_CODE,
                RATE_LIMIT_EXCEEDED_MESSAGE,
                HttpStatus.TOO_MANY_REQUESTS.value(),
                correlationId
        );

        byte[] bytes;
        try {
            bytes = objectMapper.writeValueAsBytes(errorResponse);
        } catch (JsonProcessingException e) {
            bytes = ("{\"code\":\"" + RATE_LIMIT_EXCEEDED_CODE
                    + "\",\"message\":\"" + RATE_LIMIT_EXCEEDED_MESSAGE
                    + "\",\"status\":429,\"correlationId\":\"" + correlationId + "\"}")
                    .getBytes(StandardCharsets.UTF_8);
        }

        delegate.getHeaders().setContentLength(bytes.length);
        DataBuffer buffer = delegate.bufferFactory().wrap(bytes);
        return delegate.writeWith(Mono.just(buffer));
    }

    private String resolveCorrelationId(ServerWebExchange exchange, ServerHttpResponse response) {
        Object attr = exchange.getAttributes().get(CORRELATION_ID_HEADER);
        if (attr instanceof String corr && !corr.isBlank()) {
            return corr;
        }
        String respHeader = response.getHeaders().getFirst(CORRELATION_ID_HEADER);
        if (respHeader != null && !respHeader.isBlank()) {
            return respHeader;
        }
        String reqHeader = exchange.getRequest().getHeaders().getFirst(CORRELATION_ID_HEADER);
        if (reqHeader != null && !reqHeader.isBlank()) {
            return reqHeader;
        }
        return UUID.randomUUID().toString();
    }
}
