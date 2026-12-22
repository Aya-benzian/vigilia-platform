import { VigiliaAuth } from '../js/auth.js';

const rawSessionId = new URLSearchParams(window.location.search).get('session');
const sessionId = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i.test(rawSessionId || '')
  ? rawSessionId
  : null;
const form = document.getElementById('checkout-form');
const submitButton = form?.querySelector('[type="submit"]');
const errorBox = document.getElementById('checkout-error');
let checkoutSession = null;

const currencyFormat = (amount, currency) => new Intl.NumberFormat('en-US', {
  style: 'currency', currency, minimumFractionDigits: 2, maximumFractionDigits: 2,
}).format(Number(amount));

function showError(message) {
  errorBox.textContent = message;
  errorBox.hidden = false;
}

function continueToLogin() {
  const redirect = `${window.location.pathname}${window.location.search}`;
  window.location.replace(`/login.html?redirect=${encodeURIComponent(redirect)}`);
}

async function request(path, options = {}) {
  const token = VigiliaAuth.getToken();
  const response = await fetch(new URL(path, window.location.origin), {
    ...options,
    headers: {
      'Accept': 'application/json',
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(options.headers || {}),
    },
  });
  const payload = await response.json().catch(() => ({}));
  if (response.status === 401) {
    VigiliaAuth.clearSession();
    continueToLogin();
    throw new Error('Your Vigilia session expired. Sign in again to continue.');
  }
  if (!response.ok) throw new Error(payload.message || `Request failed (${response.status}).`);
  return payload;
}

function setSessionDetails(session) {
  checkoutSession = session;
  document.getElementById('merchant-name').textContent = session.merchantName;
  document.getElementById('merchant-name-small').textContent = session.merchantName;
  document.getElementById('merchant-category').textContent = session.merchantCategory;
  renderCheckoutItems(session);
  const amount = currencyFormat(session.amount, session.currency);
  document.getElementById('summary-subtotal').textContent = amount;
  document.getElementById('shipping-price').textContent = 'Included';
  const total = document.getElementById('summary-total');
  const currency = document.createElement('small');
  currency.textContent = session.currency;
  total.replaceChildren(document.createTextNode(`${amount} `), currency);
  document.getElementById('cancel-checkout').href = session.returnUrl;
}

function renderCheckoutItems(session) {
  const container = document.getElementById('checkout-items');
  if (!container) return;
  container.replaceChildren();
  const items = Array.isArray(session.items) && session.items.length
    ? session.items
    : [{ name: session.description, quantity: 1, unitAmount: session.amount, imageUrl: null }];

  for (const item of items) {
    const card = document.createElement('article');
    card.className = 'product-card';

    const art = document.createElement('div');
    art.className = 'product-art';
    art.setAttribute('aria-hidden', 'true');
    art.innerHTML = '<svg viewBox="0 0 64 64"><path d="M12 35v-5a20 20 0 0 1 40 0v5"/><rect x="9" y="32" width="12" height="22" rx="5"/><rect x="43" y="32" width="12" height="22" rx="5"/><path d="M21 51h5m12 0h5"/></svg>';

    if (item.imageUrl) {
      const image = document.createElement('img');
      image.className = 'product-image';
      image.src = item.imageUrl;
      image.alt = item.name || 'Order item';
      image.referrerPolicy = 'no-referrer';
      image.addEventListener('error', () => image.replaceWith(art), { once: true });
      card.append(image);
    } else {
      card.append(art);
    }

    const copy = document.createElement('div');
    copy.className = 'product-copy';
    const name = document.createElement('strong');
    name.textContent = item.name || session.description;
    const quantity = document.createElement('span');
    quantity.textContent = `Quantity: ${Number(item.quantity) || 1}`;
    copy.append(name, quantity);

    const price = document.createElement('div');
    price.className = 'product-price';
    const lineAmount = (Number(item.unitAmount) || 0) * (Number(item.quantity) || 1);
    const lineTotal = document.createElement('strong');
    lineTotal.textContent = currencyFormat(lineAmount, session.currency);
    const currency = document.createElement('span');
    currency.textContent = session.currency;
    price.append(lineTotal, currency);

    card.append(copy, price);
    container.append(card);
  }
}

function showPaymentResult(session) {
  window.location.replace(`/payment-result.html?session=${encodeURIComponent(session.id)}`);
}

async function initialize() {
  if (!sessionId) throw new Error('This checkout link is missing its session reference. Return to the merchant and try again.');
  if (!VigiliaAuth.isAuthenticated()) {
    continueToLogin();
    return;
  }

  const user = VigiliaAuth.getUser() || {};
  const roles = [user.role, ...(user.roles || [])].filter(Boolean).map((role) => String(role).replace(/^ROLE_/, '').toUpperCase());
  if (roles.length && !roles.includes('CUSTOMER')) {
    throw new Error('Sign in with a Vigilia customer account to pay for this order.');
  }
  const session = await request(`/api/v1/checkout/sessions/${encodeURIComponent(sessionId)}`);
  setSessionDetails(session);

  const displayName = user.fullName || user.username || user.email || 'Vigilia customer';
  document.getElementById('account-name').textContent = displayName;
  document.getElementById('account-initials').textContent = displayName.split(/[\s@._-]+/).filter(Boolean).slice(0, 2).map((part) => part[0].toUpperCase()).join('') || 'VC';

  if (session.status !== 'CREATED') {
    showPaymentResult(session);
    return;
  }

  const wallet = await request('/api/v1/transactions/wallet');
  document.getElementById('wallet-balance').textContent = currencyFormat(wallet.availableBalance, wallet.currency);
  if (wallet.currency !== session.currency) {
    showError(`Your wallet is in ${wallet.currency}, but this order must be paid in ${session.currency}. Change your wallet currency and try again.`);
    submitButton.disabled = true;
  } else if (Number(wallet.availableBalance) < Number(session.amount)) {
    showError('Your available Vigilia balance is too low for this order. Add funds to your wallet, then return to this checkout.');
    submitButton.disabled = true;
  } else if (wallet.cardFrozen) {
    showError('Your Vigilia card is frozen. Unfreeze it in your wallet before paying.');
    submitButton.disabled = true;
  }
}

form?.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!checkoutSession || submitButton.disabled) return;
  errorBox.hidden = true;
  submitButton.disabled = true;
  submitButton.textContent = 'Authorizing payment…';
  try {
    const result = await request(`/api/v1/checkout/sessions/${encodeURIComponent(sessionId)}/pay`, { method: 'POST', body: '{}' });
    setSessionDetails(result);
    showPaymentResult(result);
  } catch (error) {
    showError(error.message || 'Vigilia could not process this payment. Please try again.');
    submitButton.disabled = false;
    submitButton.innerHTML = 'Pay securely <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14m-6-6 6 6-6 6"/></svg>';
  }
});

initialize().catch((error) => showError(error.message || 'This checkout session could not be loaded.'));
