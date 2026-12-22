package com.vigilia.transaction.service;

import com.vigilia.transaction.dto.CheckoutItemRequest;
import com.vigilia.transaction.dto.CreateCheckoutSessionRequest;
import com.vigilia.transaction.dto.RiskStatus;
import com.vigilia.transaction.dto.TransactionResponse;
import com.vigilia.transaction.entity.CheckoutSessionEntity;
import com.vigilia.transaction.entity.CheckoutSessionItemEntity;
import com.vigilia.transaction.entity.MerchantEntity;
import com.vigilia.transaction.exception.ForbiddenException;
import com.vigilia.transaction.exception.InvalidOperationException;
import com.vigilia.transaction.repository.CheckoutSessionItemRepository;
import com.vigilia.transaction.repository.CheckoutSessionRepository;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

@ExtendWith(MockitoExtension.class)
class CheckoutSessionServiceTest {
    @Mock CheckoutSessionRepository sessions;
    @Mock CheckoutSessionItemRepository items;
    @Mock MerchantAccountService merchants;
    @Mock TransactionService transactions;

    private CheckoutSessionService service;
    private MerchantEntity merchant;
    private UUID owner;

    @BeforeEach
    void setUp() {
        service = new CheckoutSessionService(sessions, items, merchants, transactions,
                "https://vigilia.example/checkout");
        owner = UUID.randomUUID();
        merchant = new MerchantEntity("shop-1", "Example Shop", "RETAIL");
        merchant.setId(UUID.randomUUID());
        merchant.setOwnerUserId(owner);
    }

    @Test
    void createNormalizesAndPersistsSessionAndItems() {
        var request = request(List.of(new CheckoutItemRequest("sku-1", " Item ", 2,
                new BigDecimal("5.00"), "https://cdn.example/item.png")));
        when(merchants.requireOwnedMerchant(owner)).thenReturn(merchant);
        when(sessions.findByMerchantIdAndExternalOrderId(merchant.getId(), "order-1"))
                .thenReturn(Optional.empty());
        when(sessions.save(any())).thenAnswer(invocation -> invocation.getArgument(0));

        var response = service.create(owner, request);

        assertThat(response.currency()).isEqualTo("EUR");
        assertThat(response.checkoutUrl()).contains("?session=");
        assertThat(response.returnUrl()).contains("checkout_session_id=").contains("external_order_id=order-1");
        verify(merchants).requireAccount(merchant.getId(), "EUR");
        verify(items).saveAll(any());
    }

    @Test
    void createReturnsMatchingIdempotentSession() {
        var request = request(null);
        var existing = new CheckoutSessionEntity(UUID.randomUUID(), merchant.getId(), "order-1", "Test order",
                new BigDecimal("10.00"), "EUR", "https://shop.example/return", Instant.now().plusSeconds(60));
        when(merchants.requireOwnedMerchant(owner)).thenReturn(merchant);
        when(sessions.findByMerchantIdAndExternalOrderId(merchant.getId(), "order-1"))
                .thenReturn(Optional.of(existing));
        when(items.findBySessionIdOrderByPositionAsc(existing.getId())).thenReturn(List.of(
                new CheckoutSessionItemEntity(existing.getId(), 0, null, "Test order", 1,
                        new BigDecimal("10.00"), null)));

        assertThat(service.create(owner, request).id()).isEqualTo(existing.getId());
        verify(sessions, never()).save(any());
    }

    @Test
    void createRejectsInvalidReturnAndImageUrls() {
        when(merchants.requireOwnedMerchant(owner)).thenReturn(merchant);
        var badReturn = new CreateCheckoutSessionRequest("order-1", "Test order", new BigDecimal("10.00"),
                "EUR", "javascript:alert(1)", null);
        assertThatThrownBy(() -> service.create(owner, badReturn)).isInstanceOf(InvalidOperationException.class);

        when(sessions.findByMerchantIdAndExternalOrderId(merchant.getId(), "order-1")).thenReturn(Optional.empty());
        when(sessions.save(any())).thenAnswer(invocation -> invocation.getArgument(0));
        var badImage = request(List.of(new CheckoutItemRequest(null, "Item", 1, new BigDecimal("10.00"),
                "https://user:pass@cdn.example/item.png")));
        assertThatThrownBy(() -> service.create(owner, badImage)).isInstanceOf(InvalidOperationException.class);
    }

    @Test
    void getRequiresMerchantOwnershipAndRefreshesTransactionStatus() {
        UUID sessionId = UUID.randomUUID();
        UUID transactionId = UUID.randomUUID();
        var session = new CheckoutSessionEntity(sessionId, merchant.getId(), "order-1", "Test order",
                new BigDecimal("10.00"), "EUR", "https://shop.example/return", Instant.now().plusSeconds(60));
        session.setTransactionId(transactionId);
        when(sessions.findById(sessionId)).thenReturn(Optional.of(session));
        when(merchants.getMerchantById(merchant.getId())).thenReturn(merchant);

        assertThatThrownBy(() -> service.get(sessionId, UUID.randomUUID(), true)).isInstanceOf(ForbiddenException.class);
        when(transactions.getTransactionById(transactionId)).thenReturn(response(RiskStatus.APPROVED));
        assertThat(service.get(sessionId, owner, true).status()).isEqualTo("APPROVED");
        verify(sessions).save(session);
    }

