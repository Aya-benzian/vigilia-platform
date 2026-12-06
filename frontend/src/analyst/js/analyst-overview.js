/**
 * Vigilia Platform — Human Analyst Overview Controller
 * 100% Connected to Real Backend Microservices (no hardcoded or synthetic fallback data):
 *  - Auth Profile:     GET  /api/v1/auth/me                    (auth-service)
 *  - Analyst Overview: GET  /api/v1/risk/reviews/overview      (risk-management-service)
 *  - Claim Case:       POST /api/v1/risk/reviews/{id}/claim    (risk-management-service)
 *  - Tx Enrichment:    GET  /api/v1/transactions/{id}          (transaction-service)
 *  - Customer Lookup:  GET  /api/v1/customers/{id}             (customer-service)
 *  - Notifications:    GET  /api/v1/notifications/unread-count (notification-service)
 *                      GET  /api/v1/notifications?size=5       (notification-service)
 */

import { apiClient } from '../../js/api-client.js';
import { VigiliaAuth } from '../../js/auth.js';
import '../../js/components/analyst/sidebar.js';
import '../../js/components/analyst/top-navbar.js';

document.addEventListener('DOMContentLoaded', async () => {
  // ── 1. Enforce Role Authorization ─────────────────────────────────
  if (!VigiliaAuth.requireAuth(['ANALYST', 'ADMIN'])) {
    return;
  }

  // ── 2. State ──────────────────────────────────────────────────────
  let currentUser = VigiliaAuth.getUser() || {};
  let displayName = 'Analyst';
  let activeTrendDays = 7;
  let allQueueItems = [];
  let lastTrendPoints = [];
  let isApiOnline = false;
  let latestModelVersion = null;
  const txCache = new Map();
  const customerCache = new Map();

  // ── 3. Utilities & Formatters ─────────────────────────────────────
  const escapeHtml = (str) => {
    if (str == null) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  };

  const formatNameFromEmail = (email) => {
    if (!email || typeof email !== 'string') return 'Analyst';
    const local = email.split('@')[0] || 'Analyst';
    return local
      .split(/[._-]+/)
      .filter(Boolean)
      .map(part => part.charAt(0).toUpperCase() + part.slice(1).toLowerCase())
      .join(' ') || 'Analyst';
  };

  const getInitials = (name) => {
    const parts = (name || 'AN').trim().split(/\s+/).filter(Boolean);
    if (parts.length >= 2) {
      return (parts[0][0] + parts[1][0]).toUpperCase();
    }
    return (parts[0] || 'AN').slice(0, 2).toUpperCase();
  };

  const formatRoleLabel = (role) => {
    const r = (role || '').toUpperCase().replace('ROLE_', '');
    if (r === 'ADMIN') return 'Administrator';
    if (r === 'ANALYST') return 'Fraud Analyst';
    return r || 'Analyst';
  };

  const formatAmount = (amt, curr) => {
    if (amt == null || Number.isNaN(Number(amt))) return '—';
    const num = Number(amt);
    if (!curr) {
      return new Intl.NumberFormat('en-US', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2
      }).format(num);
    }
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: curr,
      maximumFractionDigits: 2
    }).format(num);
  };

  const formatRelativeTime = (isoStr) => {
    if (!isoStr) return '—';
    const ts = new Date(isoStr).getTime();
    if (Number.isNaN(ts)) return '—';
    const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
    if (diffSec < 60) return 'Just now';
    const diffMin = Math.floor(diffSec / 60);
    if (diffMin < 60) return `${diffMin}m ago`;
    const diffHours = Math.floor(diffMin / 60);
    if (diffHours < 24) return `${diffHours}h ago`;
    const diffDays = Math.floor(diffHours / 24);
    if (diffDays < 7) return `${diffDays}d ago`;
    return new Date(ts).toLocaleDateString('en-US', { day: '2-digit', month: 'short' });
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

  const formatAxisVal = (val) => {
    if (val >= 1000) {
      const k = val / 1000;
      return Number.isInteger(k) ? `${k}k` : `${k.toFixed(1)}k`;
    }
    return String(val);
  };

  const computeNiceMax = (rawMax) => {
    if (rawMax <= 0) return 3;
    const minStep = Math.ceil(rawMax / 3);
    const magnitude = Math.pow(10, Math.floor(Math.log10(minStep)));
    const normalized = minStep / magnitude;
    let niceStep;
    if (normalized <= 1) niceStep = 1 * magnitude;
    else if (normalized <= 2) niceStep = 2 * magnitude;
    else if (normalized <= 5) niceStep = 5 * magnitude;
    else niceStep = 10 * magnitude;
    return niceStep * 3;
  };

  const buildSmoothPath = (xs, ys) => {
    if (!xs.length) return '';
    let d = `M ${xs[0].toFixed(1)} ${ys[0].toFixed(1)}`;
    for (let i = 1; i < xs.length; i++) {
      const cx = ((xs[i - 1] + xs[i]) / 2).toFixed(1);
      d += ` C ${cx} ${ys[i - 1].toFixed(1)}, ${cx} ${ys[i].toFixed(1)}, ${xs[i].toFixed(1)} ${ys[i].toFixed(1)}`;
    }
    return d;
  };

  const showToast = (msg, isError = false) => {
    let toast = document.getElementById('aoToast');
    if (!toast) {
      toast = document.createElement('div');
      toast.id = 'aoToast';
      toast.style.position = 'fixed';
      toast.style.bottom = '24px';
      toast.style.right = '24px';
      toast.style.fontSize = '0.84rem';
      toast.style.fontWeight = '600';
      toast.style.padding = '12px 20px';
      toast.style.borderRadius = '10px';
      toast.style.boxShadow = '0 10px 25px -5px rgba(0, 0, 0, 0.2)';
      toast.style.zIndex = '9999';
      toast.style.transition = 'all 0.25s ease';
      toast.style.transform = 'translateY(20px)';
      toast.style.opacity = '0';
      document.body.appendChild(toast);
    }
    toast.style.backgroundColor = isError ? '#991b1b' : '#0F172A';
    toast.style.color = '#FFFFFF';
    toast.textContent = msg;
    toast.style.transform = 'translateY(0)';
    toast.style.opacity = '1';

    clearTimeout(toast._timer);
    toast._timer = setTimeout(() => {
      toast.style.transform = 'translateY(20px)';
      toast.style.opacity = '0';
    }, 3200);
  };

  // ── 4. Live UTC Clock & Status Pill ───────────────────────────────
  const clockEl = document.getElementById('aoUtcClock');
  const statusPillEl = document.getElementById('aoStatusPill');
  const statusDotEl = document.getElementById('aoStatusDot');

  function updateUtcClock() {
    const now = new Date();
    const utcHours = String(now.getUTCHours()).padStart(2, '0');
    const utcMins = String(now.getUTCMinutes()).padStart(2, '0');
    const utcSecs = String(now.getUTCSeconds()).padStart(2, '0');
    const timeStr = `${utcHours}:${utcMins}:${utcSecs} UTC`;

    if (clockEl) {
      if (isApiOnline) {
        const ver = latestModelVersion ? ` (${latestModelVersion})` : '';
        clockEl.textContent = `ML System Active${ver} • ${timeStr}`;
      } else {
        clockEl.textContent = `API Pending • ${timeStr}`;
      }
    }
    if (statusPillEl && statusDotEl) {
      if (isApiOnline) {
        statusPillEl.style.background = '#ecfdf5';
        statusPillEl.style.color = '#059669';
        statusPillEl.style.borderColor = '#a7f3d0';
        statusDotEl.className = 'cst-status-dot live-pulse green';
      } else {
        statusPillEl.style.background = '#fffbeb';
        statusPillEl.style.color = '#b45309';
        statusPillEl.style.borderColor = '#fde68a';
        statusDotEl.className = 'cst-status-dot danger live-pulse';
      }
    }
  }
  setInterval(updateUtcClock, 1000);
  updateUtcClock();

  // ── 5. Sync Hero Greeting with Shared Analyst Navbar Profile ───────
  function applyUserGreeting(user) {
    if (!user) return;
    currentUser = { ...currentUser, ...user };
    displayName = user.fullName || user.name || user.username || formatNameFromEmail(user.email);
    const firstName = displayName.split(/\s+/)[0] || displayName;
    const greetEl = document.getElementById('aoGreetingTitle');
    if (greetEl) greetEl.textContent = `Hello, ${firstName}`;
  }

  applyUserGreeting(currentUser);
  window.addEventListener('vigilia:analyst-profile', (e) => {
    if (e.detail) applyUserGreeting(e.detail);
  });

  // ── 7. Render KPI Cards ───────────────────────────────────────────
  function renderKpis(kpis) {
    if (!kpis) return;

    const criticalCount = Number(kpis.criticalCasesCount ?? 0);
    const overdueCount = Number(kpis.overdueCasesCount ?? 0);
    const myClaimedCount = Number(kpis.myClaimedCasesCount ?? 0);
    const openCount = Number(kpis.openCasesCount ?? 0);
    const totalActiveCount = Number(kpis.totalActiveCasesCount ?? 0);
    const resolvedToday = Number(kpis.resolvedTodayCount ?? 0);
    const resolvedYesterday = Number(kpis.resolvedYesterdayCount ?? 0);
    const totalResolved = Number(kpis.totalResolvedCount ?? 0);
    const totalCases = Number(kpis.totalCasesCount ?? 0);
    const resolutionRatePct = Number(kpis.resolutionRatePct ?? 0);
    const slaCompliancePct = Number(kpis.slaCompliancePct ?? 0);
    const totalEvaluated = Number(kpis.totalEvaluatedCount ?? 0);
    const pendingEvaluations = Number(kpis.pendingEvaluationsCount ?? 0);
    const rejectedEvaluations = Number(kpis.rejectedEvaluationsCount ?? 0);
    latestModelVersion = kpis.modelVersion || null;

    // Card 1: Critical Cases (<= 30 min)
    const critVal = document.getElementById('aoKpiCriticalVal');
    const critFooter = document.getElementById('aoKpiCriticalFooter');
    const critDot = document.getElementById('aoKpiCriticalDot');
    const critDesc = document.getElementById('aoKpiCriticalDesc');
    if (critVal) critVal.textContent = criticalCount.toLocaleString('en-US');
    if (critFooter && critDot && critDesc) {
      if (criticalCount > 0) {
        critFooter.className = 'cst-metric-footer danger';
        critDot.className = 'cst-status-dot danger live-pulse';
        critDesc.textContent = overdueCount > 0
          ? `${overdueCount} SLA expired • Priority`
          : `${openCount} open case(s) • Priority`;
      } else {
        critFooter.className = 'cst-metric-footer positive';
        critDot.className = 'cst-status-dot ready';
        critDesc.textContent = 'No urgent critical cases';
      }
    }

    // Card 2: My Active Cases
    const activeVal = document.getElementById('aoKpiActiveVal');
    const activeFooter = document.getElementById('aoKpiActiveFooter');
    const activeDot = document.getElementById('aoKpiActiveDot');
    const activeDesc = document.getElementById('aoKpiActiveDesc');
    if (activeVal) activeVal.textContent = myClaimedCount.toLocaleString('en-US');
    if (activeFooter && activeDot && activeDesc) {
      activeFooter.className = openCount > 0 ? 'cst-metric-footer warning' : 'cst-metric-footer neutral';
      activeDot.className = openCount > 0 ? 'cst-status-dot neutral' : 'cst-status-dot ready';
      activeDesc.textContent = `${openCount} unassigned • ${totalActiveCount} active`;
    }

    // Card 3: Resolved Today
    const resVal = document.getElementById('aoKpiResolvedVal');
    const resFooter = document.getElementById('aoKpiResolvedFooter');
    const resDot = document.getElementById('aoKpiResolvedDot');
    const resDesc = document.getElementById('aoKpiResolvedDesc');
    if (resVal) resVal.textContent = resolvedToday.toLocaleString('en-US');
    if (resFooter && resDot && resDesc) {
      const delta = resolvedToday - resolvedYesterday;
      if (resolvedToday === 0 && resolvedYesterday === 0) {
        resFooter.className = 'cst-metric-footer neutral';
        resDot.className = 'cst-status-dot neutral';
        resDesc.textContent = `${totalResolved.toLocaleString('en-US')} resolved total`;
      } else {
        resFooter.className = delta >= 0 ? 'cst-metric-footer positive' : 'cst-metric-footer warning';
        resDot.className = delta >= 0 ? 'cst-status-dot ready' : 'cst-status-dot neutral';
        resDesc.textContent = `${delta >= 0 ? '↑ +' : '↓ '}${delta} vs yesterday (${totalResolved} total)`;
      }
    }

    // Card 4: Resolution Rate
    const rateVal = document.getElementById('aoResolutionVal');
    const rateFooter = document.getElementById('aoKpiRateFooter');
    const rateDot = document.getElementById('aoKpiRateDot');
    const rateDesc = document.getElementById('aoKpiRateDesc');
    if (rateVal) rateVal.textContent = `${Math.round(resolutionRatePct)}%`;
    if (rateFooter && rateDot && rateDesc) {
      if (totalCases === 0) {
        rateFooter.className = 'cst-metric-footer neutral';
        rateDot.className = 'cst-status-dot neutral';
        rateDesc.textContent = 'No open review cases';
      } else if (totalResolved === 0) {
        rateFooter.className = 'cst-metric-footer warning';
        rateDot.className = 'cst-status-dot neutral';
        rateDesc.textContent = `0/${totalCases} resolved • Queue open`;
      } else {
        rateFooter.className = slaCompliancePct >= 80 ? 'cst-metric-footer positive' : 'cst-metric-footer warning';
        rateDot.className = slaCompliancePct >= 80 ? 'cst-status-dot ready' : 'cst-status-dot neutral';
        rateDesc.textContent = `${Math.round(slaCompliancePct)}% SLA met (${totalResolved}/${totalCases})`;
      }
    }

    // Card 5: ML Evaluations
    const evalVal = document.getElementById('aoKpiEvaluatedVal');
    const evalFooter = document.getElementById('aoKpiEvaluatedFooter');
    const evalDot = document.getElementById('aoKpiEvaluatedDot');
    const evalDesc = document.getElementById('aoKpiEvaluatedDesc');
    if (evalVal) evalVal.textContent = totalEvaluated.toLocaleString('en-US');
    if (evalFooter && evalDot && evalDesc) {
      if (totalEvaluated === 0) {
        evalFooter.className = 'cst-metric-footer neutral';
        evalDot.className = 'cst-status-dot neutral';
        evalDesc.textContent = 'No ML evaluations';
      } else if (rejectedEvaluations > 0 || pendingEvaluations > 0) {
        evalFooter.className = 'cst-metric-footer warning';
        evalDot.className = 'cst-status-dot neutral';
        evalDesc.textContent = `${rejectedEvaluations.toLocaleString('en-US')} rejected • ${pendingEvaluations.toLocaleString('en-US')} in review`;
      } else {
        evalFooter.className = 'cst-metric-footer positive';
        evalDot.className = 'cst-status-dot ready';
        evalDesc.textContent = '100% model approved';
      }
    }
  }

  // ── 8 & 9. Dynamic Responsive Dual-Line SVG Chart Renderer ────────
  function renderDualLineSvgChart({
    svgId,
    gridGroupId,
    yIds,
    blueLineId,
    blueAreaId,
    orangeLineId,
    orangeAreaId,
    bluePointsId,
    orangePointsId,
    xAxisId,
    emptyLabelId,
    defaultW,
    defaultH,
    points,
    getBlueVal,
    getOrangeVal,
    getLabel,
    blueTooltip,
    orangeTooltip,
    orangeRadius = 3.5,
    xFontSize = 11
  }) {
    const svg = document.getElementById(svgId);
    const gridGroup = document.getElementById(gridGroupId);
    const blueLine = document.getElementById(blueLineId);
    const blueArea = document.getElementById(blueAreaId);
    const orangeLine = document.getElementById(orangeLineId);
    const orangeArea = document.getElementById(orangeAreaId);
    const bluePtsEl = document.getElementById(bluePointsId);
    const orangePtsEl = document.getElementById(orangePointsId);
    const xAxisEl = document.getElementById(xAxisId);
    const emptyLabel = document.getElementById(emptyLabelId);

    const w = Math.max(260, Math.round(svg?.clientWidth || defaultW));
    const h = Math.max(130, Math.round(svg?.clientHeight || defaultH));
    if (svg) svg.setAttribute('viewBox', `0 0 ${w} ${h}`);

    const padLeft = 36;
    const padRight = 18;
    const yTop = 14;
    const yBottom = Math.max(yTop + 48, h - 26);
    const plotHeight = yBottom - yTop;
    const xStart = padLeft + 16;
    const xEnd = Math.max(xStart + 40, w - padRight);
    const gridRight = w - 6;

    const tickRatios = [1, 2 / 3, 1 / 3, 0];
    const tickYs = tickRatios.map(r => yBottom - r * plotHeight);

    if (gridGroup) {
      gridGroup.innerHTML = tickYs.map((ty, idx) => `
        <line x1="${padLeft}" y1="${ty.toFixed(1)}" x2="${gridRight}" y2="${ty.toFixed(1)}" stroke="${idx === 3 ? '#e2e8f0' : '#f1f5f9'}" stroke-width="1"></line>
      `).join('');
    }

    if (emptyLabel) {
      emptyLabel.setAttribute('x', ((padLeft + gridRight) / 2).toFixed(1));
      emptyLabel.setAttribute('y', ((yTop + yBottom) / 2 + 4).toFixed(1));
    }

    if (!Array.isArray(points) || points.length === 0) {
      if (emptyLabel) emptyLabel.style.display = 'block';
      return;
    }

    const dataPts = points.slice(0, 7);
    const maxRaw = Math.max(
      ...dataPts.map(p => Math.max(Number(getBlueVal(p) || 0), Number(getOrangeVal(p) || 0))),
      0
    );
    const yMax = computeNiceMax(maxRaw);

    const yTicks = [0, yMax / 3, (2 * yMax) / 3, yMax].map(v => Math.round(v));
    yIds.forEach((id, i) => {
      const el = document.getElementById(id);
      if (el) {
        el.setAttribute('x', String(padLeft - 7));
        el.setAttribute('y', (tickYs[3 - i] + 4).toFixed(1));
        el.textContent = formatAxisVal(yTicks[i]);
      }
    });

    const toY = (val) => yBottom - (Math.min(yMax, Math.max(0, val)) / yMax) * plotHeight;
    const count = dataPts.length;
    const usedXs = dataPts.map((_, idx) =>
      count <= 1 ? (xStart + xEnd) / 2 : xStart + (idx * (xEnd - xStart)) / (count - 1)
    );
    const blueYs = dataPts.map(p => toY(Number(getBlueVal(p) || 0)));
    const orangeYs = dataPts.map(p => toY(Number(getOrangeVal(p) || 0)));

    const blueD = buildSmoothPath(usedXs, blueYs);
    const orangeD = buildSmoothPath(usedXs, orangeYs);

    if (blueLine) blueLine.setAttribute('d', blueD);
    if (blueArea) blueArea.setAttribute('d', `${blueD} L ${usedXs[usedXs.length - 1].toFixed(1)} ${yBottom.toFixed(1)} L ${usedXs[0].toFixed(1)} ${yBottom.toFixed(1)} Z`);
    if (orangeLine) orangeLine.setAttribute('d', orangeD);
    if (orangeArea) orangeArea.setAttribute('d', `${orangeD} L ${usedXs[usedXs.length - 1].toFixed(1)} ${yBottom.toFixed(1)} L ${usedXs[0].toFixed(1)} ${yBottom.toFixed(1)} Z`);

    if (bluePtsEl) {
      bluePtsEl.innerHTML = dataPts.map((p, idx) => `
        <circle cx="${usedXs[idx].toFixed(1)}" cy="${blueYs[idx].toFixed(1)}" r="3.5" fill="#1e3a5f">
          <title>${escapeHtml(getLabel(p))}: ${Number(getBlueVal(p) || 0)} ${blueTooltip}</title>
        </circle>
      `).join('');
    }
    if (orangePtsEl) {
      orangePtsEl.innerHTML = dataPts.map((p, idx) => `
        <circle cx="${usedXs[idx].toFixed(1)}" cy="${orangeYs[idx].toFixed(1)}" r="${orangeRadius}" fill="#c25e2e">
          <title>${escapeHtml(getLabel(p))}: ${Number(getOrangeVal(p) || 0)} ${orangeTooltip}</title>
        </circle>
      `).join('');
    }
    if (xAxisEl) {
      const labelY = Math.max(yBottom + 16, h - 7);
      xAxisEl.innerHTML = dataPts.map((p, idx) => `
        <text x="${usedXs[idx].toFixed(1)}" y="${labelY}" text-anchor="middle" font-size="${xFontSize}" fill="#64748b" font-weight="600" font-family="Inter, sans-serif">${escapeHtml(getLabel(p))}</text>
      `).join('');
    }
    if (emptyLabel) {
      emptyLabel.style.display = maxRaw === 0 ? 'block' : 'none';
    }
  }

  function renderTrendChart(points) {
    lastTrendPoints = Array.isArray(points) ? points : [];
    const formatBucketLabel = (p) => {
      const refDate = p.bucketStart ? new Date(p.bucketStart) : new Date();
      return refDate.toLocaleDateString('en-US', { day: '2-digit', month: 'short', timeZone: 'UTC' });
    };

    renderDualLineSvgChart({
      svgId: 'aoTrendSvg',
      gridGroupId: 'trendGridLines',
      yIds: ['aoTrendY0', 'aoTrendY1', 'aoTrendY2', 'aoTrendY3'],
      blueLineId: 'trendBlueLine',
      blueAreaId: 'trendBlueArea',
      orangeLineId: 'trendOrangeLine',
      orangeAreaId: 'trendOrangeArea',
      bluePointsId: 'trendBluePoints',
      orangePointsId: 'trendOrangePoints',
      xAxisId: 'trendXAxis',
      emptyLabelId: 'aoTrendEmptyLabel',
      defaultW: 640,
      defaultH: 195,
      points: lastTrendPoints,
      getBlueVal: (p) => p.totalCount,
      getOrangeVal: (p) => p.resolvedCount,
      getLabel: formatBucketLabel,
      blueTooltip: 'evaluation(s)',
      orangeTooltip: 'decision(s)',
      orangeRadius: 3.5,
      xFontSize: 11
    });
  }

  // Re-fit trend chart cleanly on container resize (window resize or sidebar toggle)
  if (typeof ResizeObserver !== 'undefined') {
    let resizeRaf = 0;
    const chartResizeObserver = new ResizeObserver(() => {
      if (resizeRaf) cancelAnimationFrame(resizeRaf);
      resizeRaf = requestAnimationFrame(() => {
        if (lastTrendPoints.length) renderTrendChart(lastTrendPoints);
      });
    });
    const trendSvgEl = document.getElementById('aoTrendSvg');
    if (trendSvgEl) chartResizeObserver.observe(trendSvgEl);
  }

  // ── 9A. Render ML Triage Split (Donut Chart) ──────────────────────
  function renderTriageDonut(kpis) {
    if (!kpis) return;

    const approved = Number(kpis.approvedEvaluationsCount ?? 0);
    const pending = Number(kpis.pendingEvaluationsCount ?? 0);
    const rejected = Number(kpis.rejectedEvaluationsCount ?? 0);
    const total = Math.max(0, Number(kpis.totalEvaluatedCount ?? (approved + pending + rejected)));

    const totalEl = document.getElementById('aoDonutTotalVal');
    if (totalEl) totalEl.textContent = total.toLocaleString('en-US');

    const circumference = 2 * Math.PI * 52; // r = 52 -> 326.73
    const segDefs = [
      { id: 'aoDonutApprovedSeg', val: approved, pctId: 'aoTriageApprovedPct', cntId: 'aoTriageApprovedCnt' },
      { id: 'aoDonutPendingSeg',  val: pending,  pctId: 'aoTriagePendingPct',  cntId: 'aoTriagePendingCnt' },
      { id: 'aoDonutRejectedSeg', val: rejected, pctId: 'aoTriageRejectedPct', cntId: 'aoTriageRejectedCnt' }
    ];

    const sumParts = approved + pending + rejected;
    const denom = sumParts > 0 ? sumParts : 0;

    if (denom === 0) {
      segDefs.forEach(({ id, pctId, cntId }) => {
        const seg = document.getElementById(id);
        if (seg) {
          seg.setAttribute('stroke-dasharray', `0 ${circumference.toFixed(2)}`);
          seg.setAttribute('stroke-dashoffset', '0');
        }
        const pctEl = document.getElementById(pctId);
        const cntEl = document.getElementById(cntId);
        if (pctEl) pctEl.textContent = '0%';
        if (cntEl) cntEl.textContent = '(0)';
      });
      return;
    }

    const nonZero = segDefs.filter(s => s.val > 0);
    const gap = nonZero.length > 1 ? 3 : 0;
    const usable = circumference - gap * nonZero.length;

    // Ensure tiny non-zero slices (e.g. 1 pending out of 2,000) remain visible on the ring
    const minArc = 5;
    const rawArcs = segDefs.map(s => (s.val > 0 ? Math.max(minArc, (s.val / denom) * usable) : 0));
    const arcTotal = rawArcs.reduce((acc, a) => acc + a, 0);
    const scale = arcTotal > usable ? usable / arcTotal : 1;

    let offset = 0;
    segDefs.forEach((s, idx) => {
      const seg = document.getElementById(s.id);
      const pctEl = document.getElementById(s.pctId);
      const cntEl = document.getElementById(s.cntId);
      const rawPct = (s.val / denom) * 100;
      const pctStr = s.val > 0 && rawPct < 1 ? '<1%' : `${Math.round(rawPct)}%`;

      if (pctEl) pctEl.textContent = pctStr;
      if (cntEl) cntEl.textContent = `(${s.val.toLocaleString('en-US')})`;

      if (seg) {
        const arcLen = s.val > 0 ? rawArcs[idx] * scale : 0;
        seg.setAttribute('stroke-dasharray', `${arcLen.toFixed(2)} ${circumference.toFixed(2)}`);
        seg.setAttribute('stroke-dashoffset', (-offset).toFixed(2));
        if (s.val > 0) offset += arcLen + gap;
      }
    });
  }

  // ── 9B. Render SLA Health & Triggers (Segmented & Meter Bars) ─────
  function renderQueueHealth(kpis, queueItems) {
    const items = Array.isArray(queueItems) ? queueItems : [];
    const totalActive = Number(kpis?.totalActiveCasesCount ?? items.length);
    const totalResolved = Number(kpis?.totalResolvedCount ?? 0);
    const slaCompliance = Number(kpis?.slaCompliancePct ?? 0);

    const slaTagEl = document.getElementById('aoSlaComplianceTag');
    if (slaTagEl) {
      slaTagEl.textContent = totalResolved > 0 ? `SLA ${Math.round(slaCompliance)}%` : 'Active queue';
    }

    const totalLabelEl = document.getElementById('aoActiveQueueTotalLabel');
    if (totalLabelEl) {
      totalLabelEl.textContent = `${totalActive.toLocaleString('en-US')} active`;
    }

    let expired = 0;
    let urgent = 0;
    let healthy = 0;
    let ambiguous = 0;
    let highRisk = 0;
    let transfers = 0;
    let purchases = 0;

    const nowMs = Date.now();
    items.forEach(c => {
      const slaMs = c.slaDueAt ? new Date(c.slaDueAt).getTime() : nowMs;
      const remSec = Math.floor((slaMs - nowMs) / 1000);
      if (remSec <= 0) expired++;
      else if (remSec <= 1800 || c.priority === 'CRITICAL') urgent++;
      else healthy++;

      const uncertainty = c.uncertainty != null ? Number(c.uncertainty) : 0;
      const reason = String(c.decisionReason || '');
      const isAmbig = uncertainty >= 0.15 || reason.includes('UNCERTAINTY') || reason.includes('AMBIGUOUS');
      if (isAmbig) ambiguous++;
      else highRisk++;

      if ((c.transactionType || '').toUpperCase() === 'PURCHASE') purchases++;
      else transfers++;
    });

    if (kpis && totalActive > 0) {
      expired = Number(kpis.overdueCasesCount ?? 0);
      urgent = Math.max(0, Number(kpis.criticalCasesCount ?? 0) - expired);
      healthy = Math.max(0, totalActive - expired - urgent);
    }

    const slaTotal = Math.max(1, expired + urgent + healthy);
    const setWidth = (id, count, denom) => {
      const el = document.getElementById(id);
      if (el) el.style.width = count > 0 ? `${Math.max(4, (count / denom) * 100).toFixed(1)}%` : '0%';
    };

    if (expired + urgent + healthy === 0) {
      setWidth('aoSlaSegExpired', 0, 1);
      setWidth('aoSlaSegCritical', 0, 1);
      setWidth('aoSlaSegHealthy', 0, 1);
    } else {
      setWidth('aoSlaSegExpired', expired, slaTotal);
      setWidth('aoSlaSegCritical', urgent, slaTotal);
      setWidth('aoSlaSegHealthy', healthy, slaTotal);
    }

    const setText = (id, txt) => {
      const el = document.getElementById(id);
      if (el) el.textContent = txt;
    };
    setText('aoSlaExpiredCnt', expired.toLocaleString('en-US'));
    const hasFullTriggers = kpis
      && kpis.ambiguousActiveCount != null
      && kpis.highRiskActiveCount != null
      && kpis.transferActiveCount != null
      && kpis.purchaseActiveCount != null;

    const trigAmbiguous = hasFullTriggers ? Number(kpis.ambiguousActiveCount) : ambiguous;
    const trigHighRisk = hasFullTriggers ? Number(kpis.highRiskActiveCount) : highRisk;
    const trigTransfers = hasFullTriggers ? Number(kpis.transferActiveCount) : transfers;
    const trigPurchases = hasFullTriggers ? Number(kpis.purchaseActiveCount) : purchases;
    const trigBaseCount = hasFullTriggers ? (trigAmbiguous + trigHighRisk) : items.length;

    setText('aoSlaUrgentCnt', urgent.toLocaleString('en-US'));
    setText('aoSlaHealthyCnt', healthy.toLocaleString('en-US'));
    setText(
      'aoTrigSampleTag',
      hasFullTriggers
        ? `${totalActive.toLocaleString('en-US')} active`
        : `${items.length} case${items.length === 1 ? '' : 's'}`
    );

    const trigTotal = Math.max(1, trigAmbiguous + trigHighRisk);
    setWidth('aoTrigAmbiguousBar', trigAmbiguous, trigBaseCount ? trigTotal : 1);
    setWidth('aoTrigHighRiskBar', trigHighRisk, trigBaseCount ? trigTotal : 1);
    setText('aoTrigAmbiguousVal', trigAmbiguous.toLocaleString('en-US'));
    setText('aoTrigHighRiskVal', trigHighRisk.toLocaleString('en-US'));

    const domTotal = Math.max(1, trigTransfers + trigPurchases);
    setWidth('aoTrigTransferBar', trigTransfers, trigBaseCount ? domTotal : 1);
    setWidth('aoTrigPurchaseBar', trigPurchases, trigBaseCount ? domTotal : 1);
    setText('aoTrigDomainVal', `${trigTransfers.toLocaleString('en-US')} / ${trigPurchases.toLocaleString('en-US')}`);
  }

  // ── 10. Render Recent Activity (Filtered: Cases & Alerts Only) ────
  function renderRecentActivity(items) {
    const container = document.getElementById('aoRecentActivityList');
    if (!container) return;

    const meaningful = (Array.isArray(items) ? items : []).filter(item => {
      const ev = (item.eventType || '').toUpperCase();
      const dec = (item.decision || '').toUpperCase();
      if (ev === 'ANALYST_DECISION' || ev === 'CASE_CLAIMED' || ev === 'CASE_OPENED') return true;
      return dec === 'REJECTED' || dec === 'PENDING_REVIEW';
    });

    if (meaningful.length === 0) {
      container.innerHTML = `
        <div class="ao-empty-state">
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" style="opacity: 0.5;">
            <polyline points="22 12 18 12 15 21 9 3 6 12 2 12"/>
          </svg>
          <span>No recent human decisions or critical alerts.</span>
        </div>
      `;
      return;
    }

    const formatReasonText = (raw) => {
      if (!raw) return 'Queue review event';
      const cleaned = String(raw).trim();
      const map = {
        AMOUNT_DEVIATION_ALERT: 'Amount Deviation Alert',
        HIGH_UNCERTAINTY_NEW_DEVICE: 'High Uncertainty · New Device',
        CONFIRMED_FRAUD_PATTERN: 'Confirmed Fraud Pattern',
        FALLBACK_ML_FAILURE: 'ML Fallback Review',
        HIGH_RISK_SCORE: 'High Risk Score'
      };
      if (map[cleaned]) return map[cleaned];
      if (/^[A-Z0-9_]+$/.test(cleaned)) {
        return cleaned
          .toLowerCase()
          .split('_')
          .filter(Boolean)
          .map(w => w.charAt(0).toUpperCase() + w.slice(1))
          .join(' ');
      }
      return cleaned;
    };

    container.innerHTML = meaningful.slice(0, 5).map(item => {
      const decision = (item.decision || '').toUpperCase();
      const eventType = (item.eventType || '').toUpperCase();
      const txShort = item.transactionId ? `TX-${String(item.transactionId).slice(0, 8).toUpperCase()}` : 'TX';
      const title = item.caseNumber ? `Case ${item.caseNumber}` : `Transaction ${txShort}`;
      const href = item.caseId
        ? `case-investigation.html?caseId=${encodeURIComponent(item.caseId)}`
        : 'decision-history.html';

      let toneClass = 'amber';
      let iconSvg = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><polyline points="12 7 12 12 15 14"/></svg>`;
      let actionLabel = 'In Review';

      if (decision === 'APPROVED') {
        toneClass = 'green';
        iconSvg = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><polyline points="9 12 11 14 15 10"/></svg>`;
        actionLabel = eventType === 'ANALYST_DECISION' ? 'Approved · Analyst' : 'Approved · ML';
      } else if (decision === 'REJECTED') {
        toneClass = 'red';
        iconSvg = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><line x1="15" y1="9" x2="9" y2="15"/><line x1="9" y1="9" x2="15" y2="15"/></svg>`;
        actionLabel = eventType === 'ANALYST_DECISION' ? 'Rejected · Analyst' : 'Rejected · ML';
      } else if (decision === 'CLAIMED' || eventType === 'CASE_CLAIMED') {
        toneClass = 'blue';
        iconSvg = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><polyline points="16 11 18 13 22 9"/></svg>`;
        actionLabel = 'Claimed';
      } else {
        toneClass = 'amber';
        actionLabel = 'Pending Review';
      }

      const reasonText = formatReasonText(item.reason);

      return `
        <a href="${href}" class="cst-txn-item" style="text-decoration: none; color: inherit;">
          <div class="cst-txn-item-left">
            <div class="ao-act-icon ${toneClass}">${iconSvg}</div>
            <div class="ao-tl-details">
              <div class="ao-tl-head">
                <span class="ao-tl-name">${escapeHtml(title)}</span>
                <span class="ao-act-badge ${toneClass}">${escapeHtml(actionLabel)}</span>
              </div>
              <span class="ao-tl-action">${escapeHtml(reasonText)}</span>
            </div>
          </div>
          <span class="ao-tl-right">
            <span class="ao-tl-ago">${escapeHtml(formatRelativeTime(item.timestamp))}</span>
            <svg class="ao-tl-chevron" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 18 15 12 9 6"/></svg>
          </span>
        </a>
      `;
    }).join('');
  }

  // ── 11. Enrich & Render Priority Queue ────────────────────────────
  async function enrichQueueItems(items) {
    const topItems = items.slice(0, 10);

    await Promise.allSettled(
      topItems.map(async (item) => {
        if (item.transactionId && !txCache.has(item.transactionId)) {
          try {
            const txRes = await apiClient.get(`/api/v1/transactions/${encodeURIComponent(item.transactionId)}`);
            const tx = txRes?.data || txRes;
            if (tx) txCache.set(item.transactionId, tx);
          } catch (_) {
            // Optional enrichment if transaction-service is unreachable or record absent
          }
        }
        const txData = txCache.get(item.transactionId);
        const custId = item.customerId || txData?.customerId;
        if (custId && !customerCache.has(custId)) {
          try {
            const custRes = await apiClient.get(`/api/v1/customers/${encodeURIComponent(custId)}`);
            const cust = custRes?.data || custRes;
            if (cust) customerCache.set(custId, cust);
          } catch (_) {
            // Optional enrichment
          }
        }
      })
    );

    return topItems.map(item => {
      const tx = txCache.get(item.transactionId) || {};
      const custId = item.customerId || tx.customerId;
      const cust = custId ? customerCache.get(custId) : null;
      const shortCust = custId ? `Customer ${String(custId).slice(0, 6).toUpperCase()}` : 'Vigilia Customer';

      return {
        ...item,
        transactionType: item.transactionType || tx.type || 'TRANSFER',
        amount: tx.amount != null ? tx.amount : item.amount,
        currency: tx.currency || null,
        customerName: cust?.fullName || shortCust
      };
    });
  }

  function renderPriorityQueue(items) {
    const tbody = document.getElementById('aoPriorityQueueBody');
    if (!tbody) return;

    const searchInput = document.getElementById('analystTopSearch');
    const query = (searchInput?.value || '').trim().toLowerCase();

    const filtered = (items || []).filter(c => {
      if (!query) return true;
      return (c.caseNumber || '').toLowerCase().includes(query)
        || (c.transactionId || '').toLowerCase().includes(query)
        || (c.customerName || '').toLowerCase().includes(query)
        || (c.decisionReason || '').toLowerCase().includes(query)
        || (c.transactionType || '').toLowerCase().includes(query);
    });

    if (filtered.length === 0) {
      tbody.innerHTML = `
        <tr>
          <td colspan="7" style="text-align: center; padding: 28px 12px; color: #64748b;">
            ${query
              ? 'No cases match your search.'
              : 'No pending cases in the priority queue.'}
          </td>
        </tr>
      `;
      return;
    }

    const isMineCase = (c) =>
      c.status === 'CLAIMED' && c.assignedAnalystId && String(c.assignedAnalystId) === String(currentUser.userId);

    // Pin the analyst's own claimed investigations at the top, preserving SLA/priority order
    const sorted = [...filtered].sort((a, b) => Number(isMineCase(b)) - Number(isMineCase(a)));

    tbody.innerHTML = '';
    const displayRows = sorted.slice(0, 7);

    displayRows.forEach(c => {
      const tr = document.createElement('tr');
      const isPurchase = (c.transactionType || '').toUpperCase() === 'PURCHASE';
      const prob = c.fraudProbability != null ? Number(c.fraudProbability) : null;
      const uncertainty = c.uncertainty != null ? Number(c.uncertainty) : 0;
      const isAmbiguous = uncertainty >= 0.15 || (c.decisionReason || '').includes('UNCERTAINTY') || (c.decisionReason || '').includes('AMBIGUOUS');
      const caseNum = c.caseNumber || `VG-${String(c.caseId || '').slice(0, 4).toUpperCase()}`;

      const slaDueMs = c.slaDueAt ? new Date(c.slaDueAt).getTime() : Date.now();
      const remainingSecs = Math.max(0, Math.floor((slaDueMs - Date.now()) / 1000));
      const slaClass = remainingSecs <= 1800 ? 'ao-sla-red' : (remainingSecs <= 7200 ? 'ao-sla-orange' : 'ao-sla-green');

      let scoreHtml = '<span class="ao-score-pill ao-score-pill-yellow">—</span>';
      if (prob != null) {
        const scoreClass = prob >= 0.85
          ? 'ao-score-pill-red'
          : (prob >= 0.60 ? 'ao-score-pill-orange' : 'ao-score-pill-yellow');
        scoreHtml = `<span class="ao-score-pill ${scoreClass}">${prob.toFixed(4)}</span>`;
      }

      const isMine = isMineCase(c);
      const isClaimedOther = c.status === 'CLAIMED' && !isMine;
      const isWaitingForCustomer = c.status === 'WAITING_FOR_CUSTOMER';

      let actionHtml;
      if (isWaitingForCustomer) {
        actionHtml = `<a class="ao-btn-take" href="case-investigation.html?caseId=${encodeURIComponent(c.caseId)}" style="display:inline-block;text-decoration:none;">Awaiting customer</a>`;
      } else if (isMine) {
        actionHtml = `<a class="ao-btn-take" href="case-investigation.html?caseId=${encodeURIComponent(c.caseId)}" style="display:inline-block;text-decoration:none;">Continue</a>`;
      } else if (isClaimedOther) {
        actionHtml = `<button class="ao-btn-take" type="button" disabled style="opacity:0.55;cursor:not-allowed;">Assigned</button>`;
      } else {
        actionHtml = `<button class="ao-btn-take ao-btn-claim" data-case="${escapeHtml(c.caseId)}" data-casenum="${escapeHtml(caseNum)}" type="button">Claim</button>`;
      }

      tr.innerHTML = `
        <td class="ao-case-code">
          <a href="case-investigation.html?caseId=${encodeURIComponent(c.caseId)}">${escapeHtml(caseNum)}</a>${isMine ? '<span class="ao-mine-badge">Yours</span>' : ''}
          <div style="font-size: 0.72rem; color: #64748b; font-family: inherit; font-weight: 500;">${escapeHtml(c.customerName)}</div>
        </td>
        <td>
          <span class="ao-tag-domain ${isPurchase ? 'ao-tag-purchase' : 'ao-tag-transfer'}">
            ${isPurchase
              ? `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><circle cx="9" cy="21" r="1"></circle><circle cx="20" cy="21" r="1"></circle><path d="M1 1h4l2.68 13.39a2 2 0 0 0 2 1.61h9.72a2 2 0 0 0 2-1.61L23 6H6"></path></svg> Purchase`
              : `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="m17 2 4 4-4 4"></path><path d="M3 11v-1a4 4 0 0 1 4-4h14"></path><path d="m7 22-4-4 4-4"></path><path d="M21 13v1a4 4 0 0 1-4 4H3"></path></svg> Transfer`
            }
          </span>
        </td>
        <td class="ao-amount-val">${escapeHtml(formatAmount(c.amount, c.currency))}</td>
        <td>${scoreHtml}</td>
        <td>
          ${isAmbiguous
            ? `<span class="ao-alert-badge ao-alert-ambiguous" title="${escapeHtml(c.decisionReason || '')}">
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z"></path><line x1="12" y1="9" x2="12" y2="13"></line><line x1="12" y1="17" x2="12.01" y2="17"></line></svg>
                Ambiguous
               </span>`
            : `<span class="ao-alert-badge ao-alert-fraud" title="${escapeHtml(c.decisionReason || '')}">
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z"></path><line x1="12" y1="9" x2="12" y2="13"></line><line x1="12" y1="17" x2="12.01" y2="17"></line></svg>
                ${(prob != null && prob >= 0.85) || c.priority === 'CRITICAL' ? 'Critical' : 'Alert'}
               </span>`
          }
        </td>
        <td>
          <div class="ao-sla-timer ${slaClass}">
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"></circle><polyline points="12 6 12 12 16 14"></polyline></svg>
            <span class="sla-live-node" data-sla-due="${escapeHtml(c.slaDueAt || '')}">${escapeHtml(formatSla(remainingSecs))}</span>
          </div>
        </td>
        <td style="text-align: right;">${actionHtml}</td>
      `;
      tbody.appendChild(tr);
    });

    attachClaimHandlers();
  }

  // ── 12. Real Backend Claim Action Handler ─────────────────────────
  function attachClaimHandlers() {
    document.querySelectorAll('.ao-btn-claim').forEach(button => {
      button.addEventListener('click', async (e) => {
        const btn = e.currentTarget;
        const caseId = btn.getAttribute('data-case');
        const caseNum = btn.getAttribute('data-casenum') || caseId;
        const analystId = currentUser.userId;

        if (!caseId || !analystId) {
          showToast('Missing analyst ID. Please sign in again.', true);
          return;
        }

        const originalText = btn.textContent;
        btn.textContent = 'Claiming...';
        btn.disabled = true;
        btn.style.opacity = '0.7';

        try {
          await apiClient.post(`/api/v1/risk/reviews/${encodeURIComponent(caseId)}/claim`, {
            analystId
          });

          btn.textContent = 'Claimed ✓';
          btn.style.backgroundColor = '#DCFCE7';
          btn.style.color = '#15803D';
          btn.style.borderColor = '#86EFAC';
          btn.style.opacity = '1';

          showToast(`Case ${caseNum} assigned to ${displayName}. Redirecting...`);
          setTimeout(() => {
            window.location.href = `case-investigation.html?caseId=${encodeURIComponent(caseId)}`;
          }, 500);
        } catch (err) {
          console.error('[AnalystOverview] Claim error:', err);
          btn.disabled = false;
          btn.style.opacity = '1';
          btn.textContent = originalText;
          showToast(err.message || 'Unable to claim this case.', true);
          void loadOverviewData(activeTrendDays);
        }
      });
    });
  }

  // ── 13. Load Real Overview Payload from Backend ───────────────────
  async function loadOverviewData(days = activeTrendDays) {
    try {
      const res = await apiClient.get(`/api/v1/risk/reviews/overview?days=${encodeURIComponent(days)}`);
      const payload = res?.data || res;

      if (!payload) {
        throw new Error('Empty overview response');
      }

      isApiOnline = true;
      renderKpis(payload.kpis);
      renderTriageDonut(payload.kpis);
      renderTrendChart(payload.trendPoints);
      renderRecentActivity(payload.recentActivity);

      const rawQueue = Array.isArray(payload.priorityQueue) ? payload.priorityQueue : [];
      allQueueItems = await enrichQueueItems(rawQueue);
      renderQueueHealth(payload.kpis, allQueueItems);
      renderPriorityQueue(allQueueItems);
      updateUtcClock();
    } catch (err) {
      isApiOnline = false;
      updateUtcClock();
      console.error('[AnalystOverview] Failed to load overview from backend:', err);

      const tbody = document.getElementById('aoPriorityQueueBody');
      if (tbody && allQueueItems.length === 0) {
        tbody.innerHTML = `
          <tr>
            <td colspan="7" style="text-align: center; padding: 24px 12px; color: #dc2626;">
              Backend API connection error (${escapeHtml(err.message)}).
            </td>
          </tr>
        `;
      }
      const actList = document.getElementById('aoRecentActivityList');
      if (actList) {
        actList.innerHTML = `<div class="ao-empty-state" style="color: #dc2626;">Activity unavailable (API error).</div>`;
      }
    }
  }

  // ── 14. Live SLA Countdown Tick ───────────────────────────────────
  setInterval(() => {
    document.querySelectorAll('.sla-live-node').forEach(node => {
      const dueStr = node.getAttribute('data-sla-due');
      if (!dueStr) return;
      const dueMs = new Date(dueStr).getTime();
      if (Number.isNaN(dueMs)) return;
      const secs = Math.max(0, Math.floor((dueMs - Date.now()) / 1000));
      node.textContent = formatSla(secs);
      const wrapper = node.closest('.ao-sla-timer');
      if (wrapper) {
        wrapper.classList.remove('ao-sla-red', 'ao-sla-orange', 'ao-sla-green');
        wrapper.classList.add(secs <= 1800 ? 'ao-sla-red' : (secs <= 7200 ? 'ao-sla-orange' : 'ao-sla-green'));
      }
    });
  }, 1000);

  // ── 15. Interactive Controls (Trend Range, Popovers, Search) ──────
  const periodBtn = document.getElementById('aoTimeRangeDropdown');
  const periodMenu = document.getElementById('aoTimeMenu');
  const periodLabel = document.getElementById('aoTimeBtn');
  if (periodBtn && periodMenu) {
    periodBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      const open = periodMenu.classList.toggle('open');
      periodBtn.classList.toggle('open', open);
      periodBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
    });

    document.querySelectorAll('#aoTimeMenu .cst-select-item').forEach(opt => {
      opt.addEventListener('click', () => {
        const rangeKey = opt.getAttribute('data-range');
        const days = Number.parseInt(opt.getAttribute('data-days') || '7', 10);
        const label = opt.getAttribute('data-label') || opt.textContent.trim();

        activeTrendDays = days;
        document.querySelectorAll('#aoTimeMenu .cst-select-item').forEach(o => {
          o.classList.toggle('active', o.getAttribute('data-range') === rangeKey);
        });
        if (periodLabel) periodLabel.textContent = label;

        periodMenu.classList.remove('open');
        periodBtn.classList.remove('open');
        periodBtn.setAttribute('aria-expanded', 'false');

        void loadOverviewData(activeTrendDays);
      });
    });
  }

  document.addEventListener('click', (e) => {
    if (periodBtn && periodMenu && !periodBtn.contains(e.target) && !periodMenu.contains(e.target)) {
      periodMenu.classList.remove('open');
      periodBtn.classList.remove('open');
      periodBtn.setAttribute('aria-expanded', 'false');
    }
  });

  const searchInput = document.getElementById('analystTopSearch');
  if (searchInput) {
    searchInput.addEventListener('input', () => {
      renderPriorityQueue(allQueueItems);
    });
  }

  // Keyboard shortcut: [Q] navigates to Review Queue (Cmd/Ctrl+K is handled by <analyst-navbar>)
  document.addEventListener('keydown', (e) => {
    if ((e.key === 'q' || e.key === 'Q') && !['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) {
      e.preventDefault();
      const cta = document.querySelector('.ao-cta-review-queue');
      if (cta) {
        cta.click();
      } else {
        window.location.href = 'review-queue.html';
      }
    }
  });

  // ── 16. Initial Load & Auto-Refresh (30s) ─────────────────────────
  await loadOverviewData(activeTrendDays);

  setInterval(() => {
    void loadOverviewData(activeTrendDays);
  }, 30000);
});
