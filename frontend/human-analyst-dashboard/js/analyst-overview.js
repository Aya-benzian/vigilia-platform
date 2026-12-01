/**
 * Vigilia Platform — Human Analyst Overview Controller
 * Connected with Aya's Synthetic Dataset (2,018 transactions, 50 customers, 35 merchants)
 */

document.addEventListener('DOMContentLoaded', async () => {
  // ── 1. Live UTC Clock in Hero Section ─────────────────────────────
  const statusLine = document.querySelector('.ao-status-line span:last-child');
  function updateUtcClock() {
    const now = new Date();
    const utcHours = String(now.getUTCHours()).padStart(2, '0');
    const utcMins = String(now.getUTCMinutes()).padStart(2, '0');
    const utcSecs = String(now.getUTCSeconds()).padStart(2, '0');
    if (statusLine) {
      statusLine.textContent = `Système ML Actif | Files synchronisées – ${utcHours}:${utcMins}:${utcSecs} UTC`;
    }
  }
  setInterval(updateUtcClock, 1000);
  updateUtcClock();

  // ── 2. Formatters ─────────────────────────────────────────────────
  const formatAmount = (amt, curr) => {
    const num = Number(amt) || 0;
    return new Intl.NumberFormat('fr-FR', {
      style: 'currency',
      currency: curr || 'EUR',
      maximumFractionDigits: 2
    }).format(num);
  };

  // ── 3. Load Real Stats & Dataset (Dual Mode: Backend API + Static Fallback) ──
  const API_BASE = window.VIGILIA_API_URL || 'http://localhost:8080';
  let stats = null;
  let reviewCases = [];

  // Try live Backend API first
  try {
    const [liveStatsRes, liveCasesRes] = await Promise.all([
      fetch(`${API_BASE}/api/v1/risk/stats`).catch(() => null),
      fetch(`${API_BASE}/api/v1/risk/reviews/pending?size=10`).catch(() => null)
    ]);

    if (liveStatsRes && liveStatsRes.ok) {
      const liveJson = await liveStatsRes.json();
      const s = liveJson.data || liveJson;
      if (s && s.totalEvaluated > 0) {
        stats = {
          total_transactions: s.totalEvaluated,
          review_queue_count: s.pendingReviewCount,
          critical_count: s.bucket3Count,
          ambiguous_count: s.manualReviewCount,
          approval_count: s.approvedCount,
          rejection_count: s.rejectedCount
        };
      }
    }

    if (liveCasesRes && liveCasesRes.ok) {
      const liveCasesJson = await liveCasesRes.json();
      const list = liveCasesJson.data?.content || liveCasesJson.data || liveCasesJson;
      if (Array.isArray(list) && list.length > 0) {
        reviewCases = list.map(rc => ({
          id: rc.id,
          case_number: `VG-${(rc.id || '').substring(0, 4).toUpperCase()}`,
          transaction_id: rc.transactionId,
          transaction_type: rc.transactionType || 'TRANSFER',
          amount: rc.amount || 0,
          currency: rc.currency || 'EUR',
          customer: { name: rc.customerName || 'Client Vigilia' },
          risk: {
            fraud_probability: rc.riskEvaluation?.fraudProbability || 0.75,
            decision: rc.riskEvaluation?.decision || 'PENDING_REVIEW',
            reason: rc.riskEvaluation?.decisionReason || 'ALERT',
            is_ambiguous: (rc.riskEvaluation?.uncertainty || 0) > 0.1
          }
        }));
      }
    }
  } catch (err) {
    console.debug('Backend API offline or unreachable, using local datasets.', err);
  }

  // Graceful fallback to Aya's synthetic dataset
  if (!stats) {
    try {
      const res = await fetch('data/stats_summary.json');
      if (res.ok) stats = await res.json();
    } catch (e) {
      console.warn('Could not load data/stats_summary.json', e);
    }
  }
  if (!reviewCases || reviewCases.length === 0) {
    try {
      const res = await fetch('data/review_queue.json');
      if (res.ok) reviewCases = await res.json();
    } catch (e) {
      console.warn('Could not load data/review_queue.json', e);
    }
  }

    // Update KPI Cards if stats loaded
    if (stats) {
      const kpiNumbers = document.querySelectorAll('.ao-kpi-number');
      if (kpiNumbers.length >= 4) {
        // Card 1: Dossiers Critiques (< 30 min)
        kpiNumbers[0].textContent = stats.critical_count || '81';
        // Card 2: Mes Dossiers en Cours / En Attente de Revue
        kpiNumbers[1].textContent = stats.review_queue_count || '242';
        // Card 3: Cas Ambigus (Conformal Sets)
        kpiNumbers[2].textContent = stats.ambiguous_count || '161';
        // Card 4: Décisions Automatiques / Validées
        kpiNumbers[3].textContent = (stats.approval_count || 1776).toLocaleString('fr-FR');
      }

      // Update Subtitle in Hero Section
      const heroSub = document.querySelector('.ao-hero-sub');
      if (heroSub) {
        heroSub.innerHTML = `File prioritaire synchronisée avec le moteur de détection ML. <strong>${stats.critical_count || 81} alertes critiques</strong> requièrent votre validation immédiate.`;
      }
    }

    // Populate Priority Queue Table
    if (reviewCases && reviewCases.length > 0) {
      // Sort by risk descending
      const topCritical = [...reviewCases]
        .sort((a, b) => b.risk.fraud_probability - a.risk.fraud_probability)
        .slice(0, 5);

      const tbody = document.querySelector('.ao-table tbody');
      if (tbody) {
        tbody.innerHTML = '';
        topCritical.forEach((c, idx) => {
          const tr = document.createElement('tr');
          const isPurchase = (c.transaction_type || '').toUpperCase() === 'PURCHASE';
          const prob = c.risk.fraud_probability || 0.85;
          const probPercent = Math.round(prob * 100);
          const isAmbiguous = c.risk.is_ambiguous;
          const caseNum = c.case_number || `VG-${c.id.substring(0, 4).toUpperCase()}`;
          const initialSecs = (12 + idx * 3) * 60 + ((idx * 17) % 60);

          tr.innerHTML = `
            <td class="ao-case-code">
              <a href="case-investigation.html?caseId=${encodeURIComponent(c.id)}" style="color: #2563eb; text-decoration: underline; font-weight: 700;">
                ${caseNum}
              </a>
              <div style="font-size: 0.72rem; color: #64748b; font-family: monospace; font-weight: normal;">${c.customer.name}</div>
            </td>
            <td>
              <span class="ao-tag-domain ${isPurchase ? 'ao-tag-purchase' : 'ao-tag-transfer'}">
                ${isPurchase 
                  ? `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><circle cx="9" cy="21" r="1"></circle><circle cx="20" cy="21" r="1"></circle><path d="M1 1h4l2.68 13.39a2 2 0 0 0 2 1.61h9.72a2 2 0 0 0 2-1.61L23 6H6"></path></svg> Purchase`
                  : `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="m17 2 4 4-4 4"></path><path d="M3 11v-1a4 4 0 0 1 4-4h14"></path><path d="m7 22-4-4 4-4"></path><path d="M21 13v1a4 4 0 0 1-4 4H3"></path></svg> Transfer`
                }
              </span>
            </td>
            <td class="ao-amount-val">${formatAmount(c.amount, c.currency)}</td>
            <td>
              <div class="ao-score-stack">
                <span class="ao-score-num">${prob.toFixed(4)}</span>
                <div class="ao-score-track">
                  <div class="ao-score-fill ao-fill-red" style="width: ${probPercent}%;"></div>
                </div>
              </div>
            </td>
            <td>
              ${isAmbiguous
                ? `<span class="ao-alert-badge ao-alert-ambiguous" title="${c.risk.reason}">
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z"></path><line x1="12" y1="9" x2="12" y2="13"></line><line x1="12" y1="17" x2="12.01" y2="17"></line></svg>
                    Ambiguïté
                   </span>`
                : `<span class="ao-alert-badge ao-alert-fraud" title="${c.risk.reason}">
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><circle cx="12" cy="12" r="10"></circle><line x1="4.93" y1="4.93" x2="19.07" y2="19.07"></line></svg>
                    ${prob >= 0.90 ? 'Critique' : 'Fraude'}
                   </span>`
              }
            </td>
            <td>
              <div class="ao-sla-timer ao-sla-red">
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"></circle><polyline points="12 6 12 12 16 14"></polyline></svg>
                <span class="sla-live-node" data-seconds="${initialSecs}">${Math.floor(initialSecs / 60)}m ${String(initialSecs % 60).padStart(2, '0')}s</span>
              </div>
            </td>
            <td style="text-align: right;">
              <button class="ao-btn-take ao-btn-claim" data-case="${c.id}" type="button">Prendre en charge</button>
            </td>
          `;
          tbody.appendChild(tr);
        });

        // Attach Claim Handlers
        attachClaimHandlers();
      }
    }
  } catch (err) {
    console.warn('Falling back to default overview state:', err);
  }

  // ── 4. Dynamic SLA Timers in Priority Queue ──────────────────────
  function tickSla() {
    document.querySelectorAll('.sla-live-node').forEach(node => {
      let secs = Number.parseInt(node.getAttribute('data-seconds') || '0', 10);
      if (secs > 0) {
        secs--;
        node.setAttribute('data-seconds', secs);
        const m = Math.floor(secs / 60);
        const s = secs % 60;
        node.textContent = `${m}m ${String(s).padStart(2, '0')}s`;
      }
    });
  }
  setInterval(tickSla, 1000);

  // ── 5. Claim Case Action Handler ──────────────────────────────────
  function attachClaimHandlers() {
    document.querySelectorAll('.ao-btn-claim').forEach(button => {
      button.addEventListener('click', (e) => {
        const caseId = e.currentTarget.getAttribute('data-case');
        button.textContent = 'En cours...';
        button.disabled = true;
        button.style.opacity = '0.7';

        // Save claimed case to local storage for analyst workflow
        try {
          const myCases = JSON.parse(localStorage.getItem('vigilia_my_cases') || '[]');
          if (!myCases.includes(caseId)) {
            myCases.push(caseId);
            localStorage.setItem('vigilia_my_cases', JSON.stringify(myCases));
          }
        } catch (_) {}

        setTimeout(() => {
          button.textContent = 'Assigné ✓';
          button.style.backgroundColor = '#DCFCE7';
          button.style.color = '#15803D';
          button.style.borderColor = '#86EFAC';
          
          showToast(`Dossier assigné avec succès à Aïcha El Khadiri. Redirection...`);
          setTimeout(() => {
            window.location.href = `case-investigation.html?caseId=${encodeURIComponent(caseId)}`;
          }, 600);
        }, 400);
      });
    });
  }
  attachClaimHandlers();

  // ── 6. Keyboard Shortcut [Q] to go to Review Queue ────────────────
  document.addEventListener('keydown', (e) => {
    if ((e.key === 'q' || e.key === 'Q') && !['INPUT', 'TEXTAREA'].includes(document.activeElement.tagName)) {
      e.preventDefault();
      const cta = document.querySelector('.ao-cta-review-queue');
      if (cta) {
        cta.click();
      } else {
        window.location.href = 'review-queue.html';
      }
    }
  });

  // ── 7. Toast Notification Utility ─────────────────────────────────
  function showToast(msg) {
    let toast = document.getElementById('aoToast');
    if (!toast) {
      toast = document.createElement('div');
      toast.id = 'aoToast';
      toast.style.position = 'fixed';
      toast.style.bottom = '24px';
      toast.style.right = '24px';
      toast.style.backgroundColor = '#0F172A';
      toast.style.color = '#FFFFFF';
      toast.style.fontSize = '0.84rem';
      toast.style.fontWeight = '500';
      toast.style.padding = '12px 20px';
      toast.style.borderRadius = '10px';
      toast.style.boxShadow = '0 10px 25px -5px rgba(0, 0, 0, 0.2)';
      toast.style.zIndex = '9999';
      toast.style.transition = 'all 0.25s ease';
      toast.style.transform = 'translateY(20px)';
      toast.style.opacity = '0';
      document.body.appendChild(toast);
    }
    toast.textContent = msg;
    toast.style.transform = 'translateY(0)';
    toast.style.opacity = '1';

    setTimeout(() => {
      toast.style.transform = 'translateY(20px)';
      toast.style.opacity = '0';
    }, 3000);
  }
});
