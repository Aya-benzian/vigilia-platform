/**
 * Vigilia Platform — Decision History Controller
 * Connected with Aya's Synthetic Dataset (2,018 historical transactions) + Local Analyst Decisions
 */

import '../../js/components/analyst/sidebar.js';
import '../../js/components/analyst/top-navbar.js';

document.addEventListener('DOMContentLoaded', async () => {
  const tbody = document.getElementById('dhTableBody');
  const searchInput = document.getElementById('dhSearchInput');
  const decisionSelect = document.getElementById('filterDecision');
  const reasonSelect = document.getElementById('filterReason');
  const showingText = document.getElementById('dhShowingText');
  const btnExportCsv = document.getElementById('btnExportCsv');
  const btnExportMl = document.getElementById('btnExportMl');

  let allDecisions = [];
  let filteredDecisions = [];

  // ── Formatters ────────────────────────────────────────────────────
  const formatAmount = (amt, curr) => {
    return new Intl.NumberFormat('fr-FR', {
      style: 'currency',
      currency: curr || 'EUR',
      maximumFractionDigits: 2
    }).format(amt || 0);
  };

  const formatDateParts = (isoStr) => {
    if (!isoStr) return { date: '21 Nov 2026', time: '14:32:00' };
    const d = new Date(isoStr);
    return {
      date: d.toLocaleDateString('fr-FR', { day: '2-digit', month: 'short', year: 'numeric' }),
      time: d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', second: '2-digit', timeZone: 'UTC' })
    };
  };

  // ── Load Dataset & Local Analyst Decisions ─────────────────────────
  try {
    const res = await fetch('data/synthetic_cases.json');
    let cases = [];
    if (res.ok) {
      cases = await res.json();
    }

    // Transform synthetic cases into decision audit entries
    const historical = cases.map(c => {
      const isPurchase = (c.transaction_type || '').toUpperCase() === 'PURCHASE';
      const prob = c.risk?.fraud_probability || 0.10;
      const tau = isPurchase ? '0.12' : '0.33';
      const isRej = c.risk?.decision === 'REJECTED' || prob >= 0.85;
      const decStr = isRej ? 'Rejected' : 'Approved';
      const confSet = c.risk?.is_ambiguous ? "['legitimate', 'fraud']" : (isRej ? "['fraud']" : "['legitimate']");
      const confLevel = c.risk?.is_ambiguous ? "Zone d'ambiguïté statistique (garantie 95%)" : "Certitude statistique élevée (> 95%)";
      const dateParts = formatDateParts(c.created_at);

      return {
        case_id: c.case_number || `VG-${c.id.substring(0, 4).toUpperCase()}`,
        transaction_id: c.id,
        tx_short: `TXN-${c.id.substring(0, 8)}`,
        date_d: dateParts.date,
        date_t: dateParts.time,
        full_time: `${dateParts.date} • ${dateParts.time} UTC`,
        analyst_initials: 'ML',
        analyst_name: 'Système ML Vigilia',
        domain: isPurchase ? 'Purchase' : 'Transfer',
        is_purchase: isPurchase,
        amount: formatAmount(c.amount, c.currency),
        amount_raw: c.amount,
        score: prob.toFixed(4),
        tau: tau,
        decision: decStr,
        reason: c.risk?.reason || 'STANDARD_TRANSACTION',
        conf_set: confSet,
        conf_level: confLevel,
        review_duration: `${(1 + Math.floor(c.amount % 5))}m ${String(Math.floor((c.amount * 10) % 60)).padStart(2, '0')}s`,
        summary: `Transaction ${decStr.toLowerCase()} par le moteur d'évaluation Vigilia. Client: ${c.customer?.name || 'Inconnu'}.`,
        justification: `Évaluation basée sur les règles et modèles ML Vigilia (${c.risk?.model_name || 'ensemble'}). Motif: ${c.risk?.reason}.`,
        notes: `Score de risque: ${prob.toFixed(4)}, seuil tau: ${tau}. Statut d'exécution: ${c.status}.`
      };
    });

    // Load analyst's own decisions from localStorage
    const localDecs = JSON.parse(localStorage.getItem('vigilia_analyst_decisions') || '[]');
    const localMapped = localDecs.map(ld => {
      const dateParts = formatDateParts(ld.timestamp);
      const isPurchase = (ld.domain || '').toUpperCase() === 'PURCHASE';
      return {
        case_id: ld.case_id,
        transaction_id: ld.transaction_id,
        tx_short: `TXN-${(ld.transaction_id || '').substring(0, 8)}`,
        date_d: dateParts.date,
        date_t: dateParts.time,
        full_time: `${dateParts.date} • ${dateParts.time} UTC`,
        analyst_initials: 'AE',
        analyst_name: 'Aïcha El Khadiri (Moi)',
        domain: isPurchase ? 'Purchase' : 'Transfer',
        is_purchase: isPurchase,
        amount: ld.amount,
        score: ld.score,
        tau: ld.tau,
        decision: ld.decision,
        reason: ld.reason_code,
        conf_set: "['arbitrage_humain']",
        conf_level: "Décision humaine certifiée par analyste",
        review_duration: '2m 15s',
        summary: `Dossier audité et tranché par l'analyste Aïcha El Khadiri.`,
        justification: ld.justification || 'Validation manuelle après examen des preuves comportementales.',
        notes: `Code motif: ${ld.reason_code}.`
      };
    });

    // Query backend decisions if available
    let backendDecisions = [];
    const API_BASE = window.VIGILIA_API_URL || 'http://localhost:8080';
    try {
      const bRes = await fetch(`${API_BASE}/api/v1/risk/reviews/decisions?size=50`).catch(() => null);
      if (bRes && bRes.ok) {
        const bJson = await bRes.json();
        const bList = bJson.data?.content || bJson.data || bJson;
        if (Array.isArray(bList) && bList.length > 0) {
          backendDecisions = bList.map(bd => {
            const dateParts = formatDateParts(bd.createdAt);
            const isPurchase = bd.reviewCase?.transactionType === 'PURCHASE';
            return {
              case_id: `VG-${(bd.reviewCase?.id || bd.id || '').substring(0, 4).toUpperCase()}`,
              transaction_id: bd.reviewCase?.transactionId || bd.id,
              tx_short: `TXN-${(bd.reviewCase?.transactionId || bd.id || '').substring(0, 8)}`,
              date_d: dateParts.date,
              date_t: dateParts.time,
              full_time: `${dateParts.date} • ${dateParts.time} UTC`,
              analyst_initials: 'AE',
              analyst_name: 'Aïcha El Khadiri (Backend)',
              domain: isPurchase ? 'Purchase' : 'Transfer',
              is_purchase: isPurchase,
              amount: formatAmount(bd.reviewCase?.amount || 0, bd.reviewCase?.currency || 'EUR'),
              score: (bd.reviewCase?.riskEvaluation?.fraudProbability || 0.85).toFixed(4),
              tau: isPurchase ? '0.12' : '0.33',
              decision: bd.decision === 'APPROVED' ? 'Approved' : 'Rejected',
              reason: bd.reasonCode || 'MANUAL_AUDIT',
              conf_set: "['arbitrage_postgres']",
              conf_level: "Décision synchronisée en base PostgreSQL",
              review_duration: '1m 45s',
              summary: `Dossier audité et validé via API Spring Boot.`,
              justification: bd.notes || 'Enregistré dans risk.review_decisions',
              notes: `Reason code: ${bd.reasonCode}`
            };
          });
        }
      }
    } catch (e) {
      console.debug('Backend decisions offline, using local audit and synthetic cases.');
    }

    allDecisions = [...backendDecisions, ...localMapped, ...historical];
  } catch (err) {
    console.error('Error loading decision history:', err);
  }

  // ── Render Decision Rows ──────────────────────────────────────────
  function renderTable() {
    if (!tbody) return;
    tbody.innerHTML = '';

    filteredDecisions.slice(0, 50).forEach((d, idx) => {
      const tr = document.createElement('tr');
      tr.setAttribute('data-case', d.case_id);
      tr.setAttribute('data-tx', d.tx_short);
      tr.setAttribute('data-dec', d.decision);
      tr.setAttribute('data-score', d.score);
      tr.setAttribute('data-tau', d.tau);
      tr.setAttribute('data-conf', d.conf_set);
      tr.setAttribute('data-conf-level', d.conf_level);
      tr.setAttribute('data-time', d.full_time);
      tr.setAttribute('data-reason', d.reason);
      tr.setAttribute('data-summary', d.summary);
      tr.setAttribute('data-just', d.justification);
      tr.setAttribute('data-notes', d.notes);

      if (idx === 0) tr.classList.add('selected-row');

      let pillClass = 'dh-pill-app';
      if (d.decision === 'Rejected') pillClass = 'dh-pill-rej';
      else if (d.decision === 'Escalated') pillClass = 'dh-pill-esc';

      tr.innerHTML = `
        <td>
          <div class="dh-date-cell">
            <span class="dh-date-d">${d.date_d}</span>
            <span class="dh-date-t">${d.date_t}</span>
          </div>
        </td>
        <td>
          <span class="dh-case-code">${d.case_id}</span>
        </td>
        <td>
          <div class="dh-analyst-cell">
            <div class="dh-analyst-avatar">${d.analyst_initials}</div>
            <span class="dh-analyst-name">${d.analyst_name}</span>
          </div>
        </td>
        <td>
          <div class="dh-domain-cell">
            <span class="dh-tag-domain ${d.is_purchase ? 'dh-tag-pur' : 'dh-tag-tra'}">${d.domain}</span>
            <span class="dh-amt-val">${d.amount}</span>
          </div>
        </td>
        <td>
          <div class="dh-score-cell">
            <span class="dh-score-val">${d.score}</span>
            <span class="dh-score-tau">(${d.tau})</span>
          </div>
        </td>
        <td>
          <span class="dh-pill-dec ${pillClass}">
            ${d.decision === 'Approved'
              ? `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3"><polyline points="20 6 9 17 4 12"></polyline></svg>`
              : (d.decision === 'Rejected'
                ? `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>`
                : `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3"><line x1="7" y1="17" x2="17" y2="7"></line><polyline points="7 7 17 7 17 17"></polyline></svg>`
              )
            }
            <span>${d.decision}</span>
          </span>
        </td>
        <td>
          <span class="dh-reason-code" title="${d.reason}">${d.reason}</span>
        </td>
        <td>
          <div class="dh-time-cell">
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"></circle><polyline points="12 6 12 12 16 14"></polyline></svg>
            <span>${d.review_duration}</span>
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
      selectRow(tbody.querySelector('tr'), filteredDecisions[0]);
    }
  }

  // ── Select Row & Update Right Audit Details Panel ─────────────────
  function selectRow(tr, d) {
    if (!tr || !d) return;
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
    setTxt('auditStatusText', d.decision);
    setTxt('auditTimeText', d.full_time);
    setTxt('auditSummaryText', d.summary);
    setTxt('auditScoreVal', d.score);
    setTxt('auditTauBadge', `τ = ${d.tau}`);
    setTxt('auditConfSet', d.conf_set);
    setTxt('auditConfLevel', d.conf_level);
    setTxt('auditJustText', `"${d.justification}"`);
    setTxt('auditNotesText', `"${d.notes}"`);

    const statusPill = document.getElementById('auditStatusPill');
    const gaugeFill = document.getElementById('auditGaugeFill');
    if (statusPill && gaugeFill) {
      if (d.decision === 'Approved') {
        statusPill.className = 'dh-audit-status-pill';
        statusPill.style.background = '#d1fae5';
        statusPill.style.color = '#047857';
        gaugeFill.setAttribute('stroke', '#10b981');
      } else if (d.decision === 'Rejected') {
        statusPill.className = 'dh-audit-status-pill';
        statusPill.style.background = '#fee2e2';
        statusPill.style.color = '#dc2626';
        gaugeFill.setAttribute('stroke', '#ef4444');
      } else {
        statusPill.className = 'dh-audit-status-pill';
        statusPill.style.background = '#fef3c7';
        statusPill.style.color = '#b45309';
        gaugeFill.setAttribute('stroke', '#f59e0b');
      }
    }
  }

  // ── Filters ───────────────────────────────────────────────────────
  function filterTable() {
    const query = (searchInput ? searchInput.value : '').toLowerCase().trim();
    const selectedDec = decisionSelect ? decisionSelect.value : 'all';
    const selectedReason = reasonSelect ? reasonSelect.value : 'all';

    filteredDecisions = allDecisions.filter(d => {
      const matchQuery = !query || 
        d.case_id.toLowerCase().includes(query) || 
        d.transaction_id.toLowerCase().includes(query) ||
        d.analyst_name.toLowerCase().includes(query) ||
        d.reason.toLowerCase().includes(query);

      const matchDec = selectedDec === 'all' || d.decision.toLowerCase() === selectedDec.toLowerCase();
      const matchReason = selectedReason === 'all' || d.reason.toLowerCase() === selectedReason.toLowerCase();

      return matchQuery && matchDec && matchReason;
    });

    if (showingText) {
      showingText.textContent = `Affichage de 1–${Math.min(50, filteredDecisions.length)} sur ${filteredDecisions.length} décisions`;
    }

    renderTable();
  }

  if (searchInput) searchInput.addEventListener('input', filterTable);
  if (decisionSelect) decisionSelect.addEventListener('change', filterTable);
  if (reasonSelect) reasonSelect.addEventListener('change', filterTable);

  // ── Export CSV Handler ────────────────────────────────────────────
  if (btnExportCsv) {
    btnExportCsv.addEventListener('click', () => {
      let csv = "Decision_Date,Case_ID,Analyst,Domain,Amount,Score,Tau,Decision,Reason_Code\n";
      filteredDecisions.forEach(d => {
        csv += `"${d.full_time}","${d.case_id}","${d.analyst_name}","${d.domain}","${d.amount}",${d.score},${d.tau},"${d.decision}","${d.reason}"\n`;
      });

      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.setAttribute("href", url);
      link.setAttribute("download", `vigilia_audit_decisions_${new Date().toISOString().substring(0, 10)}.csv`);
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
    });
  }

  // ── Export for ML Active Learning Handler ─────────────────────────
  if (btnExportMl) {
    btnExportMl.addEventListener('click', () => {
      const payload = {
        export_timestamp: new Date().toISOString(),
        dataset_source: 'Vigilia Synthetic Production Audit Stream',
        total_records: filteredDecisions.length,
        records: filteredDecisions.map(d => ({
          transaction_id: d.transaction_id,
          ground_truth_label: d.decision === 'Approved' ? 'legitimate' : 'fraud',
          annotator: d.analyst_name,
          risk_score: parseFloat(d.score),
          reason_code: d.reason,
          conformal_set: d.conf_set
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
    });
  }

  // Initial load
  filterTable();
});
