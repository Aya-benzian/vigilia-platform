import { apiClient } from '../js/api-client.js';
import { VigiliaAuth } from '../js/auth.js';

const user = VigiliaAuth.getUser();
if (!user || user.role?.toUpperCase() !== 'MERCHANT') {
  window.location.replace('/login.html?redirect=%2Fmerchant%2Fdashboard.html');
}

const body = document.getElementById('payments-body');
const mobileList = document.getElementById('mobile-payments');
const emptyState = document.getElementById('empty-state');
const alertBox = document.getElementById('merchant-alert');
let currency = 'USD';

const formatMoney = (amount, code = currency) => new Intl.NumberFormat('en-US', {
  style: 'currency', currency: code, minimumFractionDigits: 2, maximumFractionDigits: 2,
}).format(Number(amount || 0));

const formatDate = (value) => value
  ? new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value))
  : '—';

const safeText = (value, fallback = 'Payment') => String(value || fallback)
  .replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);

function renderPayments(payments) {
  body.replaceChildren();
  mobileList.replaceChildren();
  document.getElementById('payment-count').textContent = `${payments.length} ${payments.length === 1 ? 'payment' : 'payments'}`;
  emptyState.hidden = payments.length > 0;
  if (!payments.length) {
    const row = document.createElement('tr');
    row.innerHTML = '<td colspan="5" class="empty-row">No merchant payments yet.</td>';
    body.append(row);
    return;
  }

  for (const payment of payments) {
    const status = String(payment.status || 'pending').toLowerCase();
    const shortId = String(payment.transactionId || '').slice(0, 8).toUpperCase();
    const title = safeText(payment.productName, 'Customer purchase');
    const date = safeText(formatDate(payment.createdAt));
    const amount = safeText(formatMoney(payment.amount, payment.currency || currency));
    const row = document.createElement('tr');
    row.innerHTML = `<td><span class="payment-product"><span class="payment-product-icon"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16l1 13H3L4 7Z"/><path d="M8 7V5a4 4 0 0 1 8 0v2"/></svg></span>${title}</span></td><td><span class="payment-reference">VIG-${shortId}</span></td><td>${date}</td><td><span class="payment-status ${safeText(status)}">${safeText(status.replaceAll('_', ' '))}</span></td><td class="payment-amount">${amount}</td>`;
    body.append(row);

    const card = document.createElement('article');
    card.className = 'mobile-payment';
    card.innerHTML = `<div class="mobile-payment-main"><span class="mobile-payment-title">${title}</span><span class="mobile-payment-meta">VIG-${shortId} · ${date}</span><span class="payment-status ${safeText(status)}">${safeText(status.replaceAll('_', ' '))}</span></div><div class="mobile-payment-side"><strong>${amount}</strong></div>`;
    mobileList.append(card);
  }
}

async function loadDashboard() {
  alertBox.hidden = true;
  body.innerHTML = '<tr><td colspan="5" class="empty-row">Loading merchant payments…</td></tr>';
  try {
    const [profileResponse, paymentsResponse] = await Promise.all([
      apiClient.get('/api/v1/merchant/me'),
      apiClient.get('/api/v1/merchant/me/payments'),
    ]);
    const profile = profileResponse?.data;
    const payments = paymentsResponse?.data || [];
    if (!profile) throw new Error('Merchant profile was not returned by Vigilia.');
    currency = profile.currency || 'USD';
    document.getElementById('merchant-name').textContent = profile.name || 'Payments overview';
    document.getElementById('merchant-user').textContent = user.fullName || user.email || 'Merchant';
    document.getElementById('balance-amount').textContent = formatMoney(profile.availableBalance, currency);
    document.getElementById('balance-currency').textContent = currency;
    document.getElementById('merchant-code').textContent = profile.merchantCode || 'Merchant account';
    renderPayments(Array.isArray(payments) ? payments : []);
  } catch (error) {
    body.innerHTML = '<tr><td colspan="5" class="empty-row">Merchant account data is unavailable.</td></tr>';
    emptyState.hidden = true;
    alertBox.hidden = false;
    alertBox.textContent = error.message || 'Could not load merchant account data.';
  }
}

document.getElementById('refresh-button')?.addEventListener('click', loadDashboard);
document.getElementById('logout-button')?.addEventListener('click', () => VigiliaAuth.logout());

if (user?.role?.toUpperCase() === 'MERCHANT') void loadDashboard();
