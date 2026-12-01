/**
 * Vigilia Platform — Human Analyst Workspace Components
 * Modular, accessible Web Components for Sidebar (<analyst-sidebar>) and Top Navbar (<analyst-navbar>).
 * Eliminates HTML duplication across multi-page views while guaranteeing 100% WCAG accessibility.
 */

class AnalystSidebar extends HTMLElement {
  connectedCallback() {
    const activeRoute = (this.getAttribute('active') || 'overview').toLowerCase();

    const navItems = [
      {
        id: 'overview',
        title: 'Analyst Overview',
        href: 'analyst-overview.html',
        icon: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="m3 9 9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"></path><polyline points="9 22 9 12 15 12 15 22"></polyline></svg>`
      },
      {
        id: 'queue',
        title: 'Review Queue',
        href: 'review-queue.html',
        icon: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4-1-4-1z"></path><line x1="4" y1="22" x2="4" y2="15"></line></svg>`
      },
      {
        id: 'investigations',
        title: 'My Investigations',
        href: 'case-investigation.html?case=VG-2048',
        icon: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"></path></svg>`
      },
      {
        id: 'history',
        title: 'Decision History',
        href: 'decision-history.html',
        icon: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="12" cy="12" r="10"></circle><polyline points="12 6 12 12 16 14"></polyline></svg>`
      }
    ];

    const navLinksHtml = navItems.map(item => {
      const isActive = activeRoute === item.id ? ' active' : '';
      const badge = item.id === 'queue' ? '<span class="nav-item-badge">242</span>' : '';
      return `
        <a href="${item.href}" class="nav-item${isActive}" title="${item.title}">
          ${item.icon}
          <span>${item.title}</span>
          ${badge}
        </a>`;
    }).join('\n');

    this.innerHTML = `
    <aside class="sidebar light-theme" id="appSidebar" aria-label="Analyst Workspace Navigation">
      <div class="sidebar-top-section">
        <div class="sidebar-brand">
          <a href="analyst-overview.html" class="brand-link" title="Vigilia Analyst Workspace">
            <img src="assets/vigilia-logo-mark.png" alt="Vigilia Platform Logo" class="brand-logo-img" />
            <span class="brand-name">Vigilia</span>
          </a>
        </div>

        <div class="sidebar-workspace-label">HUMAN ANALYST WORKSPACE</div>

        <nav class="sidebar-nav-group" aria-label="Main Navigation">
          ${navLinksHtml}

          <div class="sidebar-divider"></div>

          <a href="#" class="nav-item" title="Notifications" onclick="return false;">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
              <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"></path>
              <path d="M13.73 21a2 2 0 0 1-3.46 0"></path>
            </svg>
            <span>Notifications</span>
            <span class="nav-item-badge">3</span>
          </a>

          <a href="#" class="nav-item" title="Profile & Settings" onclick="return false;">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
              <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"></path>
              <circle cx="12" cy="7" r="4"></circle>
            </svg>
            <span>Profile &amp; Settings</span>
          </a>
        </nav>
      </div>

      <div class="sidebar-health-widget">
        <div class="health-status-header">
          <div class="health-pulse-dot"></div>
          <span class="health-status-title">System Protected</span>
        </div>
        <p class="health-status-subtext">AI models active &amp; synced</p>
        <div class="health-meta-line">
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
            <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"></path>
          </svg>
          <span>SLA Guard Active</span>
        </div>
      </div>
    </aside>`;
  }
}

class AnalystNavbar extends HTMLElement {
  connectedCallback() {
    this.innerHTML = `
    <header class="top-navbar" aria-label="Top Navigation Bar">
      <div class="nav-left">
        <div class="search-container">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" aria-hidden="true">
            <circle cx="11" cy="11" r="8"></circle>
            <line x1="21" y1="21" x2="16.65" y2="16.65"></line>
          </svg>
          <label for="analystTopSearch" class="sr-only">Search cases, transactions, or customers</label>
          <input 
            type="text" 
            id="analystTopSearch"
            name="analystTopSearch"
            class="search-input" 
            placeholder="Search cases, transactions, or customers..." 
            aria-label="Search cases, transactions, or customers..." 
          />
        </div>
      </div>

      <div class="nav-right">
        <button class="notification-btn" aria-label="Notifications (3 unread)" type="button">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"></path>
            <path d="M13.73 21a2 2 0 0 1-3.46 0"></path>
          </svg>
          <span class="notification-badge">3</span>
        </button>

        <div class="profile-pill" tabindex="0" role="button" aria-label="User Profile: Aïcha Belk">
          <div class="profile-avatar">AB</div>
          <div style="display: flex; flex-direction: column;">
            <span style="font-size: 0.86rem; font-weight: 700; color: #0f172a; line-height: 1.2;">Aïcha Belk</span>
            <span style="font-size: 0.72rem; color: #64748b;">Senior Analyst</span>
          </div>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#94a3b8" stroke-width="2.5" style="margin-left: 2px;" aria-hidden="true">
            <polyline points="6 9 12 15 18 9"></polyline>
          </svg>
        </div>
      </div>
    </header>`;
  }
}

if (!customElements.get('analyst-sidebar')) {
  customElements.define('analyst-sidebar', AnalystSidebar);
}

if (!customElements.get('analyst-navbar')) {
  customElements.define('analyst-navbar', AnalystNavbar);
}

const VigiliaAnalystUtils = {
  formatAmount(amt, curr) {
    const num = Number(amt) || 0;
    return new Intl.NumberFormat('fr-FR', {
      style: 'currency',
      currency: curr || 'EUR',
      maximumFractionDigits: 2
    }).format(num);
  },

  formatDate(isoStr, includeSeconds = false) {
    if (!isoStr) {
      return { main: '21 Nov 2026', sub: includeSeconds ? '14:32:00' : '14:32 UTC' };
    }
    const d = new Date(isoStr);
    const main = d.toLocaleDateString('fr-FR', { day: '2-digit', month: 'short', year: 'numeric' });
    const timeOpts = includeSeconds
      ? { hour: '2-digit', minute: '2-digit', second: '2-digit', timeZone: 'UTC' }
      : { hour: '2-digit', minute: '2-digit', timeZone: 'UTC' };
    const sub = d.toLocaleTimeString('fr-FR', timeOpts) + (includeSeconds ? '' : ' UTC');
    return { main, sub };
  },

  mapBackendReviewCase(rc) {
    return {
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
    };
  }
};

if (typeof window !== 'undefined') {
  window.VigiliaAnalystUtils = VigiliaAnalystUtils;
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { AnalystSidebar, AnalystNavbar, VigiliaAnalystUtils };
}
