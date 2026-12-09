import logoUrl from '../../../assets/vigilia-logo-mark.png';

/**
 * Vigilia Platform — Analyst Workspace Sidebar (<analyst-sidebar>)
 * Uses the exact same design system, structure, and styling as the Customer Sidebar.
 */
class AnalystSidebar extends HTMLElement {
  connectedCallback() {
    const activeRoute = (this.getAttribute('active') || 'overview').toLowerCase();
    const workspaceName = this.getAttribute('workspace') || 'ANALYST WORKSPACE';

    const analystNavItems = [
      {
        id: 'overview',
        title: 'Analyst Overview',
        href: 'analyst-overview.html',
        icon: `
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <path d="m3 9 9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"></path>
            <polyline points="9 22 9 12 15 12 15 22"></polyline>
          </svg>`
      },
      {
        id: 'queue',
        title: 'Review Queue',
        href: 'review-queue.html',
        icon: `
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4-1-4-1z"></path>
            <line x1="4" y1="22" x2="4" y2="15"></line>
          </svg>`
      },
      {
        id: 'investigations',
        title: 'My Investigations',
        href: 'case-investigation.html',
        icon: `
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"></path>
          </svg>`
      },
      {
        id: 'customer-reports',
        title: 'Customer reports',
        href: 'customer-reports.html',
        icon: `
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/><path d="M8 9h8M8 13h5"/>
          </svg>`
      },
      {
        id: 'history',
        title: 'Decision History',
        href: 'decision-history.html',
        icon: `
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <circle cx="12" cy="12" r="10"></circle>
            <polyline points="12 6 12 12 16 14"></polyline>
          </svg>`
      },
      {
        id: 'notifications',
        title: 'Notifications',
        href: 'notifications.html',
        icon: `
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9"></path>
            <path d="M10 21h4"></path>
          </svg>`
      },
      {
        id: 'profile',
        title: 'Analyst Profile',
        href: 'analyst-profile.html',
        icon: `
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M16 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"></path>
            <circle cx="9" cy="7" r="4"></circle>
            <path d="M22 21v-2a4 4 0 0 0-3-3.87"></path>
            <path d="M16 3.13a4 4 0 0 1 0 7.75"></path>
          </svg>`
      }
    ];

    const renderNav = (items) => items.map(item => {
      const isActive = item.id === activeRoute;
      const activeClass = isActive ? 'nav-item active' : 'nav-item';
      return `
        <a href="${item.href}" class="${activeClass}" title="${item.title}" data-page="${item.title}">
          <span class="nav-item-icon-wrap">${item.icon}</span>
          <span class="nav-item-title">${item.title}</span>
        </a>
      `;
    }).join('');

    this.innerHTML = `
      <aside class="sidebar light-theme">
        <div class="sidebar-top-section">
          <!-- Vigilia Brand in Sidebar -->
          <div class="sidebar-brand">
            <a href="analyst-overview.html" class="brand-link">
              <img src="${logoUrl}" alt="Vigilia Logo" class="brand-logo-img" />
              <span class="brand-name">Vigilia</span>
            </a>
            <button class="sidebar-collapse-btn" id="sidebarCollapseBtn" aria-label="Collapse sidebar" title="Close sidebar">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <polyline points="15 18 9 12 15 6"></polyline>
              </svg>
            </button>
          </div>

          <!-- Active Workspace Category Tag -->
          <div class="sidebar-workspace-label">${workspaceName}</div>

          <!-- Main Analyst Navigation -->
          <nav class="sidebar-nav-group">
            <div class="sidebar-nav-section">
              ${renderNav(analystNavItems)}
            </div>
          </nav>
        </div>

        <!-- Bottom Security Card -->
        <div class="sidebar-security-card">
          <div class="sidebar-security-icon">
            <svg viewBox="0 0 24 24" fill="none" width="20" height="20" xmlns="http://www.w3.org/2000/svg">
              <path d="M12 2.25L3.75 5.75V11.5C3.75 16.11 7.3 20.44 12 21.75C16.7 20.44 20.25 16.11 20.25 11.5V5.75L12 2.25Z" fill="#b45328" opacity="0.15"/>
              <path d="M12 2.25L3.75 5.75V11.5C3.75 16.11 7.3 20.44 12 21.75C16.7 20.44 20.25 16.11 20.25 11.5V5.75L12 2.25Z" stroke="#b45328" stroke-width="1.5" stroke-linejoin="round" fill="none"/>
              <path d="M8.5 12L10.5 14L15.5 9.5" stroke="#b45328" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"/>
            </svg>
          </div>
          <div class="sidebar-security-body">
            <strong>Your security<br>is our priority</strong>
            <p>AI-powered fraud detection keeps your transactions safe.</p>
          </div>
        </div>
      </aside>
      <div class="sidebar-backdrop" id="sidebarBackdrop"></div>
    `;

    // Initialize desktop collapsed state from localStorage
    const appShell = document.querySelector('.app-shell');
    if (appShell && window.innerWidth > 1024) {
      if (localStorage.getItem('vigilia_sidebar_collapsed') === 'true') {
        appShell.classList.add('sidebar-collapsed');
      }
    }

    // Collapse / Close button click
    const collapseBtn = this.querySelector('#sidebarCollapseBtn');
    if (collapseBtn) {
      collapseBtn.addEventListener('click', () => {
        const shell = document.querySelector('.app-shell');
        if (!shell) return;
        if (window.innerWidth <= 1024) {
          shell.classList.remove('sidebar-mobile-open');
        } else {
          shell.classList.toggle('sidebar-collapsed');
          const isCollapsed = shell.classList.contains('sidebar-collapsed');
          localStorage.setItem('vigilia_sidebar_collapsed', isCollapsed ? 'true' : 'false');
        }
      });
    }

    // Top navbar toggle button (desktop expand/collapse + mobile drawer open)
    const toggleBtn = document.getElementById('sidebarToggleBtn');
    if (toggleBtn && toggleBtn.dataset.toggleBound !== '1') {
      toggleBtn.dataset.toggleBound = '1';
      toggleBtn.addEventListener('click', () => {
        const shell = document.querySelector('.app-shell');
        if (!shell) return;
        if (window.innerWidth <= 1024) {
          shell.classList.toggle('sidebar-mobile-open');
        } else {
          const isCollapsed = shell.classList.toggle('sidebar-collapsed');
          localStorage.setItem('vigilia_sidebar_collapsed', isCollapsed ? 'true' : 'false');
        }
      });
    }

    // Backdrop click to close on mobile
    const backdrop = this.querySelector('#sidebarBackdrop');
    if (backdrop) {
      backdrop.addEventListener('click', () => {
        document.querySelector('.app-shell')?.classList.remove('sidebar-mobile-open');
      });
    }

    // Auto-close on link click when on mobile
    this.querySelectorAll('.nav-item').forEach(link => {
      link.addEventListener('click', () => {
        if (window.innerWidth <= 1024) {
          document.querySelector('.app-shell')?.classList.remove('sidebar-mobile-open');
        }
      });
    });

    // Escape key closes mobile sidebar
    this._onKeyDown = (e) => {
      if (e.key === 'Escape') {
        document.querySelector('.app-shell')?.classList.remove('sidebar-mobile-open');
      }
    };
    document.addEventListener('keydown', this._onKeyDown);
  }

  disconnectedCallback() {
    if (this._onKeyDown) {
      document.removeEventListener('keydown', this._onKeyDown);
    }
  }
}

if (!customElements.get('analyst-sidebar')) {
  customElements.define('analyst-sidebar', AnalystSidebar);
}

export default AnalystSidebar;

