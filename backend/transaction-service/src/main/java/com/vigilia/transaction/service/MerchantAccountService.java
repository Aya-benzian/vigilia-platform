package com.vigilia.transaction.service;

import com.vigilia.transaction.dto.CreateMerchantRequest;
import com.vigilia.transaction.dto.MerchantPaymentResponse;
import com.vigilia.transaction.dto.MerchantProfileResponse;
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
import org.springframework.data.domain.PageRequest;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;

/** Merchant profile, settlement balance, and payment credit operations. */
@Service
public class MerchantAccountService {

    private static final String PAYMENT_CREDIT = "PAYMENT_CREDIT";

    private final MerchantRepository merchantRepository;
    private final MerchantAccountRepository accountRepository;
    private final MerchantLedgerRepository ledgerRepository;
    private final PaymentRepository paymentRepository;
    private final TransactionRepository transactionRepository;

    public MerchantAccountService(MerchantRepository merchantRepository,
                                  MerchantAccountRepository accountRepository,
                                  MerchantLedgerRepository ledgerRepository,
                                  PaymentRepository paymentRepository,
                                  TransactionRepository transactionRepository) {
        this.merchantRepository = merchantRepository;
        this.accountRepository = accountRepository;
        this.ledgerRepository = ledgerRepository;
        this.paymentRepository = paymentRepository;
        this.transactionRepository = transactionRepository;
    }

    @Transactional
    public MerchantProfileResponse createMerchant(CreateMerchantRequest request) {
        String code = request.getMerchantCode().trim().toUpperCase(Locale.ROOT);
        String currency = request.getCurrency().trim().toUpperCase(Locale.ROOT);
        if (merchantRepository.findByMerchantCode(code).isPresent()) {
            throw new InvalidOperationException("A merchant already uses this merchant code");
        }
        if (merchantRepository.findByOwnerUserId(request.getOwnerUserId()).isPresent()) {
            throw new InvalidOperationException("This user is already linked to a merchant profile");
        }

        MerchantEntity merchant = new MerchantEntity(code, request.getName().trim(),
                request.getCategory().trim().toUpperCase(Locale.ROOT));
        merchant.setOwnerUserId(request.getOwnerUserId());
        merchant.setCountry(request.getCountry().trim().toUpperCase(Locale.ROOT));
        merchant.setStatus("ACTIVE");
        merchant.setUpdatedAt(Instant.now());
        MerchantEntity saved = merchantRepository.save(merchant);

        MerchantAccountEntity account = accountRepository.save(new MerchantAccountEntity(saved.getId(), currency));
        return toProfile(saved, account);
    }

    @Transactional(readOnly = true)
    public MerchantProfileResponse getMyProfile(UUID ownerUserId) {
        MerchantEntity merchant = requireOwnedMerchant(ownerUserId);
        MerchantAccountEntity account = accountRepository.findByMerchantIdOrderByCurrencyAsc(merchant.getId())
                .stream().findFirst().orElse(null);
        return toProfile(merchant, account);
    }

    @Transactional(readOnly = true)
    public List<MerchantPaymentResponse> listMyPayments(UUID ownerUserId) {
        MerchantEntity merchant = requireOwnedMerchant(ownerUserId);
        List<PaymentEntity> payments = paymentRepository.findRecentByMerchantId(merchant.getId(), PageRequest.of(0, 100));
        if (payments.isEmpty()) return List.of();

        Map<UUID, TransactionEntity> transactions = new HashMap<>();
        transactionRepository.findAllById(payments.stream().map(PaymentEntity::getTransactionId).toList())
                .forEach(txn -> transactions.put(txn.getId(), txn));

        return payments.stream()
                .map(payment -> {
                    TransactionEntity transaction = transactions.get(payment.getTransactionId());
                    if (transaction == null) return null;
                    return new MerchantPaymentResponse(transaction.getId(), payment.getProductName(),
                            transaction.getAmount(), transaction.getCurrency(), transaction.getStatus(),
                            transaction.getCreatedAt());
                })
                .filter(response -> response != null)
                .toList();
    }

    @Transactional(readOnly = true)
    public void requireAccount(UUID merchantId, String currency) {
        MerchantEntity merchant = merchantRepository.findById(merchantId)
                .orElseThrow(() -> new ResourceNotFoundException("Merchant not found"));
        if (!"ACTIVE".equalsIgnoreCase(merchant.getStatus())) {
            throw new InvalidOperationException("This merchant is not active");
        }
        if (merchant.getOwnerUserId() == null) {
            throw new InvalidOperationException("This merchant is not configured for settlement");
        }
        accountRepository.findByMerchantIdAndCurrency(merchantId, currency.toUpperCase(Locale.ROOT))
                .orElseThrow(() -> new InvalidOperationException("The merchant cannot receive this currency"));
    }

    /**
     * Credits registered merchants only. Legacy risk-demo purchases with display-only merchant
     * records remain uncredited until they use a registered merchant checkout session.
     */
    @Transactional
    public void creditApprovedPayment(UUID merchantId, UUID transactionId, String currency, BigDecimal amount) {
        MerchantEntity merchant = merchantRepository.findById(merchantId)
                .orElseThrow(() -> new ResourceNotFoundException("Merchant not found for approved payment"));
        if (merchant.getOwnerUserId() == null) return;
        if (!"ACTIVE".equalsIgnoreCase(merchant.getStatus())) {
            throw new InvalidOperationException("Cannot credit a payment to an inactive merchant");
        }

        MerchantAccountEntity account = accountRepository
                .findByMerchantIdAndCurrencyForUpdate(merchantId, currency.toUpperCase(Locale.ROOT))
                .orElseThrow(() -> new InvalidOperationException("Merchant settlement account is not configured for " + currency));

        var existing = ledgerRepository.findByMerchantAccountIdAndTransactionIdAndEntryType(
                account.getId(), transactionId, PAYMENT_CREDIT);
        if (existing.isPresent()) {
            if (existing.get().getAmount().compareTo(amount) != 0) {
                throw new InvalidOperationException("Payment credit already exists with a different amount");
            }
            return;
        }

        BigDecimal balanceAfter = account.getAvailableBalance().add(amount);
        account.setAvailableBalance(balanceAfter);
        account.setUpdatedAt(Instant.now());
        accountRepository.save(account);
        ledgerRepository.save(new MerchantLedgerEntity(account.getId(), transactionId,
                PAYMENT_CREDIT, amount, balanceAfter));
    }

    public MerchantEntity requireOwnedMerchant(UUID ownerUserId) {
        return merchantRepository.findByOwnerUserId(ownerUserId)
                .orElseThrow(() -> new ResourceNotFoundException("No merchant profile is linked to this account"));
    }

    @Transactional(readOnly = true)
    public MerchantEntity getMerchantById(UUID merchantId) {
        return merchantRepository.findById(merchantId)
                .orElseThrow(() -> new ResourceNotFoundException("Merchant not found"));
    }

    private MerchantProfileResponse toProfile(MerchantEntity merchant, MerchantAccountEntity account) {
        return new MerchantProfileResponse(merchant.getId(), merchant.getOwnerUserId(), merchant.getMerchantCode(),
                merchant.getName(), merchant.getCategory(), merchant.getCountry(), merchant.getStatus(),
                account != null ? account.getCurrency() : null,
                account != null ? account.getAvailableBalance() : BigDecimal.ZERO,
                account != null ? account.getUpdatedAt() : merchant.getUpdatedAt());
    }
}
