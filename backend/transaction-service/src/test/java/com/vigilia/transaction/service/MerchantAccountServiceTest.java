package com.vigilia.transaction.service;

import com.vigilia.transaction.dto.CreateMerchantRequest;
import com.vigilia.transaction.entity.MerchantAccountEntity;
import com.vigilia.transaction.entity.MerchantEntity;
import com.vigilia.transaction.entity.MerchantLedgerEntity;
import com.vigilia.transaction.entity.PaymentEntity;
import com.vigilia.transaction.entity.TransactionEntity;
import com.vigilia.transaction.exception.InvalidOperationException;
import com.vigilia.transaction.exception.ResourceNotFoundException;
import com.vigilia.transaction.repository.MerchantAccountRepository;
import com.vigilia.transaction.repository.MerchantLedgerRepository;
import com.vigilia.transaction.repository.MerchantRepository;
import com.vigilia.transaction.repository.PaymentRepository;
import com.vigilia.transaction.repository.TransactionRepository;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import java.math.BigDecimal;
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
class MerchantAccountServiceTest {
    @Mock MerchantRepository merchants;
    @Mock MerchantAccountRepository accounts;
    @Mock MerchantLedgerRepository ledger;
    @Mock PaymentRepository payments;
    @Mock TransactionRepository transactions;

    private MerchantAccountService service;
    private MerchantEntity merchant;
    private MerchantAccountEntity account;
    private UUID owner;

    @BeforeEach
    void setUp() {
        service = new MerchantAccountService(merchants, accounts, ledger, payments, transactions);
        owner = UUID.randomUUID();
        merchant = new MerchantEntity("SHOP", "Example Shop", "RETAIL");
        merchant.setId(UUID.randomUUID());
        merchant.setOwnerUserId(owner);
        account = new MerchantAccountEntity(merchant.getId(), "EUR");
        account.setId(UUID.randomUUID());
    }

    @Test
    void createMerchantNormalizesValuesAndCreatesSettlementAccount() {
        var request = createRequest();
        when(merchants.findByMerchantCode("SHOP")).thenReturn(Optional.empty());
        when(merchants.findByOwnerUserId(owner)).thenReturn(Optional.empty());
        when(merchants.save(any())).thenAnswer(invocation -> {
            MerchantEntity value = invocation.getArgument(0);
            value.setId(merchant.getId());
            return value;
        });
        when(accounts.save(any())).thenAnswer(invocation -> invocation.getArgument(0));

        var profile = service.createMerchant(request);

        assertThat(profile.merchantCode()).isEqualTo("SHOP");
        assertThat(profile.category()).isEqualTo("RETAIL");
        assertThat(profile.currency()).isEqualTo("EUR");
        verify(accounts).save(any(MerchantAccountEntity.class));
    }

    @Test
    void createMerchantRejectsDuplicateCodeOrOwner() {
        when(merchants.findByMerchantCode("SHOP")).thenReturn(Optional.of(merchant));
        assertThatThrownBy(() -> service.createMerchant(createRequest()))
                .isInstanceOf(InvalidOperationException.class);
        when(merchants.findByMerchantCode("SHOP")).thenReturn(Optional.empty());
        when(merchants.findByOwnerUserId(owner)).thenReturn(Optional.of(merchant));
        assertThatThrownBy(() -> service.createMerchant(createRequest()))
                .isInstanceOf(InvalidOperationException.class);
        verify(merchants, never()).save(any());
    }

    @Test
    void getProfileAndListPaymentsMapPersistedData() {
        when(merchants.findByOwnerUserId(owner)).thenReturn(Optional.of(merchant));
        when(accounts.findByMerchantIdOrderByCurrencyAsc(merchant.getId())).thenReturn(List.of(account));
        assertThat(service.getMyProfile(owner).availableBalance()).isEqualByComparingTo("0.00");

        UUID transactionId = UUID.randomUUID();
        PaymentEntity payment = new PaymentEntity(transactionId, merchant.getId());
        payment.setProductName("Book");
        TransactionEntity transaction = new TransactionEntity("PURCHASE", owner, new BigDecimal("12.00"), "EUR", "APPROVED");
        transaction.setId(transactionId);
        when(payments.findRecentByMerchantId(any(), any())).thenReturn(List.of(payment));
        when(transactions.findAllById(List.of(transactionId))).thenReturn(List.of(transaction));
        assertThat(service.listMyPayments(owner)).hasSize(1);

        when(payments.findRecentByMerchantId(any(), any())).thenReturn(List.of());
        assertThat(service.listMyPayments(owner)).isEmpty();
    }

