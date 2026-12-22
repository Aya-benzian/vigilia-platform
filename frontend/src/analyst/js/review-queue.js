/**
 * Vigilia Platform — Human Analyst Review Queue Controller
 * 100% Connected to Real Backend Microservices (no synthetic fallback data):
 *  - Pending Queue:   GET /api/v1/risk/reviews/pending?page=..&size=100 (risk-management-service)
 *  - Tx Enrichment:   GET /api/v1/transactions/{id}                     (transaction-service)
 *  - Customer Lookup: GET /api/v1/customers/{id}                        (customer-service)
 */

import { apiClient } from '../../js/api-client.js';
import { VigiliaAuth } from '../../js/auth.js';
import '../../js/components/analyst/sidebar.js';
import '../../js/components/analyst/top-navbar.js';

document.addEventListener('DOMContentLoaded', async () => {
  if (!VigiliaAuth.requireAuth(['ANALYST', 'ADMIN'])) {
    return;
  }

  // ── Elements ──────────────────────────────────────────────────────────
  const tbody = document.getElementById('rqTableBody');
  const tableCard = document.getElementById('rqTableCard');
  const filterBar = document.getElementById('rqFilterBar');
  const reportedRejectionsCard = document.getElementById('rqReportedRejectionsCard');
  const reportedRejectionsList = document.getElementById('rqReportedRejectionsList');
  const emptyCard = document.getElementById('rqEmptyCard');
  const emptyTitle = document.getElementById('rqEmptyTitle');
  const emptySubtext = document.getElementById('rqEmptySubtext');
  const showingText = document.getElementById('rqShowingText');
  const paginationControls = document.querySelector('.rq-pagination-controls');

  const searchInput = document.getElementById('rqCaseSearch');
  const getTopSearchInput = () => document.getElementById('analystTopSearch');
  const domainSelect = document.getElementById('filterDomain');
  const riskSelect = document.getElementById('filterRisk');
  const amountSelect = document.getElementById('filterAmount');
  const toggleAmbiguous = document.getElementById('toggleAmbiguous');
  const btnQuickReset = document.getElementById('btnQuickReset');
  const btnReset = document.getElementById('btnResetFilters');
  const btnRefresh = document.getElementById('btnRefresh');
  const checkAll = document.getElementById('checkAll');

  const sortDateBtn = document.getElementById('sortDateBtn');
  const sortScoreBtn = document.getElementById('sortScoreBtn');
  const tabButtons = document.querySelectorAll('.rq-tab-btn[data-tab]');

  // ── State ─────────────────────────────────────────────────────────────
  let allCases = [];
  let reportedRejections = [];
  let totalBackendCases = 0;
  let filteredCases = [];
  let currentPage = 1;
  const pageSize = 15;
  let activeTab = 'all'; // 'all' | 'critical' | 'ambiguous' | 'high_value'
  let sortBy = 'opened_desc'; // 'opened_desc' | 'opened_asc' | 'score_desc' | 'score_asc'
  let isApiError = false;
  let fullEnrichmentDone = false;
  let fullEnrichmentPromise = null;

  const txCache = new Map();
  const customerCache = new Map();
  const currentUser = VigiliaAuth.getUser() || {};

  // ── Helpers ───────────────────────────────────────────────────────────
  const escapeHtml = (str) => {
    if (str == null) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  };

  const formatAmount = (amt, curr) => {
    if (amt == null || Number.isNaN(Number(amt))) return '—';
    const num = Number(amt);
    if (!curr) {
      return new Intl.NumberFormat('en-US', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      }).format(num);
    }
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: String(curr).toUpperCase(),
      maximumFractionDigits: 2,
    }).format(num);
  };

  const formatDate = (isoStr) => {
    if (!isoStr) return { main: '—', sub: '' };
    const d = new Date(isoStr);
    if (Number.isNaN(d.getTime())) return { main: '—', sub: '' };
    const main = d.toLocaleDateString('en-US', { day: '2-digit', month: 'short', year: 'numeric' });
    const sub = `${d.toLocaleTimeString('en-US', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
      timeZone: 'UTC',
    })} UTC`;
    return { main, sub };
  };

  const formatSla = (secs) => {
    if (secs <= 0) return 'Expired';
    if (secs >= 3600) {
      const h = Math.floor(secs / 3600);
      const m = Math.floor((secs % 3600) / 60);
      return `${h}h ${String(m).padStart(2, '0')}m`;
    }
    const m = Math.floor(secs / 60);
    const s = secs % 60;
    return `${m}m ${String(s).padStart(2, '0')}s`;
  };

  const parseFeaturesJson = (raw) => {
    if (!raw) return {};
    if (typeof raw === 'object') return raw;
    try {
      return JSON.parse(raw);
    } catch {
      return {};
    }
  };

  const getRiskBand = (c) => {
    const p = String(c.priority || '').toUpperCase();
    const score = Number(c.fraud_probability || 0);
    if (p === 'CRITICAL' || score >= 0.62) return 'critical';
    if (p === 'HIGH' || score >= 0.55) return 'high';
    if (p === 'MEDIUM' || score >= 0.45) return 'medium';
    return 'low';
  };

  const isCriticalCase = (c) => getRiskBand(c) === 'critical';

  const isOverdueCase = (c) => {
    if (!c.sla_due_at || c.sla_paused_at) return false;
    const dueMs = new Date(c.sla_due_at).getTime();
    return !Number.isNaN(dueMs) && dueMs < Date.now();
  };

  function mapReviewCase(rc) {
    const evalObj = rc.riskEvaluation || {};
    const features = parseFeaturesJson(evalObj.features);
    const prob = evalObj.fraudProbability != null ? Number(evalObj.fraudProbability) : 0;
    const uncertainty = evalObj.uncertainty != null ? Number(evalObj.uncertainty) : 0;
    const reason = String(evalObj.decisionReason || 'PENDING_REVIEW');
    const isAmbiguous = uncertainty >= 0.15
      || reason.includes('UNCERTAINTY')
      || reason.includes('AMBIGUOUS');

    const initialAmount = features.amt ?? features.amount ?? null;

    return {
      id: rc.id,
      case_number: `VG-${String(rc.id || '').slice(0, 4).toUpperCase()}`,
      transaction_id: rc.transactionId || evalObj.transactionId || '',
      customer_id: evalObj.customerId || '',
      assigned_analyst_id: rc.assignedAnalystId || null,
      transaction_type: String(evalObj.transactionType || 'TRANSFER').toUpperCase(),
      status: rc.status || 'OPEN',
      priority: String(rc.priority || 'MEDIUM').toUpperCase(),
      opened_at: rc.openedAt || evalObj.createdAt || null,
      sla_due_at: rc.slaDueAt || null,
      sla_paused_at: rc.slaPausedAt || null,
      amount: initialAmount != null ? Number(initialAmount) : null,
      currency: features.currency || null,
      counterparty_name: features.merchant || features.merchantName || null,
      customer_name: null,
      fraud_probability: prob,
      uncertainty,
      decision_reason: reason,
      is_ambiguous: isAmbiguous,
      enriched: false,
    };
  }

  // ── Load ALL Pending Pages from Backend ───────────────────────────────
  async function loadQueueData() {
    isApiError = false;
    fullEnrichmentDone = false;
    fullEnrichmentPromise = null;

    if (btnRefresh) btnRefresh.disabled = true;
    if (tbody) {
      tbody.innerHTML = `
        <tr>
          <td colspan="9" class="rq-loading-cell">
            <div class="rq-spinner"></div>
            <span>Loading live cases from Risk Management Service...</span>
          </td>
        </tr>
      `;
    }
    if (tableCard) tableCard.hidden = false;
    if (emptyCard) emptyCard.hidden = true;

    try {
      const firstRes = await apiClient.get('/api/v1/risk/reviews/pending?page=0&size=100&sort=openedAt,desc');
      const firstBody = firstRes?.data || firstRes;
      const firstContent = Array.isArray(firstBody?.content)
        ? firstBody.content
        : (Array.isArray(firstBody) ? firstBody : []);

      totalBackendCases = typeof firstBody?.totalElements === 'number'
        ? firstBody.totalElements
        : firstContent.length;

      const totalPages = typeof firstBody?.totalPages === 'number' ? firstBody.totalPages : 1;
      let allRaw = [...firstContent];

      if (totalPages > 1) {
        const pagePromises = [];
        for (let p = 1; p < totalPages; p += 1) {
          pagePromises.push(
            apiClient.get(`/api/v1/risk/reviews/pending?page=${p}&size=100&sort=openedAt,desc`)
          );
        }
        const extraResults = await Promise.allSettled(pagePromises);
        extraResults.forEach((res) => {
          if (res.status === 'fulfilled' && res.value) {
            const body = res.value?.data || res.value;
            const list = Array.isArray(body?.content) ? body.content : [];
            allRaw = allRaw.concat(list);
          }
        });
      }

      allCases = allRaw.map(mapReviewCase);
      updateKpisAndTabCounts();
      await applyFilters();

      // Enrich all remaining cases in background so Search & Amount filters cover 100% of the queue
      fullEnrichmentPromise = enrichRemainingInBackground();
    } catch (err) {
      isApiError = true;
      allCases = [];
      totalBackendCases = 0;
      updateKpisAndTabCounts();
      showErrorState(err.message || 'Unable to load pending review cases from backend.');
    } finally {
      if (btnRefresh) btnRefresh.disabled = false;
    }
  }

  function showErrorState(msg) {
    if (tableCard) tableCard.hidden = true;
    if (emptyCard) emptyCard.hidden = false;
    if (emptyTitle) emptyTitle.textContent = 'Unable to load Review Queue';
    if (emptySubtext) emptySubtext.textContent = msg;
    if (btnReset) {
      btnReset.hidden = false;
      btnReset.innerHTML = '<span>Retry</span>';
    }
  }

  // ── Enrich Cases with Transaction & Customer Services ─────────────────
  async function enrichCases(items) {
    const pending = (items || []).filter((c) => !c.enriched);
    if (pending.length === 0) return;

    // 1. Fetch unique transactions in parallel
    const uniqueTxIds = [...new Set(pending.map((c) => c.transaction_id).filter((id) => id && !txCache.has(id)))];
    await Promise.allSettled(
      uniqueTxIds.map(async (txId) => {
        try {
          const txRes = await apiClient.get(`/api/v1/transactions/${encodeURIComponent(txId)}`);
          const tx = txRes?.data || txRes;
          if (tx) txCache.set(txId, tx);
        } catch {
          // Optional enrichment
        }
      })
    );

    pending.forEach((c) => {
      const tx = txCache.get(c.transaction_id);
      if (tx) {
        if (tx.amount != null) c.amount = Number(tx.amount);
        if (tx.currency) c.currency = tx.currency;
        if (tx.type) c.transaction_type = String(tx.type).toUpperCase();
        if (tx.merchantName) c.counterparty_name = tx.merchantName;
        else if (tx.memo) c.counterparty_name = tx.memo;
        if (tx.recipientCustomerId) c.recipient_customer_id = tx.recipientCustomerId;
        if (!c.customer_id && tx.customerId) c.customer_id = tx.customerId;
      }
    });

    // 2. Fetch unique customers (senders + transfer recipients) in parallel
    const custIdSet = new Set();
    pending.forEach((c) => {
      if (c.customer_id && !customerCache.has(c.customer_id)) custIdSet.add(c.customer_id);
      if (c.recipient_customer_id && !customerCache.has(c.recipient_customer_id)) custIdSet.add(c.recipient_customer_id);
    });
    const uniqueCustIds = [...custIdSet];
    await Promise.allSettled(
      uniqueCustIds.map(async (custId) => {
        try {
          const custRes = await apiClient.get(`/api/v1/customers/${encodeURIComponent(custId)}`);
          const cust = custRes?.data || custRes;
          if (cust) customerCache.set(custId, cust);
        } catch {
          // Optional enrichment
        }
      })
    );

    pending.forEach((c) => {
      const cust = c.customer_id ? customerCache.get(c.customer_id) : null;
      if (cust?.fullName) {
        c.customer_name = cust.fullName;
      } else if (c.customer_id && !c.customer_name) {
        c.customer_name = `Customer ${String(c.customer_id).slice(0, 6).toUpperCase()}`;
      }
      if (!c.counterparty_name && c.recipient_customer_id) {
        const recCust = customerCache.get(c.recipient_customer_id);
        if (recCust?.fullName) c.counterparty_name = recCust.fullName;
      }
      c.enriched = true;
    });
  }

  async function enrichRemainingInBackground() {
    const batchSize = 25;
    for (let i = 0; i < allCases.length; i += batchSize) {
      const batch = allCases.slice(i, i + batchSize);
      await enrichCases(batch);
    }
    fullEnrichmentDone = true;
    updateKpisAndTabCounts();
    if (hasActiveFilters()) {
      await applyFilters();
    }
  }

  // ── KPIs & Triage Tab Counts ──────────────────────────────────────────
  function updateKpisAndTabCounts() {
    const totalPending = allCases.length;
    const criticalCases = allCases.filter(isCriticalCase);
    const ambiguousCases = allCases.filter((c) => c.is_ambiguous);
    const highValueCases = allCases.filter((c) => c.amount != null && Number(c.amount) >= 1000);
    const overdueCount = allCases.filter(isOverdueCase).length;
    const transfers = allCases.filter((c) => c.transaction_type !== 'PURCHASE').length;
    const purchases = allCases.filter((c) => c.transaction_type === 'PURCHASE').length;

    const setEl = (id, text) => {
      const el = document.getElementById(id);
      if (el) el.textContent = text;
    };

    setEl('rqKpiTotal', totalPending.toLocaleString('en-US'));
    setEl(
      'rqKpiTotalSub',
      totalPending === totalBackendCases
        ? 'All active review cases loaded'
        : `${totalPending} of ${totalBackendCases} loaded`
    );

    setEl('rqKpiUrgent', criticalCases.length.toLocaleString('en-US'));
    setEl('rqKpiUrgentSub', `${overdueCount} overdue SLA · score ≥ 0.62`);

    setEl('rqKpiAmbiguous', ambiguousCases.length.toLocaleString('en-US'));
    setEl('rqKpiAmbiguousSub', '[legit, fraud] uncertainty sets');

    setEl('rqKpiDomain', `${transfers} / ${purchases}`);
    setEl('rqKpiDomainSub', 'Transfers / Purchases');

    setEl('countAll', String(allCases.length));
    setEl('countUrgent', String(criticalCases.length));
    setEl('countAmbiguous', String(ambiguousCases.length));
    setEl('countHighValue', fullEnrichmentDone ? String(highValueCases.length) : '…');
    setEl('countReportedRejections', String(reportedRejections.length));
  }

  function setReportedState(text, isError = false) {
    if (!reportedRejectionsList) return;
    const state = document.createElement('div');
    state.className = isError ? 'rq-reported-state is-error' : 'rq-reported-state';
    state.textContent = text;
    reportedRejectionsList.replaceChildren(state);
  }

  async function loadReportedRejections() {
    setReportedState('Loading open customer reports…');
    try {
      const response = await apiClient.get('/api/v1/risk/customer-interactions/reports/open');
      const body = response?.data || response;
      const reports = Array.isArray(body) ? body : [];
      const transactions = await Promise.all(reports.map(async (report) => {
        try {
          const result = await apiClient.get(`/api/v1/transactions/${encodeURIComponent(report.transactionId)}`);
          return { report, transaction: result?.data || result };
        } catch {
          return { report, transaction: null };
        }
      }));
      reportedRejections = transactions
        .filter(({ report, transaction }) => report.interactionType === 'CUSTOMER_REPORT'
          && String(report.status).toUpperCase() === 'OPEN'
          && String(transaction?.status).toUpperCase() === 'REJECTED')
        .map(({ report, transaction }) => ({ ...report, transaction }));
      updateKpisAndTabCounts();
      renderReportedRejections();
    } catch (error) {
      reportedRejections = [];
      updateKpisAndTabCounts();
      setReportedState(error.message || 'Unable to load reported rejections.', true);
    }
  }

  function renderReportedRejections() {
    if (!reportedRejectionsList) return;
    if (!reportedRejections.length) {
      setReportedState('No open customer reports are linked to rejected transactions.');
      return;
    }
    reportedRejectionsList.replaceChildren(...reportedRejections.map((item) => {
      const tx = item.transaction || {};
      const amount = formatAmount(tx.amount, tx.currency);
      const date = formatDate(item.createdAt);

      const article = document.createElement('article');
      article.className = 'rq-reported-item';
      article.dataset.reportId = String(item.id ?? '');

      const main = document.createElement('div');
      main.className = 'rq-reported-main';

      const icon = document.createElement('span');
      icon.className = 'rq-reported-icon';
      icon.setAttribute('aria-hidden', 'true');
      icon.textContent = '!';

      const copy = document.createElement('div');
      copy.className = 'rq-reported-copy';

      const titleRow = document.createElement('div');
      titleRow.className = 'rq-reported-title-row';
      const title = document.createElement('strong');
      title.textContent = 'Rejected transaction';
      const status = document.createElement('span');
      status.className = 'rq-reported-status';
      status.textContent = 'Customer report open';
      titleRow.append(title, status);

      const message = document.createElement('p');
      message.textContent = item.customerMessage || 'No message provided.';

      const meta = document.createElement('div');
      meta.className = 'rq-reported-meta';
      const txSpan = document.createElement('span');
      const txCode = document.createElement('code');
      txCode.textContent = String(item.transactionId ?? '');
      txSpan.append(document.createTextNode('Transaction ID: '), txCode);
      const amountSpan = document.createElement('span');
      amountSpan.textContent = amount;
      const dateSpan = document.createElement('span');
      dateSpan.textContent = `Reported ${date.main} ${date.sub}`;
      meta.append(txSpan, amountSpan, dateSpan);

      copy.append(titleRow, message, meta);

      const reopenBtn = document.createElement('button');
      reopenBtn.type = 'button';
      reopenBtn.className = 'rq-reopen-button';
      reopenBtn.dataset.reopenReport = String(item.id ?? '');
      reopenBtn.textContent = 'Reopen for review';

      main.append(icon, copy, reopenBtn);

      const errorEl = document.createElement('p');
      errorEl.className = 'rq-reported-error';
      errorEl.setAttribute('role', 'alert');
      errorEl.hidden = true;

      article.append(main, errorEl);
      return article;
    }));
  }

  function setActiveView(nextTab) {
    setActiveTab(nextTab);
    const isReportedView = nextTab === 'reported_rejections';
    if (filterBar) filterBar.hidden = isReportedView;
    if (tableCard) tableCard.hidden = isReportedView;
    if (emptyCard) emptyCard.hidden = isReportedView;
    if (reportedRejectionsCard) reportedRejectionsCard.hidden = !isReportedView;
    if (isReportedView) renderReportedRejections();
  }

  // ── Filter, Sort & Render ─────────────────────────────────────────────
  function hasActiveFilters() {
    return Boolean(
      (searchInput?.value || '').trim()
      || (domainSelect && domainSelect.value !== 'all')
      || (riskSelect && riskSelect.value !== 'all')
      || (amountSelect && amountSelect.value !== 'all')
      || (toggleAmbiguous && toggleAmbiguous.checked)
      || activeTab !== 'all'
    );
  }

  async function applyFilters() {
    if (isApiError) return;

    const query = (searchInput?.value || '').toLowerCase().trim();
    const domain = domainSelect ? domainSelect.value : 'all';
    const risk = riskSelect ? riskSelect.value : 'all';
    const amtFilter = amountSelect ? amountSelect.value : 'all';
    const ambiguousOnly = toggleAmbiguous ? toggleAmbiguous.checked : false;

    if (btnQuickReset) {
      btnQuickReset.hidden = !hasActiveFilters();
    }

    // Ensure full enrichment has completed when filtering on enriched fields (search / amount / high_value)
    const needsEnrichment = Boolean(query || amtFilter !== 'all' || activeTab === 'high_value');
    if (needsEnrichment && !fullEnrichmentDone && fullEnrichmentPromise) {
      if (tbody) {
        tbody.innerHTML = `
          <tr>
            <td colspan="9" class="rq-loading-cell">
              <div class="rq-spinner"></div>
              <span>Filtering across all ${allCases.length} enriched cases...</span>
            </td>
          </tr>
        `;
      }
      await fullEnrichmentPromise;
    }

    filteredCases = allCases.filter((c) => {
      if (activeTab === 'critical' && !isCriticalCase(c)) return false;
      if (activeTab === 'ambiguous' && !c.is_ambiguous) return false;
      if (activeTab === 'high_value' && (c.amount == null || Number(c.amount) < 1000)) return false;

      if (query) {
        const hay = [
          c.case_number,
          c.id,
          c.transaction_id,
          c.customer_name,
          c.counterparty_name,
          c.decision_reason,
          c.transaction_type,
          c.amount != null ? String(c.amount) : '',
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!hay.includes(query)) return false;
      }

      const typeLower = c.transaction_type.toLowerCase();
      if (domain !== 'all' && typeLower !== domain) return false;

      if (risk !== 'all' && getRiskBand(c) !== risk) return false;

      if (ambiguousOnly && !c.is_ambiguous) return false;

      if (amtFilter !== 'all') {
        if (c.amount == null || Number.isNaN(Number(c.amount))) return false;
        const amt = Number(c.amount);
        if (amtFilter === 'high' && amt < 3000) return false;
        if (amtFilter === 'medium' && (amt < 1000 || amt >= 3000)) return false;
        if (amtFilter === 'low' && amt >= 1000) return false;
      }

      return true;
    });

    filteredCases.sort((a, b) => {
      if (sortBy === 'score_desc') return b.fraud_probability - a.fraud_probability;
      if (sortBy === 'score_asc') return a.fraud_probability - b.fraud_probability;
      const ta = new Date(a.opened_at || 0).getTime();
      const tb = new Date(b.opened_at || 0).getTime();
      return sortBy === 'opened_asc' ? ta - tb : tb - ta;
    });

    currentPage = 1;
    if (checkAll) checkAll.checked = false;
    await renderPage();
  }

  async function renderPage() {
    const total = filteredCases.length;
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    if (currentPage > totalPages) currentPage = totalPages;

    const startIdx = (currentPage - 1) * pageSize;
    const endIdx = Math.min(startIdx + pageSize, total);
    const pageItems = filteredCases.slice(startIdx, endIdx);

    if (total === 0) {
      if (tableCard) tableCard.hidden = true;
      if (emptyCard) emptyCard.hidden = false;
      if (emptyTitle) {
        emptyTitle.textContent = allCases.length === 0
          ? 'Review Queue is clear'
          : 'No cases match your current filters';
      }
      if (emptySubtext) {
        emptySubtext.textContent = allCases.length === 0
          ? 'There are currently no transactions awaiting manual analyst review.'
          : 'Try adjusting your search query or resetting active filters.';
      }
      if (btnReset) {
        btnReset.hidden = allCases.length === 0;
        btnReset.innerHTML = `
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">
            <polyline points="23 4 23 10 17 10"></polyline>
            <path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"></path>
          </svg>
          <span>Reset filters</span>
        `;
      }
      if (showingText) showingText.textContent = 'Showing 0 cases';
      return;
    }

    if (tableCard) tableCard.hidden = false;
    if (emptyCard) emptyCard.hidden = true;

    await enrichCases(pageItems);

    if (showingText) {
      showingText.textContent = `Showing ${startIdx + 1}–${endIdx} of ${total} case${total === 1 ? '' : 's'}`;
    }

    if (!tbody) return;
    tbody.innerHTML = '';

    pageItems.forEach((c) => {
      const tr = document.createElement('tr');
      const isPurchase = c.transaction_type === 'PURCHASE';
      const prob = c.fraud_probability;
      const probPct = Math.min(100, Math.max(0, Math.round(prob * 100)));
      const dateInfo = formatDate(c.opened_at);
      const txShort = c.transaction_id ? `TXN-${String(c.transaction_id).slice(0, 8).toUpperCase()}` : 'TXN';
      const caseStatus = c.status === 'WAITING_FOR_CUSTOMER'
        ? 'Awaiting customer'
        : c.status === 'CLAIMED' ? 'Assigned for review' : 'Open for review';
      const caseStatusClass = c.status === 'WAITING_FOR_CUSTOMER'
        ? 'rq-case-status-waiting'
        : c.status === 'CLAIMED' ? 'rq-case-status-assigned' : 'rq-case-status-open';

      const slaMs = c.sla_due_at ? new Date(c.sla_due_at).getTime() : Date.now();
      const slaReferenceMs = c.sla_paused_at ? new Date(c.sla_paused_at).getTime() : Date.now();
      const remSecs = Number.isNaN(slaMs) || Number.isNaN(slaReferenceMs)
        ? 0
        : Math.floor((slaMs - slaReferenceMs) / 1000);
      const slaClass = remSecs <= 1800 ? 'rq-sla-crit' : (remSecs <= 7200 ? 'rq-sla-warn' : 'rq-sla-ok');
      const slaDisplay = c.sla_paused_at
        ? `Paused${remSecs > 0 ? ` · ${formatSla(remSecs)}` : ''}`
        : formatSla(remSecs);

      let scoreClass = 'rq-fill-green';
      if (prob >= 0.62) scoreClass = 'rq-fill-red';
      else if (prob >= 0.50) scoreClass = 'rq-fill-orange';

      const counterpartyDisplay = c.counterparty_name || (isPurchase ? 'Merchant Payment' : 'P2P Recipient');
      const customerDisplay = c.customer_name || (c.customer_id ? `Customer ${String(c.customer_id).slice(0, 6).toUpperCase()}` : 'Vigilia Customer');

      tr.innerHTML = `
        <td style="text-align: center;">
          <input type="checkbox" class="rq-checkbox" data-case="${escapeHtml(c.id)}" aria-label="Select ${escapeHtml(c.case_number)}" />
        </td>
        <td>
          <div class="rq-case-cell">
            <a href="case-investigation.html?caseId=${encodeURIComponent(c.id)}" class="rq-case-code">${escapeHtml(c.case_number)}</a>
            <span class="rq-case-status ${caseStatusClass}">${caseStatus}</span>
            <span class="rq-tx-code" title="${escapeHtml(c.transaction_id)}">${escapeHtml(txShort)}</span>
          </div>
        </td>
        <td>
          <div class="rq-date-cell">
            <span class="rq-date-main">${escapeHtml(dateInfo.main)}</span>
            <span class="rq-date-sub">${escapeHtml(dateInfo.sub)}</span>
          </div>
        </td>
        <td>
          <span class="rq-pill-domain ${isPurchase ? 'rq-domain-purchase' : 'rq-domain-transfer'}">
            ${isPurchase
              ? `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><circle cx="9" cy="21" r="1"></circle><circle cx="20" cy="21" r="1"></circle><path d="M1 1h4l2.68 13.39a2 2 0 0 0 2 1.61h9.72a2 2 0 0 0 2-1.61L23 6H6"></path></svg> <span>Purchase</span>`
              : `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="m17 2 4 4-4 4"></path><path d="M3 11v-1a4 4 0 0 1 4-4h14"></path><path d="m7 22-4-4 4-4"></path><path d="M21 13v1a4 4 0 0 1-4 4H3"></path></svg> <span>Transfer</span>`
            }
          </span>
          <div class="rq-sub-cell" title="${escapeHtml(counterpartyDisplay)}">${escapeHtml(counterpartyDisplay)}</div>
        </td>
        <td>
          <div class="rq-amount-cell">
            <span class="rq-amount-val">${escapeHtml(formatAmount(c.amount, c.currency))}</span>
            <span class="rq-sub-cell" style="margin-top:0;" title="${escapeHtml(customerDisplay)}">${escapeHtml(customerDisplay)}</span>
          </div>
        </td>
        <td>
          <div class="rq-score-stack">
            <span class="rq-score-val">${prob.toFixed(4)}</span>
            <div class="rq-score-track">
              <div class="rq-score-fill ${scoreClass}" style="width: ${probPct}%;"></div>
            </div>
          </div>
        </td>
        <td>
          ${c.is_ambiguous
            ? '<span class="rq-conf-badge rq-conf-ambiguous" title="Statistical uncertainty: [legit, fraud]">[legit, fraud]</span>'
            : '<span class="rq-conf-badge rq-conf-fraud" title="High fraud confidence">[fraud]</span>'
          }
          <div class="rq-reason-sub">${escapeHtml(c.decision_reason)}</div>
        </td>
        <td>
          <div class="rq-sla-cell ${slaClass}">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"></circle><polyline points="12 6 12 12 16 14"></polyline></svg>
            <span class="rq-countdown" data-sla-due="${escapeHtml(c.sla_due_at || '')}" data-sla-paused="${c.sla_paused_at ? 'true' : 'false'}" title="${c.sla_paused_at ? 'Analyst SLA paused while waiting for the customer' : ''}">${escapeHtml(slaDisplay)}</span>
          </div>
        </td>
        <td style="text-align: right;">
          <a href="case-investigation.html?caseId=${encodeURIComponent(c.id)}" class="rq-btn-claim">
            <span>Investigate</span>
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><line x1="5" y1="12" x2="19" y2="12"></line><polyline points="12 5 19 12 12 19"></polyline></svg>
          </a>
        </td>
      `;
      tbody.appendChild(tr);
    });

    renderPagination(totalPages);
  }

  function renderPagination(totalPages) {
    if (!paginationControls) return;
    paginationControls.innerHTML = '';

    const prevBtn = document.createElement('button');
    prevBtn.type = 'button';
    prevBtn.className = `rq-page-nav ${currentPage === 1 ? 'disabled' : ''}`;
    prevBtn.disabled = currentPage === 1;
    prevBtn.setAttribute('aria-label', 'Previous page');
    prevBtn.innerHTML = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polyline points="15 18 9 12 15 6"></polyline></svg>';
    prevBtn.addEventListener('click', () => {
      if (currentPage > 1) {
        currentPage -= 1;
        if (checkAll) checkAll.checked = false;
        void renderPage();
      }
    });
    paginationControls.appendChild(prevBtn);

    const maxVisible = 5;
    let startPage = Math.max(1, currentPage - 2);
    const endPage = Math.min(totalPages, startPage + maxVisible - 1);
    if (endPage - startPage < maxVisible - 1) {
      startPage = Math.max(1, endPage - maxVisible + 1);
    }

    for (let p = startPage; p <= endPage; p += 1) {
      const pageBtn = document.createElement('button');
      pageBtn.type = 'button';
      pageBtn.className = `rq-page-num ${p === currentPage ? 'active' : ''}`;
      pageBtn.textContent = String(p);
      pageBtn.addEventListener('click', () => {
        currentPage = p;
        if (checkAll) checkAll.checked = false;
        void renderPage();
      });
      paginationControls.appendChild(pageBtn);
    }

    const nextBtn = document.createElement('button');
    nextBtn.type = 'button';
    nextBtn.className = `rq-page-nav ${currentPage === totalPages ? 'disabled' : ''}`;
    nextBtn.disabled = currentPage === totalPages;
    nextBtn.setAttribute('aria-label', 'Next page');
    nextBtn.innerHTML = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polyline points="9 18 15 12 9 6"></polyline></svg>';
    nextBtn.addEventListener('click', () => {
      if (currentPage < totalPages) {
        currentPage += 1;
        if (checkAll) checkAll.checked = false;
        void renderPage();
      }
    });
    paginationControls.appendChild(nextBtn);
  }

  function setActiveTab(nextTab) {
    activeTab = nextTab;
    tabButtons.forEach((btn) => {
      const isMatch = btn.dataset.tab === nextTab;
      btn.classList.toggle('active', isMatch);
      btn.setAttribute('aria-selected', isMatch ? 'true' : 'false');
    });
  }

  function resetAllFilters() {
    if (searchInput) searchInput.value = '';
    const topSearch = getTopSearchInput();
    if (topSearch) topSearch.value = '';
    if (domainSelect) domainSelect.value = 'all';
    if (riskSelect) riskSelect.value = 'all';
    if (amountSelect) amountSelect.value = 'all';
    if (toggleAmbiguous) toggleAmbiguous.checked = false;
    setActiveTab('all');
    void applyFilters();
  }

  // ── Event Listeners ───────────────────────────────────────────────────
  let searchTimer = null;
  searchInput?.addEventListener('input', () => {
    const topSearch = getTopSearchInput();
    if (topSearch && topSearch.value !== searchInput.value) {
      topSearch.value = searchInput.value;
    }
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => { void applyFilters(); }, 120);
  });

  const topSearch = getTopSearchInput();
  topSearch?.addEventListener('input', () => {
    if (searchInput && searchInput.value !== topSearch.value) {
      searchInput.value = topSearch.value;
    }
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => { void applyFilters(); }, 120);
  });

  domainSelect?.addEventListener('change', () => { void applyFilters(); });
  riskSelect?.addEventListener('change', () => {
    // Prevent silent zero-result conflict if user picks another risk level while on Critical tab
    if (activeTab === 'critical' && riskSelect.value !== 'all' && riskSelect.value !== 'critical') {
      setActiveTab('all');
    }
    void applyFilters();
  });
  amountSelect?.addEventListener('change', () => {
    // Prevent silent zero-result conflict if user picks '< 1000' while on High Value (>= 1000) tab
    if (activeTab === 'high_value' && amountSelect.value === 'low') {
      setActiveTab('all');
    }
    void applyFilters();
  });

  toggleAmbiguous?.addEventListener('change', () => {
    if (!toggleAmbiguous.checked && activeTab === 'ambiguous') {
      setActiveTab('all');
    } else if (toggleAmbiguous.checked && activeTab !== 'ambiguous') {
      setActiveTab('ambiguous');
    }
    void applyFilters();
  });

  btnQuickReset?.addEventListener('click', resetAllFilters);
  btnReset?.addEventListener('click', () => {
    if (isApiError) {
      void loadQueueData();
    } else {
      resetAllFilters();
    }
  });

  btnRefresh?.addEventListener('click', () => {
    void Promise.all([loadQueueData(), loadReportedRejections()]);
  });

  reportedRejectionsList?.addEventListener('click', async (event) => {
    const button = event.target.closest('[data-reopen-report]');
    if (!button) return;
    const reportId = button.dataset.reopenReport;
    const item = button.closest('.rq-reported-item');
    const error = item?.querySelector('.rq-reported-error');
    const analystId = currentUser.userId || currentUser.id;
    if (!analystId) {
      if (error) {
        error.textContent = 'Your analyst identity is unavailable. Please sign in again.';
        error.hidden = false;
      }
      return;
    }
    button.disabled = true;
    button.textContent = 'Reopening…';
    if (error) error.hidden = true;
    try {
      await apiClient.post(`/api/v1/risk/customer-interactions/reports/${encodeURIComponent(reportId)}/reopen-review`, {});
      await Promise.all([loadQueueData(), loadReportedRejections()]);
      setActiveView('all');
      await applyFilters();
    } catch (requestError) {
      if (error) {
        error.textContent = requestError.message || 'Could not reopen this transaction. Check that the customer has enough available funds.';
        error.hidden = false;
      }
      button.disabled = false;
      button.textContent = 'Reopen for review';
    }
  });

  tabButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      const nextTab = btn.dataset.tab || 'all';
      setActiveView(nextTab);
      if (nextTab === 'reported_rejections') return;
      if (toggleAmbiguous) {
        toggleAmbiguous.checked = nextTab === 'ambiguous';
      }
      if (nextTab === 'critical' && riskSelect && riskSelect.value !== 'all' && riskSelect.value !== 'critical') {
        riskSelect.value = 'all';
      }
      if (nextTab === 'high_value' && amountSelect && amountSelect.value === 'low') {
        amountSelect.value = 'all';
      }
      void applyFilters();
    });
  });

  sortDateBtn?.addEventListener('click', () => {
    sortBy = sortBy === 'opened_desc' ? 'opened_asc' : 'opened_desc';
    sortDateBtn.classList.add('active');
    sortScoreBtn?.classList.remove('active');
    void applyFilters();
  });

  sortScoreBtn?.addEventListener('click', () => {
    sortBy = sortBy === 'score_desc' ? 'score_asc' : 'score_desc';
    sortScoreBtn.classList.add('active');
    sortDateBtn?.classList.remove('active');
    void applyFilters();
  });

  checkAll?.addEventListener('change', () => {
    document.querySelectorAll('#rqTableBody .rq-checkbox').forEach((cb) => {
      cb.checked = checkAll.checked;
    });
  });

  // ── Live SLA Countdown Tick ───────────────────────────────────────────
  setInterval(() => {
    document.querySelectorAll('.rq-countdown').forEach((el) => {
      if (el.getAttribute('data-sla-paused') === 'true') return;
      const dueStr = el.getAttribute('data-sla-due');
      if (!dueStr) return;
      const dueMs = new Date(dueStr).getTime();
      if (Number.isNaN(dueMs)) return;
      const secs = Math.max(0, Math.floor((dueMs - Date.now()) / 1000));
      el.textContent = formatSla(secs);
      const wrap = el.closest('.rq-sla-cell');
      if (wrap) {
        wrap.classList.remove('rq-sla-crit', 'rq-sla-warn', 'rq-sla-ok');
        wrap.classList.add(secs <= 1800 ? 'rq-sla-crit' : (secs <= 7200 ? 'rq-sla-warn' : 'rq-sla-ok'));
      }
    });
  }, 1000);

  // Initial load
  await Promise.all([loadQueueData(), loadReportedRejections()]);
});
