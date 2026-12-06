import { apiClient } from '../../js/api-client.js';
import { VigiliaAuth } from '../../js/auth.js';
import '../../js/components/customer/sidebar.js';
import '../../js/components/customer/top-navbar.js';

if (VigiliaAuth.requireAuth(['CUSTOMER'])) {
  const host = document.getElementById('reviewItems');
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  try {
    const response = await apiClient.get('/api/v1/risk/customer-interactions/mine');
    const list = response?.data || response || [];
    if (!list.length) document.getElementById('reviewEmpty').hidden = false;
    host.innerHTML = list.map(item => {
      const awaitingConfirmation = item.interactionType === 'CONFIRMATION' && item.status === 'AWAITING_CUSTOMER';
      return `<article style="background:#fff;border:1px solid #dbe3ef;border-radius:14px;padding:20px"><div style="display:flex;justify-content:space-between;gap:12px"><strong>${item.interactionType === 'CONFIRMATION' ? 'Confirm a transfer' : 'Transaction report'}</strong><span>${esc(item.status.replaceAll('_',' '))}</span></div><p>${esc(item.analystMessage || item.customerMessage || '')}</p><small>Reference: ${esc(item.transactionId)}</small>${awaitingConfirmation ? '<p style="margin:14px 0 8px">Confirm your identity by responding while signed in to your account.</p>' : ''}${awaitingConfirmation ? `<div style="display:flex;flex-wrap:wrap;gap:10px;margin-top:12px"><button data-id="${esc(item.id)}" data-answer="CONFIRMED">I made this transfer</button><button data-id="${esc(item.id)}" data-answer="DISPUTED">I did not make this transfer</button></div>` : ''}${item.resolutionMessage ? `<p><b>Resolution:</b> ${esc(item.resolutionMessage)}</p>` : ''}<div data-feedback="${esc(item.id)}"></div></article>`;
    }).join('');
    host.querySelectorAll('button[data-answer]').forEach(button => button.addEventListener('click', async () => {
      const answer = button.dataset.answer; const id = button.dataset.id;
      button.disabled = true;
      try {
        const result = await apiClient.post(`/api/v1/risk/customer-interactions/${encodeURIComponent(id)}/response`, { answer, message: '' });
        const item = result?.data || result;
        if (item.status === 'ANSWERED') location.reload();
        else { host.querySelector(`[data-feedback="${id}"]`).textContent = 'Your response was not recorded. Refresh the page and try again.'; button.disabled = false; }
      } catch (error) { host.querySelector(`[data-feedback="${id}"]`).textContent = error.message || 'Unable to submit your response.'; button.disabled = false; }
    }));
  } catch (error) { host.innerHTML = `<p>${esc(error.message || 'Could not load your requests.')}</p>`; }
}
