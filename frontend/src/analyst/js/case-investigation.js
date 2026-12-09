/**
 * Vigilia Platform — Case Investigation Controller
 * Connected to real backend microservices via apiClient
 */

import { apiClient } from '../../js/api-client.js';
import { VigiliaAuth } from '../../js/auth.js';
import '../../js/components/analyst/sidebar.js';
import '../../js/components/analyst/top-navbar.js';

document.addEventListener('DOMContentLoaded', async () => {
  if (!VigiliaAuth.requireAuth(['ANALYST', 'ADMIN'])) {
    return;
  }

  // Investigation sections behave like an accessible tabbed workspace.
  const sectionTabs = Array.from(document.querySelectorAll('.ci-section-tab'));
  const selectSection = (tab) => {
    sectionTabs.forEach((item) => {
      const selected = item === tab;
      item.classList.toggle('active', selected);
      item.setAttribute('aria-selected', String(selected));
      item.tabIndex = selected ? 0 : -1;
      const panel = document.getElementById(item.dataset.section);
      if (panel) panel.hidden = !selected;
    });
  };

  sectionTabs.forEach((tab, index) => {
    tab.addEventListener('click', () => selectSection(tab));
    tab.addEventListener('keydown', (event) => {
      let nextIndex = index;
      if (event.key === 'ArrowRight' || event.key === 'ArrowDown') nextIndex = (index + 1) % sectionTabs.length;
      else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') nextIndex = (index - 1 + sectionTabs.length) % sectionTabs.length;
      else if (event.key === 'Home') nextIndex = 0;
      else if (event.key === 'End') nextIndex = sectionTabs.length - 1;
      else return;

      event.preventDefault();
      sectionTabs[nextIndex].focus();
      selectSection(sectionTabs[nextIndex]);
    });
  });

  const currentUser = VigiliaAuth.getUser() || {};
  const params = new URLSearchParams(window.location.search);
  const requestedCaseId = params.get('caseId') || params.get('case');
  const requestedTxId = params.get('transactionId') || params.get('txId');

  // ── Helpers ──
  const escapeHtml = (str) => {
    if (str == null) return '';
    return String(str)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  };

  const formatAmount = (amt, curr) => {
    if (amt == null || Number.isNaN(Number(amt))) return '—';
    const num = Number(amt);
    if (!curr) {
      return new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(num);
    }
    return new Intl.NumberFormat('en-US', { style: 'currency', currency: String(curr).toUpperCase(), maximumFractionDigits: 2 }).format(num);
  };

  const formatDate = (isoStr) => {
    if (!isoStr) return '—';
    const d = new Date(isoStr);
    if (Number.isNaN(d.getTime())) return '—';
    return `${d.toLocaleDateString('en-US', { day: '2-digit', month: 'short', year: 'numeric' })} • ${d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'UTC' })} UTC`;
  };

  const getHistoryTransactionId = (tx) => tx?._historyTransactionId || tx?.id || tx?.transactionId || tx?.transaction_id ||
    tx?.transactionID || tx?.transactionUuid || tx?.transactionUUID || tx?.transferId || tx?.transfer_id ||
    tx?.txId || tx?.txnId || tx?.uuid || tx?.transaction?.id || tx?.transaction?.transactionId ||
    tx?.transfer?.transactionId || tx?.transfer?.transaction_id || tx?.transfer?.id || tx?.riskEvaluation?.transactionId || '';

  const formatRelativeAgo = (isoStr) => {
    if (!isoStr) return '—';
    const ts = new Date(isoStr).getTime();
    if (Number.isNaN(ts)) return '—';
    const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
    if (diffSec < 60) return 'Just now';
    const mins = Math.floor(diffSec / 60);
    if (mins < 60) return `${mins} min ago`;
    const hrs = Math.floor(mins / 60);
    if (hrs < 24) return `${hrs} hr ago`;
    const days = Math.floor(hrs / 24);
    return `${days} days ago`;
  };

  const parseJsonSafe = (raw) => {
    if (!raw) return {};
    if (typeof raw === 'object') return raw;
    try { return JSON.parse(raw); } catch { return {}; }
  };

  const toEnglishLabel = (value) => {
    const label = String(value || '').trim();
    const translations = {
      APPROVED: 'Approved', APPROUVE: 'Approved', 'APPROUVÉ': 'Approved',
      REJECTED: 'Rejected', REJETE: 'Rejected', 'REJETÉ': 'Rejected',
      RESOLVED: 'Resolved', RESOLU: 'Resolved', 'RÉSOLU': 'Resolved',
      OPEN: 'Open', OUVERT: 'Open', PENDING: 'Pending', IN_REVIEW: 'In review', EN_REVISION: 'In review',
      CRITICAL: 'Critical', CRITIQUE: 'Critical', CRITIQUEE: 'Critical', HAUTE: 'High', ELEVEE: 'High', 'ÉLEVÉE': 'High',
      MEDIUM: 'Medium', MOYEN: 'Medium', MOYENNE: 'Medium', LOW: 'Low', FAIBLE: 'Low', BASSE: 'Low',
    };
    return translations[label.toUpperCase()] || label.replace(/_/g, ' ');
  };

  // ── Load Review Case ──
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
      if (!reviewCase) throw new Error(`No case was found for transaction ${requestedTxId}.`);
    } else {
      const res = await apiClient.get('/api/v1/risk/reviews/pending?page=0&size=1&sort=openedAt,desc');
      const body = res?.data || res;
      const list = Array.isArray(body?.content) ? body.content : [];
      reviewCase = list[0] || null;
      if (!reviewCase) throw new Error('There are no pending cases in the review queue.');
    }
  } catch (err) {
    console.error('Unable to load investigation case:', err);
    document.querySelector('.main-stage').innerHTML = `
      <div style="max-width: 620px; margin: 60px auto; text-align: center; padding: 32px;">
        <h2 style="margin: 0 0 8px; color: #0f172a; font-size: 1.25rem;">Unable to load the case</h2>
        <p style="margin: 0 0 24px; color: #64748b; font-size: 0.9rem;">The investigation could not be loaded. Return to the review queue and try again.</p>
        <a href="review-queue.html" style="display: inline-flex; align-items: center; gap: 0.5rem; padding: 10px 20px; background: #091522; color: #fff; border-radius: 10px; text-decoration: none; font-weight: 700; font-size: 0.85rem;">
          ← Back to review queue
        </a>
      </div>`;
    return;
  }

  if (!reviewCase || !reviewCase.id) {
    document.querySelector('.main-stage').innerHTML = '<div style="text-align:center; padding: 40px; color: #64748b;">Case not found.</div>';
    return;
  }

  // ── Normalize Data ──
  const evalObj = reviewCase.riskEvaluation || {};
  const features = parseJsonSafe(evalObj.features);
  const transactionId = reviewCase.transactionId || evalObj.transactionId;
  let customerId = evalObj.customerId || null;

  let txData = null, customerData = null, recipientData = null, customerTxHistory = [];
  let historyLoadState = customerId ? 'loading' : 'unavailable';

  if (transactionId) {
    try {
      const txRes = await apiClient.get(`/api/v1/transactions/${encodeURIComponent(transactionId)}`);
      txData = txRes?.data || txRes;
      if (!customerId && txData?.customerId) customerId = txData.customerId;
    } catch (e) { console.warn('Transaction fetch:', e.message); }
  }

  const txType = String(txData?.type || evalObj.transactionType || '').toUpperCase();
  let policyData = null;
  const secondary = [];
  if (txType) {
    secondary.push(apiClient.get(`/api/v1/risk/policies/active?type=${encodeURIComponent(txType)}`).then(r => {
      const body = r?.data || r;
      policyData = Array.isArray(body) ? body.find(p => String(p.transactionType || p.type).toUpperCase() === txType) : body;
    }));
  }
  if (customerId) {
    secondary.push(
      apiClient.get(`/api/v1/customers/${encodeURIComponent(customerId)}`).then(r => { customerData = r?.data || r; }),
      apiClient.get(`/api/v1/transactions?customerId=${encodeURIComponent(customerId)}&size=10`).then(r => {
        const b = r?.data || r;
        customerTxHistory = (Array.isArray(b?.content) ? b.content : (Array.isArray(b) ? b : []));
        historyLoadState = 'loaded';
        return Promise.allSettled(customerTxHistory.map(async tx => {
          const txId = getHistoryTransactionId(tx);
          if (txId) tx._historyTransactionId = String(txId);
          if (tx.riskScore != null || !txId) return;
          try {
            const riskRes = await apiClient.get(`/api/v1/risk/${encodeURIComponent(txId)}`);
            const riskData = riskRes?.data?.data || riskRes?.data || riskRes;
            const score = riskData?.fraudProbability ?? riskData?.fraud_probability ?? riskData?.riskScore;
            if (score != null && Number.isFinite(Number(score))) tx.riskScore = Number(score);
          } catch (_) {
            // Risk details may be unavailable for older transactions.
          }
        }));
      }).catch(error => { historyLoadState = 'error'; throw error; })
    );
  }
  if (txData?.recipientCustomerId) {
    secondary.push(apiClient.get(`/api/v1/customers/${encodeURIComponent(txData.recipientCustomerId)}`).then(r => { recipientData = r?.data || r; }));
  }
  await Promise.allSettled(secondary);

  const historyTypes = [...new Set(customerTxHistory.map(tx => String(tx.type || '').toUpperCase()).filter(type => type && type !== txType))];
  const historyPolicies = new Map();
  await Promise.allSettled(historyTypes.map(async type => {
    const response = await apiClient.get(`/api/v1/risk/policies/active?type=${encodeURIComponent(type)}`);
    const body = response?.data || response;
    const policy = Array.isArray(body) ? body.find(item => String(item.transactionType || item.type).toUpperCase() === type) : body;
    if (policy) historyPolicies.set(type, policy);
  }));

  const caseCode = `VG-${String(reviewCase.id).slice(0, 4).toUpperCase()}`;
  const txShort = transactionId ? `TXN-${String(transactionId).slice(0, 8).toUpperCase()}` : 'Unavailable';
  const isPurchase = txType === 'PURCHASE';
  const isTransfer = txType === 'TRANSFER';
  const amount = txData?.amount != null ? Number(txData.amount) : (features.amt != null ? Number(features.amt) : null);
  const currency = txData?.currency || features.currency || null;
  const openedAt = txData?.timestamp || reviewCase.openedAt || evalObj.createdAt;
  const prob = evalObj.fraudProbability != null && Number.isFinite(Number(evalObj.fraudProbability)) ? Number(evalObj.fraudProbability) : null;
  const uncertainty = evalObj.uncertainty != null && Number.isFinite(Number(evalObj.uncertainty)) ? Number(evalObj.uncertainty) : null;
  const reason = String(evalObj.decisionReason || '');
  const tauThreshold = policyData?.rejectThreshold != null ? Number(policyData.rejectThreshold) : null;
  const counterpartyName = txData?.merchantName || recipientData?.fullName || txData?.memo || '—';
  const featureIndex = Object.fromEntries(Object.entries(features || {}).map(([key, value]) => [key.toLowerCase().replace(/[^a-z0-9]/g, ''), value]));
  const featureValue = (...keys) => {
    for (const key of keys) {
      const normalized = key.toLowerCase().replace(/[^a-z0-9]/g, '');
      if (Object.prototype.hasOwnProperty.call(featureIndex, normalized)) return featureIndex[normalized];
      if (txData && Object.prototype.hasOwnProperty.call(txData, key)) return txData[key];
    }
    return null;
  };
  const displayIndicator = value => {
    if (value == null || value === '') return '—';
    if (typeof value === 'boolean') return value ? 'Yes' : 'No';
    if (typeof value === 'number') return value.toLocaleString('en-US', { maximumFractionDigits: 2 });
    const normalized = String(value).trim().toLowerCase();
    if (['true', 'yes', '1'].includes(normalized)) return 'Yes';
    if (['false', 'no', '0'].includes(normalized)) return 'No';
    return toEnglishLabel(value);
  };

  // ── Populate Header ──
  document.title = `Vigilia — Investigation (${caseCode})`;

  const set = (id, val) => { const el = document.getElementById(id); if (el) el.textContent = val; };
  set('ciCaseCode', caseCode);
  set('ciTxCode', txShort);
  set('ciMetaDate', formatDate(openedAt));
  set('ciMetaAmount', formatAmount(amount, currency));

  const elDomain = document.getElementById('ciDomainBadge');
  if (elDomain) {
    elDomain.style.background = isPurchase ? '#f3dfd2' : isTransfer ? '#e4edf6' : '';
    elDomain.style.color = isPurchase ? '#783c22' : isTransfer ? '#244968' : '';
    elDomain.innerHTML = isPurchase
      ? '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><circle cx="9" cy="21" r="1"></circle><circle cx="20" cy="21" r="1"></circle><path d="M1 1h4l2.68 13.39a2 2 0 0 0 2 1.61h9.72a2 2 0 0 0 2-1.61L23 6H6"></path></svg> <span>Purchase</span>'
      : isTransfer
        ? '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="m17 2 4 4-4 4"></path><path d="M3 11v-1a4 4 0 0 1 4-4h14"></path><path d="m7 22-4-4 4-4"></path><path d="M21 13v1a4 4 0 0 1-4 4H3"></path></svg> <span>Transfer</span>'
        : '<span>Unavailable</span>';
  }

  const elStatus = document.getElementById('ciStatusBadge');
  if (elStatus) {
    const isResolved = ['RESOLVED', 'RESOLU', 'RÉSOLU'].includes(String(reviewCase.status || '').toUpperCase());
    const isCritical = ['CRITICAL', 'CRITIQUE'].includes(String(reviewCase.priority || '').toUpperCase());
    const statusText = isResolved ? 'Resolved' : (isCritical ? 'Critical Review' : toEnglishLabel(evalObj.decision || reviewCase.status || 'Unavailable'));
    const dotColor = isResolved ? '#10b981' : (isCritical ? '#dc2626' : '#f59e0b');
    elStatus.innerHTML = `<span class="ci-badge dot" style="background:${dotColor};"></span> <span>${escapeHtml(statusText)}</span>`;
  }

  // ── Tab Switching ──
  const tabs = document.querySelectorAll('.ci-tab');
  const panels = document.querySelectorAll('.ci-tab-panel');
  const workspace = document.getElementById('ciWorkspace');

  const setWorkspaceLayout = () => {
    const detailsActive = document.querySelector('.ci-tab[data-tab="details"].active');
    if (workspace) {
      if (detailsActive) {
        workspace.classList.add('ci-layout-details');
      } else {
        workspace.classList.remove('ci-layout-details');
      }
    }
  };

  tabs.forEach(tab => {
    tab.addEventListener('click', () => {
      tabs.forEach(t => t.classList.remove('active'));
      panels.forEach(p => p.classList.remove('active'));
      tab.classList.add('active');
      document.getElementById(`panel-${tab.dataset.tab}`).classList.add('active');
      setWorkspaceLayout();
    });
  });

  // Initialize layout on load (details tab is active by default)
  setWorkspaceLayout();

  // ── Tab 1: Transaction details ──
  set('ciDetailTxId', transactionId || '—');
  set('ciDetailTxType', txType || 'Unavailable');
  set('ciDetailTxAmount', formatAmount(amount, currency));
  set('ciDetailCounterparty', escapeHtml(counterpartyName));
  set('ciDetailRiskReason', [evalObj.modelName, evalObj.modelVersion, reason].filter(Boolean).map(escapeHtml).join(' · ') || '—');
  set('ciDetailTxDate', formatDate(openedAt));
  const elDetailStatus = document.getElementById('ciDetailStatusTag');
  if (elDetailStatus) {
    const st = String(reviewCase.status || '').toUpperCase();
    const statusLabel = toEnglishLabel(st);
    elDetailStatus.className = 'ci-tag ' + (statusLabel === 'Approved' ? 'approved' : statusLabel === 'Rejected' ? 'rejected' : 'review');
    elDetailStatus.textContent = !st ? 'Unavailable' : statusLabel === 'Open' || statusLabel === 'Pending' ? 'In review' : statusLabel;
  }

  // ── Tab 2: Client context ──
  const c = customerData || {};
  const lat = c.homeLat ?? c.latitude;
  const lon = c.homeLon ?? c.longitude;
  set('ciClientName', escapeHtml(c.fullName || '—'));
  set('ciClientAccount', c.accountNumber || '—');
  const rawCountry = String(c.homeCountry || '').trim();
  const countryCode = rawCountry.toUpperCase();
  const countryFlag = /^[A-Z]{2}$/.test(countryCode)
    ? String.fromCodePoint(...[...countryCode].map(letter => letter.charCodeAt(0) + 127397))
    : '';
  const locationText = [c.homeCity, countryCode].filter(Boolean).join(', ');
  set('ciClientLocation', locationText ? `${escapeHtml(locationText)}${countryFlag ? ` ${countryFlag}` : ''}` : '—');
  set('ciClientCoords', lat != null && lon != null ? `${lat}, ${lon}` : '—');
  set('ciClientDob', escapeHtml(c.dateOfBirth || '—'));

  // ── Tab 3: AI analysis ──
  // Risk Dial
  set('ciDialNum', prob == null ? '—' : prob.toFixed(4));
  const riskAboveThreshold = prob != null && tauThreshold != null && Number.isFinite(tauThreshold) && prob >= tauThreshold;
  const elDialLabel = document.getElementById('ciDialLabel');
  if (elDialLabel) {
    elDialLabel.textContent = prob == null ? 'Score unavailable' : (riskAboveThreshold ? 'Above threshold' : 'Below threshold');
    elDialLabel.classList.toggle('is-above', riskAboveThreshold);
  }
  const arcPath = document.getElementById('ciRiskArc');
  if (arcPath) {
    const totalLen = 270.2;
    const offset = prob == null ? totalLen : totalLen * (1 - Math.min(1, Math.max(0, prob)));
    arcPath.setAttribute('stroke-dashoffset', offset.toFixed(2));
  }

  // Threshold
  const elTau = document.getElementById('ciTauVal');
  if (elTau) elTau.textContent = tauThreshold == null || !Number.isFinite(tauThreshold) ? 'Unavailable' : tauThreshold.toFixed(4);
  const tauBar = document.getElementById('ciTauBar');
  if (tauBar) tauBar.style.width = tauThreshold == null || !Number.isFinite(tauThreshold) ? '0%' : `${Math.min(1, Math.max(0, tauThreshold)) * 100}%`;
  const elThreshMsg = document.getElementById('ciThreshMsg');
  if (elThreshMsg) {
    elThreshMsg.textContent = prob == null
      ? 'Risk score is unavailable for this evaluation.'
      : tauThreshold == null || !Number.isFinite(tauThreshold)
        ? 'No active threshold is available for this transaction type.'
        : riskAboveThreshold
          ? 'Risk score meets or exceeds the defined threshold.'
          : 'Risk score is below the defined threshold.';
  }
  set('ciFooterProbability', prob == null ? 'Fraud probability: unavailable' : `Fraud probability: ${(prob * 100).toFixed(2)}%`);
  set('ciFooterThreshold', tauThreshold == null || !Number.isFinite(tauThreshold) ? 'Threshold unavailable' : riskAboveThreshold ? 'At or above defined threshold' : 'Below the defined threshold');
  set('ciIndicatorDevice', displayIndicator(featureValue('new_device', 'newDevice', 'device_new', 'is_new_device')));
  set('ciIndicatorLocation', displayIndicator(featureValue('unusual_location', 'unusualLocation', 'location_mismatch', 'is_unusual_location')));
  set('ciIndicatorAmount', amount == null ? '—' : formatAmount(amount, currency));
  set('ciIndicatorPattern', displayIndicator(featureValue('anomalous_pattern', 'anomalousPattern', 'pattern_anomaly', 'is_anomalous', 'anomaly')));

  // Prediction and uncertainty use only values returned by the evaluation and active policy APIs.
  const uncertaintyThreshold = policyData?.uncertaintyThreshold != null ? Number(policyData.uncertaintyThreshold) : null;
  const isAmbiguous = uncertainty != null && uncertaintyThreshold != null && uncertainty >= uncertaintyThreshold;
  const elConfTitle = document.getElementById('ciConfTitle');
  const elConfDesc = document.getElementById('ciConfDesc');
  const elConfSetVal = document.getElementById('ciConfSetVal');
  const elConfAlert = document.getElementById('ciConfAlert');
  const predictionLabel = evalObj.predictionLabel ? toEnglishLabel(evalObj.predictionLabel) : 'Unavailable';
  if (elConfTitle) elConfTitle.textContent = isAmbiguous ? 'Elevated model uncertainty' : uncertainty == null ? 'Uncertainty unavailable' : 'Model uncertainty';
  if (elConfDesc) elConfDesc.textContent = uncertainty == null
    ? 'Reported uncertainty is unavailable.'
    : `Reported uncertainty: ${(uncertainty * 100).toFixed(1)}%${isAmbiguous ? ' · Analyst review required' : ''}`;
  set('ciUncertaintyTooltip', uncertainty == null ? 'Unavailable' : `${(uncertainty * 100).toFixed(1)}%`);
  const uncertaintyBar = document.getElementById('ciUncertaintyBar');
  if (uncertaintyBar) uncertaintyBar.style.width = uncertainty == null ? '0%' : `${Math.min(1, Math.max(0, uncertainty)) * 100}%`;
  const uncertaintyMarker = document.getElementById('ciUncertaintyThresholdMarker');
  if (uncertaintyMarker) {
    const validThreshold = uncertaintyThreshold != null && Number.isFinite(uncertaintyThreshold);
    uncertaintyMarker.hidden = !validThreshold;
    if (validThreshold) uncertaintyMarker.style.left = `${Math.min(1, Math.max(0, uncertaintyThreshold)) * 100}%`;
  }
  const uncertaintyTooltip = document.getElementById('ciUncertaintyTooltip');
  if (uncertaintyTooltip && uncertainty != null) uncertaintyTooltip.style.left = `${Math.min(95, Math.max(5, uncertainty * 100))}%`;
  const metricLabel = document.getElementById('ciPredictionMetricLabel');
  if (metricLabel) metricLabel.textContent = `Prediction: ${predictionLabel}`;
  if (elConfSetVal) elConfSetVal.textContent = prob == null ? 'Fraud probability unavailable' : `${(prob * 100).toFixed(1)}% Fraud probability`;
  set('ciPredictionStatus', `Prediction: ${predictionLabel}`);
  const modelNote = document.getElementById('ciModelNote');
  if (modelNote) modelNote.textContent = reason ? `Evaluation issue: ${toEnglishLabel(reason)}` : 'No evaluation issue was returned.';
  if (elConfAlert) elConfAlert.classList.toggle('is-elevated', isAmbiguous);

  // SHAP
  const shapChart = document.getElementById('ciShapChart');
  if (shapChart) {
    const rawShap = Array.isArray(evalObj.shapValues) ? evalObj.shapValues : [];
    const prettifyFeature = (feature) => {
      const key = String(feature || '').toLowerCase();
      if (/location|geo|country|distance|city/.test(key)) return 'Unusual location';
      if (/amount|amt|value|price/.test(key)) return 'High transaction amount';
      if (/device|browser|ip|fingerprint/.test(key)) return 'New device';
      if (/age|history|tenure|account/.test(key)) return 'Short account history';
      return String(feature || 'Risk factor').replace(/[_-]+/g, ' ').replace(/\b\w/g, letter => letter.toUpperCase());
    };
    const riskIcon = (feature) => {
      const key = String(feature || '').toLowerCase();
      if (/location|geo|country|distance|city/.test(key)) return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 1 1 16 0Z"/><circle cx="12" cy="10" r="2.5"/></svg>';
      if (/amount|amt|value|price/.test(key)) return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 10h18M7 15h3"/></svg>';
      if (/device|browser|ip|fingerprint/.test(key)) return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="4" width="18" height="13" rx="2"/><path d="M8 21h8m-4-4v4"/></svg>';
      return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>';
    };
    const featuresList = rawShap
      .filter(s => Number.isFinite(Number(s.shap)))
      .map(s => ({ name: s.feature || 'Risk factor', label: prettifyFeature(s.feature), value: Number(s.shap) }))
      .sort((a, b) => Math.abs(b.value) - Math.abs(a.value))
      .slice(0, 4);
    const totalMagnitude = featuresList.reduce((total, feature) => total + Math.abs(feature.value), 0);
    if (!featuresList.length) {
      shapChart.innerHTML = '<div class="ci-chart-loading">No feature explanations were returned for this evaluation.</div>';
    } else {
      shapChart.innerHTML = featuresList.map((feature, index) => {
        const share = totalMagnitude ? Math.abs(feature.value) / totalMagnitude * 100 : 0;
        return `<div class="ci-risk-driver">
          <span class="ci-risk-driver-icon">${riskIcon(feature.name)}</span>
          <span class="ci-risk-driver-name" title="${escapeHtml(feature.label)}">${escapeHtml(feature.label)}</span>
          <span class="ci-risk-driver-track"><span class="tone-${index % 4}" style="width:${share.toFixed(1)}%"></span></span>
          <strong>${share.toFixed(1)}%</strong>
        </div>`;
      }).join('');
    }
  }

  const explanationVersion = evalObj.explanationModelVersion;
  const modelVersionLabel = document.getElementById('ciModelVersion')?.parentElement?.querySelector('span');
  if (modelVersionLabel && explanationVersion) modelVersionLabel.textContent = 'Explanation model';
  set('ciModelVersion', explanationVersion
    ? `v${String(explanationVersion).replace(/^v/i, '')}`
    : (evalObj.modelVersion ? `v${String(evalObj.modelVersion).replace(/^v/i, '')}` : 'Unavailable'));
  const runTime = evalObj.createdAt ? new Date(evalObj.createdAt) : null;
  set('ciRunTimestamp', runTime && !Number.isNaN(runTime.getTime())
    ? runTime.toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: true })
    : 'Unavailable');
  const fraudProbability = prob == null ? null : Math.min(1, Math.max(0, prob));
  const confidence = uncertainty == null ? null : Math.min(1, Math.max(0, 1 - uncertainty));
  set('ciFraudProbability', fraudProbability == null ? 'Unavailable' : `${(fraudProbability * 100).toFixed(1)}%`);
  set('ciConfidenceValue', confidence == null ? 'Unavailable' : `${(confidence * 100).toFixed(1)}%`);
  const confidenceBar = document.getElementById('ciConfidenceBar');
  if (confidenceBar) confidenceBar.style.width = confidence == null ? '0%' : `${(confidence * 100).toFixed(1)}%`;
  const confidenceMessage = document.querySelector('#ciConfidenceMessage p');
  if (confidenceMessage) {
    confidenceMessage.textContent = confidence == null
      ? 'Model confidence is unavailable for this prediction.'
      : uncertaintyThreshold == null || !Number.isFinite(uncertaintyThreshold)
        ? 'Confidence is derived from reported uncertainty; no active uncertainty threshold is available.'
        : isAmbiguous
          ? 'Reported uncertainty meets or exceeds the active policy threshold.'
          : 'Reported uncertainty is below the active policy threshold.';
  }

  // ── Tab 4: Recent client activity ──
  const historyBody = document.getElementById('ciHistoryBody');
  if (historyBody) {
    const pastTx = customerTxHistory.filter(pt => String(getHistoryTransactionId(pt)) !== String(transactionId)).slice(0, 8);
    if (historyLoadState === 'error') {
      historyBody.innerHTML = '<tr><td colspan="7" class="ci-table-empty">Client activity could not be loaded.</td></tr>';
    } else if (historyLoadState === 'unavailable') {
      historyBody.innerHTML = '<tr><td colspan="7" class="ci-table-empty">Client ID is unavailable.</td></tr>';
    } else if (pastTx.length === 0) {
      historyBody.innerHTML = '<tr><td colspan="7" class="ci-table-empty">No other transactions are recorded for this client.</td></tr>';
    } else {
      historyBody.innerHTML = pastTx.map(pt => {
        const st = String(pt.status || '').toUpperCase();
        const statusLabel = toEnglishLabel(st);
        const stClass = statusLabel === 'Approved' ? 'approved' : statusLabel === 'Rejected' ? 'rejected' : 'review';
        const stText = !st ? 'Unavailable' : statusLabel === 'Open' || statusLabel === 'Pending' || statusLabel === 'Pending Review' ? 'Pending Review' : statusLabel;
        const historyType = String(pt.type || '').toUpperCase();
        const isPurchase = historyType === 'PURCHASE';
        const isTransfer = historyType === 'TRANSFER';
        const historyTxId = getHistoryTransactionId(pt);
        const historyTxLabel = historyTxId ? `TXN-${String(historyTxId).slice(0, 8).toUpperCase()}` : '—';
        const riskScore = pt.riskScore == null ? null : Number(pt.riskScore);
        const rowPolicy = historyPolicies.get(historyType) || (historyType === txType ? policyData : null);
        const approveThreshold = rowPolicy?.approveThreshold != null ? Number(rowPolicy.approveThreshold) : null;
        const rejectThreshold = rowPolicy?.rejectThreshold != null ? Number(rowPolicy.rejectThreshold) : null;
        const riskClass = riskScore == null || !Number.isFinite(riskScore) || !Number.isFinite(approveThreshold) || !Number.isFinite(rejectThreshold)
          ? '' : riskScore >= rejectThreshold ? 'high' : riskScore <= approveThreshold ? 'low' : 'medium';
        const historyIcon = isPurchase
          ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="5" width="18" height="14" rx="2"></rect><path d="M3 10h18m-14 5h3"></path></svg>'
          : isTransfer ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 7h15l-3-3m4 3-3 3M20 17H5l3 3m-4-3 3-3"></path></svg>' : '';
        const dateValue = pt.timestamp || pt.createdAt || pt.date || pt.transactionDate;
        const parsedDate = dateValue ? new Date(dateValue) : null;
        const historyDate = parsedDate && !Number.isNaN(parsedDate.getTime())
          ? `${parsedDate.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })}, ${parsedDate.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'UTC' })}`
          : '—';
        return `
          <tr>
            <td class="ci-history-transaction"><span class="ci-history-type-icon" aria-hidden="true">${historyIcon}</span><span class="ci-history-txid">${escapeHtml(historyTxLabel)}</span></td>
            <td><span class="ci-history-type ${isPurchase ? 'purchase' : isTransfer ? 'transfer' : ''}">${escapeHtml(pt.type || 'Unavailable')}</span></td>
            <td class="ci-history-amount">${escapeHtml(formatAmount(pt.amount, pt.currency))}</td>
            <td class="ci-history-risk ${riskClass}">${riskScore != null && Number.isFinite(riskScore) ? riskScore.toFixed(4) : '—'}</td>
            <td><span class="ci-history-status ${st ? stClass : ''}">${st ? '<i aria-hidden="true"></i>' : ''}${escapeHtml(stText)}</span></td>
            <td class="ci-history-date">${historyDate}</td>
            <td>${historyTxId ? `<button class="ci-history-row-action" type="button" aria-label="View transaction ${escapeHtml(historyTxLabel)}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="m9 18 6-6-6-6"/></svg></button>` : ''}</td>
          </tr>
        `;
      }).join('');
    }
  }

  // ── SLA Clock ──
  const slaEl = document.getElementById('ciSlaClock');
  const priorityEl = document.getElementById('ciPriorityTag');
  const analystEl = document.getElementById('ciAnalystName');
  const openedAgoEl = document.getElementById('ciOpenedAgo');

  if (priorityEl) priorityEl.textContent = reviewCase.priority ? toEnglishLabel(reviewCase.priority) : 'Unavailable';
  if (analystEl) analystEl.textContent = reviewCase.assignedAnalystId || 'Unassigned';
  if (openedAgoEl) openedAgoEl.textContent = formatRelativeAgo(reviewCase.openedAt || openedAt);

  function updateSla() {
    if (!slaEl || !reviewCase.slaDueAt) return;
    const secs = Math.max(0, Math.floor((new Date(reviewCase.slaDueAt).getTime() - Date.now()) / 1000));
    slaEl.textContent = secs >= 3600 ? `${Math.floor(secs/3600)}h ${String(Math.floor((secs%3600)/60)).padStart(2,'0')}m` :
                        secs >= 60 ? `${Math.floor(secs/60)}m ${String(secs%60).padStart(2,'0')}s` : `${secs}s`;
    if (slaEl) {
      slaEl.style.color = secs <= 1800 ? '#bd3e36' : (secs <= 7200 ? '#98651f' : '#27795c');
    }
  }
  updateSla();
  setInterval(updateSla, 1000);

  // ── Copy buttons ──
  const copyToClipboard = (value) => {
    if (value && navigator.clipboard) {
      navigator.clipboard.writeText(value).catch(() => {});
    }
  };
  document.getElementById('ciCopyCaseBtn')?.addEventListener('click', () => copyToClipboard(reviewCase.id));
  document.getElementById('ciCopyTxBtn')?.addEventListener('click', () => copyToClipboard(transactionId));
  document.getElementById('ciCopyDetailTxBtn')?.addEventListener('click', () => copyToClipboard(transactionId));
  document.getElementById('ciCopyClientAccount')?.addEventListener('click', () => copyToClipboard(c.accountNumber));
  document.getElementById('ciCopyClientCoords')?.addEventListener('click', () => {
    if (lat != null && lon != null) copyToClipboard(`${lat}, ${lon}`);
  });
  document.getElementById('ciCopyClientDob')?.addEventListener('click', () => copyToClipboard(c.dateOfBirth));

  // ── Decision Options ──
  const options = document.querySelectorAll('.ci-option');
  options.forEach(opt => {
    opt.addEventListener('click', () => {
      options.forEach(o => o.classList.remove('selected'));
      opt.classList.add('selected');
    });
  });

  // ── Justification counter ──
  const ta = document.getElementById('ciTxtJustification');
  const counter = document.getElementById('ciCharCount');
  if (ta && counter) {
    ta.addEventListener('input', () => {
      const len = ta.value.length;
      counter.textContent = String(len);
      counter.style.color = len < 20 ? '#dc2626' : '#94a3b8';
    });
  }

  // ── Submit ──
  const btnSubmit = document.getElementById('ciBtnSubmitDecision');
  const selectCode = document.getElementById('ciSelectCode');
  const reasonCodeHint = document.getElementById('ciReasonCodeHint');
  const decisionGrid = document.querySelector('.ci-decision-grid');
  const decisionIntro = document.querySelector('.ci-decision-intro');

  selectCode?.addEventListener('change', () => {
    if (reasonCodeHint) {
      reasonCodeHint.textContent = selectCode.value === 'OTHER'
        ? 'Explain the specific reason in your decision rationale.'
        : 'Choose the reason that best supports your decision.';
    }
  });

  const showDecisionRecorded = (decision, message) => {
    if (decisionGrid) {
      decisionGrid.hidden = true;
      decisionGrid.style.display = 'none';
    }
    if (decisionIntro) {
      const title = decisionIntro.querySelector('h2');
      const description = decisionIntro.querySelector('p');
      if (title) title.textContent = `${decision} recorded`;
      if (description) description.textContent = message;
    }
  };

  const updateCaseStatus = (status, label) => {
    reviewCase.status = status;
    const statusTag = document.getElementById('ciDetailStatusTag');
    if (statusTag) {
      statusTag.textContent = label;
      statusTag.className = `ci-tag ${status === 'RESOLVED' ? 'approved' : 'review'}`;
    }
  };

  const initialStatus = String(reviewCase.status || '').toUpperCase();
  let customerInteractions = [];
  try {
    const interactionResponse = await apiClient.get(`/api/v1/risk/customer-interactions/cases/${encodeURIComponent(reviewCase.id)}`);
    customerInteractions = interactionResponse?.data || interactionResponse || [];
    const latestCustomerResponse = customerInteractions.find(item => item.interactionType === 'CONFIRMATION' && item.status === 'ANSWERED');
    if (latestCustomerResponse) {
      const panel = document.createElement('section');
      panel.style.cssText = 'margin:12px 0;padding:14px 16px;border:1px solid #b9d8c5;background:#f0fdf4;border-radius:10px';
      panel.innerHTML = `<strong>Customer responded: ${escapeHtml(latestCustomerResponse.customerResponse === 'CONFIRMED' ? 'They confirmed this transfer' : 'They say they did not make this transfer')}</strong><p style="margin:6px 0 0">${escapeHtml(latestCustomerResponse.customerMessage || 'No additional message.')}</p>`;
      document.querySelector('.ci-decision-fields')?.prepend(panel);
    }
  } catch (error) { console.warn('Unable to load customer response:', error.message); }
  if (['DECISION_PENDING', 'RESOLVED', 'ESCALATED', 'WAITING_FOR_CUSTOMER'].includes(initialStatus)) {
    const decision = initialStatus === 'DECISION_PENDING'
      ? String(reviewCase.decision || 'Decision').replaceAll('_', ' ')
      : initialStatus === 'WAITING_FOR_CUSTOMER' ? 'Customer confirmation requested' : 'Decision';
    const message = initialStatus === 'DECISION_PENDING'
      ? 'Your decision is recorded. The transfer service is applying the wallet update.'
      : initialStatus === 'WAITING_FOR_CUSTOMER'
        ? 'The customer has been asked to confirm this transfer. It remains in the Review Queue and held until the customer responds.'
        : 'This case has been resolved. No further decision can be submitted.';
    showDecisionRecorded(decision, message);
  }

  if (['DECISION_PENDING', 'RESOLVED', 'ESCALATED', 'WAITING_FOR_CUSTOMER'].includes(initialStatus) && btnSubmit) btnSubmit.remove();
  const btnConfirm = document.getElementById('ciBtnRequestConfirmation');
  if (txType !== 'TRANSFER') btnConfirm?.remove();
  const customerConfirmationPending = customerInteractions.some(item => item.interactionType === 'CONFIRMATION' && item.status === 'AWAITING_CUSTOMER' && (!item.expiresAt || new Date(item.expiresAt).getTime() > Date.now()));
  if (['DECISION_PENDING', 'RESOLVED', 'ESCALATED'].includes(initialStatus) || customerConfirmationPending) btnConfirm?.remove();
  if (btnConfirm) btnConfirm.addEventListener('click', async () => {
    const message = ta?.value.trim() || '';
    if (message.length < 5) { alert('Write a short message explaining what the customer should confirm.'); ta?.focus(); return; }
    btnConfirm.disabled = true; btnConfirm.textContent = 'Sending request…';
    try {
      await apiClient.post(`/api/v1/risk/customer-interactions/cases/${encodeURIComponent(reviewCase.id)}/confirmation`, { message });
      showDecisionRecorded('Customer confirmation requested', 'The customer has been asked to confirm this transfer. It remains in the Review Queue and held until the customer responds.');
      updateCaseStatus('WAITING_FOR_CUSTOMER', 'Awaiting customer'); btnSubmit?.remove(); btnConfirm.remove();
    } catch (err) { alert(err.message || 'Could not send the confirmation request.'); btnConfirm.disabled = false; btnConfirm.innerHTML = '<span>Ask customer to confirm</span>'; }
  });

  if (btnSubmit && selectCode && ta) {
    btnSubmit.addEventListener('click', async () => {
      const selected = document.querySelector('.ci-option.selected');
      const decision = selected ? selected.getAttribute('data-decision') : 'none';
      const code = selectCode.value;
      const text = ta.value.trim();
      const noteText = document.getElementById('ciTxtInternalNote')?.value.trim() || '';

      if (!code) { alert('Please select a reason code.'); selectCode.focus(); return; }
      if (text.length < 20) { alert('The rationale must be at least 20 characters.'); ta.focus(); return; }

      const analystId = currentUser.userId || currentUser.id;
      if (!analystId) { alert('Your authenticated analyst ID is unavailable. Please sign in again.'); return; }
      btnSubmit.disabled = true;
      btnSubmit.innerHTML = '<span>Submitting…</span>';

      try {
        if (noteText) {
          await apiClient.post(`/api/v1/risk/reviews/${encodeURIComponent(reviewCase.id)}/notes`, { analystId, note: noteText });
        }
        if (decision === 'approve' || decision === 'reject') {
          const outcome = decision === 'approve' ? 'APPROVED' : 'REJECTED';
          await apiClient.post(`/api/v1/risk/reviews/${encodeURIComponent(reviewCase.id)}/decision`, {
            analystId,
            decision: outcome,
            reasonCode: code,
            reason: text.substring(0, 500),
          });
          showDecisionRecorded(outcome, 'Your decision is recorded. The transfer service is applying the wallet update.');
          updateCaseStatus('DECISION_PENDING', 'Decision processing');
          if (btnSubmit) btnSubmit.remove();

          {
            // Keep the analyst informed while the outbox handoff completes.
            for (let attempt = 0; attempt < 30; attempt += 1) {
              await new Promise(resolve => setTimeout(resolve, 2000));
              try {
                const latest = await apiClient.get(`/api/v1/risk/reviews/${encodeURIComponent(reviewCase.id)}`);
                const latestCase = latest?.data || latest;
                if (String(latestCase.status || '').toUpperCase() === 'RESOLVED') {
                  updateCaseStatus('RESOLVED', 'Resolved');
                  if (decisionIntro) {
                    const description = decisionIntro.querySelector('p');
                    if (description) description.textContent = 'The transfer was updated and this case is resolved.';
                  }
                  break;
                }
              } catch (pollError) {
                console.warn('Unable to refresh decision status:', pollError);
              }
            }
          }
        } else {
          throw new Error('Choose approve or reject before submitting.');
        }
      } catch (err) {
        alert(err.message || 'There was an error submitting the decision.');
        btnSubmit.disabled = false;
        btnSubmit.innerHTML = '<span>Submit decision</span>';
      }
    });
  }
});

// ── Accordion Toggle ──
window.toggleAccordion = (sectionId) => {
  const section = document.getElementById(sectionId);
  const content = document.getElementById(`${sectionId}-content`);
  const header = section?.querySelector('.ci-accordion-header');
  if (!content || !header) return;
  content.classList.toggle('expanded');
  header.classList.toggle('expanded');
};

window.toggleNotes = () => {
  const body = document.getElementById('ciAccNotesBody');
  const arrow = document.getElementById('ciNotesArrow');
  if (!body) return;
  const isHidden = body.hasAttribute('hidden');
  if (isHidden) {
    body.removeAttribute('hidden');
    if (arrow) arrow.style.transform = 'rotate(180deg)';
  } else {
    body.setAttribute('hidden', '');
    if (arrow) arrow.style.transform = 'rotate(0deg)';
  }
};
