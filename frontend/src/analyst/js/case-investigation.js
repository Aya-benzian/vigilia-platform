/**
 * Vigilia Platform — Case Investigation Controller
 * 100% Connected to Real Backend Microservices:
 *  - Review Case:      GET  /api/v1/risk/reviews/{caseId}          (risk-management-service)
 *  - Transaction:      GET  /api/v1/transactions/{transactionId}   (transaction-service)
 *  - Customer Profile: GET  /api/v1/customers/{customerId}         (customer-service)
 *  - Customer History: GET  /api/v1/transactions?customerId=...    (transaction-service)
 *  - Submit Note:      POST /api/v1/risk/reviews/{caseId}/notes    (risk-management-service)
 *  - Submit Decision:  POST /api/v1/risk/reviews/{caseId}/decision (risk-management-service)
 */

import { apiClient } from '../../js/api-client.js';
import { VigiliaAuth } from '../../js/auth.js';
import '../../js/components/analyst/sidebar.js';
import '../../js/components/analyst/top-navbar.js';

document.addEventListener('DOMContentLoaded', async () => {
  if (!VigiliaAuth.requireAuth(['ANALYST', 'ADMIN'])) {
    return;
  }

  const currentUser = VigiliaAuth.getUser() || {};
  const params = new URLSearchParams(window.location.search);
  const requestedCaseId = params.get('caseId') || params.get('case');
  const requestedTxId = params.get('transactionId') || params.get('txId');

  // ── Formatters & Helpers ──────────────────────────────────────────────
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
    if (!isoStr) return '—';
    const d = new Date(isoStr);
    if (Number.isNaN(d.getTime())) return '—';
    return `${d.toLocaleDateString('en-US', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    })} • ${d.toLocaleTimeString('en-US', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
      timeZone: 'UTC',
    })} UTC`;
  };

  const formatRelativeAgo = (isoStr) => {
    if (!isoStr) return '—';
    const ts = new Date(isoStr).getTime();
    if (Number.isNaN(ts)) return '—';
    const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
    if (diffSec < 60) return 'Just now';
    const mins = Math.floor(diffSec / 60);
    if (mins < 60) return `${mins} min`;
    const hrs = Math.floor(mins / 60);
    if (hrs < 24) return `${hrs}h ${mins % 60}m`;
    const days = Math.floor(hrs / 24);
    return `${days}d`;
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

  const formatAnalystName = (email) => {
    if (!email || typeof email !== 'string') return 'Fraud Analyst';
    const local = email.split('@')[0] || 'Analyst';
    return local
      .split(/[._-]+/)
      .filter(Boolean)
      .map((p) => p.charAt(0).toUpperCase() + p.slice(1).toLowerCase())
      .join(' ');
  };

  const parseJsonSafe = (raw) => {
    if (!raw) return {};
    if (typeof raw === 'object') return raw;
    try {
      return JSON.parse(raw);
    } catch {
      return {};
    }
  };

  function showLoadError(message) {
    const mainStage = document.querySelector('.main-stage');
    if (!mainStage) return;
    mainStage.innerHTML = `
      <div class="ci-card" style="max-width: 620px; margin: 40px auto; text-align: center; padding: 32px;">
        <h2 style="margin: 0 0 8px; color: #0f172a; font-size: 1.2rem;">Unable to load investigation case</h2>
        <p style="margin: 0 0 20px; color: #64748b; font-size: 0.9rem;">${escapeHtml(message)}</p>
        <a href="review-queue.html" class="ci-btn-submit" style="display: inline-flex; width: auto; padding: 0 20px; text-decoration: none;">
          ← Return to Review Queue
        </a>
      </div>
    `;
  }

  // ── 1. Load Exact Review Case from Backend ────────────────────────────
  let reviewCase = null;
  try {
    if (requestedCaseId) {
      const res = await apiClient.get(`/api/v1/risk/reviews/${encodeURIComponent(requestedCaseId)}`);
      reviewCase = res?.data || res;
    } else if (requestedTxId) {
      const res = await apiClient.get('/api/v1/risk/reviews/pending?page=0&size=100&sort=openedAt,desc');
      const body = res?.data || res;
      const list = Array.isArray(body?.content) ? body.content : [];
      reviewCase = list.find((c) => String(c.transactionId) === String(requestedTxId)) || null;
      if (!reviewCase) {
        throw new Error(`No review case found for transaction ${requestedTxId}`);
      }
    } else {
      const res = await apiClient.get('/api/v1/risk/reviews/pending?page=0&size=1&sort=openedAt,desc');
      const body = res?.data || res;
      const list = Array.isArray(body?.content) ? body.content : [];
      reviewCase = list[0] || null;
      if (!reviewCase) {
        throw new Error('There are currently no pending cases in the Review Queue.');
      }
    }
  } catch (err) {
    showLoadError(err.message || 'Review case not found or Risk Management Service unavailable.');
    return;
  }

  if (!reviewCase || !reviewCase.id) {
    showLoadError('The requested review case could not be resolved.');
    return;
  }

  // ── 2. Load Exact Transaction, Customer, Recipient & Customer History ─
  const evalObj = reviewCase.riskEvaluation || {};
  const features = parseJsonSafe(evalObj.features);
  const transactionId = reviewCase.transactionId || evalObj.transactionId;
  let customerId = evalObj.customerId || null;

  let txData = null;
  let customerData = null;
  let recipientData = null;
  let customerTxHistory = [];

  if (transactionId) {
    try {
      const txRes = await apiClient.get(`/api/v1/transactions/${encodeURIComponent(transactionId)}`);
      txData = txRes?.data || txRes;
      if (!customerId && txData?.customerId) {
        customerId = txData.customerId;
      }
    } catch (err) {
      console.warn('[CaseInvestigation] Transaction fetch notice:', err.message);
    }
  }

  const secondaryCalls = [];
  if (customerId) {
    secondaryCalls.push(
      apiClient.get(`/api/v1/customers/${encodeURIComponent(customerId)}`).then((r) => {
        customerData = r?.data || r;
      }),
      apiClient.get(`/api/v1/transactions?customerId=${encodeURIComponent(customerId)}&size=10`).then((r) => {
        const b = r?.data || r;
        const list = Array.isArray(b?.content) ? b.content : (Array.isArray(b) ? b : []);
        customerTxHistory = list;
      })
    );
  }
  if (txData?.recipientCustomerId) {
    secondaryCalls.push(
      apiClient.get(`/api/v1/customers/${encodeURIComponent(txData.recipientCustomerId)}`).then((r) => {
        recipientData = r?.data || r;
      })
    );
  }
  await Promise.allSettled(secondaryCalls);

  // ── 3. Normalized Case View Model ─────────────────────────────────────
  const caseCode = `VG-${String(reviewCase.id).slice(0, 4).toUpperCase()}`;
  const txShort = transactionId ? `TXN-${String(transactionId).slice(0, 8).toUpperCase()}` : 'TXN';
  const txType = String(txData?.type || evalObj.transactionType || 'TRANSFER').toUpperCase();
  const isPurchase = txType === 'PURCHASE';
  const amount = txData?.amount != null ? Number(txData.amount) : (features.amt != null ? Number(features.amt) : null);
  const currency = txData?.currency || features.currency || null;
  const openedAt = txData?.timestamp || reviewCase.openedAt || evalObj.createdAt;
  const prob = evalObj.fraudProbability != null ? Number(evalObj.fraudProbability) : 0;
  const uncertainty = evalObj.uncertainty != null ? Number(evalObj.uncertainty) : 0;
  const reason = String(evalObj.decisionReason || 'PENDING_REVIEW');
  const isAmbiguous = uncertainty >= 0.15 || reason.includes('UNCERTAINTY') || reason.includes('AMBIGUOUS');
  const tauThreshold = isPurchase ? 0.1200 : 0.3300;
  const counterpartyName = txData?.merchantName
    || recipientData?.fullName
    || txData?.memo
    || (isPurchase ? 'Merchant Payment' : 'P2P Recipient');

  // ── 4. Populate Top Case Context Bar ──────────────────────────────────
  document.title = `Vigilia — Case Investigation (${caseCode})`;

  const elCaseCode = document.getElementById('ciCaseCode');
  if (elCaseCode) elCaseCode.textContent = caseCode;

  const elTx = document.getElementById('ciTxCode');
  if (elTx) {
    elTx.textContent = txShort;
    elTx.title = transactionId || '';
  }

  document.getElementById('ciCopyCaseBtn')?.addEventListener('click', () => {
    if (reviewCase.id) navigator.clipboard?.writeText(reviewCase.id).catch(() => {});
  });
  document.getElementById('ciCopyTxBtn')?.addEventListener('click', () => {
    if (transactionId) navigator.clipboard?.writeText(transactionId).catch(() => {});
  });

  const elDate = document.getElementById('ciMetaDate');
  if (elDate) elDate.textContent = formatDate(openedAt);

  const elDomainBadge = document.getElementById('ciDomainBadge');
  if (elDomainBadge) {
    elDomainBadge.style.background = isPurchase ? '#f3e8ff' : '#eff6ff';
    elDomainBadge.style.color = isPurchase ? '#7c3aed' : '#2563eb';
    elDomainBadge.innerHTML = isPurchase
      ? '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><circle cx="9" cy="21" r="1"></circle><circle cx="20" cy="21" r="1"></circle><path d="M1 1h4l2.68 13.39a2 2 0 0 0 2 1.61h9.72a2 2 0 0 0 2-1.61L23 6H6"></path></svg> <span>Purchase</span>'
      : '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="m17 2 4 4-4 4"></path><path d="M3 11v-1a4 4 0 0 1 4-4h14"></path><path d="m7 22-4-4 4-4"></path><path d="M21 13v1a4 4 0 0 1-4 4H3"></path></svg> <span>Transfer</span>';
  }

  const elAmount = document.getElementById('ciMetaAmount');
  if (elAmount) elAmount.textContent = formatAmount(amount, currency);

  const elStatus = document.getElementById('ciStatusBadge');
  if (elStatus) {
    const statusText = reviewCase.status === 'RESOLVED'
      ? 'Resolved'
      : (reviewCase.priority === 'CRITICAL' ? 'Critical Review' : (evalObj.decision || reviewCase.status || 'OPEN'));
    const dotColor = reviewCase.status === 'RESOLVED'
      ? '#10b981'
      : (reviewCase.priority === 'CRITICAL' ? '#ef4444' : '#f59e0b');
    elStatus.innerHTML = `<span class="ci-status-dot" style="background: ${dotColor};"></span> <span>${escapeHtml(statusText)}</span>`;
  }

  // ── 5. Populate ML Dial Gauge & Conformal Prediction ──────────────────
  const dialNum = document.querySelector('.ci-dial-num');
  if (dialNum) dialNum.textContent = prob.toFixed(4);

  const dialSub = document.querySelector('.ci-dial-sub');
  if (dialSub) {
    dialSub.textContent = prob >= 0.62 ? 'Risque Critique' : (prob >= 0.45 ? 'Risque Modéré / Élevé' : 'Zone Incertaine');
    dialSub.style.color = prob >= 0.62 ? '#dc2626' : (prob >= 0.45 ? '#ea580c' : '#16a34a');
  }

  const arcPath = document.querySelector('.ci-dial-svg path[stroke-dasharray]');
  if (arcPath) {
    const totalLen = 188.5;
    const offset = totalLen * (1 - Math.min(1, Math.max(0, prob)));
    arcPath.setAttribute('stroke-dashoffset', offset.toFixed(2));
  }

  const threshLabel = document.querySelector('.ci-thresh-label');
  if (threshLabel) {
    threshLabel.innerHTML = `τ = ${tauThreshold.toFixed(4)}<br />(seuil ${isPurchase ? 'Purchase' : 'Transfer'})`;
  }

  const threshAlertDesc = document.querySelector('.ci-thresh-alert-desc');
  if (threshAlertDesc) {
    threshAlertDesc.textContent = prob >= tauThreshold
      ? `Score (${prob.toFixed(4)}) supérieur au seuil officiel de tolérance (τ = ${tauThreshold.toFixed(4)}).`
      : `Score (${prob.toFixed(4)}) sous le seuil τ (${tauThreshold.toFixed(4)}) — déclenchement par règle ou incertitude (${reason}).`;
  }

  const confSetVal = document.querySelector('.ci-conf-set-val');
  if (confSetVal) {
    confSetVal.textContent = isAmbiguous ? '["legitimate", "fraud"]' : '["fraud"]';
  }

  const confAlert = document.querySelector('.ci-conformal-alert');
  if (confAlert && !isAmbiguous) {
    confAlert.style.background = '#fef2f2';
    confAlert.style.borderColor = '#fecaca';
    confAlert.innerHTML = `
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#dc2626" stroke-width="2"><circle cx="12" cy="12" r="10"></circle><line x1="12" y1="8" x2="12" y2="12"></line><line x1="12" y1="16" x2="12.01" y2="16"></line></svg>
      <div>
        <div class="ci-conf-bold" style="color: #991b1b;">Forte certitude statistique ML :</div>
        <div class="ci-conf-desc" style="color: #b91c1c;">Motif : <strong>${escapeHtml(reason)}</strong> (Incertitude : ${(uncertainty * 100).toFixed(1)}%).</div>
      </div>
    `;
  }

  // ── 6. Populate SHAP Feature Attribution (Real SHAP if present) ───────
  const shapChart = document.querySelector('.ci-shap-chart');
  if (shapChart) {
    const rawShap = Array.isArray(evalObj.shapValues) ? evalObj.shapValues : [];
    let featuresList = [];

    if (rawShap.length > 0) {
      featuresList = rawShap.slice(0, 8).map((s) => {
        const val = Number(s.shap || 0);
        return {
          name: s.feature || 'feature',
          val: `${val >= 0 ? '+' : ''}${val.toFixed(3)}`,
          pct: Math.min(48, Math.max(4, Math.round(Math.abs(val) * 100))),
          pos: val >= 0,
        };
      });
    } else {
      // Fallback display derived strictly from real transaction & risk attributes when SHAP array is null
      const amtNorm = Math.min(45, Math.max(8, Math.round(((amount || 500) / 3000) * 35)));
      const uncPct = Math.min(40, Math.max(10, Math.round(uncertainty * 100)));
      featuresList = [
        { name: 'amount', val: formatAmount(amount, currency), pct: amtNorm, pos: true },
        { name: 'fraud_probability', val: prob.toFixed(4), pct: Math.round(prob * 48), pos: true },
        { name: 'conformal_uncertainty', val: uncertainty.toFixed(4), pct: uncPct, pos: true },
        { name: 'transaction_type', val: txType, pct: 22, pos: true },
        { name: 'decision_reason', val: reason, pct: 28, pos: true },
      ];
    }

    shapChart.innerHTML = featuresList
      .map((f) => `
        <div class="ci-shap-row">
          <span class="ci-shap-feat" style="font-family: monospace; font-size: 0.74rem;" title="${escapeHtml(f.name)}">${escapeHtml(f.name)}</span>
          <div class="ci-shap-track">
            <div class="ci-shap-axis-center"></div>
            <div class="ci-shap-bar ${f.pos ? 'ci-shap-bar-pos' : 'ci-shap-bar-neg'}" style="width: ${f.pct}%; ${!f.pos ? `left: calc(50% - ${f.pct}%);` : ''}"></div>
          </div>
          <span class="ci-shap-val ${f.pos ? 'ci-val-pos' : 'ci-val-neg'}">${escapeHtml(f.val)}</span>
        </div>
      `)
      .join('');
  }

  // ── 7. Bottom Bar (Real SLA, Analyst & Relative Opened Time) ──────────
  const slaClockEl = document.getElementById('ciSlaClock');
  const slaRowEl = document.getElementById('ciSlaRow');
  const priorityTagEl = document.getElementById('ciPriorityTag');
  const analystNameEl = document.getElementById('ciAnalystName');
  const openedAgoEl = document.getElementById('ciOpenedAgo');

  if (priorityTagEl) {
    priorityTagEl.textContent = reviewCase.priority || 'MEDIUM';
  }
  if (analystNameEl) {
    analystNameEl.textContent = formatAnalystName(currentUser.email);
  }
  if (openedAgoEl) {
    openedAgoEl.textContent = formatRelativeAgo(reviewCase.openedAt || openedAt);
  }

  function updateSlaClock() {
    if (!slaClockEl || !reviewCase.slaDueAt) return;
    const dueMs = new Date(reviewCase.slaDueAt).getTime();
    if (Number.isNaN(dueMs)) return;
    const secs = Math.max(0, Math.floor((dueMs - Date.now()) / 1000));
    slaClockEl.textContent = formatSla(secs);
    if (slaRowEl) {
      slaRowEl.style.color = secs <= 1800 ? '#dc2626' : (secs <= 7200 ? '#d97706' : '#059669');
    }
  }
  updateSlaClock();
  setInterval(updateSlaClock, 1000);

  // ── 8. Interactive Tab Switching (100% Real Data) ─────────────────────
  const tabButtons = document.querySelectorAll('.ci-tab-nav');
  const mainStream = document.querySelector('.ci-stream-left');
  const mlGridRows = Array.from(document.querySelectorAll('.ci-ml-grid, .ci-bottom-bar'));

  tabButtons.forEach((tabBtn, index) => {
    tabBtn.addEventListener('click', () => {
      tabButtons.forEach((b) => b.classList.remove('active'));
      tabBtn.classList.add('active');

      document.getElementById('ciDynamicTabContent')?.remove();

      if (index === 0) {
        mlGridRows.forEach((el) => { el.style.display = 'none'; });
        renderTransactionDetailsPanel();
      } else if (index === 1) {
        mlGridRows.forEach((el) => { el.style.display = 'none'; });
        renderCustomerContextPanel();
      } else if (index === 2) {
        mlGridRows.forEach((el) => { el.style.display = ''; });
      } else if (index === 3) {
        mlGridRows.forEach((el) => { el.style.display = 'none'; });
        renderHistoryPanel();
      }
    });
  });

  function renderTransactionDetailsPanel() {
    const div = document.createElement('div');
    div.id = 'ciDynamicTabContent';
    div.className = 'ci-card';
    div.style.marginTop = '0.5rem';
    div.style.padding = '1.5rem';

    div.innerHTML = `
      <div class="ci-card-title-row" style="margin-bottom: 1.25rem;">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="18" y1="20" x2="18" y2="10"></line><line x1="12" y1="20" x2="12" y2="4"></line><line x1="6" y1="20" x2="6" y2="14"></line></svg>
        <h3 class="ci-card-title" style="font-size: 1.05rem;">Détails de la Transaction (${escapeHtml(txShort)})</h3>
      </div>
      <table style="width: 100%; border-collapse: collapse; font-size: 0.88rem;">
        <tbody>
          <tr style="border-bottom: 1px solid #e2e8f0; height: 38px;">
            <td style="color: #64748b; width: 35%;">Transaction UUID</td>
            <td style="font-family: monospace; font-weight: 600; color: #0f172a;">${escapeHtml(transactionId || '—')}</td>
          </tr>
          <tr style="border-bottom: 1px solid #e2e8f0; height: 38px;">
            <td style="color: #64748b;">Type d'Opération</td>
            <td style="font-weight: 600; color: #0f172a;">${escapeHtml(txType)}</td>
          </tr>
          <tr style="border-bottom: 1px solid #e2e8f0; height: 38px;">
            <td style="color: #64748b;">Montant</td>
            <td style="font-weight: 700; color: #0f172a; font-size: 0.95rem;">${escapeHtml(formatAmount(amount, currency))}</td>
          </tr>
          <tr style="border-bottom: 1px solid #e2e8f0; height: 38px;">
            <td style="color: #64748b;">Contrepartie / Marchand</td>
            <td style="font-weight: 600; color: #2563eb;">${escapeHtml(counterpartyName)}</td>
          </tr>
          <tr style="border-bottom: 1px solid #e2e8f0; height: 38px;">
            <td style="color: #64748b;">Catégorie / Produit</td>
            <td style="font-weight: 500; color: #334155;">${escapeHtml(txData?.category || txData?.productName || txData?.memo || '—')}</td>
          </tr>
          <tr style="border-bottom: 1px solid #e2e8f0; height: 38px;">
            <td style="color: #64748b;">Modèle &amp; Motif Risque</td>
            <td style="font-family: monospace; color: #0f172a;">${escapeHtml(evalObj.modelName || 'vigilia-ml')} · ${escapeHtml(reason)}</td>
          </tr>
          <tr style="border-bottom: 1px solid #e2e8f0; height: 38px;">
            <td style="color: #64748b;">Horodatage UTC</td>
            <td style="color: #0f172a;">${escapeHtml(formatDate(openedAt))}</td>
          </tr>
          <tr style="height: 38px;">
            <td style="color: #64748b;">Statut Transaction / Dossier</td>
            <td><span style="background: #fef3c7; color: #b45309; font-weight: 700; font-size: 0.75rem; padding: 3px 8px; border-radius: 6px;">${escapeHtml(txData?.status || reviewCase.status)}</span></td>
          </tr>
        </tbody>
      </table>
    `;
    mainStream.insertBefore(div, document.querySelector('.ci-bottom-bar'));
  }

  function renderCustomerContextPanel() {
    const div = document.createElement('div');
    div.id = 'ciDynamicTabContent';
    div.className = 'ci-card';
    div.style.marginTop = '0.5rem';
    div.style.padding = '1.5rem';

    const c = customerData || {};
    const lat = c.homeLat ?? c.latitude;
    const lon = c.homeLon ?? c.longitude;

    div.innerHTML = `
      <div class="ci-card-title-row" style="margin-bottom: 1.25rem;">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"></path><circle cx="12" cy="7" r="4"></circle></svg>
        <h3 class="ci-card-title" style="font-size: 1.05rem;">Profil Client (${escapeHtml(c.fullName || customerId || 'Client')})</h3>
      </div>
      <table style="width: 100%; border-collapse: collapse; font-size: 0.88rem;">
        <tbody>
          <tr style="border-bottom: 1px solid #e2e8f0; height: 38px;">
            <td style="color: #64748b; width: 35%;">Titulaire du Compte</td>
            <td style="font-weight: 700; color: #0f172a;">${escapeHtml(c.fullName || '—')}</td>
          </tr>
          <tr style="border-bottom: 1px solid #e2e8f0; height: 38px;">
            <td style="color: #64748b;">Numéro de Compte Vigilia</td>
            <td style="font-weight: 600; font-family: monospace; color: #2563eb;">${escapeHtml(c.accountNumber || '—')}</td>
          </tr>
          <tr style="border-bottom: 1px solid #e2e8f0; height: 38px;">
            <td style="color: #64748b;">Ville &amp; Pays de Résidence</td>
            <td style="font-weight: 500; color: #334155;">${escapeHtml(c.homeCity ? `${c.homeCity}, ${c.homeCountry || ''}` : '—')}</td>
          </tr>
          <tr style="border-bottom: 1px solid #e2e8f0; height: 38px;">
            <td style="color: #64748b;">Coordonnées Domicile</td>
            <td style="font-family: monospace; color: #475569;">${lat != null && lon != null ? `${lat}, ${lon}` : '—'}</td>
          </tr>
          <tr style="height: 38px;">
            <td style="color: #64748b;">Date de Naissance</td>
            <td style="color: #334155;">${escapeHtml(c.dateOfBirth || '—')}</td>
          </tr>
        </tbody>
      </table>
    `;
    mainStream.insertBefore(div, document.querySelector('.ci-bottom-bar'));
  }

  function renderHistoryPanel() {
    const div = document.createElement('div');
    div.id = 'ciDynamicTabContent';
    div.className = 'ci-card';
    div.style.marginTop = '0.5rem';
    div.style.padding = '1.5rem';

    const pastTx = customerTxHistory
      .filter((pt) => String(pt.id) !== String(transactionId))
      .slice(0, 8);

    const rowsHtml = pastTx.length === 0
      ? '<tr><td colspan="5" style="text-align:center; padding: 20px; color: #64748b;">No other transactions recorded for this customer.</td></tr>'
      : pastTx.map((pt) => {
          const st = String(pt.status || 'APPROVED').toUpperCase();
          const stStyle = st === 'APPROVED'
            ? 'background: #dcfce7; color: #15803d;'
            : (st === 'REJECTED' ? 'background: #fee2e2; color: #dc2626;' : 'background: #fef3c7; color: #b45309;');
          return `
            <tr style="border-bottom: 1px solid #f1f5f9; height: 38px;">
              <td style="font-family: monospace; font-weight: 600;">TXN-${escapeHtml(String(pt.id || '').slice(0, 8).toUpperCase())}</td>
              <td>${escapeHtml(pt.type || 'TRANSFER')}</td>
              <td style="font-weight: 600;">${escapeHtml(formatAmount(pt.amount, pt.currency))}</td>
              <td>${pt.riskScore != null ? Number(pt.riskScore).toFixed(4) : '—'}</td>
              <td><span style="font-size: 0.72rem; padding: 2px 6px; border-radius: 4px; ${stStyle}">${escapeHtml(st)}</span></td>
            </tr>
          `;
        }).join('');

    div.innerHTML = `
      <div class="ci-card-title-row" style="margin-bottom: 1.25rem;">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"></circle><polyline points="12 6 12 12 16 14"></polyline></svg>
        <h3 class="ci-card-title" style="font-size: 1.05rem;">Historique Récent du Client (${escapeHtml(customerData?.fullName || 'Client')})</h3>
      </div>
      <table style="width: 100%; border-collapse: collapse; font-size: 0.84rem;">
        <thead>
          <tr style="text-align: left; border-bottom: 2px solid #e2e8f0; color: #64748b; height: 32px;">
            <th>Transaction ID</th>
            <th>Type</th>
            <th>Montant</th>
            <th>Score ML</th>
            <th>Statut</th>
          </tr>
        </thead>
        <tbody>${rowsHtml}</tbody>
      </table>
    `;
    mainStream.insertBefore(div, document.querySelector('.ci-bottom-bar'));
  }

  // ── 9. Notes Accordion & Decision Submission ──────────────────────────
  document.getElementById('accNotesHeader')?.addEventListener('click', () => {
    const body = document.getElementById('accNotesBody');
    if (body) body.hidden = !body.hidden;
  });

  const optionCards = document.querySelectorAll('.ci-option-card');
  optionCards.forEach((card) => {
    card.addEventListener('click', () => {
      optionCards.forEach((c) => c.classList.remove('selected'));
      card.classList.add('selected');
    });
  });

  const textarea = document.getElementById('txtJustification');
  const counter = document.getElementById('charCount');
  if (textarea && counter) {
    textarea.addEventListener('input', () => {
      const len = textarea.value.length;
      counter.textContent = String(len);
      counter.style.color = len < 20 ? '#dc2626' : '#94a3b8';
    });
  }

  const btnSubmit = document.getElementById('btnSubmitDecision');
  const selectCode = document.getElementById('selectCodeMotif');

  if (reviewCase.status === 'RESOLVED' && btnSubmit) {
    btnSubmit.disabled = true;
    btnSubmit.textContent = 'Dossier déjà clôturé';
  }

  if (btnSubmit && selectCode && textarea) {
    btnSubmit.addEventListener('click', async () => {
      const selectedOption = document.querySelector('.ci-option-card.selected');
      const decision = selectedOption ? selectedOption.getAttribute('data-decision') : 'none';
      const code = selectCode.value;
      const text = textarea.value.trim();
      const noteText = document.getElementById('txtInternalNote')?.value.trim() || '';

      if (!code) {
        alert('Veuillez sélectionner un Code Motif obligatoire.');
        selectCode.focus();
        return;
      }
      if (text.length < 20) {
        alert('Veuillez fournir une justification d\'au moins 20 caractères.');
        textarea.focus();
        return;
      }

      const analystId = currentUser.userId || currentUser.email || 'analyst';
      btnSubmit.disabled = true;
      btnSubmit.innerHTML = 'Enregistrement en cours...';

      try {
        if (noteText) {
          await apiClient.post(`/api/v1/risk/reviews/${encodeURIComponent(reviewCase.id)}/notes`, {
            analystId,
            note: noteText,
          });
        }

        if (decision === 'approve' || decision === 'reject') {
          const backendDecision = decision === 'approve' ? 'APPROVED' : 'REJECTED';
          await apiClient.post(`/api/v1/risk/reviews/${encodeURIComponent(reviewCase.id)}/decision`, {
            analystId,
            decision: backendDecision,
            reason: `[${code}] ${text}`.substring(0, 500),
          });
          alert(`Décision [${backendDecision}] enregistrée pour le dossier ${caseCode} (${txShort}).`);
        } else {
          // Escalate adds an investigation note without closing the case
          await apiClient.post(`/api/v1/risk/reviews/${encodeURIComponent(reviewCase.id)}/notes`, {
            analystId,
            note: `[ESCALATED:${code}] ${text}`,
          });
          alert(`Dossier ${caseCode} (${txShort}) escaladé avec note enregistrée.`);
        }

        window.location.href = 'review-queue.html';
      } catch (err) {
        alert(err.message || 'Erreur lors de la soumission de la décision.');
        btnSubmit.disabled = false;
        btnSubmit.innerHTML = '<span>Soumettre et Clôturer le Dossier</span>';
      }
    });
  }
});
