package com.vigilia.transaction.service;

import com.vigilia.transaction.dto.CheckoutSessionResponse;
import com.vigilia.transaction.dto.CheckoutItemRequest;
import com.vigilia.transaction.dto.CheckoutItemResponse;
import com.vigilia.transaction.dto.CreateCheckoutSessionRequest;
import com.vigilia.transaction.dto.TransactionCreateRequest;
import com.vigilia.transaction.dto.TransactionResponse;
import com.vigilia.transaction.dto.TransactionType;
import com.vigilia.transaction.entity.CheckoutSessionEntity;
import com.vigilia.transaction.entity.CheckoutSessionItemEntity;
import com.vigilia.transaction.entity.MerchantEntity;
import com.vigilia.transaction.exception.ForbiddenException;
import com.vigilia.transaction.exception.InvalidOperationException;
import com.vigilia.transaction.exception.ResourceNotFoundException;
import com.vigilia.transaction.repository.CheckoutSessionRepository;
import com.vigilia.transaction.repository.CheckoutSessionItemRepository;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.net.URI;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.UUID;

/** Creates hosted payment sessions and submits payments through the existing risk-screened purchase flow. */
@Service
public class CheckoutSessionService {
    private final CheckoutSessionRepository sessionRepository;
    private final CheckoutSessionItemRepository itemRepository;
    private final MerchantAccountService merchantAccountService;
    private final TransactionService transactionService;
    private final String hostedCheckoutUrl;

    public CheckoutSessionService(CheckoutSessionRepository sessionRepository,
                                  CheckoutSessionItemRepository itemRepository,
                                  MerchantAccountService merchantAccountService,
                                  TransactionService transactionService,
                                  @Value("${vigilia.checkout.hosted-url:http://localhost:5173/hosted-checkout.html}")
                                  String hostedCheckoutUrl) {
        this.sessionRepository = sessionRepository;
        this.itemRepository = itemRepository;
        this.merchantAccountService = merchantAccountService;
        this.transactionService = transactionService;
        this.hostedCheckoutUrl = hostedCheckoutUrl;
    }

    @Transactional
    public CheckoutSessionResponse create(UUID merchantOwnerId, CreateCheckoutSessionRequest request) {
        MerchantEntity merchant = merchantAccountService.requireOwnedMerchant(merchantOwnerId);
        String currency = request.currency().trim().toUpperCase(Locale.ROOT);
        BigDecimal amount = request.amount().setScale(2, java.math.RoundingMode.UNNECESSARY);
        if (!"ACTIVE".equalsIgnoreCase(merchant.getStatus())) {
            throw new InvalidOperationException("This merchant is not active");
        }
        merchantAccountService.requireAccount(merchant.getId(), currency);
        validateReturnUrl(request.returnUrl());
        List<CheckoutItemRequest> items = normalizeItems(request, amount);

        String externalOrderId = request.externalOrderId().trim();
        var existing = sessionRepository.findByMerchantIdAndExternalOrderId(merchant.getId(), externalOrderId);
        if (existing.isPresent()) {
            CheckoutSessionEntity session = existing.get();
            if (session.getAmount().compareTo(amount) != 0 || !session.getCurrency().equals(currency)
                    || !session.getDescription().equals(request.description().trim())
                    || !session.getReturnUrl().equals(request.returnUrl().trim())
                    || !sameItems(session.getId(), items)) {
                throw new InvalidOperationException("This external order ID was already used with different payment details");
            }
            return toResponse(session, merchant);
        }

        CheckoutSessionEntity session = new CheckoutSessionEntity(UUID.randomUUID(), merchant.getId(),
                externalOrderId, request.description().trim(), amount, currency,
                request.returnUrl().trim(), Instant.now().plus(30, ChronoUnit.MINUTES));
        CheckoutSessionEntity saved = sessionRepository.save(session);
        List<CheckoutSessionItemEntity> itemEntities = new ArrayList<>();
        for (int i = 0; i < items.size(); i++) {
            CheckoutItemRequest item = items.get(i);
            itemEntities.add(new CheckoutSessionItemEntity(saved.getId(), i,
                    cleanNullable(item.productId()), item.name().trim(), item.quantity(),
                    item.unitAmount().setScale(2, java.math.RoundingMode.UNNECESSARY),
                    validateImageUrl(item.imageUrl())));
        }
        itemRepository.saveAll(itemEntities);
        return toResponse(saved, merchant);
    }

