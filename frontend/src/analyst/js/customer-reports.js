import { apiClient } from '../../js/api-client.js';
import { VigiliaAuth } from '../../js/auth.js';
import '../../js/components/analyst/sidebar.js';
import '../../js/components/analyst/top-navbar.js';

if (VigiliaAuth.requireAuth(['ANALYST', 'ADMIN'])) {
  const root = document.getElementById('reports');
  const buildReportCard = (item) => {
    const article = document.createElement('article');
    article.style.cssText = 'background:#fff;border:1px solid #dbe3ef;border-radius:14px;padding:20px';

    const title = document.createElement('strong');
    title.textContent = 'Transaction report';

    const message = document.createElement('p');
    message.textContent = item.customerMessage ?? '';

    const meta = document.createElement('small');
    meta.textContent = `Customer ${item.customerId ?? ''} · Transaction ${item.transactionId ?? ''}`;

    const controls = document.createElement('div');
    controls.style.cssText = 'display:flex;gap:10px;margin-top:16px';

    const input = document.createElement('input');
    input.setAttribute('aria-label', 'Resolution');
    input.placeholder = 'Write a response to the customer';
    input.style.cssText = 'flex:1;padding:10px;border:1px solid #cbd5e1;border-radius:8px';

    const button = document.createElement('button');
    button.dataset.id = String(item.id ?? '');
    button.textContent = 'Resolve report';

    const errorEl = document.createElement('p');
    errorEl.dataset.error = String(item.id ?? '');

    button.addEventListener('click', async () => {
      const responseText = input.value.trim();
      if (responseText.length < 5) {
        input.focus();
        return;
      }
      button.disabled = true;
      try {
        await apiClient.post(`/api/v1/risk/customer-interactions/reports/${encodeURIComponent(button.dataset.id)}/resolve`, { message: responseText });
        article.remove();
      } catch (error) {
        errorEl.textContent = error.message || 'Could not resolve report.';
        button.disabled = false;
      }
    });

    controls.append(input, button);
    article.append(title, message, meta, controls, errorEl);
    return article;
  };

  try {
    const response = await apiClient.get('/api/v1/risk/customer-interactions/reports/open');
    const items = response?.data || response || [];
    if (items.length) {
      root.replaceChildren(...items.map(buildReportCard));
    } else {
      const empty = document.createElement('p');
      empty.textContent = 'No open customer reports.';
      root.replaceChildren(empty);
    }
  } catch (error) {
    root.textContent = error.message || 'Unable to load customer reports.';
  }
}
