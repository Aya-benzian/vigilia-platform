import { VigiliaAuth } from '../js/auth.js';

const rawSessionId = new URLSearchParams(window.location.search).get('session');
const sessionId = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i.test(rawSessionId || '')
  ? rawSessionId
  : null;
const setText = (id, value) => {
  const element = document.getElementById(id);
  if (element) element.textContent = value;
};
const setRiskText = (value) => {
  const element = document.querySelector('#risk-message p');
  if (element) element.textContent = value;
};
const formatDate = (value) => value ? new Date(value).toLocaleString() : '—';
const formatMoney = (amount, currency) => new Intl.NumberFormat('en-US', {
  style: 'currency', currency, minimumFractionDigits: 2, maximumFractionDigits: 2,
}).format(Number(amount));

function signInAgain() {
  const redirect = `${window.location.pathname}${window.location.search}`;
  window.location.replace(`/login.html?redirect=${encodeURIComponent(redirect)}`);
}

async function loadSession() {
  const token = VigiliaAuth.getToken();
  if (!token) return signInAgain();
  if (!sessionId) throw new Error('This result link is missing its checkout session reference.');

  const sessionUrl = new URL(`/api/v1/checkout/sessions/${encodeURIComponent(sessionId)}`, window.location.origin);
  const response = await fetch(sessionUrl, {
    headers: { Accept: 'application/json', Authorization: `Bearer ${token}` },
  });
  const session = await response.json().catch(() => ({}));
  if (response.status === 401) {
    VigiliaAuth.clearSession();
    signInAgain();
    return;
  }
  if (!response.ok) throw new Error(session.message || `Could not load the payment result (${response.status}).`);

  const status = String(session.status || '').toUpperCase();
  const approved = status === 'APPROVED';
  const review = status === 'PENDING_REVIEW';
  const processing = status === 'PENDING' || status === 'PROCESSING';
  const rejected = status === 'REJECTED' || status === 'EXPIRED';

  setText('result-merchant', session.merchantName);
  setText('result-category', session.merchantCategory);
  setText('result-product', session.description);
  setText('result-amount', `${formatMoney(session.amount, session.currency)} ${session.currency}`);
  setText('result-date', formatDate(session.createdAt));
  setText('transaction-reference', session.transactionId || session.id);
  document.getElementById('back-merchant').href = session.returnUrl;
  document.getElementById('return-to-merchant').href = session.returnUrl;

  const icon = document.getElementById('result-icon');
  icon.classList.toggle('decline-state', rejected);
  icon.classList.toggle('preview-state', !approved && !rejected);
  if (rejected) icon.innerHTML = '<span aria-hidden="true">×</span>';
  else if (!approved) icon.innerHTML = '<span aria-hidden="true">…</span>';

  if (approved) {
    setText('result-eyebrow', 'Transaction complete');
    setText('result-title', 'Payment approved');
    setText('result-description', 'Your payment was approved and the merchant balance has been credited.');
    setRiskText('Vigilia completed its risk checks before settling this payment.');
    setText('timeline-final', 'Payment approved');
    setText('next-description', 'The merchant can now process your order. The payment is recorded in your Vigilia transaction history.');
  } else if (review) {
    setText('result-eyebrow', 'Risk review');
    setText('result-title', 'Payment under review');
    setText('result-description', 'Vigilia has reserved the amount while an analyst reviews this payment.');
    setRiskText('No merchant credit is made while a payment is under review.');
    setText('timeline-final', 'Waiting for analyst decision');
    setText('next-description', 'The merchant will receive the payment if the review approves it. Return to the merchant to check the order again later.');
  } else if (processing) {
    setText('result-eyebrow', 'Payment processing');
    setText('result-title', 'Payment is processing');
    setText('result-description', 'Vigilia has reserved the amount and is waiting for a final risk decision.');
    setRiskText('The merchant is not credited until Vigilia approves the payment.');
    setText('timeline-final', 'Decision pending');
    setText('next-description', 'Return to the merchant to check the latest order status.');
  } else if (rejected) {
    setText('result-eyebrow', 'Payment not completed');
    setText('result-title', status === 'EXPIRED' ? 'Checkout session expired' : 'Payment declined');
    setText('result-description', status === 'EXPIRED' ? 'This checkout session expired before payment was completed.' : 'Vigilia declined this payment and released the reserved amount back to your wallet.');
    setRiskText('No funds were transferred to the merchant.');
    setText('timeline-final', status === 'EXPIRED' ? 'Session expired' : 'Payment declined');
    setText('next-description', 'Return to the merchant to retry checkout or choose another payment method.');
  } else {
    setText('result-eyebrow', 'Checkout not submitted');
    setText('result-title', 'Payment not started');
    setText('result-description', 'No payment has been submitted for this checkout session.');
    setRiskText('No funds were moved.');
    setText('timeline-final', 'Waiting for payment');
    setText('next-description', 'Return to the merchant to start this payment again.');
  }

  const steps = [...document.querySelectorAll('#status-timeline li')];
  if (steps.length === 4) {
    steps[0].classList.add('complete');
    steps[1].classList.toggle('complete', Boolean(session.transactionId));
    steps[2].classList.toggle('complete', approved || rejected || review);
    steps[3].classList.toggle('complete', approved);
    steps[3].querySelector('b').textContent = approved ? 'Merchant balance credited' : 'Merchant not credited yet';
    document.querySelectorAll('.status-time').forEach((element) => { element.textContent = formatDate(session.createdAt); });
  }
  if (!session.transactionId) document.querySelector('.result-transaction-link').hidden = true;
}

loadSession().catch((error) => {
  setText('result-eyebrow', 'Payment status unavailable');
  setText('result-title', 'Could not load this payment');
  setText('result-description', error.message || 'Refresh this page or return to the merchant to check the order.');
  setRiskText('This screen could not retrieve a confirmed payment status.');
});
