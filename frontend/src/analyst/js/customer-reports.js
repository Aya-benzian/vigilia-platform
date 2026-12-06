import { apiClient } from '../../js/api-client.js';
import { VigiliaAuth } from '../../js/auth.js';
import '../../js/components/analyst/sidebar.js';
import '../../js/components/analyst/top-navbar.js';

if (VigiliaAuth.requireAuth(['ANALYST', 'ADMIN'])) {
  const root = document.getElementById('reports');
  const count = document.getElementById('report-count');
  const customerCount = document.getElementById('report-customer-count');
  const newestReport = document.getElementById('report-newest');
  const statusFilter = document.getElementById('report-status-filter');
  let reports = [];

  const escape = value => String(value ?? '').replace(/[&<>"']/g, character => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[character]);
  const isResolved = report => String(report.status || '').toUpperCase() === 'RESOLVED';
  const formatDate = value => {
    if (!value) return 'Date unavailable';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return 'Date unavailable';
    return date.toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: true });
  };

  const emptyState = message => `
    <div class="cr-state-card is-empty">
      <span class="cr-empty-icon" aria-hidden="true">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M8 10h8M8 14h5"/><path d="M5 3h14a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2h-8l-5 3v-3H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Z"/></svg>
      </span>
      <span class="cr-empty-title">No reports in this view</span>
      <span>${escape(message)}</span>
    </div>`;

  const reportCard = item => {
    const resolved = isResolved(item);
    const status = resolved ? 'Resolved' : String(item.status || 'OPEN').replaceAll('_', ' ').toLowerCase().replace(/^./, letter => letter.toUpperCase());
    const resolution = item.resolutionMessage
      ? `<p class="cr-resolution-note"><strong>Resolution:</strong>${escape(item.resolutionMessage)}</p>`
      : '';
    const action = resolved
      ? resolution
      : `<form class="cr-response-form" data-report-form>
          <label class="sr-only" for="response-${escape(item.id)}">Response to customer</label>
          <div class="cr-input-wrap">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/></svg>
            <input class="cr-response-input" id="response-${escape(item.id)}" name="response" aria-label="Response to customer" placeholder="Write a response to the customer" autocomplete="off" required minlength="5" />
          </div>
          <button class="cr-resolve-button" type="submit">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="m22 2-7 20-4-9-9-4 20-7Z"/><path d="M22 2 11 13"/></svg>
            Resolve report
          </button>
        </form>`;

    return `
      <article class="cr-report-card" data-customer-id="${escape(item.customerId)}">
        <div class="cr-report-entry">
          <span class="cr-report-icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M4 5h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h-5l-3 3-3-3H4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Z"/><path d="M7 10h10M7 14h6"/></svg></span>
          <div class="cr-report-copy">
            <strong class="cr-report-kind">Transaction report</strong>
            <p class="cr-report-message">${escape(item.customerMessage || 'No message provided.')}</p>
            <div class="cr-report-meta">
              <span class="cr-meta-date"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 10h18M8 14h.01M12 14h.01M16 14h.01"/></svg>${escape(formatDate(item.createdAt))}</span>
              <span class="cr-meta-reference">Transaction reference: <strong>${escape(item.transactionId)}</strong></span>
            </div>
          </div>
          <span class="cr-open-badge${resolved ? ' is-resolved' : ''}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">${resolved ? '<path d="m5 12 4 4L19 6"/>' : '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>'}</svg>${escape(status)}</span>
        </div>
        ${action}
        <p class="cr-report-error" role="alert" hidden></p>
        <span class="sr-only" data-report-id="${escape(item.id)}"></span>
      </article>`;
  };

  const updateMetrics = () => {
    const openReports = reports.filter(report => !isResolved(report));
    count.textContent = String(openReports.length);
    customerCount.textContent = String(new Set(openReports.map(report => report.customerId).filter(Boolean)).size);
    newestReport.textContent = reports.length ? formatDate(reports[0].createdAt) : 'No new reports';
  };

  const renderReports = () => {
    const filter = statusFilter.value;
    const visibleReports = reports.filter(report => filter === 'all' || (filter === 'resolved' ? isResolved(report) : !isResolved(report)));
    const message = filter === 'resolved' ? 'There are no resolved reports yet.' : filter === 'open' ? 'There are no open reports right now.' : 'There are no customer reports right now.';
    root.innerHTML = visibleReports.length ? visibleReports.map(reportCard).join('') : emptyState(message);
  };

  statusFilter.addEventListener('change', renderReports);

  root.addEventListener('submit', async event => {
    const form = event.target.closest('[data-report-form]');
    if (!form) return;
    event.preventDefault();

    const card = form.closest('.cr-report-card');
    const input = form.elements.response;
    const button = form.querySelector('button');
    const error = card.querySelector('.cr-report-error');
    const reportId = card.querySelector('[data-report-id]').dataset.reportId;
    const responseText = input.value.trim();

    error.hidden = true;
    if (responseText.length < 5) {
      error.textContent = 'Please write a response of at least 5 characters.';
      error.hidden = false;
      input.focus();
      return;
    }

    button.disabled = true;
    button.lastChild.textContent = ' Sending…';
    try {
      const response = await apiClient.post(`/api/v1/risk/customer-interactions/reports/${encodeURIComponent(reportId)}/resolve`, { message: responseText });
      const updatedReport = response?.data || response || {};
      reports = reports.map(report => String(report.id) === String(reportId)
        ? { ...report, ...updatedReport, status: 'RESOLVED', resolutionMessage: updatedReport.resolutionMessage || responseText, resolvedAt: updatedReport.resolvedAt || new Date().toISOString() }
        : report);
      updateMetrics();
      renderReports();
    } catch (requestError) {
      error.textContent = requestError.message || 'Could not resolve report. Please try again.';
      error.hidden = false;
      button.disabled = false;
      button.lastChild.textContent = ' Resolve report';
    }
  });

  try {
    const response = await apiClient.get('/api/v1/risk/customer-interactions/reports');
    const items = response?.data || response || [];
    reports = (Array.isArray(items) ? items : []).filter(item => item.interactionType === 'CUSTOMER_REPORT');
    updateMetrics();
    renderReports();
  } catch (error) {
    count.textContent = '—';
    customerCount.textContent = '—';
    newestReport.textContent = 'Unavailable';
    root.innerHTML = `<div class="cr-state-card is-error">${escape(error.message || 'Unable to load customer reports. Please try again.')}</div>`;
  }
}
