import { VigiliaAuth } from '../../auth.js';
import { apiClient } from '../../api-client.js';

const NAVBAR_STYLE_ID = 'analyst-navbar-styles';

function ensureNavbarStyles() {
  if (typeof document === 'undefined' || document.getElementById(NAVBAR_STYLE_ID)) {
    return;
  }
  const style = document.createElement('style');
  style.id = NAVBAR_STYLE_ID;
  style.textContent = `
    analyst-navbar {
      display: block;
      flex-shrink: 0;
      width: 100%;
    }

    analyst-navbar .top-navbar {
      height: 58px;
      background: #ffffff;
      border-bottom: 1px solid #e2e8f0;
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 0 1.75rem;
      flex-shrink: 0;
    }

    analyst-navbar .nav-left {
      display: flex;
      align-items: center;
      gap: 1.25rem;
      flex: 1;
      min-width: 0;
    }

    analyst-navbar .sidebar-toggle-btn {
      display: flex;
      align-items: center;
      justify-content: center;
      width: 34px;
      height: 34px;
      border-radius: 8px;
      background: transparent;
      border: 1px solid transparent;
      color: #64748b;
      cursor: pointer;
      padding: 0;
      flex-shrink: 0;
      transition: all 0.15s ease;
    }

    analyst-navbar .sidebar-toggle-btn:hover {
      background: #f1f5f9;
      color: #0f172a;
      border-color: #e2e8f0;
    }

    analyst-navbar .search-container {
      position: relative;
      max-width: 420px;
      width: 100%;
    }

    analyst-navbar .search-icon {
      position: absolute;
      left: 14px;
      top: 50%;
      transform: translateY(-50%);
      color: #94a3b8;
      display: flex;
      align-items: center;
      pointer-events: none;
    }

    analyst-navbar .search-icon svg {
      width: 16px !important;
      height: 16px !important;
    }

    analyst-navbar .search-input {
      width: 100%;
      height: 38px;
      background: #f8fafc;
      border: 1px solid #e2e8f0;
      border-radius: 9999px;
      padding: 0 45px 0 38px;
      font-size: 0.84rem;
      font-family: inherit;
      color: #0f172a;
      outline: none;
      box-sizing: border-box;
      transition: all 0.15s ease;
    }

    analyst-navbar .search-input:focus {
      background: #ffffff;
      border-color: #94a3b8;
      box-shadow: 0 0 0 3px rgba(148, 163, 184, 0.15);
    }

    analyst-navbar .search-kbd-shortcut {
      position: absolute;
      right: 12px;
      top: 50%;
      transform: translateY(-50%);
      font-size: 0.72rem;
      color: #94a3b8;
      font-weight: 600;
      background: #ffffff;
      border: 1px solid #e2e8f0;
      padding: 1px 6px;
      border-radius: 4px;
      pointer-events: none;
    }

    analyst-navbar .nav-right {
      display: flex;
      align-items: center;
      gap: 1.25rem;
      flex-shrink: 0;
    }

    analyst-navbar .an-nav-popover-wrap {
      position: relative;
    }

    analyst-navbar .notification-btn {
      position: relative;
      background: transparent;
      border: none;
      cursor: pointer;
      color: #64748b;
      padding: 6px;
      border-radius: 8px;
      display: flex;
      align-items: center;
      justify-content: center;
      transition: background 0.15s ease, color 0.15s ease;
    }

    analyst-navbar .notification-btn:hover {
      background: #f1f5f9;
      color: #0f172a;
    }

    analyst-navbar .notification-btn svg {
      width: 20px !important;
      height: 20px !important;
    }

    analyst-navbar .notification-badge {
      position: absolute;
      top: 4px;
      right: 4px;
      background: #ea580c;
      color: #ffffff;
      font-size: 0.65rem;
      font-weight: 700;
      min-width: 15px;
      height: 15px;
      padding: 0 3px;
      border-radius: 9999px;
      display: flex;
      align-items: center;
      justify-content: center;
      border: 2px solid #ffffff;
    }

    analyst-navbar .profile-pill {
      display: flex;
      align-items: center;
      gap: 0.65rem;
      padding: 0.35rem 0.65rem;
      border-radius: 9px;
      cursor: pointer;
      transition: background 0.15s ease;
    }

    analyst-navbar .profile-pill:hover {
      background: #f8fafc;
    }

    analyst-navbar .profile-avatar {
      width: 34px;
      height: 34px;
      border-radius: 50%;
      background: #091522;
      color: #ffffff;
      display: flex;
      align-items: center;
      justify-content: center;
      font-weight: 700;
      font-size: 0.82rem;
      flex-shrink: 0;
    }

    analyst-navbar .an-nav-popover {
      display: none;
      position: absolute;
      top: calc(100% + 8px);
      right: 0;
      min-width: 240px;
      background: #ffffff;
      border: 1px solid #e2e8f0;
      border-radius: 12px;
      box-shadow: 0 10px 28px rgba(15, 23, 42, 0.12);
      padding: 8px;
      z-index: 200;
    }

    analyst-navbar .an-nav-popover.open {
      display: block;
    }

    analyst-navbar .an-popover-header {
      padding: 8px 10px;
      border-bottom: 1px solid #f1f5f9;
      margin-bottom: 6px;
    }

    analyst-navbar .an-popover-item {
      display: flex;
      align-items: center;
      gap: 8px;
      width: 100%;
      padding: 8px 10px;
      border: none;
      background: transparent;
      border-radius: 8px;
      font-size: 12.5px;
      font-weight: 600;
      font-family: inherit;
      color: #334155;
      cursor: pointer;
      text-align: left;
      text-decoration: none;
      box-sizing: border-box;
    }

    analyst-navbar .an-popover-item:hover {
      background: #f8fafc;
      color: #0f172a;
    }

    analyst-navbar .an-popover-item.danger {
      color: #dc2626;
    }

    analyst-navbar .an-popover-item.danger:hover {
      background: #fef2f2;
    }

    analyst-navbar .an-notif-empty {
      text-align: center;
      padding: 16px 10px;
      color: #64748b;
      font-size: 12.5px;
    }
  `;
  document.head.appendChild(style);
}

