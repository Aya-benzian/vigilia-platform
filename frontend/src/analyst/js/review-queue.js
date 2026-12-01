/**
 * Vigilia Platform — Human Analyst Review Queue Controller
 * Connected with Aya's Synthetic Dataset (242 flagged cases, 2,018 total)
 */

import '../../js/components/analyst/sidebar.js';
import '../../js/components/analyst/top-navbar.js';

document.addEventListener('DOMContentLoaded', async () => {
  // ── Elements ──────────────────────────────────────────────────────
  const tbody = document.getElementById('rqTableBody');
  const searchInput = document.getElementById('rqCaseSearch');
  const domainSelect = document.getElementById('filterDomain');
  const riskSelect = document.getElementById('filterRisk');
  const amountSelect = document.getElementById('filterAmount');
  const toggleAmbiguous = document.getElementById('toggleAmbiguous');
  const emptyCard = document.getElementById('rqEmptyCard');
  const showingText = document.getElementById('rqShowingText');
  const btnReset = document.getElementById('btnResetFilters');
  const btnRefresh = document.getElementById('btnRefresh');
  const checkAll = document.getElementById('checkAll');
  const tabUnassigned = document.getElementById('tabUnassigned');
  const tabMyCases = document.getElementById('tabMyCases');
  const paginationControls = document.querySelector('.rq-pagination-controls');

  let allCases = [];
  let filteredCases = [];
  let currentPage = 1;
  const pageSize = 15;
  let activeTab = 'unassigned'; // 'unassigned' | 'my_cases'

  // ── Helper: Formatters ────────────────────────────────────────────
  const formatAmount = (amt, curr) => {
    return new Intl.NumberFormat('fr-FR', {
      style: 'currency',
      currency: curr || 'EUR',
      maximumFractionDigits: 2
    }).format(amt || 0);
  };

  const formatDate = (isoStr) => {
    if (!isoStr) return { main: '21 Nov 2026', sub: '14:32 UTC' };
    const d = new Date(isoStr);
    const main = d.toLocaleDateString('fr-FR', { day: '2-digit', month: 'short', year: 'numeric' });
    const sub = d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', timeZone: 'UTC' }) + ' UTC';
    return { main, sub };
  };

  // ── Load Real Cases (Dual-Mode: Spring Boot API with fallback) ────
  const API_BASE = window.VIGILIA_API_URL || 'http://localhost:8080';
  try {
    const liveRes = await fetch(`${API_BASE}/api/v1/risk/reviews/pending?size=100`).catch(() => null);
    if (liveRes && liveRes.ok) {
      const body = await liveRes.json();
      const content = body.data?.content || body.data || body;
      if (Array.isArray(content) && content.length > 0) {
        allCases = content.map(rc => ({
          id: rc.id,
          case_number: `VG-${(rc.id || '').substring(0, 4).toUpperCase()}`,
          transaction_id: rc.transactionId,
          transaction_type: rc.transactionType || 'TRANSFER',
          amount: rc.amount || 0,
          currency: rc.currency || 'EUR',
          status: rc.status || 'PENDING_REVIEW',
          created_at: rc.openedAt || new Date().toISOString(),
          customer: {
            id: rc.customerId || '',
            name: rc.customerName || 'Client Vigilia',
            account_number: rc.customerAccount || 'VGL-XX-0000',
            city: rc.city || 'Paris',
            country: rc.country || 'FR'
          },
          counterparty: {
            name: rc.counterpartyName || 'Bénéficiaire',
            category: rc.category || 'Virement'
          },
          risk: {
            evaluation_id: rc.riskEvaluation?.id,
            fraud_probability: rc.riskEvaluation?.fraudProbability || 0.85,
            uncertainty: rc.riskEvaluation?.uncertainty || 0.15,
            decision: rc.riskEvaluation?.decision || 'PENDING_REVIEW',
            reason: rc.riskEvaluation?.decisionReason || 'MANUAL_REVIEW_REQUIRED',
            risk_level: rc.priority || 'MEDIUM',
            is_ambiguous: (rc.riskEvaluation?.uncertainty || 0) > 0.1
          }
        }));
      }
    }
  } catch (e) {
    console.debug('Backend API offline, falling back to review_queue.json', e);
  }

  // Fallback to Aya's synthetic dataset
  if (allCases.length === 0) {
    try {
      const res = await fetch('data/review_queue.json');
      if (res.ok) {
        allCases = await res.json();
      }
    } catch (e) {
      console.error('Failed to load review_queue.json:', e);
    }
  }

  // Update Tab Header Counts
  function updateTabCounts() {
    const myCases = JSON.parse(localStorage.getItem('vigilia_my_cases') || '[]');
    if (tabUnassigned) {
      const unassignedCount = allCases.filter(c => !myCases.includes(c.id)).length;
      tabUnassigned.innerHTML = `<span>Non assignés</span> <span class="rq-tab-count">${unassignedCount}</span>`;
    }
    if (tabMyCases) {
      const myCount = allCases.filter(c => myCases.includes(c.id)).length;
      tabMyCases.innerHTML = `<span>Mes dossiers</span> <span class="rq-tab-count">${myCount}</span>`;
    }
  }
  updateTabCounts();

  // ── Filter & Search Logic ─────────────────────────────────────────
  function applyFilters() {
    const query = (searchInput ? searchInput.value : '').toLowerCase().trim();
    const domain = domainSelect ? domainSelect.value : 'all';
    const risk = riskSelect ? riskSelect.value : 'all';
    const amtFilter = amountSelect ? amountSelect.value : 'all';
    const ambiguousOnly = toggleAmbiguous ? toggleAmbiguous.checked : false;
    const myCases = JSON.parse(localStorage.getItem('vigilia_my_cases') || '[]');

    filteredCases = allCases.filter(c => {
      // Tab filter
      const isClaimed = myCases.includes(c.id);
      if (activeTab === 'my_cases' && !isClaimed) return false;
      if (activeTab === 'unassigned' && isClaimed) return false;

      // Text query
      const caseCode = (c.case_number || '').toLowerCase();
      const txId = (c.id || '').toLowerCase();
      const custName = (c.customer?.name || '').toLowerCase();
      const counterparty = (c.counterparty?.name || '').toLowerCase();
      const reason = (c.risk?.reason || '').toLowerCase();
      const matchesQuery = !query || caseCode.includes(query) || txId.includes(query) || custName.includes(query) || counterparty.includes(query) || reason.includes(query);

      // Domain
      const type = (c.transaction_type || '').toLowerCase();
      const matchesDomain = domain === 'all' || type === domain;

      // Risk
      const score = c.risk?.fraud_probability || 0;
      let matchesRisk = true;
      if (risk === 'high') matchesRisk = score >= 0.85;
      else if (risk === 'medium') matchesRisk = score >= 0.60 && score < 0.85;
      else if (risk === 'low') matchesRisk = score < 0.60;

      // Ambiguous
      const matchesAmbiguous = !ambiguousOnly || c.risk?.is_ambiguous;

      // Amount
      const amt = c.amount || 0;
      let matchesAmount = true;
      if (amtFilter === 'high') matchesAmount = amt >= 3000;
      else if (amtFilter === 'medium') matchesAmount = amt >= 1000 && amt < 3000;
      else if (amtFilter === 'low') matchesAmount = amt < 1000;

      return matchesQuery && matchesDomain && matchesRisk && matchesAmbiguous && matchesAmount;
    });

    currentPage = 1;
    renderPage();
  }

  // ── Render Current Page ───────────────────────────────────────────
  function renderPage() {
    const total = filteredCases.length;
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    if (currentPage > totalPages) currentPage = totalPages;

    const startIdx = (currentPage - 1) * pageSize;
    const endIdx = Math.min(startIdx + pageSize, total);
    const pageItems = filteredCases.slice(startIdx, endIdx);

    // Showing text
    if (showingText) {
      if (total === 0) {
        showingText.textContent = 'Aucun dossier correspondant';
      } else {
        showingText.textContent = `Affichage de ${startIdx + 1}–${endIdx} sur ${total} dossiers`;
      }
    }

    // Empty state
    if (emptyCard) {
      emptyCard.style.display = total === 0 ? 'flex' : 'none';
    }

    // Render Rows
    if (!tbody) return;
    tbody.innerHTML = '';

    pageItems.forEach((c, idx) => {
      const tr = document.createElement('tr');
      const isPurchase = (c.transaction_type || '').toUpperCase() === 'PURCHASE';
      const prob = c.risk?.fraud_probability || 0.80;
      const probPercent = Math.round(prob * 100);
      const isAmbiguous = c.risk?.is_ambiguous;
      const dateInfo = formatDate(c.created_at);
      const caseCode = c.case_number || `VG-${c.id.substring(0, 4).toUpperCase()}`;
      const txCode = `TXN-${c.id.substring(0, 8)}`;
      const reasonCode = c.risk?.reason || 'STANDARD_TRANSACTION';
      const initialSecs = 900 + ((idx * 137) % 3600); // Realistic SLA seconds

      let scoreClass = 'rq-fill-green';
      if (prob >= 0.85) scoreClass = 'rq-fill-red';
      else if (prob >= 0.60) scoreClass = 'rq-fill-orange';

      tr.setAttribute('data-domain', isPurchase ? 'purchase' : 'transfer');
      tr.setAttribute('data-risk', prob);
      tr.setAttribute('data-ambiguous', isAmbiguous ? 'true' : 'false');
      tr.setAttribute('data-amount', c.amount);

      tr.innerHTML = `
        <td style="text-align: center;">
          <input type="checkbox" class="rq-checkbox" data-case="${c.id}" />
        </td>
        <td>
          <div class="rq-case-cell">
            <a href="case-investigation.html?caseId=${encodeURIComponent(c.id)}" class="rq-case-code">${caseCode}</a>
            <span class="rq-tx-code" title="${c.id}">${txCode}</span>
          </div>
        </td>
        <td>
          <div class="rq-date-cell">
            <span class="rq-date-main">${dateInfo.main}</span>
            <span class="rq-date-sub">${dateInfo.sub}</span>
          </div>
        </td>
        <td>
          <span class="rq-pill-domain ${isPurchase ? 'rq-domain-purchase' : 'rq-domain-transfer'}">
            ${isPurchase 
              ? `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><circle cx="9" cy="21" r="1"></circle><circle cx="20" cy="21" r="1"></circle><path d="M1 1h4l2.68 13.39a2 2 0 0 0 2 1.61h9.72a2 2 0 0 0 2-1.61L23 6H6"></path></svg> <span>Purchase</span>`
              : `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="m17 2 4 4-4 4"></path><path d="M3 11v-1a4 4 0 0 1 4-4h14"></path><path d="m7 22-4-4 4-4"></path><path d="M21 13v1a4 4 0 0 1-4 4H3"></path></svg> <span>Transfer</span>`
            }
          </span>
          <div style="font-size: 0.72rem; color: #64748b; margin-top: 2px;">${c.counterparty?.name || 'N/A'}</div>
        </td>
        <td>
          <div class="rq-amount-cell">
            <span class="rq-amount-val">${formatAmount(c.amount, c.currency)}</span>
            <span class="rq-amount-curr" style="font-size: 0.72rem; color: #64748b;">${c.customer?.name}</span>
          </div>
        </td>
        <td>
          <div class="rq-score-stack">
            <span class="rq-score-val" style="font-weight: 700;">${prob.toFixed(4)}</span>
            <div class="rq-score-track">
              <div class="rq-score-fill ${scoreClass}" style="width: ${probPercent}%;"></div>
            </div>
          </div>
        </td>
        <td>
          ${isAmbiguous
            ? `<span class="rq-conf-badge rq-conf-ambiguous" title="Incertitude statistique : [legit, fraud]">[legit, fraud]</span>`
            : `<span class="rq-conf-badge rq-conf-fraud" style="background: #fee2e2; color: #dc2626; border-color: #fecaca;" title="Forte certitude Fraude">[fraud]</span>`
          }
          <div style="font-size: 0.68rem; color: #64748b; margin-top: 2px; font-family: monospace;">${reasonCode}</div>
        </td>
        <td>
          <div class="rq-sla-cell ${prob >= 0.85 ? 'rq-sla-crit' : 'rq-sla-warn'}">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"></circle><polyline points="12 6 12 12 16 14"></polyline></svg>
            <span class="rq-countdown" data-secs="${initialSecs}">${Math.floor(initialSecs / 60)}m ${String(initialSecs % 60).padStart(2, '0')}s</span>
          </div>
        </td>
        <td style="text-align: right;">
          <a href="case-investigation.html?caseId=${encodeURIComponent(c.id)}" class="rq-btn-claim" data-case="${c.id}">
            <span>Examiner</span>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><line x1="5" y1="12" x2="19" y2="12"></line><polyline points="12 5 19 12 12 19"></polyline></svg>
          </a>
        </td>
      `;
      tbody.appendChild(tr);
    });

    renderPagination(totalPages);
  }

  // ── Pagination Controls ───────────────────────────────────────────
  function renderPagination(totalPages) {
    if (!paginationControls) return;
    paginationControls.innerHTML = '';

    // Prev Button
    const prevBtn = document.createElement('span');
    prevBtn.className = `rq-page-nav ${currentPage === 1 ? 'disabled' : ''}`;
    prevBtn.innerHTML = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polyline points="15 18 9 12 15 6"></polyline></svg>`;
    prevBtn.addEventListener('click', () => {
      if (currentPage > 1) {
        currentPage--;
        renderPage();
      }
    });
    paginationControls.appendChild(prevBtn);

    // Dynamic Pages window
    const maxVisible = 5;
    let startPage = Math.max(1, currentPage - 2);
    let endPage = Math.min(totalPages, startPage + maxVisible - 1);
    if (endPage - startPage < maxVisible - 1) {
      startPage = Math.max(1, endPage - maxVisible + 1);
    }

    for (let p = startPage; p <= endPage; p++) {
      const pageBtn = document.createElement('span');
      pageBtn.className = `rq-page-num ${p === currentPage ? 'active' : ''}`;
      pageBtn.textContent = p;
      pageBtn.addEventListener('click', () => {
        currentPage = p;
        renderPage();
      });
      paginationControls.appendChild(pageBtn);
    }

    // Next Button
    const nextBtn = document.createElement('span');
    nextBtn.className = `rq-page-nav ${currentPage === totalPages ? 'disabled' : ''}`;
    nextBtn.innerHTML = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polyline points="9 18 15 12 9 6"></polyline></svg>`;
    nextBtn.addEventListener('click', () => {
      if (currentPage < totalPages) {
        currentPage++;
        renderPage();
      }
    });
    paginationControls.appendChild(nextBtn);
  }

  // ── Event Listeners ───────────────────────────────────────────────
  if (searchInput) searchInput.addEventListener('input', applyFilters);
  if (domainSelect) domainSelect.addEventListener('change', applyFilters);
  if (riskSelect) riskSelect.addEventListener('change', applyFilters);
  if (amountSelect) amountSelect.addEventListener('change', applyFilters);
  if (toggleAmbiguous) toggleAmbiguous.addEventListener('change', applyFilters);

  if (btnReset) {
    btnReset.addEventListener('click', () => {
      if (searchInput) searchInput.value = '';
      if (domainSelect) domainSelect.value = 'all';
      if (riskSelect) riskSelect.value = 'all';
      if (amountSelect) amountSelect.value = 'all';
      if (toggleAmbiguous) toggleAmbiguous.checked = false;
      applyFilters();
    });
  }

  if (btnRefresh) {
    btnRefresh.addEventListener('click', () => {
      applyFilters();
    });
  }

  if (tabUnassigned) {
    tabUnassigned.addEventListener('click', () => {
      tabUnassigned.classList.add('active');
      if (tabMyCases) tabMyCases.classList.remove('active');
      activeTab = 'unassigned';
      applyFilters();
    });
  }

  if (tabMyCases) {
    tabMyCases.addEventListener('click', () => {
      tabMyCases.classList.add('active');
      if (tabUnassigned) tabUnassigned.classList.remove('active');
      activeTab = 'my_cases';
      applyFilters();
    });
  }

  if (checkAll) {
    checkAll.addEventListener('change', () => {
      document.querySelectorAll('.rq-checkbox').forEach(cb => {
        cb.checked = checkAll.checked;
      });
    });
  }

  // ── Live SLA Countdown ────────────────────────────────────────────
  setInterval(() => {
    document.querySelectorAll('.rq-countdown').forEach(el => {
      let secs = parseInt(el.getAttribute('data-secs') || '0', 10);
      if (secs > 0) {
        secs--;
        el.setAttribute('data-secs', secs);
        if (secs >= 3600) {
          const h = Math.floor(secs / 3600);
          const m = Math.floor((secs % 3600) / 60);
          el.textContent = `${h}h ${String(m).padStart(2, '0')}m`;
        } else {
          const m = Math.floor(secs / 60);
          const s = secs % 60;
          el.textContent = `${m}m ${String(s).padStart(2, '0')}s`;
        }
      }
    });
  }, 1000);

  // Initial load
  applyFilters();
});
