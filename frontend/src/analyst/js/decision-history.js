/**
 * Vigilia Platform — Decision History Controller
 * Displays persisted analyst decisions from the risk service.
 */

import '../../js/components/analyst/sidebar.js';
import '../../js/components/analyst/top-navbar.js';
import { apiClient } from '../../js/api-client.js';

document.addEventListener('DOMContentLoaded', async () => {
  const tbody = document.getElementById('dhTableBody');
  const searchInput = document.getElementById('dhSearchInput');
  const decisionSelect = document.getElementById('filterDecision');
  const reasonSelect = document.getElementById('filterReason');
  const dateRangeSelect = document.getElementById('filterDateRange');
  const showingText = document.getElementById('dhShowingText');
  const btnExportCsv = document.getElementById('btnExportCsv');
  const btnExportMl = document.getElementById('btnExportMl');
  const pageSizeSelect = document.getElementById('dhPageSize');
  const auditPanel = document.getElementById('dhAuditPanel');
  const workspaceGrid = document.querySelector('.dh-workspace-grid');
  const btnCloseAudit = document.getElementById('btnCloseAudit');
  const btnBottomClose = document.getElementById('btnBottomClose');

  let allDecisions = [];
  let filteredDecisions = [];
  let loadError = '';
  let hasLoaded = false;
  let currentPage = 0;
  let pageSize = Number(pageSizeSelect?.value) || 10;
  const setInitialText = (id, value) => {
    const element = document.getElementById(id);
    if (element) element.textContent = value;
  };
  setInitialText('auditCaseId', '—');
  setInitialText('auditTxId', '—');
  setInitialText('auditStatusText', 'Loading');
  setInitialText('auditTimeText', '—');
  setInitialText('auditSummaryText', 'Loading persisted decision details…');
  setInitialText('auditScoreVal', '—');
  setInitialText('auditConfSet', '—');
  setInitialText('auditConfLevel', 'Not available');
  setInitialText('auditJustText', '—');
  setInitialText('auditNotesText', '—');
  const initialShapPanel = document.querySelector('.dh-shap-mini');
  if (initialShapPanel) initialShapPanel.textContent = 'Select a decision to view its saved feature attribution.';

  const formatDateParts = value => {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return { date: '—', time: '—' };
    return {
      date: new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeZone: 'UTC' }).format(date),
      time: new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false, timeZone: 'UTC' }).format(date)
    };
  };
  const shortId = id => id ? String(id).slice(0, 8).toUpperCase() : '—';
  const formatAmount = (amount, currency) => {
    if (amount == null || !currency) return '—';
    try {
      return new Intl.NumberFormat(undefined, { style: 'currency', currency }).format(Number(amount));
    } catch {
      return `${Number(amount).toFixed(2)} ${currency}`;
    }
  };
  const formatDuration = seconds => {
    if (!Number.isFinite(seconds) || seconds < 0) return '—';
    const totalSeconds = Math.floor(seconds);
    const minutes = Math.floor(totalSeconds / 60);
    const remainder = totalSeconds % 60;
    if (minutes < 1) return `${remainder}s`;
    if (minutes < 60) return `${minutes}m ${String(remainder).padStart(2, '0')}s`;
    return `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, '0')}m`;
  };
  const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
  try {
    const records = [];
    let page = 0;
    let lastPage = false;
    while (!lastPage) {
      const payload = await apiClient.get(`/api/v1/risk/reviews/decisions?page=${page}&size=100&sort=createdAt,desc`, { cache: 'no-store' });
      const resultPage = payload?.data;
      if (!Array.isArray(resultPage?.content)) throw new Error('The risk service returned an invalid decision history response.');
      records.push(...resultPage.content);
      lastPage = resultPage.last ?? (page + 1 >= (resultPage.totalPages || 0));
      page += 1;
      if (page > 1000) throw new Error('Decision history is too large to load safely.');
    }

    allDecisions = records.map(record => {
      const dateParts = formatDateParts(record.createdAt);
      const transactionId = record.transactionId || '';
      const caseId = record.caseId || '';
      const isPurchase = (record.transactionType || '').toUpperCase() === 'PURCHASE';
      const decisionKey = String(record.decision || 'UNKNOWN').toUpperCase();
      const decision = decisionKey.replace(/_/g, ' ').toLowerCase().replace(/(^|\s)\w/g, letter => letter.toUpperCase());
      const predictionSet = Array.isArray(record.predictionSet) ? record.predictionSet : null;
      const conformalStatus = String(record.conformalStatus || '').toUpperCase();
      const conformalSetLabel = predictionSet?.length
        ? predictionSet.map(value => String(value).toLowerCase().replace(/\b\w/g, letter => letter.toUpperCase())).join(', ')
        : conformalStatus === 'EMPTY' ? 'Empty set' : '—';
      const conformalStatusLabel = ({
        SINGLETON: 'Single class · no ambiguity',
        AMBIGUOUS: 'Ambiguous · analyst review',
        EMPTY: 'Empty set · analyst review',
        UNAVAILABLE: 'Not available',
        NOT_CONFIGURED: 'Not configured',
        FAILED: 'Not available'
      })[conformalStatus] || (conformalStatus ? conformalStatus.replace(/_/g, ' ') : 'Not available');
      const numericScore = record.fraudProbability == null || !Number.isFinite(Number(record.fraudProbability)) ? null : Number(record.fraudProbability);
      const score = numericScore == null ? 'N/A' : numericScore.toFixed(5);
      const scoreDetail = numericScore != null
        ? 'Stored fraud probability from the risk evaluation.'
        : record.mlStatus === 'FALLBACK'
          ? 'No score was produced because this evaluation used the fallback path.'
          : record.mlStatus === 'ML_FAILURE'
            ? 'No score was produced because ML inference failed.'
            : `No fraud probability was stored (${record.mlStatus || 'unknown ML status'}).`;
      const analystId = record.analystId || '';
      return {
        case_id: shortId(caseId),
        case_id_value: caseId,
        transaction_id: transactionId,
        tx_short: shortId(transactionId),
        date_d: dateParts.date,
        date_t: dateParts.time,
        date_value: new Date(record.createdAt),
        full_time: `${dateParts.date} • ${dateParts.time} UTC`,
        analyst_initials: shortId(analystId).slice(0, 2),
        analyst_name: analystId ? shortId(analystId) : '—',
        domain: record.transactionType || '—',
        is_purchase: isPurchase,
        amount_value: record.amount == null ? null : Number(record.amount),
        currency: record.currency || '',
        created_at: record.createdAt || '',
        amount: formatAmount(record.amount, record.currency),
        score,
        score_value: numericScore,
        score_detail: scoreDetail,
        decision,
        decision_key: record.decision || '',
        evaluation_decision: record.evaluationDecision || '',
        decision_id: record.id || '',
        analyst_id: analystId,
        ml_status: record.mlStatus || '',
        reason: record.reasonCode || '—',
        reason_value: record.reasonCode || '',
        conf_set: conformalSetLabel,
        conf_level: conformalStatusLabel,
        conf_status: conformalStatus,
        prediction_set: predictionSet,
        is_ambiguous: record.isAmbiguous === true,
        review_duration: formatDuration(record.decisionElapsedSeconds),
        decision_elapsed_seconds: record.decisionElapsedSeconds,
        summary: `Persisted analyst decision: ${decision}.`,
        justification: record.notes || '—',
        notes: `Decision ID: ${record.id || '—'}; evaluation: ${record.evaluationDecision || '—'}; ML status: ${record.mlStatus || '—'}.`,
        shap_values: Array.isArray(record.shapValues) ? record.shapValues : []
      };
    });
    populateFilterOptions(decisionSelect, [...new Set(allDecisions.map(item => item.decision).filter(Boolean))], 'All Decisions');
    populateFilterOptions(reasonSelect, [...new Set(allDecisions.map(item => item.reason_value).filter(Boolean))], 'All Reason Codes');
    hasLoaded = true;
  } catch (err) {
    console.error('Error loading decision history:', err);
    loadError = err.message || 'Unable to load decision history.';
    setInitialText('auditStatusText', 'Unavailable');
    setInitialText('auditSummaryText', loadError);
    if (initialShapPanel) initialShapPanel.textContent = 'Feature attribution is unavailable until decision history loads.';
  }

  function populateFilterOptions(select, values, allLabel) {
    if (!select) return;
    const currentValue = select.value || 'all';
    select.replaceChildren(new Option(allLabel, 'all'));
    values.sort((left, right) => left.localeCompare(right)).forEach(value => {
      select.add(new Option(value, value));
    });
    if ([...select.options].some(option => option.value === currentValue)) select.value = currentValue;
  }

  function updateMetrics(decisions) {
    const cards = document.querySelectorAll('.dh-kpi-card');
    if (!hasLoaded) {
      cards.forEach(card => {
        const number = card.querySelector('.dh-kpi-num');
        const rate = card.querySelector('.dh-kpi-rate');
        if (number) number.textContent = '—';
        if (rate) rate.textContent = loadError ? 'Unavailable' : 'Loading';
      });
      return;
    }
    const approved = decisions.filter(record => record.decision === 'Approved').length;
    const rejected = decisions.filter(record => record.decision === 'Rejected').length;
    const decisionTimes = decisions
      .map(record => record.decision_elapsed_seconds)
      .filter(value => value != null && Number.isFinite(Number(value)) && Number(value) >= 0)
      .map(Number);
    const averageDecisionTime = decisionTimes.length
      ? formatDuration(Math.round(decisionTimes.reduce((sum, value) => sum + value, 0) / decisionTimes.length))
      : '—';
    const metrics = [decisions.length, approved, rejected, averageDecisionTime];
    const total = decisions.length || 0;
    const recordsCount = document.getElementById('dhRecordsCount');
    if (recordsCount) recordsCount.textContent = `${total.toLocaleString()} ${total === 1 ? 'record' : 'records'}`;
    cards.forEach((card, index) => {
      const number = card.querySelector('.dh-kpi-num');
      const rate = card.querySelector('.dh-kpi-rate');
      if (number) number.textContent = typeof metrics[index] === 'number' ? metrics[index].toLocaleString() : metrics[index];
      if (rate) {
        if (index === 0) rate.textContent = 'Persisted analyst decisions';
        else if (index === 1 || index === 2) {
          const count = index === 1 ? approved : rejected;
          rate.textContent = `${total ? Math.round(count * 100 / total) : 0}%`;
        } else rate.textContent = `${decisionTimes.length} ${decisionTimes.length === 1 ? 'decision' : 'decisions'}`;
      }
    });
  }

  function renderShapContributions(container, contributions) {
    if (!container) return;
    const values = (Array.isArray(contributions) ? contributions : [])
      .filter(item => item?.shap != null && Number.isFinite(Number(item.shap)))
      .map(item => ({
        feature: String(item.feature || 'Risk factor').replace(/[_-]+/g, ' ').replace(/\b\w/g, letter => letter.toUpperCase()),
        shap: Number(item.shap)
      }))
      .sort((a, b) => Math.abs(b.shap) - Math.abs(a.shap))
      .slice(0, 6);

    if (!values.length) {
      container.textContent = 'No feature attribution was saved for this transaction.';
      return;
    }

    const maxMagnitude = Math.max(...values.map(item => Math.abs(item.shap)), Number.EPSILON);
    const rows = values.map(item => {
      const row = document.createElement('div');
      row.className = 'dh-shap-m-row';

      const feature = document.createElement('span');
      feature.className = 'dh-shap-m-feat';
      feature.title = item.feature;
      feature.textContent = item.feature;

      const track = document.createElement('div');
      track.className = 'dh-shap-m-track';
      const axis = document.createElement('div');
      axis.className = 'dh-shap-m-axis';
      const bar = document.createElement('div');
      bar.className = `dh-shap-m-bar ${item.shap >= 0 ? 'dh-bar-red' : 'dh-bar-green'}`;
      bar.style.width = `${Math.max(2, Math.abs(item.shap) / maxMagnitude * 47)}%`;
      track.append(axis, bar);

      const score = document.createElement('span');
      score.className = `dh-shap-m-val ${item.shap >= 0 ? 'is-positive' : 'is-negative'}`;
      score.textContent = `${item.shap > 0 ? '+' : ''}${item.shap.toFixed(3)}`;
      row.append(feature, track, score);
      return row;
    });
    container.replaceChildren(...rows);
  }

  // ── Render Decision Rows ──────────────────────────────────────────
  function renderTable() {
    if (!tbody) return;
    tbody.innerHTML = '';

    if (loadError) {
      clearAuditDetails(loadError);
      const recordsCount = document.getElementById('dhRecordsCount');
      if (recordsCount) recordsCount.textContent = 'Unavailable';
      const row = document.createElement('tr');
      const cell = document.createElement('td');
      cell.colSpan = 9;
      cell.textContent = loadError;
      row.appendChild(cell);
      tbody.appendChild(row);
      renderPagination();
      return;
    }
    if (!filteredDecisions.length) {
      clearAuditDetails(allDecisions.length ? 'No decisions match these filters.' : 'No analyst decisions have been recorded.');
      const row = document.createElement('tr');
      const cell = document.createElement('td');
      cell.colSpan = 9;
      cell.textContent = allDecisions.length ? 'No decisions match these filters.' : 'No analyst decisions have been recorded yet.';
      row.appendChild(cell);
      tbody.appendChild(row);
      renderPagination();
      return;
    }

    filteredDecisions.slice(currentPage * pageSize, (currentPage + 1) * pageSize).forEach((d, idx) => {
      const tr = document.createElement('tr');
      Object.entries({ case: d.case_id, tx: d.tx_short, dec: d.decision, score: d.score, conf: d.conf_set, 'conf-level': d.conf_level, time: d.full_time, reason: d.reason, summary: d.summary, just: d.justification, notes: d.notes }).forEach(([key, value]) => tr.setAttribute(`data-${key}`, value));
      tr.classList.add(d.decision === 'Approved' ? 'decision-approved' : d.decision === 'Rejected' ? 'decision-rejected' : 'decision-other');

      if (idx === 0) tr.classList.add('selected-row');

      let pillClass = 'dh-pill-app';
      if (d.decision === 'Rejected') pillClass = 'dh-pill-rej';
      else if (d.decision === 'Escalated') pillClass = 'dh-pill-esc';
      const transactionIcon = d.is_purchase
        ? '<svg class="dh-domain-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" aria-hidden="true"><circle cx="9" cy="20" r="1"></circle><circle cx="19" cy="20" r="1"></circle><path d="M2 3h2l2.4 12.2a2 2 0 0 0 2 1.6h9.9a2 2 0 0 0 1.9-1.4L22 8H5"></path></svg>'
        : '<svg class="dh-domain-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" aria-hidden="true"><path d="m16 3 4 4-4 4M20 7H4M8 21l-4-4 4-4M4 17h16"></path></svg>';

      tr.innerHTML = `
        <td>
          <div class="dh-date-cell">
            <span class="dh-date-d">${escapeHtml(d.date_d)}</span>
            <span class="dh-date-t">${escapeHtml(d.date_t)}</span>
          </div>
        </td>
        <td>
          <span class="dh-case-code" title="${escapeHtml(d.case_id_value)}">${escapeHtml(d.case_id)}</span>
        </td>
        <td>
          <div class="dh-analyst-cell">
            <div class="dh-analyst-avatar">${escapeHtml(d.analyst_initials)}</div>
            <span class="dh-analyst-name" title="${escapeHtml(d.analyst_id)}">${escapeHtml(d.analyst_name)}</span>
          </div>
        </td>
        <td>
          <div class="dh-domain-cell">
            ${transactionIcon}
            <span class="dh-tag-domain ${d.is_purchase ? 'dh-tag-pur' : 'dh-tag-tra'}">${escapeHtml(d.domain)}</span>
            <span class="dh-amt-val">${escapeHtml(d.amount)}</span>
          </div>
        </td>
        <td><div class="dh-score-cell"><span class="dh-score-val" title="${escapeHtml(d.score_detail)}">${escapeHtml(d.score)}</span></div></td>
        <td>
          <span class="dh-pill-dec ${pillClass}">
            ${d.decision === 'Approved'
          ? `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3"><polyline points="20 6 9 17 4 12"></polyline></svg>`
          : (d.decision === 'Rejected'
            ? `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>`
            : `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3"><line x1="7" y1="17" x2="17" y2="7"></line><polyline points="7 7 17 7 17 17"></polyline></svg>`
          )
        }
            <span>${escapeHtml(d.decision)}</span>
          </span>
        </td>
        <td>
          <span class="dh-reason-code" title="${escapeHtml(d.reason)}">${escapeHtml(d.reason)}</span>
        </td>
        <td>
          <div class="dh-time-cell">
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"></circle><polyline points="12 6 12 12 16 14"></polyline></svg>
            <span>${escapeHtml(d.review_duration)}</span>
          </div>
        </td>
        <td style="text-align: right;">
          <button class="dh-btn-view ${idx === 0 ? 'active' : ''}" type="button">
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"></path><circle cx="12" cy="12" r="3"></circle></svg>
            <span>View</span>
          </button>
        </td>
      `;

      tr.addEventListener('click', () => selectRow(tr, d));
      tbody.appendChild(tr);
    });

    if (filteredDecisions.length > 0) {
      selectRow(tbody.querySelector('tr'), filteredDecisions[currentPage * pageSize]);
    }
    renderPagination();
  }

  function clearAuditDetails(summary) {
    setInitialText('auditCaseId', '—');
    setInitialText('auditTxId', '—');
    const auditCaseId = document.getElementById('auditCaseId');
    const auditTxId = document.getElementById('auditTxId');
    if (auditCaseId) auditCaseId.removeAttribute('title');
    if (auditTxId) auditTxId.removeAttribute('title');
    setInitialText('auditStatusText', '—');
    setInitialText('auditTimeText', '—');
    setInitialText('auditSummaryText', summary);
    setInitialText('auditScoreVal', '—');
    setInitialText('auditConfSet', '—');
    setInitialText('auditConfLevel', 'Not available');
    setInitialText('auditJustText', '—');
    setInitialText('auditNotesText', '—');
    setInitialText('auditJustCount', '');
    const gaugeFill = document.getElementById('auditGaugeFill');
    if (gaugeFill) gaugeFill.setAttribute('stroke-dashoffset', '110');
    const statusPill = document.getElementById('auditStatusPill');
    if (statusPill) {
      statusPill.style.background = '#eef2f7';
      statusPill.style.color = '#64748b';
      const statusIcon = statusPill.querySelector('svg');
      if (statusIcon) statusIcon.innerHTML = '<line x1="5" y1="12" x2="19" y2="12"></line>';
    }
    const shapPanel = document.querySelector('.dh-shap-mini');
    if (shapPanel) shapPanel.textContent = 'No feature attribution is available for this view.';
  }

  function renderPagination() {
    const controls = document.querySelector('.dh-pagination-controls');
    if (!controls) return;
    const totalPages = Math.ceil(filteredDecisions.length / pageSize);
    controls.replaceChildren();
    const addButton = (label, page, disabled = false, active = false) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = `dh-page-num${active ? ' active' : ''}`;
      button.textContent = label;
      button.disabled = disabled;
      button.addEventListener('click', () => { currentPage = page; renderTable(); });
      controls.appendChild(button);
    };
    const previous = document.createElement('button');
    previous.type = 'button';
    previous.className = 'dh-page-nav';
    previous.textContent = '‹';
    previous.disabled = currentPage <= 0;
    previous.addEventListener('click', () => { currentPage -= 1; renderTable(); });
    controls.appendChild(previous);
    const first = Math.max(0, Math.min(currentPage - 2, totalPages - 5));
    for (let page = first; page < Math.min(totalPages, first + 5); page += 1) {
      addButton(String(page + 1), page, false, page === currentPage);
    }
    const next = document.createElement('button');
    next.type = 'button';
    next.className = 'dh-page-nav';
    next.textContent = '›';
    next.disabled = currentPage >= totalPages - 1;
    next.addEventListener('click', () => { currentPage += 1; renderTable(); });
    controls.appendChild(next);
    const start = filteredDecisions.length ? currentPage * pageSize + 1 : 0;
    const end = Math.min((currentPage + 1) * pageSize, filteredDecisions.length);
    if (showingText && !loadError) showingText.textContent = `Showing ${start}–${end} of ${filteredDecisions.length} records`;
  }

  // ── Select Row & Update Right Audit Details Panel ─────────────────
  function selectRow(tr, d) {
    if (!tr || !d) return;
    if (auditPanel) auditPanel.hidden = false;
    if (workspaceGrid) workspaceGrid.classList.remove('audit-closed');
    document.querySelectorAll('#dhTableBody tr').forEach(r => {
      r.classList.remove('selected-row');
      const b = r.querySelector('.dh-btn-view');
      if (b) b.classList.remove('active');
    });
    tr.classList.add('selected-row');
    const b = tr.querySelector('.dh-btn-view');
    if (b) b.classList.add('active');

    // Update panel
    const setTxt = (id, val) => {
      const el = document.getElementById(id);
      if (el) el.textContent = val;
    };

    setTxt('auditCaseId', d.case_id);
    setTxt('auditTxId', d.tx_short);
    const auditCaseId = document.getElementById('auditCaseId');
    const auditTxId = document.getElementById('auditTxId');
    if (auditCaseId) auditCaseId.title = d.case_id_value;
    if (auditTxId) auditTxId.title = d.transaction_id;
    setTxt('auditStatusText', d.decision);
    setTxt('auditTimeText', d.full_time);
    setTxt('auditSummaryText', d.summary);
    setTxt('auditScoreVal', d.score);
    setTxt('auditConfSet', d.conf_set);
    setTxt('auditConfLevel', d.conf_level);
    const conformalTag = document.querySelector('.dh-conf-cov-tag');
    if (conformalTag) {
      conformalTag.classList.toggle('is-ambiguous', d.is_ambiguous || d.conf_status === 'AMBIGUOUS' || d.conf_status === 'EMPTY');
      conformalTag.classList.toggle('is-unavailable', !d.conf_status || ['UNAVAILABLE', 'NOT_CONFIGURED', 'FAILED'].includes(d.conf_status));
    }
    setTxt('auditJustText', `"${d.justification}"`);
    setTxt('auditNotesText', `"${d.notes}"`);
    setTxt('auditJustCount', `(${d.justification === '—' ? 0 : d.justification.length} chars)`);
    renderShapContributions(document.querySelector('.dh-shap-mini'), d.shap_values);

    const statusPill = document.getElementById('auditStatusPill');
    const gaugeFill = document.getElementById('auditGaugeFill');
    if (gaugeFill) {
      const score = Number.parseFloat(d.score);
      gaugeFill.setAttribute('stroke-dashoffset', Number.isFinite(score) ? String(110 * (1 - Math.max(0, Math.min(1, score)))) : '110');
    }
    if (statusPill && gaugeFill) {
      const statusIcon = statusPill.querySelector('svg');
      if (d.decision === 'Approved') {
        statusPill.className = 'dh-audit-status-pill';
        statusPill.style.background = '#d1fae5';
        statusPill.style.color = '#047857';
        gaugeFill.setAttribute('stroke', '#10b981');
        if (statusIcon) statusIcon.innerHTML = '<polyline points="20 6 9 17 4 12"></polyline>';
      } else if (d.decision === 'Rejected') {
        statusPill.className = 'dh-audit-status-pill';
        statusPill.style.background = '#fee2e2';
        statusPill.style.color = '#dc2626';
        gaugeFill.setAttribute('stroke', '#ef4444');
        if (statusIcon) statusIcon.innerHTML = '<line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line>';
      } else {
        statusPill.className = 'dh-audit-status-pill';
        statusPill.style.background = '#fef3c7';
        statusPill.style.color = '#b45309';
        gaugeFill.setAttribute('stroke', '#f59e0b');
        if (statusIcon) statusIcon.innerHTML = '<polyline points="7 17 17 7"></polyline><polyline points="7 7 17 7 17 17"></polyline>';
      }
    }
  }

  function closeAuditPanel() {
    if (auditPanel) auditPanel.hidden = true;
    if (workspaceGrid) workspaceGrid.classList.add('audit-closed');
  }

  if (btnCloseAudit) btnCloseAudit.addEventListener('click', closeAuditPanel);
  if (btnBottomClose) btnBottomClose.addEventListener('click', closeAuditPanel);
  if (pageSizeSelect) {
    pageSizeSelect.addEventListener('change', () => {
      pageSize = Number(pageSizeSelect.value) || 10;
      filterTable();
    });
  }

  // ── Filters ───────────────────────────────────────────────────────
  function filterTable() {
    const query = (searchInput ? searchInput.value : '').toLowerCase().trim();
    const selectedDec = decisionSelect ? decisionSelect.value : 'all';
    const selectedReason = reasonSelect ? reasonSelect.value : 'all';
    const days = dateRangeSelect ? dateRangeSelect.value : 'all';
    const cutoff = days === 'all' ? null : Date.now() - Number(days) * 24 * 60 * 60 * 1000;

    filteredDecisions = allDecisions.filter(d => {
      const matchQuery = !query ||
        d.case_id.toLowerCase().includes(query) ||
        d.transaction_id.toLowerCase().includes(query) ||
        d.analyst_name.toLowerCase().includes(query) ||
        d.reason.toLowerCase().includes(query);

      const matchDec = selectedDec === 'all' || d.decision.toLowerCase() === selectedDec.toLowerCase();
      const matchReason = selectedReason === 'all' || d.reason.toLowerCase() === selectedReason.toLowerCase();
      const matchDate = cutoff === null || (d.date_value && d.date_value.getTime() >= cutoff);

      return matchQuery && matchDec && matchReason && matchDate;
    });
    currentPage = 0;
    updateMetrics(filteredDecisions);

    if (showingText) {
      showingText.textContent = loadError || `Showing ${Math.min(pageSize, filteredDecisions.length)} of ${filteredDecisions.length} records`;
    }
    const recordsCount = document.getElementById('dhRecordsCount');
    if (recordsCount && !loadError) recordsCount.textContent = `${filteredDecisions.length.toLocaleString()} ${filteredDecisions.length === 1 ? 'record' : 'records'}`;

    renderTable();
  }

  if (searchInput) searchInput.addEventListener('input', filterTable);
  if (decisionSelect) decisionSelect.addEventListener('change', filterTable);
  if (reasonSelect) reasonSelect.addEventListener('change', filterTable);
  if (dateRangeSelect) dateRangeSelect.addEventListener('change', filterTable);

  // ── Export CSV Handler ────────────────────────────────────────────
  if (btnExportCsv) {
    btnExportCsv.addEventListener('click', () => {
      const csvCell = value => `"${String(value ?? '').replace(/"/g, '""')}"`;
      const columns = ['Decision_Date_UTC', 'Decision_ID', 'Case_ID', 'Transaction_ID', 'Analyst_ID', 'Transaction_Type', 'Amount', 'Currency', 'Fraud_Probability', 'Analyst_Decision', 'Model_Decision', 'ML_Status', 'Reason_Code', 'Decision_Elapsed_Seconds', 'Analyst_Notes'];
      const rows = filteredDecisions.map(d => [d.created_at, d.decision_id, d.case_id_value, d.transaction_id, d.analyst_id, d.domain, d.amount_value, d.currency, d.score_value, d.decision_key, d.evaluation_decision, d.ml_status, d.reason_value, d.decision_elapsed_seconds, d.justification === '—' ? '' : d.justification]);
      const csv = [columns, ...rows].map(row => row.map(csvCell).join(',')).join('\n');

      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.setAttribute("href", url);
      link.setAttribute("download", `vigilia_audit_decisions_${new Date().toISOString().substring(0, 10)}.csv`);
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
    });
  }

  // ── Export for ML Active Learning Handler ─────────────────────────
  if (btnExportMl) {
    btnExportMl.addEventListener('click', () => {
      const payload = {
        export_timestamp: new Date().toISOString(),
        dataset_source: 'risk.review_decisions via Risk Management API',
        total_records: filteredDecisions.length,
        records: filteredDecisions.map(d => ({
          transaction_id: d.transaction_id,
          decision_id: d.decision_id,
          case_id: d.case_id_value,
          analyst_id: d.analyst_id || null,
          analyst_decision: d.decision_key || null,
          model_decision: d.evaluation_decision || null,
          fraud_probability: d.score_value,
          transaction_type: d.domain === '—' ? null : d.domain,
          amount: d.amount_value,
          currency: d.currency || null,
          decision_created_at: d.created_at || null,
          decision_elapsed_seconds: d.decision_elapsed_seconds ?? null,
          model_status: d.ml_status || null,
          reason_code: d.reason_value || null,
          analyst_notes: d.justification === '—' ? null : d.justification,
          shap_values: d.shap_values,
          conformal_set: d.prediction_set,
          conformal_status: d.conf_status || null
        }))
      };

      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.setAttribute("href", url);
      link.setAttribute("download", `vigilia_active_learning_feed_${new Date().toISOString().substring(0, 10)}.json`);
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
    });
  }

  // Initial load
  filterTable();
});
