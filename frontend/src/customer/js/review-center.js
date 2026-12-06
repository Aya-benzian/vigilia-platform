import { apiClient } from '../../js/api-client.js';
import { VigiliaAuth } from '../../js/auth.js';
import '../../js/components/customer/sidebar.js';
import '../../js/components/customer/top-navbar.js';

const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[char]));

const unwrapList = (response) => {
  if (Array.isArray(response)) return response;
  const data = response?.data ?? response;
  if (Array.isArray(data)) return data;
  if (Array.isArray(data?.content)) return data.content;
  return [];
};

const elements = {
  reportsHost: document.getElementById('reportsList'),
  confirmationsHost: document.getElementById('confirmationsList'),
  reportsEmpty: document.getElementById('reportsEmpty'),
  confirmationsEmpty: document.getElementById('confirmationsEmpty'),
  reportsCount: document.getElementById('reportsCount'),
  confirmationsCount: document.getElementById('confirmationsCount'),
  modal: document.getElementById('reportModal'),
  form: document.getElementById('reportForm'),
  transaction: document.getElementById('reportTransaction'),
  transactionSearch: document.getElementById('transactionSearch'),
  transactionStatus: document.getElementById('transactionStatusFilter'),
  manualTransactionId: document.getElementById('manualTransactionId'),
  transactionHint: document.getElementById('transactionResultsHint'),
  message: document.getElementById('reportMessage'),
  feedback: document.getElementById('reportFeedback'),
  submit: document.getElementById('submitReportBtn'),
};

let transactionsLoaded = false;
let lastFocusedElement = null;
let availableTransactions = [];

function labelForTransaction(tx) {
  const name = tx.merchantName || tx.recipientName || tx.description || tx.productName || 'Transaction';
  const kind = String(tx.type || tx.category || 'Payment').replaceAll('_', ' ').toLowerCase();
  const amount = Number(tx.amount);
  const currency = tx.currency || 'EUR';
  const amountText = Number.isFinite(amount)
    ? ` · ${new Intl.NumberFormat('en', { style: 'currency', currency }).format(Math.abs(amount))}`
    : '';
  const dateValue = tx.createdAt || tx.timestamp || tx.transactionDate;
  const date = dateValue && !Number.isNaN(new Date(dateValue).getTime())
    ? ` · ${new Date(dateValue).toLocaleDateString()}`
    : '';
  return `${name} · ${kind}${amountText}${date}`;
}

function transactionStatus(tx) {
  const status = String(tx.status || 'APPROVED').toUpperCase();
  if (['PENDING_REVIEW', 'REVIEW', 'PENDING', 'HELD', 'UNDER_REVIEW', 'FLAGGED'].includes(status)) return 'review';
  if (['DECLINED', 'REJECTED', 'BLOCKED', 'FAILED'].includes(status)) return 'declined';
  return 'approved';
}

function renderTransactionOptions() {
  const query = elements.transactionSearch.value.trim().toLowerCase();
  const statusFilter = elements.transactionStatus.value;
  const filtered = availableTransactions.filter((tx) => {
    const matchesQuery = !query || `${labelForTransaction(tx)} ${tx.id}`.toLowerCase().includes(query);
    return matchesQuery && (statusFilter === 'all' || transactionStatus(tx) === statusFilter);
  });
  const selected = elements.transaction.value;
  elements.transaction.innerHTML = '<option value="">Choose a transaction</option>'
    + filtered.map((tx) => `<option value="${esc(tx.id)}">${esc(labelForTransaction(tx))} · ${esc(transactionStatus(tx) === 'approved' ? 'Completed' : transactionStatus(tx) === 'review' ? 'Under review' : 'Declined / failed')}</option>`).join('')
    + (filtered.length ? '' : '<option value="" disabled>No matching transactions</option>');
  if (filtered.some((tx) => String(tx.id) === selected)) elements.transaction.value = selected;
  elements.transactionHint.textContent = `${filtered.length} ${filtered.length === 1 ? 'transaction' : 'transactions'} shown. Search by merchant or ID, or filter by status.`;
}

