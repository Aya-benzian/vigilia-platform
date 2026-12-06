package com.vigilia.gateway.exception;

/**
 * Exception raised when Redis is unavailable on a fail-closed rate-limited route (e.g. auth-service-route).
 */
public class RateLimiterUnavailableException extends RuntimeException {

    public RateLimiterUnavailableException(String message, Throwable cause) {
        super(message, cause);
    }
}
