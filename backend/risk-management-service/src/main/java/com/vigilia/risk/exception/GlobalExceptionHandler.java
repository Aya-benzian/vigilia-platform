package com.vigilia.risk.exception;

import jakarta.servlet.http.HttpServletRequest;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.validation.FieldError;
import org.springframework.web.bind.MethodArgumentNotValidException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.server.ResponseStatusException;
import org.springframework.web.servlet.resource.NoResourceFoundException;

import java.util.UUID;
import java.util.stream.Collectors;

@RestControllerAdvice
public class GlobalExceptionHandler {

    private static final Logger log = LoggerFactory.getLogger(GlobalExceptionHandler.class);
    private static final String CORRELATION_ID_HEADER = "X-Correlation-Id";

    @ExceptionHandler(MethodArgumentNotValidException.class)
    public ResponseEntity<ApiErrorResponse> handleValidationException(
            MethodArgumentNotValidException ex,
            HttpServletRequest request) {

        String correlationId = resolveCorrelationId(request);

        String message = ex.getBindingResult().getAllErrors().stream()
                .map(error -> {
                    if (error instanceof FieldError fieldError) {
                        return fieldError.getField() + ": " + fieldError.getDefaultMessage();
                    }
                    return error.getObjectName() + ": " + error.getDefaultMessage();
                })
                .collect(Collectors.joining("; "));

        if (message == null || message.isBlank()) {
            message = "Erreur de validation des données fournies";
        }

        log.warn("Erreur de validation [correlationId={}]: {}", correlationId, message);

        ApiErrorResponse errorResponse = new ApiErrorResponse(
                "VALIDATION_ERROR",
                message,
                HttpStatus.BAD_REQUEST.value(),
                correlationId
        );

        return ResponseEntity.status(HttpStatus.BAD_REQUEST).body(errorResponse);
    }

    @ExceptionHandler(ResourceNotFoundException.class)
    public ResponseEntity<ApiErrorResponse> handleResourceNotFoundException(
            ResourceNotFoundException ex,
            HttpServletRequest request) {

        String correlationId = resolveCorrelationId(request);

        log.warn("Ressource introuvable [correlationId={}]: {}", correlationId, ex.getMessage());

        ApiErrorResponse errorResponse = new ApiErrorResponse(
                "RESOURCE_NOT_FOUND",
                ex.getMessage() != null && !ex.getMessage().isBlank() ? ex.getMessage() : "Ressource introuvable",
                HttpStatus.NOT_FOUND.value(),
                correlationId
        );

        return ResponseEntity.status(HttpStatus.NOT_FOUND).body(errorResponse);
    }

    @ExceptionHandler(NoResourceFoundException.class)
    public ResponseEntity<ApiErrorResponse> handleNoResourceFoundException(
            NoResourceFoundException ex,
            HttpServletRequest request) {

        String correlationId = resolveCorrelationId(request);

        log.warn("Route ou ressource introuvable [correlationId={}]: {}", correlationId, ex.getMessage());

        ApiErrorResponse errorResponse = new ApiErrorResponse(
                "RESOURCE_NOT_FOUND",
                "Ressource introuvable",
                HttpStatus.NOT_FOUND.value(),
                correlationId
        );

        return ResponseEntity.status(HttpStatus.NOT_FOUND).body(errorResponse);
    }

    @ExceptionHandler(IllegalStateException.class)
    public ResponseEntity<ApiErrorResponse> handleIllegalState(
            IllegalStateException ex,
            HttpServletRequest request) {

        String correlationId = resolveCorrelationId(request);
        log.warn("Conflit d'état [correlationId={}]: {}", correlationId, ex.getMessage());

        ApiErrorResponse errorResponse = new ApiErrorResponse(
                "CONFLICT",
                ex.getMessage() != null ? ex.getMessage() : "Conflit d'état",
                HttpStatus.CONFLICT.value(),
                correlationId
        );
        return ResponseEntity.status(HttpStatus.CONFLICT).body(errorResponse);
    }

    @ExceptionHandler(IllegalArgumentException.class)
    public ResponseEntity<ApiErrorResponse> handleIllegalArgument(
            IllegalArgumentException ex,
            HttpServletRequest request) {

        String correlationId = resolveCorrelationId(request);
        log.warn("Argument invalide [correlationId={}]: {}", correlationId, ex.getMessage());

        ApiErrorResponse errorResponse = new ApiErrorResponse(
                "BAD_REQUEST",
                ex.getMessage() != null ? ex.getMessage() : "Argument invalide",
                HttpStatus.BAD_REQUEST.value(),
                correlationId
        );
        return ResponseEntity.status(HttpStatus.BAD_REQUEST).body(errorResponse);
    }

    @ExceptionHandler(ResponseStatusException.class)
    public ResponseEntity<ApiErrorResponse> handleResponseStatusException(
            ResponseStatusException ex,
            HttpServletRequest request) {

        String correlationId = resolveCorrelationId(request);
        HttpStatus status = HttpStatus.valueOf(ex.getStatusCode().value());
        String message = ex.getReason() == null || ex.getReason().isBlank()
                ? status.getReasonPhrase()
                : ex.getReason();
        log.warn("Requête refusée [correlationId={}, status={}]: {}", correlationId, status.value(), message);

        ApiErrorResponse errorResponse = new ApiErrorResponse(
                status == HttpStatus.SERVICE_UNAVAILABLE ? "SERVICE_UNAVAILABLE" : "REQUEST_FAILED",
                message,
                status.value(),
                correlationId
        );
        return ResponseEntity.status(status).body(errorResponse);
    }

    @ExceptionHandler(Exception.class)
    public ResponseEntity<ApiErrorResponse> handleGenericException(
            Exception ex,
            HttpServletRequest request) {

        String correlationId = resolveCorrelationId(request);

        log.error("Erreur interne inattendue [correlationId={}]: {}", correlationId, ex.getMessage(), ex);

        String message = "Une erreur interne inattendue est survenue";

        ApiErrorResponse errorResponse = new ApiErrorResponse(
                "INTERNAL_SERVER_ERROR",
                message,
                HttpStatus.INTERNAL_SERVER_ERROR.value(),
                correlationId
        );

        return ResponseEntity.status(HttpStatus.INTERNAL_SERVER_ERROR).body(errorResponse);
    }

    private String resolveCorrelationId(HttpServletRequest request) {
        String correlationId = org.slf4j.MDC.get("correlationId");
        if (correlationId != null && !correlationId.isBlank()) {
            return correlationId;
        }
        if (request != null) {
            correlationId = request.getHeader(CORRELATION_ID_HEADER);
            if (correlationId != null && !correlationId.trim().isEmpty()) {
                return correlationId;
            }
        }
        return UUID.randomUUID().toString();
    }
}