    @Test
    void requireAccountChecksMerchantAndCurrency() {
        when(merchants.findById(merchant.getId())).thenReturn(Optional.of(merchant));
        when(accounts.findByMerchantIdAndCurrency(merchant.getId(), "EUR")).thenReturn(Optional.of(account));
        service.requireAccount(merchant.getId(), "eur");
        assertThatThrownBy(() -> service.requireAccount(merchant.getId(), "USD"))
                .isInstanceOf(InvalidOperationException.class);
        merchant.setStatus("SUSPENDED");
        assertThatThrownBy(() -> service.requireAccount(merchant.getId(), "EUR"))
                .isInstanceOf(InvalidOperationException.class);
    }

    @Test
    void creditsApprovedPaymentOnceAndRejectsConflictingRetry() {
        UUID transactionId = UUID.randomUUID();
        when(merchants.findById(merchant.getId())).thenReturn(Optional.of(merchant));
        when(accounts.findByMerchantIdAndCurrencyForUpdate(merchant.getId(), "EUR"))
                .thenReturn(Optional.of(account));
        when(ledger.findByMerchantAccountIdAndTransactionIdAndEntryType(account.getId(), transactionId, "PAYMENT_CREDIT"))
                .thenReturn(Optional.empty());
        service.creditApprovedPayment(merchant.getId(), transactionId, "eur", new BigDecimal("12.00"));
        assertThat(account.getAvailableBalance()).isEqualByComparingTo("12.00");
        verify(ledger).save(any(MerchantLedgerEntity.class));

        var existing = new MerchantLedgerEntity(account.getId(), transactionId, "PAYMENT_CREDIT",
                new BigDecimal("12.00"), new BigDecimal("12.00"));
        when(ledger.findByMerchantAccountIdAndTransactionIdAndEntryType(account.getId(), transactionId, "PAYMENT_CREDIT"))
                .thenReturn(Optional.of(existing));
        service.creditApprovedPayment(merchant.getId(), transactionId, "EUR", new BigDecimal("12.00"));
        assertThatThrownBy(() -> service.creditApprovedPayment(merchant.getId(), transactionId, "EUR", new BigDecimal("13.00")))
                .isInstanceOf(InvalidOperationException.class);
    }

    @Test
    void legacyUnownedMerchantIsNotCreditedAndMissingMerchantFails() {
        UUID transactionId = UUID.randomUUID();
        merchant.setOwnerUserId(null);
        when(merchants.findById(merchant.getId())).thenReturn(Optional.of(merchant));
        service.creditApprovedPayment(merchant.getId(), transactionId, "EUR", BigDecimal.ONE);
        verify(accounts, never()).findByMerchantIdAndCurrencyForUpdate(any(), any());

        when(merchants.findByOwnerUserId(owner)).thenReturn(Optional.empty());
        assertThatThrownBy(() -> service.requireOwnedMerchant(owner)).isInstanceOf(ResourceNotFoundException.class);
        when(merchants.findById(merchant.getId())).thenReturn(Optional.empty());
        assertThatThrownBy(() -> service.getMerchantById(merchant.getId())).isInstanceOf(ResourceNotFoundException.class);
    }

    private CreateMerchantRequest createRequest() {
        var request = new CreateMerchantRequest();
        request.setOwnerUserId(owner);
        request.setMerchantCode(" shop ");
        request.setName(" Example Shop ");
        request.setCategory(" retail ");
        request.setCountry("fr");
        request.setCurrency("eur");
        return request;
    }
}