    public CheckoutSessionResponse get(UUID sessionId, UUID currentUserId, boolean merchantRole) {
        CheckoutSessionEntity session = requireSession(sessionId);
        MerchantEntity merchant = merchantAccountService.getMerchantById(session.getMerchantId());
        if (merchantRole) {
            if (currentUserId == null || !currentUserId.equals(merchant.getOwnerUserId())) {
                throw new ForbiddenException("This checkout session belongs to another merchant");
            }
        } else if (currentUserId == null) {
            throw new ForbiddenException("Sign in to Vigilia to view this checkout session");
        }

        if (session.getTransactionId() != null) {
            TransactionResponse transaction = transactionService.getTransactionById(session.getTransactionId());
            session.setStatus(transaction.getStatus().name());
            sessionRepository.save(session);
        }
        return toResponse(session, merchant);
    }

    public CheckoutSessionResponse pay(UUID sessionId, UUID customerId, String clientIp) {
        CheckoutSessionEntity session = requireSession(sessionId);
        if (session.getTransactionId() != null) {
            return get(sessionId, customerId, false);
        }
        if (session.getExpiresAt().isBefore(Instant.now())) {
            session.setStatus("EXPIRED");
            sessionRepository.save(session);
            throw new InvalidOperationException("This checkout session has expired. Return to the merchant and start again.");
        }

        if (sessionRepository.claimForPayment(sessionId) == 0) {
            return get(sessionId, customerId, false);
        }

        TransactionCreateRequest transactionRequest = new TransactionCreateRequest();
        transactionRequest.setCustomerId(customerId);
        transactionRequest.setType(TransactionType.PURCHASE);
        transactionRequest.setAmount(session.getAmount());
        transactionRequest.setCurrency(session.getCurrency());
        transactionRequest.setMerchantId(session.getMerchantId());
        transactionRequest.setMerchantName("Hosted checkout");
        transactionRequest.setProductName(session.getDescription());

        try {
            TransactionResponse transaction = transactionService.createTransaction(
                    transactionRequest, "checkout-" + session.getId(), clientIp);
            session.setCustomerId(customerId);
            session.setTransactionId(transaction.getId());
            session.setStatus(transaction.getStatus().name());
            sessionRepository.save(session);
            MerchantEntity merchant = merchantAccountService.getMerchantById(session.getMerchantId());
            return toResponse(session, merchant);
        } catch (RuntimeException exception) {
            sessionRepository.findById(sessionId).ifPresent(current -> {
                if ("PROCESSING".equals(current.getStatus())) {
                    current.setStatus("CREATED");
                    sessionRepository.save(current);
                }
            });
            throw exception;
        }
    }

    private CheckoutSessionEntity requireSession(UUID sessionId) {
        return sessionRepository.findById(sessionId)
                .orElseThrow(() -> new ResourceNotFoundException("Checkout session not found"));
    }

    private CheckoutSessionResponse toResponse(CheckoutSessionEntity session, MerchantEntity merchant) {
        String checkoutUrl = hostedCheckoutUrl + (hostedCheckoutUrl.contains("?") ? "&" : "?")
                + "session=" + URLEncoder.encode(session.getId().toString(), StandardCharsets.UTF_8);
        String returnUrl = session.getReturnUrl() + (session.getReturnUrl().contains("?") ? "&" : "?")
                + "checkout_session_id=" + URLEncoder.encode(session.getId().toString(), StandardCharsets.UTF_8)
                + "&external_order_id=" + URLEncoder.encode(session.getExternalOrderId(), StandardCharsets.UTF_8);
        List<CheckoutItemResponse> items = itemRepository.findBySessionIdOrderByPositionAsc(session.getId())
                .stream()
                .map(item -> new CheckoutItemResponse(item.getProductId(), item.getName(), item.getQuantity(),
                        item.getUnitAmount(), item.getImageUrl()))
                .toList();
        return new CheckoutSessionResponse(session.getId(), merchant.getName(), merchant.getCategory(),
                session.getExternalOrderId(), session.getDescription(), session.getAmount(), session.getCurrency(),
                session.getStatus(), session.getTransactionId(), session.getCreatedAt(), session.getExpiresAt(), checkoutUrl,
                returnUrl, items);
    }

