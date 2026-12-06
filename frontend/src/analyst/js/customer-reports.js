import { apiClient } from '../../js/api-client.js';
import { VigiliaAuth } from '../../js/auth.js';
import '../../js/components/analyst/sidebar.js';
import '../../js/components/analyst/top-navbar.js';

if (VigiliaAuth.requireAuth(['ANALYST', 'ADMIN'])) {
  const root = document.getElementById('reports');
  const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  try {
    const response = await apiClient.get('/api/v1/risk/customer-interactions/reports/open');
    const items = response?.data || response || [];
    root.innerHTML = items.length ? items.map(item => `<article style="background:#fff;border:1px solid #dbe3ef;border-radius:14px;padding:20px"><strong>Transaction report</strong><p>${escape(item.customerMessage)}</p><small>Customer ${escape(item.customerId)} · Transaction ${escape(item.transactionId)}</small><div style="display:flex;gap:10px;margin-top:16px"><input aria-label="Resolution" placeholder="Write a response to the customer" style="flex:1;padding:10px;border:1px solid #cbd5e1;border-radius:8px"/><button data-id="${escape(item.id)}">Resolve report</button></div><p data-error="${escape(item.id)}"></p></article>`).join('') : '<p>No open customer reports.</p>';
    root.querySelectorAll('button[data-id]').forEach(button => button.addEventListener('click', async () => {
      const input = button.previousElementSibling; const responseText = input.value.trim();
      if (responseText.length < 5) { input.focus(); return; }
      button.disabled = true;
      try { await apiClient.post(`/api/v1/risk/customer-interactions/reports/${encodeURIComponent(button.dataset.id)}/resolve`, { message: responseText }); button.closest('article').remove(); }
      catch (error) { root.querySelector(`[data-error="${button.dataset.id}"]`).textContent = error.message || 'Could not resolve report.'; button.disabled = false; }
    }));
  } catch (error) { root.textContent = error.message || 'Unable to load customer reports.'; }
}
