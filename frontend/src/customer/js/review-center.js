import { apiClient } from '../../js/api-client.js';
import { VigiliaAuth } from '../../js/auth.js';
import '../../js/components/customer/sidebar.js';
import '../../js/components/customer/top-navbar.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const createSvg = (viewBox, paths, strokeWidth = '1.8', extraAttrs = {}) => {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', viewBox);
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', strokeWidth);
  Object.entries(extraAttrs).forEach(([k, v]) => svg.setAttribute(k, v));
  paths.forEach(([tag, attrs]) => {
    const el = document.createElementNS(SVG_NS, tag);
    Object.entries(attrs).forEach(([k, v]) => el.setAttribute(k, v));
    svg.appendChild(el);
  });
  return svg;
};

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

function setTransactionPlaceholder(label) {
  const opt = document.createElement('option');
  opt.value = '';
  opt.textContent = label;
  elements.transaction.replaceChildren(opt);
}

function renderTransactionOptions() {
  const query = elements.transactionSearch.value.trim().toLowerCase();
  const statusFilter = elements.transactionStatus.value;
  const filtered = availableTransactions.filter((tx) => {
    const matchesQuery = !query || `${labelForTransaction(tx)} ${tx.id}`.toLowerCase().includes(query);
    return matchesQuery && (statusFilter === 'all' || transactionStatus(tx) === statusFilter);
  });
  const selected = elements.transaction.value;
  const opts = [new Option('Choose a transaction', '')];
  filtered.forEach((tx) => {
    const st = transactionStatus(tx);
    const stLabel = st === 'approved' ? 'Completed' : st === 'review' ? 'Under review' : 'Declined / failed';
    opts.push(new Option(`${labelForTransaction(tx)} · ${stLabel}`, String(tx.id ?? '')));
  });
  if (!filtered.length) {
    const noMatch = new Option('No matching transactions', '');
    noMatch.disabled = true;
    opts.push(noMatch);
  }
  elements.transaction.replaceChildren(...opts);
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

function buildItemCard(item) {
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
  const reference = String(item.transactionId || item.id || '—');
  const dateValue = item.createdAt || item.requestedAt || item.respondedAt;
  const dateText = dateValue && !Number.isNaN(new Date(dateValue).getTime())
    ? new Date(dateValue).toLocaleString('en', { month: 'short', day: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit' })
    : 'Date unavailable';
  const detailId = `review-details-${String(item.id || '').replace(/[^a-zA-Z0-9_-]/g, '')}`;

  const article = document.createElement('article');
  article.className = `review-card ${isConfirmation ? 'review-card-confirmation' : 'review-card-report'} ${awaiting ? 'is-pending' : ''}`.trim();

  const main = document.createElement('div');
  main.className = 'review-card-main';

  const cardIcon = document.createElement('span');
  cardIcon.className = `review-card-icon ${isConfirmation ? 'confirmation' : 'report'}`;
  cardIcon.setAttribute('aria-hidden', 'true');
  cardIcon.appendChild(createSvg(
    '0 0 24 24',
    isConfirmation
      ? [['path', { d: 'M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10Z' }], ['path', { d: 'M8 12h8m-3-3 3 3-3 3' }]]
      : [['rect', { x: '4', y: '6', width: '16', height: '12', rx: '2' }], ['path', { d: 'M4 10h16m-12 4h4' }]]
  ));

  const content = document.createElement('div');
  content.className = 'review-card-content';

  const title = document.createElement('h3');
  title.className = 'review-card-title';
  title.textContent = typeLabel;

  const msgEl = document.createElement('p');
  msgEl.className = 'review-card-message';
  msgEl.textContent = message;

  const refRow = document.createElement('div');
  refRow.className = 'review-ref-row';

  const createdSpan = document.createElement('span');
  createdSpan.className = 'review-created';
  createdSpan.append(
    createSvg(
      '0 0 16 16',
      [['rect', { x: '2.5', y: '3.5', width: '11', height: '10', rx: '1.5' }], ['path', { d: 'M5 2v3m6-3v3M3 6.5h10' }]],
      '1.5',
      { 'aria-hidden': 'true' }
    ),
    document.createTextNode(dateText)
  );

  const divider = document.createElement('span');
  divider.className = 'review-meta-divider';
  divider.setAttribute('aria-hidden', 'true');

  const refLabel = document.createElement('span');
  refLabel.className = 'review-reference-label';
  refLabel.textContent = 'Ref:';

  const refValue = document.createElement('span');
  refValue.className = 'review-ref';
  refValue.title = reference;
  refValue.textContent = reference;

  refRow.append(createdSpan, divider, refLabel, refValue);
  content.append(title, msgEl, refRow);

  const actions = document.createElement('div');
  actions.className = 'review-card-actions';

  const statusSpan = document.createElement('span');
  statusSpan.className = `review-status ${statusClass}`.trim();
  statusSpan.textContent = status;

  const detailsBtn = document.createElement('button');
  detailsBtn.type = 'button';
  detailsBtn.className = 'review-details-btn';
  detailsBtn.dataset.detailToggle = detailId;
  detailsBtn.setAttribute('aria-expanded', 'false');
  detailsBtn.setAttribute('aria-controls', detailId);
  detailsBtn.append(
    createSvg(
      '0 0 24 24',
      [['path', { d: 'M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6-10-6-10-6Z' }], ['circle', { cx: '12', cy: '12', r: '2.5' }]],
      '1.8',
      { 'aria-hidden': 'true' }
    ),
    document.createTextNode(' View details')
  );

  actions.append(statusSpan, detailsBtn);
  main.append(cardIcon, content, actions);
  article.appendChild(main);

  if (awaiting || answered) {
    const notice = document.createElement('div');
    notice.className = `review-inline-notice ${awaiting ? 'pending' : 'completed'}`;
    const symbol = document.createElement('span');
    symbol.className = 'notice-symbol';
    symbol.setAttribute('aria-hidden', 'true');
    symbol.textContent = awaiting ? 'i' : '✓';
    const text = document.createElement('span');
    text.textContent = awaiting ? 'Your response is required to proceed with this request.' : 'Your confirmation has been recorded.';
    notice.append(symbol, text);
    article.appendChild(notice);
  }

  const details = document.createElement('div');
  details.className = 'review-card-details';
  details.id = detailId;
  details.hidden = true;

  const detailsCopy = document.createElement('div');
  detailsCopy.className = 'review-details-copy';
  const detailsHeading = document.createElement('strong');
  detailsHeading.textContent = isConfirmation ? 'Confirmation request' : 'Report details';
  const detailsMsg = document.createElement('p');
  detailsMsg.textContent = message;
  detailsCopy.append(detailsHeading, detailsMsg);

  if (item.resolutionMessage) {
    const resDiv = document.createElement('div');
    resDiv.className = 'review-resolution';
    const resTitle = document.createElement('strong');
    resTitle.textContent = 'Team response';
    resDiv.append(resTitle, document.createTextNode(item.resolutionMessage));
    detailsCopy.appendChild(resDiv);
  }

  if (item.customerResponse) {
    const respDiv = document.createElement('div');
    respDiv.className = 'review-customer-response';
    const respTitle = document.createElement('strong');
    respTitle.textContent = 'Your response';
    respDiv.append(respTitle, document.createTextNode(String(item.customerResponse).replaceAll('_', ' ').toLowerCase()));
    detailsCopy.appendChild(respDiv);
  }

  details.appendChild(detailsCopy);

  if (awaiting) {
    const note = document.createElement('div');
    note.className = 'review-response-note';
    note.appendChild(document.createTextNode('Do you recognize this transfer?'));

    const responseActions = document.createElement('div');
    responseActions.className = 'review-response-actions';

    const makeAnswerBtn = (answer, btnClass, label) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `btn ${btnClass}`;
      btn.dataset.id = String(item.id ?? '');
      btn.dataset.answer = answer;
      btn.textContent = label;
      return btn;
    };

    responseActions.append(
      makeAnswerBtn('CONFIRMED', 'btn-outline', 'I made this transfer'),
      makeAnswerBtn('DISPUTED', 'btn-danger', 'I don’t recognize it')
    );
    note.appendChild(responseActions);
    details.appendChild(note);
  }

  const feedback = document.createElement('p');
  feedback.className = 'review-feedback';
  feedback.dataset.feedback = String(item.id ?? '');
  feedback.setAttribute('role', 'status');
  feedback.setAttribute('aria-live', 'polite');
  details.appendChild(feedback);

  article.appendChild(details);
  return article;
}

function buildErrorCard(text) {
  const card = document.createElement('div');
  card.className = 'pg-card';
  const p = document.createElement('p');
  p.textContent = text;
  card.appendChild(p);
  return card;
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
    elements.reportsHost.replaceChildren(...reports.map(buildItemCard));
    elements.confirmationsHost.replaceChildren(...confirmations.map(buildItemCard));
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
    const errorMsg = error.message || 'Could not load your requests. Please try again later.';
    elements.reportsCount.querySelector('[data-count-label]').textContent = 'Unavailable';
    elements.confirmationsCount.querySelector('[data-count-label]').textContent = 'Unavailable';
    elements.reportsHost.replaceChildren(buildErrorCard(errorMsg));
    elements.confirmationsHost.replaceChildren(buildErrorCard(errorMsg));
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
  setTransactionPlaceholder('Loading your transactions…');
  try {
    availableTransactions = (await fetchTransactions()).filter((tx) => tx.id);
    if (!availableTransactions.length) {
      setTransactionPlaceholder('No transactions available');
      elements.feedback.textContent = 'We couldn’t find any transactions to attach to a report.';
      elements.transactionHint.textContent = 'No transactions were found. You can still paste a transaction ID below.';
    } else {
      renderTransactionOptions();
    }
  } catch (error) {
    setTransactionPlaceholder('Could not load transactions');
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
  setTransactionPlaceholder('Choose a transaction');
  elements.transactionSearch.value = '';
  elements.transactionStatus.value = 'all';
  elements.manualTransactionId.value = '';
  document.getElementById('reportTransaction').focus();
  await loadTransactions();
}

function closeReportForm() {
  elements.modal.hidden = true;
  document.body.classList.remove('review-modal-open');
  lastFocusedElement?.focus();
}

if (VigiliaAuth.requireAuth(['CUSTOMER'])) {
  void loadRequests();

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
