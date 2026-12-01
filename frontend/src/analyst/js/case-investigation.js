/**
 * Vigilia Platform — Case Investigation Controller
 * Dynamic deep-dive investigation connected with Aya's Synthetic Dataset
 */

import '../../js/components/analyst/sidebar.js';
import '../../js/components/analyst/top-navbar.js';

document.addEventListener('DOMContentLoaded', async () => {
  // ── 1. Query Params & Elements ────────────────────────────────────
  const params = new URLSearchParams(window.location.search);
  const targetId = params.get('caseId') || params.get('case');

  let allCases = [];
  let currentCase = null;

  // ── 2. Formatters ─────────────────────────────────────────────────
  const formatAmount = (amt, curr) => {
    return new Intl.NumberFormat('fr-FR', {
      style: 'currency',
      currency: curr || 'EUR',
      maximumFractionDigits: 2
    }).format(amt || 0);
  };

  const formatDate = (isoStr) => {
    if (!isoStr) return '21 Nov 2026 • 14:32 UTC';
    const d = new Date(isoStr);
    return d.toLocaleDateString('fr-FR', { day: '2-digit', month: 'short', year: 'numeric' }) +
      ' • ' + d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', timeZone: 'UTC' }) + ' UTC';
  };

  // ── 3. Load Dataset ───────────────────────────────────────────────
  try {
    const res = await fetch('data/synthetic_cases.json');
    if (res.ok) {
      allCases = await res.json();
    }
  } catch (e) {
    console.error('Failed to load synthetic_cases.json:', e);
  }

  // Find target case or fallback
  if (allCases.length > 0) {
    if (targetId) {
      currentCase = allCases.find(c => 
        c.id === targetId || 
        c.case_number === targetId || 
        (c.case_number && c.case_number.toLowerCase() === targetId.toLowerCase()) ||
        c.id.toLowerCase().startsWith(targetId.toLowerCase())
      );
    }
    // Fallback: pick the first critical case
    if (!currentCase) {
      currentCase = allCases.find(c => c.risk && c.risk.risk_level === 'CRITICAL') || allCases[0];
    }
  }

  if (!currentCase) {
    console.warn('No case found to investigate.');
    return;
  }

  // ── 4. Populate Header & Case Bar ─────────────────────────────────
  const caseCode = currentCase.case_number || `VG-${currentCase.id.substring(0, 4).toUpperCase()}`;
  document.title = `Vigilia — Enquête Dossier (${caseCode})`;

  const elCaseCode = document.querySelector('.ci-meta-code');
  if (elCaseCode) elCaseCode.textContent = caseCode;

  const elTx = document.querySelector('.ci-meta-tx');
  if (elTx) {
    elTx.textContent = `TXN-${currentCase.id.substring(0, 8)}`;
    elTx.title = currentCase.id;
  }

  const elDate = document.querySelector('.ci-meta-date');
  if (elDate) elDate.textContent = formatDate(currentCase.created_at);

  const isPurchase = (currentCase.transaction_type || '').toUpperCase() === 'PURCHASE';
  const elDomainBadge = document.querySelector('.ci-domain-badge');
  if (elDomainBadge) {
    elDomainBadge.innerHTML = isPurchase
      ? `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><circle cx="9" cy="21" r="1"></circle><circle cx="20" cy="21" r="1"></circle><path d="M1 1h4l2.68 13.39a2 2 0 0 0 2 1.61h9.72a2 2 0 0 0 2-1.61L23 6H6"></path></svg> <span>Purchase</span>`
      : `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="m17 2 4 4-4 4"></path><path d="M3 11v-1a4 4 0 0 1 4-4h14"></path><path d="m7 22-4-4 4-4"></path><path d="M21 13v1a4 4 0 0 1-4 4H3"></path></svg> <span>Transfer</span>`;
  }

  const elAmount = document.querySelector('.ci-meta-amount');
  if (elAmount) elAmount.textContent = formatAmount(currentCase.amount, currentCase.currency);

  const elStatus = document.querySelector('.ci-status-badge');
  if (elStatus) {
    const isCritical = currentCase.risk?.risk_level === 'CRITICAL';
    elStatus.innerHTML = `<span class="ci-status-dot" style="background: ${isCritical ? '#ef4444' : '#f59e0b'};"></span> <span>${currentCase.risk?.decision || 'En Revue'}</span>`;
  }

  // ── 5. Populate ML Dial Gauge & Conformal Prediction ──────────────
  const prob = currentCase.risk?.fraud_probability || 0.8412;
  const uncertainty = currentCase.risk?.uncertainty || 0.12;
  const isAmbiguous = currentCase.risk?.is_ambiguous;
  const tauThreshold = isPurchase ? 0.1200 : 0.3300;

  // Semicircle gauge
  const dialNum = document.querySelector('.ci-dial-num');
  if (dialNum) dialNum.textContent = prob.toFixed(4);

  const dialSub = document.querySelector('.ci-dial-sub');
  if (dialSub) {
    dialSub.textContent = prob >= 0.85 ? 'Risque Critique' : (prob >= 0.60 ? 'Risque Élevé' : 'Risque Modéré');
    dialSub.style.color = prob >= 0.85 ? '#dc2626' : (prob >= 0.60 ? '#ea580c' : '#16a34a');
  }

  // Arc calculation: circumference of 180° arc with r=60 is pi * 60 = 188.495
  const arcPath = document.querySelector('.ci-dial-svg path[stroke-dasharray]');
  if (arcPath) {
    const totalLen = 188.5;
    const offset = totalLen * (1 - Math.min(1, Math.max(0, prob)));
    arcPath.setAttribute('stroke-dashoffset', offset.toFixed(2));
  }

  // Threshold box
  const threshLabel = document.querySelector('.ci-thresh-label');
  if (threshLabel) {
    threshLabel.innerHTML = `τ = ${tauThreshold.toFixed(4)}<br />(seuil ${isPurchase ? 'Purchase' : 'Transfer'})`;
  }
  const threshAlertDesc = document.querySelector('.ci-thresh-alert-desc');
  if (threshAlertDesc) {
    threshAlertDesc.textContent = `Score (${prob.toFixed(4)}) supérieur au seuil officiel de tolérance (τ = ${tauThreshold.toFixed(4)}).`;
  }

  // Conformal prediction set
  const confSetVal = document.querySelector('.ci-conf-set-val');
  if (confSetVal) {
    confSetVal.textContent = isAmbiguous ? '["legitimate", "fraud"]' : '["fraud"]';
  }

  const confAlert = document.querySelector('.ci-conformal-alert');
  if (confAlert) {
    if (!isAmbiguous) {
      confAlert.style.background = '#fef2f2';
      confAlert.style.borderColor = '#fecaca';
      confAlert.innerHTML = `
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#dc2626" stroke-width="2"><circle cx="12" cy="12" r="10"></circle><line x1="12" y1="8" x2="12" y2="12"></line><line x1="12" y1="16" x2="12.01" y2="16"></line></svg>
        <div>
          <div class="ci-conf-bold" style="color: #991b1b;">Forte certitude statistique ML (95% confiance) :</div>
          <div class="ci-conf-desc" style="color: #b91c1c;">Le modèle classe la transaction avec certitude dans la catégorie <strong>Fraude</strong> (Incertitude: ${(uncertainty * 100).toFixed(1)}%).</div>
        </div>
      `;
    }
  }

  // ── 6. Dynamic SHAP Feature Attribution ───────────────────────────
  const shapChart = document.querySelector('.ci-shap-chart');
  if (shapChart) {
    const reason = currentCase.risk?.reason || 'STANDARD_TRANSACTION';
    let features = [];

    if (reason === 'HIGH_GEO_VELOCITY_ANOMALY') {
      features = [
        { name: 'geo_distance_km', val: '+0.54', pct: 54, pos: true },
        { name: 'velocity_1h_count', val: '+0.38', pct: 38, pos: true },
        { name: 'amount_eur', val: '+0.27', pct: 27, pos: true },
        { name: 'hour_of_day', val: '+0.19', pct: 19, pos: true },
        { name: 'ip_distance_anomaly', val: '+0.16', pct: 16, pos: true },
        { name: 'mcc_risk_factor', val: '+0.12', pct: 12, pos: true },
        { name: 'historical_customer_freq', val: '-0.14', pct: 14, pos: false },
        { name: 'device_trust_score', val: '-0.08', pct: 8, pos: false }
      ];
    } else if (reason === 'VELOCITY_HARD_CAP_EXCEEDED') {
      features = [
        { name: 'velocity_1h_count', val: '+0.68', pct: 68, pos: true },
        { name: 'tx_burst_rate', val: '+0.45', pct: 45, pos: true },
        { name: 'amount_eur', val: '+0.32', pct: 32, pos: true },
        { name: 'daily_cumulative_amt', val: '+0.28', pct: 28, pos: true },
        { name: 'short_interval_sec', val: '+0.22', pct: 22, pos: true },
        { name: 'recipient_novelty', val: '+0.15', pct: 15, pos: true },
        { name: 'trusted_beneficiary', val: '-0.06', pct: 6, pos: false },
        { name: 'account_age_days', val: '-0.11', pct: 11, pos: false }
      ];
    } else if (reason === 'BLACKLISTED_COUNTRY_OR_IP') {
      features = [
        { name: 'ip_reputation_score', val: '+0.74', pct: 74, pos: true },
        { name: 'country_risk_tier', val: '+0.52', pct: 52, pos: true },
        { name: 'vpn_or_proxy_flag', val: '+0.38', pct: 38, pos: true },
        { name: 'amount_eur', val: '+0.19', pct: 19, pos: true },
        { name: 'ip_home_mismatch', val: '+0.24', pct: 24, pos: true },
        { name: 'hour_of_day', val: '+0.10', pct: 10, pos: true },
        { name: 'card_age_months', val: '-0.07', pct: 7, pos: false },
        { name: 'customer_kyc_level', val: '-0.12', pct: 12, pos: false }
      ];
    } else if (reason === 'AMOUNT_DEVIATION_ALERT') {
      features = [
        { name: 'amount_eur', val: '+0.62', pct: 62, pos: true },
        { name: 'amount_zscore_personal', val: '+0.51', pct: 51, pos: true },
        { name: 'amount_vs_p95_category', val: '+0.39', pct: 39, pos: true },
        { name: 'hour_of_day', val: '+0.18', pct: 18, pos: true },
        { name: 'merchant_category', val: '+0.14', pct: 14, pos: true },
        { name: 'balance_drain_ratio', val: '+0.22', pct: 22, pos: true },
        { name: 'historical_auth_success', val: '-0.15', pct: 15, pos: false },
        { name: 'home_location_match', val: '-0.09', pct: 9, pos: false }
      ];
    } else {
      features = [
        { name: 'amount_eur', val: '+0.38', pct: 38, pos: true },
        { name: 'hour_of_day', val: '+0.25', pct: 25, pos: true },
        { name: 'distance_from_home', val: '+0.22', pct: 22, pos: true },
        { name: 'is_new_device', val: '+0.18', pct: 18, pos: true },
        { name: 'mcc_risk_factor', val: '+0.12', pct: 12, pos: true },
        { name: 'velocity_1h', val: '+0.09', pct: 9, pos: true },
        { name: 'card_age_months', val: '-0.15', pct: 15, pos: false },
        { name: 'regular_merchant', val: '-0.28', pct: 28, pos: false }
      ];
    }

    shapChart.innerHTML = features.map(f => `
      <div class="ci-shap-row">
        <span class="ci-shap-feat" style="font-family: monospace; font-size: 0.76rem;">${f.name}</span>
        <div class="ci-shap-track">
          <div class="ci-shap-axis-center"></div>
          <div class="ci-shap-bar ${f.pos ? 'ci-shap-bar-pos' : 'ci-shap-bar-neg'}" style="width: ${f.pct}%; ${!f.pos ? 'left: calc(50% - ' + f.pct + '%);' : ''}"></div>
        </div>
        <span class="ci-shap-val ${f.pos ? 'ci-val-pos' : 'ci-val-neg'}">${f.val}</span>
      </div>
    `).join('');
  }

  // ── 7. Interactive Tab Switching & Dynamic Views ──────────────────
  const tabButtons = document.querySelectorAll('.ci-tab-nav');
  const mainStream = document.querySelector('.ci-stream-left');

  // Cache initial ML view HTML so we can toggle back
  const mlGridRows = Array.from(document.querySelectorAll('.ci-ml-grid, .ci-bottom-bar'));

  tabButtons.forEach((tabBtn, index) => {
    tabBtn.addEventListener('click', () => {
      tabButtons.forEach(b => b.classList.remove('active'));
      tabBtn.classList.add('active');

      // Clear any dynamic tab container
      const existingPanel = document.getElementById('ciDynamicTabContent');
      if (existingPanel) existingPanel.remove();

      if (index === 0) {
        // Tab 0: Détails Transaction
        mlGridRows.forEach(el => el.style.display = 'none');
        renderTransactionDetailsPanel();
      } else if (index === 1) {
        // Tab 1: Contexte Client
        mlGridRows.forEach(el => el.style.display = 'none');
        renderCustomerContextPanel();
      } else if (index === 2) {
        // Tab 2: Explication IA (Active ML View)
        mlGridRows.forEach(el => el.style.display = '');
      } else if (index === 3) {
        // Tab 3: Historique
        mlGridRows.forEach(el => el.style.display = 'none');
        renderHistoryPanel();
      }
    });
  });

  function renderTransactionDetailsPanel() {
    const div = document.createElement('div');
    div.id = 'ciDynamicTabContent';
    div.className = 'ci-card';
    div.style.marginTop = '1rem';
    div.style.padding = '1.5rem';

    div.innerHTML = `
      <div class="ci-card-title-row" style="margin-bottom: 1.25rem;">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="18" y1="20" x2="18" y2="10"></line><line x1="12" y1="20" x2="12" y2="4"></line><line x1="6" y1="20" x2="6" y2="14"></line></svg>
        <h3 class="ci-card-title" style="font-size: 1.05rem;">Détails Complets de la Transaction (${currentCase.id})</h3>
      </div>
      <table style="width: 100%; border-collapse: collapse; font-size: 0.88rem;">
        <tbody>
          <tr style="border-bottom: 1px solid #e2e8f0; height: 38px;">
            <td style="color: #64748b; width: 35%;">Type d'Opération</td>
            <td style="font-weight: 600; color: #0f172a;">${currentCase.transaction_type}</td>
          </tr>
          <tr style="border-bottom: 1px solid #e2e8f0; height: 38px;">
            <td style="color: #64748b;">Montant Brut</td>
            <td style="font-weight: 700; color: #0f172a; font-size: 0.95rem;">${formatAmount(currentCase.amount, currentCase.currency)}</td>
          </tr>
          <tr style="border-bottom: 1px solid #e2e8f0; height: 38px;">
            <td style="color: #64748b;">Contrepartie / Bénéficiaire</td>
            <td style="font-weight: 600; color: #2563eb;">${currentCase.counterparty?.name || 'N/A'}</td>
          </tr>
          <tr style="border-bottom: 1px solid #e2e8f0; height: 38px;">
            <td style="color: #64748b;">Catégorie d'Activité</td>
            <td style="font-weight: 500; color: #334155;">${currentCase.counterparty?.category || 'Commerce Général'}</td>
          </tr>
          <tr style="border-bottom: 1px solid #e2e8f0; height: 38px;">
            <td style="color: #64748b;">Instrument de Paiement</td>
            <td style="font-weight: 500; font-family: monospace;">${currentCase.counterparty?.card || currentCase.counterparty?.memo || 'Virement Interbancaire'}</td>
          </tr>
          <tr style="border-bottom: 1px solid #e2e8f0; height: 38px;">
            <td style="color: #64748b;">Adresse IP Émettrice</td>
            <td style="font-family: monospace; color: #0f172a;">${currentCase.ip_address || '196.200.145.22'}</td>
          </tr>
          <tr style="border-bottom: 1px solid #e2e8f0; height: 38px;">
            <td style="color: #64748b;">Horodatage Horloge Système</td>
            <td style="color: #0f172a;">${currentCase.created_at}</td>
          </tr>
          <tr style="height: 38px;">
            <td style="color: #64748b;">Statut d'Exécution</td>
            <td><span style="background: #fee2e2; color: #b91c1c; font-weight: 700; font-size: 0.75rem; padding: 3px 8px; border-radius: 6px;">${currentCase.status}</span></td>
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
    div.style.marginTop = '1rem';
    div.style.padding = '1.5rem';

    const cust = currentCase.customer || {};
    div.innerHTML = `
      <div class="ci-card-title-row" style="margin-bottom: 1.25rem;">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"></path><circle cx="12" cy="7" r="4"></circle></svg>
        <h3 class="ci-card-title" style="font-size: 1.05rem;">Profil Client &amp; Contexte KYC (${cust.name || 'Client'})</h3>
      </div>
      <table style="width: 100%; border-collapse: collapse; font-size: 0.88rem;">
        <tbody>
          <tr style="border-bottom: 1px solid #e2e8f0; height: 38px;">
            <td style="color: #64748b; width: 35%;">Titulaire du Compte</td>
            <td style="font-weight: 700; color: #0f172a;">${cust.name || 'N/A'}</td>
          </tr>
          <tr style="border-bottom: 1px solid #e2e8f0; height: 38px;">
            <td style="color: #64748b;">Numéro de Compte Vigilia</td>
            <td style="font-weight: 600; font-family: monospace; color: #2563eb;">${cust.account_number || 'VGL-0000'}</td>
          </tr>
          <tr style="border-bottom: 1px solid #e2e8f0; height: 38px;">
            <td style="color: #64748b;">Ville de Résidence &amp; Pays</td>
            <td style="font-weight: 500; color: #334155;">${cust.city || 'Casablanca'}, ${cust.country || 'MA'}</td>
          </tr>
          <tr style="border-bottom: 1px solid #e2e8f0; height: 38px;">
            <td style="color: #64748b;">Coordonnées Domicile (GPS)</td>
            <td style="font-family: monospace; color: #475569;">${cust.lat || '33.5731'}, ${cust.lon || '-7.5898'}</td>
          </tr>
          <tr style="border-bottom: 1px solid #e2e8f0; height: 38px;">
            <td style="color: #64748b;">Date de Naissance</td>
            <td style="color: #334155;">${cust.birth_date || '1988-04-12'}</td>
          </tr>
          <tr style="height: 38px;">
            <td style="color: #64748b;">Statut Compte &amp; Risque Global</td>
            <td><span style="background: #dcfce7; color: #15803d; font-weight: 600; font-size: 0.75rem; padding: 3px 8px; border-radius: 6px;">KYC Validé • Tier 1</span></td>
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
    div.style.marginTop = '1rem';
    div.style.padding = '1.5rem';

    // Filter customer other transactions
    const custId = currentCase.customer?.id;
    const pastTx = allCases.filter(c => c.customer?.id === custId && c.id !== currentCase.id).slice(0, 5);

    div.innerHTML = `
      <div class="ci-card-title-row" style="margin-bottom: 1.25rem;">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"></circle><polyline points="12 6 12 12 16 14"></polyline></svg>
        <h3 class="ci-card-title" style="font-size: 1.05rem;">Historique Récent du Client (${currentCase.customer?.name})</h3>
      </div>
      <table style="width: 100%; border-collapse: collapse; font-size: 0.84rem;">
        <thead>
          <tr style="text-align: left; border-bottom: 2px solid #e2e8f0; color: #64748b; height: 32px;">
            <th>ID Dossier</th>
            <th>Type</th>
            <th>Montant</th>
            <th>Score ML</th>
            <th>Décision</th>
          </tr>
        </thead>
        <tbody>
          ${pastTx.map(pt => `
            <tr style="border-bottom: 1px solid #f1f5f9; height: 38px;">
              <td style="font-family: monospace; font-weight: 600;"><a href="case-investigation.html?caseId=${pt.id}" style="color: #2563eb;">${pt.case_number}</a></td>
              <td>${pt.transaction_type}</td>
              <td style="font-weight: 600;">${formatAmount(pt.amount, pt.currency)}</td>
              <td>${pt.risk.fraud_probability.toFixed(3)}</td>
              <td><span style="font-size: 0.72rem; padding: 2px 6px; border-radius: 4px; ${pt.risk.decision === 'APPROVED' ? 'background: #dcfce7; color: #15803d;' : 'background: #fee2e2; color: #dc2626;'}">${pt.risk.decision}</span></td>
            </tr>
          `).join('')}
        </tbody>
      </table>
    `;
    mainStream.insertBefore(div, document.querySelector('.ci-bottom-bar'));
  }

  // ── 8. Live SLA Countdown ─────────────────────────────────────────
  let slaSecs = 14 * 60 + 22;
  const slaEl = document.getElementById('ciSlaClock');
  setInterval(() => {
    if (slaSecs > 0) {
      slaSecs--;
      const m = Math.floor(slaSecs / 60);
      const s = slaSecs % 60;
      if (slaEl) slaEl.textContent = `${m}m ${String(s).padStart(2, '0')}s`;
    }
  }, 1000);

  // ── 9. Decision Card Selection & Submission ───────────────────────
  const optionCards = document.querySelectorAll('.ci-option-card');
  optionCards.forEach(card => {
    card.addEventListener('click', () => {
      optionCards.forEach(c => c.classList.remove('selected'));
      card.classList.add('selected');
    });
  });

  const textarea = document.getElementById('txtJustification');
  const counter = document.getElementById('charCount');
  if (textarea && counter) {
    textarea.addEventListener('input', () => {
      const len = textarea.value.length;
      counter.textContent = len;
      counter.style.color = len < 20 ? '#dc2626' : '#94a3b8';
    });
  }

  const btnSubmit = document.getElementById('btnSubmitDecision');
  const selectCode = document.getElementById('selectCodeMotif');
  if (btnSubmit && selectCode && textarea) {
    btnSubmit.addEventListener('click', () => {
      const selectedOption = document.querySelector('.ci-option-card.selected');
      const decision = selectedOption ? selectedOption.getAttribute('data-decision') : 'none';
      const code = selectCode.value;
      const text = textarea.value.trim();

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

      btnSubmit.disabled = true;
      btnSubmit.innerHTML = 'Enregistrement en cours...';

      // 1. Dual Mode: Dispatch to Spring Boot Backend API if online
      const API_BASE = window.VIGILIA_API_URL || 'http://localhost:8080';
      const backendDecision = decision === 'approve' ? 'APPROVED' : (decision === 'reject' ? 'REJECTED' : 'PENDING_REVIEW');
      
      if (backendDecision === 'APPROVED' || backendDecision === 'REJECTED') {
        fetch(`${API_BASE}/api/v1/risk/reviews/${currentCase.id}/decision`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            analystId: '00000000-0000-0000-0000-000000000001',
            decision: backendDecision,
            reason: `[${code}] ${text}`.substring(0, 500)
          })
        }).then(res => {
          if (res.ok) console.log(`[VIGILIA API] Decision synced to Backend (risk.review_decisions) for case ${currentCase.id}`);
        }).catch(err => {
          console.debug('[VIGILIA API] Backend not reachable, saved to local audit log.');
        });
      }

      // 2. Save to audit history in localStorage
      try {
        const decisions = JSON.parse(localStorage.getItem('vigilia_analyst_decisions') || '[]');
        const record = {
          case_id: caseCode,
          transaction_id: currentCase.id,
          analyst: 'Aïcha El Khadiri',
          domain: currentCase.transaction_type,
          amount: `${currentCase.amount} ${currentCase.currency}`,
          score: prob.toFixed(4),
          tau: tauThreshold.toFixed(4),
          decision: decision === 'approve' ? 'Approved' : (decision === 'reject' ? 'Rejected' : 'Escalated'),
          reason_code: code,
          justification: text,
          timestamp: new Date().toISOString()
        };
        decisions.unshift(record);
        localStorage.setItem('vigilia_analyst_decisions', JSON.stringify(decisions));
      } catch (err) {
        console.error('Error saving decision:', err);
      }

      setTimeout(() => {
        alert(`Décision [${decision.toUpperCase()}] enregistrée avec succès pour le dossier ${caseCode} !`);
        window.location.href = 'review-queue.html';
      }, 700);
    });
  }
});