function escapeHtml(val) {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatNameFromEmail(email) {
  if (!email) return 'Analyst';
  const local = String(email).split('@')[0];
  return local
    .split(/[._-]+/)
    .filter(Boolean)
    .map((p) => p.charAt(0).toUpperCase() + p.slice(1).toLowerCase())
    .join(' ');
}

function getInitials(name) {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return 'AN';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

function formatRelativeTime(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  const diffSec = Math.max(0, Math.floor((Date.now() - d.getTime()) / 1000));
  if (diffSec < 60) return 'Just now';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  return `${Math.floor(diffSec / 86400)}d ago`;
}

class AnalystNavbar extends HTMLElement {
  connectedCallback() {
    ensureNavbarStyles();

    const placeholder =
      this.getAttribute('search-placeholder') || 'Search cases, transactions, or customers...';
    const searchId = this.getAttribute('search-input-id') || 'analystTopSearch';

    this.innerHTML = `
      <header class="top-navbar" aria-label="Analyst Top Navigation">
        <div class="nav-left">
          <button
            class="sidebar-toggle-btn"
            id="sidebarToggleBtn"
            aria-label="Toggle sidebar"
            title="Toggle sidebar"
            type="button"
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <line x1="3" y1="12" x2="21" y2="12"></line>
              <line x1="3" y1="6" x2="21" y2="6"></line>
              <line x1="3" y1="18" x2="21" y2="18"></line>
            </svg>
          </button>

          <div class="search-container">
            <span class="search-icon" aria-hidden="true">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2">
                <circle cx="11" cy="11" r="8"></circle>
                <line x1="21" y1="21" x2="16.65" y2="16.65"></line>
              </svg>
            </span>
            <input
              type="text"
              id="${escapeHtml(searchId)}"
              class="search-input"
              placeholder="${escapeHtml(placeholder)}"
              aria-label="${escapeHtml(placeholder)}"
            />
            <span class="search-kbd-shortcut">⌘K</span>
          </div>
        </div>

        <div class="nav-right">
          <div class="an-nav-popover-wrap">
            <button
              class="notification-btn"
              id="anNotificationBtn"
              aria-label="Notifications"
              aria-expanded="false"
              type="button"
            >
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"></path>
                <path d="M13.73 21a2 2 0 0 1-3.46 0"></path>
              </svg>
              <span class="notification-badge" id="anNotificationBadge" style="display: none;">0</span>
            </button>
            <div class="an-nav-popover" id="anNotificationMenu" style="min-width: 290px;">
              <div class="an-popover-header" style="display: flex; justify-content: space-between; align-items: center;">
                <span style="font-size: 12.5px; font-weight: 700; color: #0f172a;">Notifications</span>
                <span id="anNotificationCountLabel" style="font-size: 11px; color: #64748b;">0 unread</span>
              </div>
              <div id="anNotificationList" style="max-height: 240px; overflow-y: auto;">
                <div class="an-notif-empty">Loading...</div>
              </div>
              <a href="notifications.html" class="an-popover-item">View all notifications</a>
            </div>
          </div>

          <div class="an-nav-popover-wrap">
            <div
              class="profile-pill"
              id="anProfilePill"
              tabindex="0"
              role="button"
              aria-expanded="false"
              aria-label="Analyst Profile"
            >
              <div class="profile-avatar" id="anProfileAvatar">--</div>
              <div style="display: flex; flex-direction: column;">
                <span id="anProfileName" style="font-size: 0.86rem; font-weight: 700; color: #0f172a; line-height: 1.2;">Analyst</span>
                <span id="anProfileRole" style="font-size: 0.72rem; color: #64748b;">Fraud Analyst</span>
              </div>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#94a3b8" stroke-width="2.5" style="margin-left: 2px;" aria-hidden="true">
                <polyline points="6 9 12 15 18 9"></polyline>
              </svg>
            </div>
            <div class="an-nav-popover" id="anProfileMenu">
              <div class="an-popover-header">
                <div id="anProfileMenuName" style="font-size: 12.5px; font-weight: 700; color: #0f172a;">Analyst</div>
                <div id="anProfileMenuEmail" style="font-size: 11px; color: #64748b; word-break: break-all;">—</div>
              </div>
              <a href="analyst-overview.html" class="an-popover-item">Analyst Overview</a>
              <a href="review-queue.html" class="an-popover-item">Review Queue</a>
              <a href="decision-history.html" class="an-popover-item">Decision History</a>
              <a href="analyst-profile.html" class="an-popover-item">My Profile</a>
              <button type="button" class="an-popover-item danger" id="anLogoutBtn">Sign out</button>
            </div>
          </div>
        </div>
      </header>
    `;

    this._bindSidebarToggle();
    this._bindPopovers();
    this._bindSearch(searchId);
    void this._bindProfile();
    void this._loadNotifications();
    this._pollTimer = setInterval(() => {
      if (document.visibilityState === 'visible') {
        void this._loadNotifications();
      }
    }, 30000);
  }

  disconnectedCallback() {
    if (this._pollTimer) {
      clearInterval(this._pollTimer);
    }
    if (this._onDocumentClick) {
      document.removeEventListener('click', this._onDocumentClick);
    }
    if (this._onDocumentKeydown) {
      document.removeEventListener('keydown', this._onDocumentKeydown);
    }
  }

  _bindSidebarToggle() {
    const toggleBtn = this.querySelector('#sidebarToggleBtn');
    if (!toggleBtn || toggleBtn.dataset.toggleBound === '1') return;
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

  _bindPopovers() {
    const notifBtn = this.querySelector('#anNotificationBtn');
    const notifMenu = this.querySelector('#anNotificationMenu');
    const profilePill = this.querySelector('#anProfilePill');
    const profileMenu = this.querySelector('#anProfileMenu');
    const logoutBtn = this.querySelector('#anLogoutBtn');

    if (notifBtn && notifMenu) {
      notifBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        const open = notifMenu.classList.toggle('open');
        notifBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
        if (profileMenu) profileMenu.classList.remove('open');
        if (profilePill) profilePill.setAttribute('aria-expanded', 'false');
        if (open) void this._loadNotifications();
      });
    }

    if (profilePill && profileMenu) {
      const toggleProfile = (e) => {
        e.stopPropagation();
        const open = profileMenu.classList.toggle('open');
        profilePill.setAttribute('aria-expanded', open ? 'true' : 'false');
        if (notifMenu) notifMenu.classList.remove('open');
        if (notifBtn) notifBtn.setAttribute('aria-expanded', 'false');
      };
      profilePill.addEventListener('click', toggleProfile);
      profilePill.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          toggleProfile(e);
        }
      });
    }

    if (logoutBtn) {
      logoutBtn.addEventListener('click', async () => {
        try {
          await apiClient.auth.logout();
        } catch (err) {
          console.warn('[AnalystNavbar] Logout notice:', err?.message || err);
          VigiliaAuth.clearSession();
        }
        window.location.replace('/login.html');
      });
    }

    this._onDocumentClick = (e) => {
      if (notifBtn && notifMenu && !notifBtn.contains(e.target) && !notifMenu.contains(e.target)) {
        notifMenu.classList.remove('open');
        notifBtn.setAttribute('aria-expanded', 'false');
      }
      if (profilePill && profileMenu && !profilePill.contains(e.target) && !profileMenu.contains(e.target)) {
        profileMenu.classList.remove('open');
        profilePill.setAttribute('aria-expanded', 'false');
      }
    };
    document.addEventListener('click', this._onDocumentClick);
  }

  _bindSearch(searchId) {
    const searchInput = this.querySelector(`#${CSS.escape(searchId)}`);
    if (!searchInput) return;

    const params = new URLSearchParams(window.location.search);
    const initialQuery = params.get('q');
    const localSearchInput =
      document.getElementById('rqCaseSearch') || document.getElementById('dhSearchInput');

    if (initialQuery) {
      searchInput.value = initialQuery;
      if (localSearchInput && !localSearchInput.value) {
        localSearchInput.value = initialQuery;
      }
    }

    searchInput.addEventListener('input', () => {
      if (localSearchInput) {
        localSearchInput.value = searchInput.value;
        localSearchInput.dispatchEvent(new Event('input', { bubbles: true }));
      }
    });

    searchInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && searchInput.value.trim()) {
        if (localSearchInput) return;
        window.location.href = `review-queue.html?q=${encodeURIComponent(searchInput.value.trim())}`;
      }
    });

    this._onDocumentKeydown = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        searchInput.focus();
      } else if (e.key === 'Escape') {
        this.querySelector('#anNotificationMenu')?.classList.remove('open');
        this.querySelector('#anProfileMenu')?.classList.remove('open');
        this.querySelector('#anNotificationBtn')?.setAttribute('aria-expanded', 'false');
        this.querySelector('#anProfilePill')?.setAttribute('aria-expanded', 'false');
      }
    };
    document.addEventListener('keydown', this._onDocumentKeydown);
  }

  _applyUserProfile(user) {
    if (!user) return;
    const displayName = user.fullName || user.name || user.username || (user.role === 'ANALYST' ? 'Analyst' : formatNameFromEmail(user.email));
    const initials = getInitials(displayName);
    const roleLabel =
      user.role === 'ADMIN'
        ? 'Admin'
        : user.role === 'ANALYST'
          ? 'Fraud Analyst'
          : (user.role || 'Fraud Analyst');

    const setElText = (id, txt) => {
      const el = this.querySelector(`#${id}`);
      if (el) el.textContent = txt;
    };

    setElText('anProfileAvatar', initials);
    setElText('anProfileName', displayName);
    setElText('anProfileRole', roleLabel);
    setElText('anProfileMenuName', displayName);
    setElText('anProfileMenuEmail', user.email || '—');

    window.dispatchEvent(
      new CustomEvent('vigilia:analyst-profile', {
        detail: { ...user, displayName, initials, roleLabel }
      })
    );
  }

  updateProfile(user) {
    this._applyUserProfile(user);
  }

  async _bindProfile() {
    const cached = VigiliaAuth.getUser();
    if (cached) {
      this._applyUserProfile(cached);
    }
    if (!VigiliaAuth.isAuthenticated()) return;

    try {
      const profile = await apiClient.auth.me();
      if (profile) {
        this._applyUserProfile(profile);
      }
    } catch (err) {
      console.warn('[AnalystNavbar] Profile refresh fallback:', err?.message || err);
    }
  }

  async _loadNotifications() {
    if (!VigiliaAuth.isAuthenticated()) return;

    const badgeEl = this.querySelector('#anNotificationBadge');
    const countLabelEl = this.querySelector('#anNotificationCountLabel');
    const listEl = this.querySelector('#anNotificationList');

    try {
      const [unreadRes, listRes] = await Promise.allSettled([
        apiClient.get('/api/v1/notifications/unread-count'),
        apiClient.get('/api/v1/notifications?size=5')
      ]);

      let unreadCount = 0;
      if (unreadRes.status === 'fulfilled' && unreadRes.value) {
        unreadCount = Number(
          unreadRes.value.unreadCount ?? unreadRes.value.data?.unreadCount ?? unreadRes.value.count ?? 0
        );
      }

      if (badgeEl) {
        badgeEl.textContent = unreadCount > 99 ? '99+' : String(unreadCount);
        badgeEl.style.display = unreadCount > 0 ? 'flex' : 'none';
      }
      if (countLabelEl) {
        countLabelEl.textContent = `${unreadCount} unread`;
      }

      if (listEl) {
        const items =
          listRes.status === 'fulfilled' && listRes.value
            ? listRes.value.data?.notifications ||
              listRes.value.data?.content ||
              listRes.value.data?.items ||
              listRes.value.notifications ||
              listRes.value.items ||
              listRes.value.data ||
              []
            : [];

        if (!Array.isArray(items) || items.length === 0) {
          listEl.innerHTML = `<div class="an-notif-empty">No recent notifications.</div>`;
        } else {
          listEl.innerHTML = items
            .slice(0, 5)
            .map((n) => `
              <div class="an-popover-item" style="flex-direction: column; align-items: flex-start; gap: 3px; cursor: default;">
                <span style="font-size: 12px; font-weight: 700; color: #0f172a;">${escapeHtml(n.title || n.eventType || 'Notification')}</span>
                <span style="font-size: 11px; color: #475569; font-weight: 500;">${escapeHtml(n.message || n.body || '')}</span>
                <span style="font-size: 10px; color: #94a3b8; font-weight: 500;">${formatRelativeTime(n.createdAt)}</span>
              </div>
            `)
            .join('');
        }
      }
    } catch (err) {
      console.warn('[AnalystNavbar] Notifications load failed:', err?.message || err);
      if (listEl) {
        listEl.innerHTML = `<div class="an-notif-empty">Notifications unavailable.</div>`;
      }
    }
  }
}

if (!customElements.get('analyst-navbar')) {
  customElements.define('analyst-navbar', AnalystNavbar);
}

export default AnalystNavbar;