    private List<CheckoutItemRequest> normalizeItems(CreateCheckoutSessionRequest request, BigDecimal totalAmount) {
        if (request.items() == null) {
            return List.of(new CheckoutItemRequest(null, request.description().trim(), 1, totalAmount, null));
        }
        return request.items().stream().map(item -> new CheckoutItemRequest(
                cleanNullable(item.productId()), item.name().trim(), item.quantity(),
                item.unitAmount().setScale(2, java.math.RoundingMode.UNNECESSARY),
                cleanNullable(item.imageUrl()))).toList();
    }

    private boolean sameItems(UUID sessionId, List<CheckoutItemRequest> requestedItems) {
        List<CheckoutSessionItemEntity> existingItems = itemRepository.findBySessionIdOrderByPositionAsc(sessionId);
        if (existingItems.size() != requestedItems.size()) return false;
        for (int i = 0; i < existingItems.size(); i++) {
            CheckoutSessionItemEntity existing = existingItems.get(i);
            CheckoutItemRequest requested = requestedItems.get(i);
            if (!equalsNullable(existing.getProductId(), cleanNullable(requested.productId()))
                    || !existing.getName().equals(requested.name().trim())
                    || existing.getQuantity() != requested.quantity()
                    || existing.getUnitAmount().compareTo(requested.unitAmount()) != 0
                    || !equalsNullable(existing.getImageUrl(), cleanNullable(requested.imageUrl()))) return false;
        }
        return true;
    }

    private String validateImageUrl(String rawUrl) {
        String value = cleanNullable(rawUrl);
        if (value == null) return null;
        try {
            URI uri = URI.create(value);
            String scheme = uri.getScheme();
            String host = uri.getHost();
            boolean localHttp = "http".equalsIgnoreCase(scheme) && host != null
                    && ("localhost".equalsIgnoreCase(host) || "127.0.0.1".equals(host) || "[::1]".equals(host));
            if (!uri.isAbsolute() || host == null || uri.getUserInfo() != null || uri.getFragment() != null
                    || !("https".equalsIgnoreCase(scheme) || localHttp)) {
                throw new IllegalArgumentException("invalid image URL");
            }
            return value;
        } catch (IllegalArgumentException exception) {
            throw new InvalidOperationException("Item image URL must be an absolute HTTPS URL (or local HTTP URL in development)");
        }
    }

    private String cleanNullable(String value) {
        if (value == null || value.isBlank()) return null;
        return value.trim();
    }

    private boolean equalsNullable(String left, String right) {
        return left == null ? right == null : left.equals(right);
    }

    private void validateReturnUrl(String rawUrl) {
        try {
            URI uri = URI.create(rawUrl.trim());
            String scheme = uri.getScheme();
            String host = uri.getHost();
            boolean localHttp = "http".equalsIgnoreCase(scheme) && host != null
                    && ("localhost".equalsIgnoreCase(host) || "127.0.0.1".equals(host) || "[::1]".equals(host));
            if (!uri.isAbsolute() || host == null || uri.getUserInfo() != null || uri.getFragment() != null
                    || !("https".equalsIgnoreCase(scheme) || localHttp)) {
                throw new IllegalArgumentException("invalid scheme/host");
            }
        } catch (IllegalArgumentException exception) {
            throw new InvalidOperationException("returnUrl must be an absolute HTTP or HTTPS URL");
        }
    }
}