    @Test
    void getRequiresAnAuthenticatedCustomerAndReportsMissingSession() {
        UUID sessionId = UUID.randomUUID();
        var session = new CheckoutSessionEntity(sessionId, merchant.getId(), "order-1", "Test order",
                new BigDecimal("10.00"), "EUR", "https://shop.example/return", Instant.now().plusSeconds(60));
        when(sessions.findById(sessionId)).thenReturn(Optional.of(session));
        when(merchants.getMerchantById(merchant.getId())).thenReturn(merchant);
        assertThatThrownBy(() -> service.get(sessionId, null, false)).isInstanceOf(ForbiddenException.class);
        when(sessions.findById(any())).thenReturn(Optional.empty());
        assertThatThrownBy(() -> service.get(UUID.randomUUID(), owner, false))
                .isInstanceOf(com.vigilia.transaction.exception.ResourceNotFoundException.class);
    }

    @Test
    void payRejectsExpiredSessionAndReturnsCurrentResultWhenAnotherPaymentOwnsClaim() {
        UUID sessionId = UUID.randomUUID();
        UUID customerId = UUID.randomUUID();
        var expired = new CheckoutSessionEntity(sessionId, merchant.getId(), "order-1", "Test order",
                new BigDecimal("10.00"), "EUR", "https://shop.example/return", Instant.now().minusSeconds(1));
        when(sessions.findById(sessionId)).thenReturn(Optional.of(expired));
        assertThatThrownBy(() -> service.pay(sessionId, customerId, "127.0.0.1"))
                .isInstanceOf(InvalidOperationException.class).hasMessageContaining("expired");
        assertThat(expired.getStatus()).isEqualTo("EXPIRED");

        var claimed = new CheckoutSessionEntity(sessionId, merchant.getId(), "order-1", "Test order",
                new BigDecimal("10.00"), "EUR", "https://shop.example/return", Instant.now().plusSeconds(60));
        when(sessions.findById(sessionId)).thenReturn(Optional.of(claimed));
        when(sessions.claimForPayment(sessionId)).thenReturn(0);
        when(merchants.getMerchantById(merchant.getId())).thenReturn(merchant);
        when(items.findBySessionIdOrderByPositionAsc(sessionId)).thenReturn(List.of());
        assertThat(service.pay(sessionId, customerId, "127.0.0.1").status()).isEqualTo("CREATED");
        verify(transactions, never()).createTransaction(any(), any(), any());
    }

    @Test
    void payResetsProcessingSessionWhenTransactionSubmissionFails() {
        UUID sessionId = UUID.randomUUID();
        var session = new CheckoutSessionEntity(sessionId, merchant.getId(), "order-1", "Test order",
                new BigDecimal("10.00"), "EUR", "https://shop.example/return", Instant.now().plusSeconds(60));
        when(sessions.findById(sessionId)).thenReturn(Optional.of(session));
        when(sessions.claimForPayment(sessionId)).thenAnswer(invocation -> {
            session.setStatus("PROCESSING");
            return 1;
        });
        when(transactions.createTransaction(any(), any(), any())).thenThrow(new IllegalStateException("downstream unavailable"));

        assertThatThrownBy(() -> service.pay(sessionId, UUID.randomUUID(), "127.0.0.1"))
                .isInstanceOf(IllegalStateException.class);
        assertThat(session.getStatus()).isEqualTo("CREATED");
    }

    @Test
    void payClaimsSessionAndCreatesPurchase() {
        UUID sessionId = UUID.randomUUID();
        UUID customerId = UUID.randomUUID();
        var session = new CheckoutSessionEntity(sessionId, merchant.getId(), "order-1", "Test order",
                new BigDecimal("10.00"), "EUR", "https://shop.example/return", Instant.now().plusSeconds(60));
        when(sessions.findById(sessionId)).thenReturn(Optional.of(session));
        when(sessions.claimForPayment(sessionId)).thenReturn(1);
        when(transactions.createTransaction(any(), any(), any())).thenReturn(response(RiskStatus.APPROVED));
        when(merchants.getMerchantById(merchant.getId())).thenReturn(merchant);
        when(items.findBySessionIdOrderByPositionAsc(sessionId)).thenReturn(List.of());

        var result = service.pay(sessionId, customerId, "127.0.0.1");

        assertThat(result.status()).isEqualTo("APPROVED");
        assertThat(session.getCustomerId()).isEqualTo(customerId);
        verify(sessions).save(session);
    }

    private CreateCheckoutSessionRequest request(List<CheckoutItemRequest> checkoutItems) {
        return new CreateCheckoutSessionRequest(" order-1 ", " Test order ", new BigDecimal("10.00"),
                "eur", "https://shop.example/return", checkoutItems);
    }

    private TransactionResponse response(RiskStatus status) {
        var response = new TransactionResponse();
        response.setId(UUID.randomUUID());
        response.setStatus(status);
        return response;
    }
}