async function fetchTransactions() {
  const firstPage = await apiClient.get('/api/v1/transactions?page=0&size=100');
  const transactions = unwrapList(firstPage);
  const totalPages = Number(firstPage?.totalPages || firstPage?.data?.totalPages || 1);
  if (totalPages <= 1) return transactions;
  const pages = await Promise.all(Array.from({ length: totalPages - 1 }, (_, index) =>
    apiClient.get(`/api/v1/transactions?page=${index + 1}&size=100`)));
  pages.forEach((page) => transactions.push(...unwrapList(page)));
  return transactions;
}

function renderItem(item) {
  const isConfirmation = item.interactionType === 'CONFIRMATION';
  const awaiting = isConfirmation && item.status === 'AWAITING_CUSTOMER';
  const resolved = item.status === 'RESOLVED';
  const answered = isConfirmation && item.status === 'ANSWERED';
  const typeLabel = isConfirmation ? 'Transfer confirmation' : (resolved ? 'Report details' : 'Transaction report');
  const status = awaiting ? 'Pending' : String(item.status || 'OPEN').replaceAll('_', ' ').toLowerCase();
  const statusClass = item.status === 'AWAITING_CUSTOMER' ? 'awaiting'
    : item.status === 'OPEN' ? 'open'
    : item.status === 'ANSWERED' ? 'answered'
      : item.status === 'RESOLVED' ? 'resolved' : '';
  const message = item.analystMessage || item.customerMessage || 'No message was provided.';
  const reference = item.transactionId || item.id || '—';
  const dateValue = item.createdAt || item.requestedAt || item.respondedAt;
  const dateText = dateValue && !Number.isNaN(new Date(dateValue).getTime())
    ? new Date(dateValue).toLocaleString('en', { month: 'short', day: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit' })
    : 'Date unavailable';
  const detailId = `review-details-${String(item.id || '').replace(/[^a-zA-Z0-9_-]/g, '')}`;

  return `<article class="review-card ${isConfirmation ? 'review-card-confirmation' : 'review-card-report'} ${awaiting ? 'is-pending' : ''}">
    <div class="review-card-main">
      <span class="review-card-icon ${isConfirmation ? 'confirmation' : 'report'}" aria-hidden="true">
        ${isConfirmation
          ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10Z"/><path d="M8 12h8m-3-3 3 3-3 3"/></svg>'
          : '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="4" y="6" width="16" height="12" rx="2"/><path d="M4 10h16m-12 4h4"/></svg>'}
      </span>
      <div class="review-card-content">
        <h3 class="review-card-title">${typeLabel}</h3>
        <p class="review-card-message">${esc(message)}</p>
        <div class="review-ref-row">
          <span class="review-created"><svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><rect x="2.5" y="3.5" width="11" height="10" rx="1.5"/><path d="M5 2v3m6-3v3M3 6.5h10"/></svg>${esc(dateText)}</span>
          <span class="review-meta-divider" aria-hidden="true"></span>
          <span class="review-reference-label">Ref:</span>
          <span class="review-ref" title="${esc(reference)}">${esc(reference)}</span>
        </div>
      </div>
      <div class="review-card-actions">
        <span class="review-status ${statusClass}">${esc(status)}</span>
        <button type="button" class="review-details-btn" data-detail-toggle="${esc(detailId)}" aria-expanded="false" aria-controls="${esc(detailId)}">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6-10-6-10-6Z"/><circle cx="12" cy="12" r="2.5"/></svg>
          View details
        </button>
      </div>
    </div>
    ${awaiting ? '<div class="review-inline-notice pending"><span class="notice-symbol" aria-hidden="true">i</span><span>Your response is required to proceed with this request.</span></div>' : ''}
    ${answered ? '<div class="review-inline-notice completed"><span class="notice-symbol" aria-hidden="true">✓</span><span>Your confirmation has been recorded.</span></div>' : ''}
    <div class="review-card-details" id="${esc(detailId)}" hidden>
      <div class="review-details-copy"><strong>${isConfirmation ? 'Confirmation request' : 'Report details'}</strong><p>${esc(message)}</p>
        ${item.resolutionMessage ? `<div class="review-resolution"><strong>Team response</strong>${esc(item.resolutionMessage)}</div>` : ''}
        ${item.customerResponse ? `<div class="review-customer-response"><strong>Your response</strong>${esc(String(item.customerResponse).replaceAll('_', ' ').toLowerCase())}</div>` : ''}
      </div>
      ${awaiting ? '<div class="review-response-note">Do you recognize this transfer?<div class="review-response-actions"><button type="button" class="btn btn-outline" data-id="' + esc(item.id) + '" data-answer="CONFIRMED">I made this transfer</button><button type="button" class="btn btn-danger" data-id="' + esc(item.id) + '" data-answer="DISPUTED">I don’t recognize it</button></div></div>' : ''}
      <p class="review-feedback" data-feedback="${esc(item.id)}" role="status" aria-live="polite"></p>
    </div>
  </article>`;
}

async function loadRequests() {
  elements.reportsCount.querySelector('[data-count-label]').textContent = 'Loading…';
  elements.confirmationsCount.querySelector('[data-count-label]').textContent = 'Loading…';
  elements.reportsEmpty.hidden = true;
  elements.confirmationsEmpty.hidden = true;
  try {
    const items = unwrapList(await apiClient.get('/api/v1/risk/customer-interactions/mine'));
    const reports = items.filter((item) => item.interactionType !== 'CONFIRMATION');
    const confirmations = items.filter((item) => item.interactionType === 'CONFIRMATION');
    elements.reportsHost.innerHTML = reports.map(renderItem).join('');
    elements.confirmationsHost.innerHTML = confirmations.map(renderItem).join('');
    setupViewAll(elements.reportsHost, document.getElementById('viewAllReports'));
    setupViewAll(elements.confirmationsHost, document.getElementById('viewAllConfirmations'));
    elements.reportsCount.querySelector('[data-count-label]').textContent = `${reports.length} ${reports.length === 1 ? 'report' : 'reports'}`;
    elements.confirmationsCount.querySelector('[data-count-label]').textContent = `${confirmations.length} ${confirmations.length === 1 ? 'request' : 'requests'}`;
    elements.reportsEmpty.hidden = reports.length > 0;
    elements.confirmationsEmpty.hidden = confirmations.length > 0;
    [elements.reportsHost, elements.confirmationsHost].forEach((host) => host.querySelectorAll('[data-detail-toggle]').forEach((button) => {
      button.addEventListener('click', () => {
        const details = document.getElementById(button.dataset.detailToggle);
        const expanded = button.getAttribute('aria-expanded') === 'true';
        button.setAttribute('aria-expanded', String(!expanded));
        button.classList.toggle('expanded', !expanded);
        button.lastChild.textContent = expanded ? ' View details' : ' Hide details';
        details.hidden = expanded;
      });
    }));
    bindResponseButtons();
  } catch (error) {
    const message = `<div class="pg-card"><p>${esc(error.message || 'Could not load your requests. Please try again later.')}</p></div>`;
    elements.reportsCount.querySelector('[data-count-label]').textContent = 'Unavailable';
    elements.confirmationsCount.querySelector('[data-count-label]').textContent = 'Unavailable';
    elements.reportsHost.innerHTML = message;
    elements.confirmationsHost.innerHTML = message;
  }
}

function bindResponseButtons() {
  [elements.reportsHost, elements.confirmationsHost].forEach((host) => host.querySelectorAll('button[data-answer]').forEach((button) => {
    button.addEventListener('click', async () => {
      const { answer, id } = button.dataset;
      const group = button.closest('.review-response-actions');
      group.querySelectorAll('button').forEach((item) => { item.disabled = true; });
      try {
        const result = await apiClient.post(`/api/v1/risk/customer-interactions/${encodeURIComponent(id)}/response`, { answer, message: '' });
        const item = result?.data || result;
        if (item?.status === 'ANSWERED') await loadRequests();
        else throw new Error('Your response was not recorded. Refresh the page and try again.');
      } catch (error) {
        const feedback = host.querySelector(`[data-feedback="${CSS.escape(id)}"]`);
        if (feedback) feedback.textContent = error.message || 'Unable to submit your response.';
        group.querySelectorAll('button').forEach((item) => { item.disabled = false; });
      }
    });
  }));
}

function setupViewAll(host, button) {
  const cards = [...host.querySelectorAll('.review-card')];
  const expandable = cards.length > 3;
  button.hidden = !expandable;
  let expanded = false;
  cards.forEach((card, index) => { card.hidden = expandable && index > 2; });
  button.onclick = () => {
    expanded = !expanded;
    cards.forEach((card, index) => { card.hidden = !expanded && index > 2; });
    button.firstChild.textContent = expanded ? 'Show less ' : 'View all ';
    button.lastChild.textContent = expanded ? '↑' : '→';
    button.setAttribute('aria-expanded', String(expanded));
  };
}

async function loadTransactions() {
  elements.transaction.innerHTML = '<option value="">Loading your transactions…</option>';
  try {
    availableTransactions = (await fetchTransactions()).filter((tx) => tx.id);
    transactionsLoaded = true;
    if (!availableTransactions.length) {
      elements.transaction.innerHTML = '<option value="">No transactions available</option>';
      elements.feedback.textContent = 'We couldn’t find any transactions to attach to a report.';
      elements.transactionHint.textContent = 'No transactions were found. You can still paste a transaction ID below.';
    } else {
      renderTransactionOptions();
    }
  } catch (error) {
    elements.transaction.innerHTML = '<option value="">Could not load transactions</option>';
    elements.feedback.textContent = error.message || 'Could not load your transactions. Close this form and try again.';
  }
}

async function openReportForm() {
  lastFocusedElement = document.activeElement;
  elements.modal.hidden = false;
  document.body.classList.add('review-modal-open');
  elements.feedback.textContent = '';
  elements.feedback.classList.remove('success');
  elements.form.reset();
  elements.transaction.innerHTML = '<option value="">Choose a transaction</option>';
  elements.transactionSearch.value = '';
  elements.transactionStatus.value = 'all';
  elements.manualTransactionId.value = '';
  transactionsLoaded = false;
  document.getElementById('reportTransaction').focus();
  await loadTransactions();
}

function closeReportForm() {
  elements.modal.hidden = true;
  document.body.classList.remove('review-modal-open');
  lastFocusedElement?.focus();
}

if (VigiliaAuth.requireAuth(['CUSTOMER'])) {
  loadRequests();

  document.getElementById('openReportBtn').addEventListener('click', openReportForm);
  document.getElementById('emptyReportBtn').addEventListener('click', openReportForm);
  document.getElementById('closeReportBtn').addEventListener('click', closeReportForm);
  document.getElementById('cancelReportBtn').addEventListener('click', closeReportForm);
  elements.transactionSearch.addEventListener('input', renderTransactionOptions);
  elements.transactionStatus.addEventListener('change', renderTransactionOptions);
  elements.transaction.addEventListener('change', () => {
    if (elements.transaction.value) elements.manualTransactionId.value = '';
  });
  elements.manualTransactionId.addEventListener('input', () => {
    if (elements.manualTransactionId.value.trim()) elements.transaction.value = '';
  });
  elements.modal.addEventListener('click', (event) => {
    if (event.target === elements.modal) closeReportForm();
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !elements.modal.hidden) closeReportForm();
  });

  elements.form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const transactionId = elements.manualTransactionId.value.trim() || elements.transaction.value;
    const message = elements.message.value.trim();
    if (!transactionId) {
      elements.feedback.textContent = 'Choose a transaction or enter its transaction ID.';
      return;
    }
    if (message.length < 5) {
      elements.feedback.textContent = 'Please describe the issue in at least 5 characters.';
      return;
    }

    elements.submit.disabled = true;
    elements.submit.textContent = 'Submitting…';
    elements.feedback.textContent = '';
    elements.feedback.classList.remove('success');
    try {
      await apiClient.post('/api/v1/risk/customer-interactions/reports', { transactionId, message });
      elements.feedback.textContent = 'Report submitted. You can follow its progress in your requests.';
      elements.feedback.classList.add('success');
      await loadRequests();
      window.setTimeout(closeReportForm, 800);
    } catch (error) {
      elements.feedback.textContent = error.message || 'Could not submit your report. Please try again.';
    } finally {
      elements.submit.disabled = false;
      elements.submit.textContent = 'Submit report';
    }
  });
}
