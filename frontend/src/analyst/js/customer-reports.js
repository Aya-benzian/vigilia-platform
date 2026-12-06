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

  const SVG_NS = 'http://www.w3.org/2000/svg';
  const createSvg = (paths, strokeWidth = '1.8', extraAttrs = {}) => {
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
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

  const isResolved = report => String(report.status || '').toUpperCase() === 'RESOLVED';
  const formatDate = value => {
    if (!value) return 'Date unavailable';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return 'Date unavailable';
    return date.toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: true });
  };

  const buildEmptyState = message => {
    const card = document.createElement('div');
    card.className = 'cr-state-card is-empty';

    const icon = document.createElement('span');
    icon.className = 'cr-empty-icon';
    icon.setAttribute('aria-hidden', 'true');
    icon.appendChild(createSvg([
      ['path', { d: 'M8 10h8M8 14h5' }],
      ['path', { d: 'M5 3h14a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2h-8l-5 3v-3H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Z' }],
    ]));

    const title = document.createElement('span');
    title.className = 'cr-empty-title';
    title.textContent = 'No reports in this view';

    const copy = document.createElement('span');
    copy.textContent = message;

    card.append(icon, title, copy);
    return card;
  };

  const buildReportCard = item => {
    const resolved = isResolved(item);
    const status = resolved ? 'Resolved' : String(item.status || 'OPEN').replaceAll('_', ' ').toLowerCase().replace(/^./, letter => letter.toUpperCase());

    const article = document.createElement('article');
    article.className = 'cr-report-card';
    article.dataset.customerId = String(item.customerId ?? '');

    const entry = document.createElement('div');
    entry.className = 'cr-report-entry';

    const icon = document.createElement('span');
    icon.className = 'cr-report-icon';
    icon.setAttribute('aria-hidden', 'true');
    icon.appendChild(createSvg([
      ['path', { d: 'M4 5h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h-5l-3 3-3-3H4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Z' }],
      ['path', { d: 'M7 10h10M7 14h6' }],
    ]));

    const copy = document.createElement('div');
    copy.className = 'cr-report-copy';

    const kind = document.createElement('strong');
    kind.className = 'cr-report-kind';
    kind.textContent = 'Transaction report';

    const messageEl = document.createElement('p');
    messageEl.className = 'cr-report-message';
    messageEl.textContent = item.customerMessage || 'No message provided.';

    const meta = document.createElement('div');
    meta.className = 'cr-report-meta';

    const dateSpan = document.createElement('span');
    dateSpan.className = 'cr-meta-date';
    dateSpan.append(
      createSvg([
        ['rect', { x: '3', y: '5', width: '18', height: '16', rx: '2' }],
        ['path', { d: 'M16 3v4M8 3v4M3 10h18M8 14h.01M12 14h.01M16 14h.01' }],
      ]),
      document.createTextNode(formatDate(item.createdAt))
    );

    const refSpan = document.createElement('span');
    refSpan.className = 'cr-meta-reference';
    const refStrong = document.createElement('strong');
    refStrong.textContent = String(item.transactionId ?? '');
    refSpan.append(document.createTextNode('Transaction reference: '), refStrong);

    meta.append(dateSpan, refSpan);
    copy.append(kind, messageEl, meta);

    const badge = document.createElement('span');
    badge.className = `cr-open-badge${resolved ? ' is-resolved' : ''}`;
    badge.append(
      createSvg(
        resolved
          ? [['path', { d: 'm5 12 4 4L19 6' }]]
          : [['circle', { cx: '12', cy: '12', r: '9' }], ['path', { d: 'M12 7v5l3 2' }]],
        '2'
      ),
      document.createTextNode(status)
    );

    entry.append(icon, copy, badge);
    article.appendChild(entry);

    if (resolved) {
      if (item.resolutionMessage) {
        const resNote = document.createElement('p');
        resNote.className = 'cr-resolution-note';
        const resLabel = document.createElement('strong');
        resLabel.textContent = 'Resolution:';
        resNote.append(resLabel, document.createTextNode(item.resolutionMessage));
        article.appendChild(resNote);
      }
    } else {
      const form = document.createElement('form');
      form.className = 'cr-response-form';
      form.dataset.reportForm = '';

      const inputId = `response-${String(item.id ?? '')}`;
      const label = document.createElement('label');
      label.className = 'sr-only';
      label.setAttribute('for', inputId);
      label.textContent = 'Response to customer';

      const inputWrap = document.createElement('div');
      inputWrap.className = 'cr-input-wrap';
      inputWrap.appendChild(createSvg(
        [['circle', { cx: '11', cy: '11', r: '7' }], ['path', { d: 'm20 20-4-4' }]],
        '1.8',
        { 'aria-hidden': 'true' }
      ));

      const input = document.createElement('input');
      input.className = 'cr-response-input';
      input.id = inputId;
      input.name = 'response';
      input.setAttribute('aria-label', 'Response to customer');
      input.placeholder = 'Write a response to the customer';
      input.autocomplete = 'off';
      input.required = true;
      input.minLength = 5;
      inputWrap.appendChild(input);

      const submitBtn = document.createElement('button');
      submitBtn.className = 'cr-resolve-button';
      submitBtn.type = 'submit';
      submitBtn.append(
        createSvg([['path', { d: 'm22 2-7 20-4-9-9-4 20-7Z' }], ['path', { d: 'M22 2 11 13' }]]),
        document.createTextNode(' Resolve report')
      );

      form.append(label, inputWrap, submitBtn);
      article.appendChild(form);
    }

    const errorEl = document.createElement('p');
    errorEl.className = 'cr-report-error';
    errorEl.setAttribute('role', 'alert');
    errorEl.hidden = true;

    const idHolder = document.createElement('span');
    idHolder.className = 'sr-only';
    idHolder.dataset.reportId = String(item.id ?? '');

    article.append(errorEl, idHolder);
    return article;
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
    if (visibleReports.length) {
      root.replaceChildren(...visibleReports.map(buildReportCard));
    } else {
      root.replaceChildren(buildEmptyState(message));
    }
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
    const errorCard = document.createElement('div');
    errorCard.className = 'cr-state-card is-error';
    errorCard.textContent = error.message || 'Unable to load customer reports. Please try again.';
    root.replaceChildren(errorCard);
  }
}
