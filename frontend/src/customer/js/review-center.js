import { apiClient } from '../../js/api-client.js';
import { VigiliaAuth } from '../../js/auth.js';
import '../../js/components/customer/sidebar.js';
import '../../js/components/customer/top-navbar.js';

if (VigiliaAuth.requireAuth(['CUSTOMER'])) {
  const host = document.getElementById('reviewItems');
  const buildReviewCard = (item) => {
    const awaitingConfirmation = item.interactionType === 'CONFIRMATION' && item.status === 'AWAITING_CUSTOMER';
    const article = document.createElement('article');
    article.style.cssText = 'background:#fff;border:1px solid #dbe3ef;border-radius:14px;padding:20px';

    const header = document.createElement('div');
    header.style.cssText = 'display:flex;justify-content:space-between;gap:12px';

    const title = document.createElement('strong');
    title.textContent = item.interactionType === 'CONFIRMATION' ? 'Confirm a transfer' : 'Transaction report';

    const statusSpan = document.createElement('span');
    statusSpan.textContent = String(item.status ?? '').replaceAll('_', ' ');
    header.append(title, statusSpan);

    const body = document.createElement('p');
    body.textContent = item.analystMessage || item.customerMessage || '';

    const reference = document.createElement('small');
    reference.textContent = `Reference: ${item.transactionId ?? ''}`;

    article.append(header, body, reference);

    const feedback = document.createElement('div');
    feedback.dataset.feedback = String(item.id ?? '');

    if (awaitingConfirmation) {
      const prompt = document.createElement('p');
      prompt.style.cssText = 'margin:14px 0 8px';
      prompt.textContent = 'Confirm your identity by responding while signed in to your account.';

      const actions = document.createElement('div');
      actions.style.cssText = 'display:flex;flex-wrap:wrap;gap:10px;margin-top:12px';

      const createAnswerButton = (answer, label) => {
        const button = document.createElement('button');
        button.dataset.id = String(item.id ?? '');
        button.dataset.answer = answer;
        button.textContent = label;
        button.addEventListener('click', async () => {
          button.disabled = true;
          try {
            const result = await apiClient.post(`/api/v1/risk/customer-interactions/${encodeURIComponent(button.dataset.id)}/response`, { answer, message: '' });
            const updated = result?.data || result;
            if (updated.status === 'ANSWERED') {
              location.reload();
            } else {
              feedback.textContent = 'Your response was not recorded. Refresh the page and try again.';
              button.disabled = false;
            }
          } catch (error) {
            feedback.textContent = error.message || 'Unable to submit your response.';
            button.disabled = false;
          }
        });
        return button;
      };

      actions.append(
        createAnswerButton('CONFIRMED', 'I made this transfer'),
        createAnswerButton('DISPUTED', 'I did not make this transfer')
      );
      article.append(prompt, actions);
    }

    if (item.resolutionMessage) {
      const resolution = document.createElement('p');
      const label = document.createElement('b');
      label.textContent = 'Resolution:';
      resolution.append(label, document.createTextNode(` ${item.resolutionMessage}`));
      article.append(resolution);
    }

    article.append(feedback);
    return article;
  };

  try {
    const response = await apiClient.get('/api/v1/risk/customer-interactions/mine');
    const list = response?.data || response || [];
    if (!list.length) document.getElementById('reviewEmpty').hidden = false;
    host.replaceChildren(...list.map(buildReviewCard));
  } catch (error) {
    const errParagraph = document.createElement('p');
    errParagraph.textContent = error.message || 'Could not load your requests.';
    host.replaceChildren(errParagraph);
  }
}
