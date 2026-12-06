/**
 * Vigilia Platform — Analyst Profile Controller
 * Identity, security, session, and device management for analysts
 */

import '../../js/components/analyst/sidebar.js';
import '../../js/components/analyst/top-navbar.js';

document.addEventListener('DOMContentLoaded', async () => {
  // ── Elements ─────────────────────────────────────────────────────
  const els = {
    avatar: document.getElementById('apAvatarCircle'),
    name: document.getElementById('apDisplayName'),
    email: document.getElementById('apDisplayEmail'),
    analystId: document.getElementById('apAnalystId'),
    memberSince: document.getElementById('apMemberSince'),
    lastLogin: document.getElementById('apLastLogin'),
    profileName: document.getElementById('apProfileFullName'),
    profileEmail: document.getElementById('apProfileEmail'),
    profileAnalystId: document.getElementById('apProfileAnalystId'),
    sessionExpiry: document.getElementById('apSecSessionExpiry'),
    btnEdit: document.getElementById('apBtnEditProfile'),
    btnChangePwd: document.getElementById('apBtnChangePassword'),
    btnRefresh: document.getElementById('apBtnRefreshSecurity'),
    btnSignOut: document.getElementById('apBtnSignOut'),
    toast: document.getElementById('apToast')
  };

  // ── Toast helper ─────────────────────────────────────────────────
  const showToast = (msg, type = 'info') => {
    const t = els.toast;
    t.textContent = msg;
    t.className = 'ap-toast';
    t.hidden = false;
    setTimeout(() => { t.hidden = true; }, 4000);
  };

  // ── Load profile data ────────────────────────────────────────────
  const loadProfile = async () => {
    try {
      const token = localStorage.getItem('vigilia_analyst_token') || localStorage.getItem('vigilia_token');
      const API_BASE = window.VIGILIA_API_URL || 'http://localhost:8080';

      // Try backend first
      let profile = null;
      try {
        const res = await fetch(`${API_BASE}/api/v1/auth/me`, {
          headers: { Authorization: `Bearer ${token}` }
        });
        if (res.ok) profile = await res.json();
      } catch (e) { /* backend offline */ }

      // Fallback to mock data
      if (!profile) {
        profile = {
          id: 'VG-ANALYST-0142',
          fullName: 'Aïcha El Khadiri',
          email: 'aicha.elkhadiri@vigilia.com',
          role: 'FRAUD_ANALYST',
          memberSince: 'Nov 2026',
          lastLogin: 'Today • 14:32 UTC',
          sessionExpiry: '2h 15m remaining',
          mfaEnabled: false
        };
      }

      // Populate UI
      const initials = profile.fullName.split(' ').map(n => n[0]).join('').toUpperCase().slice(0, 2);
      if (els.avatar) els.avatar.textContent = initials;
      if (els.name) els.name.textContent = profile.fullName;
      if (els.email) els.email.textContent = profile.email;
      if (els.analystId) els.analystId.textContent = profile.id;
      if (els.memberSince) els.memberSince.textContent = profile.memberSince;
      if (els.lastLogin) els.lastLogin.textContent = profile.lastLogin;
      if (els.profileName) els.profileName.textContent = profile.fullName;
      if (els.profileEmail) els.profileEmail.textContent = profile.email;
      if (els.profileAnalystId) els.profileAnalystId.textContent = profile.id;
      if (els.sessionExpiry) els.sessionExpiry.textContent = profile.sessionExpiry;

    } catch (err) {
      console.error('Error loading analyst profile:', err);
    }
  };

  // ── Event handlers ───────────────────────────────────────────────
  if (els.btnEdit) {
    els.btnEdit.addEventListener('click', () => showToast('Profile editing coming soon', 'info'));
  }

  if (els.btnChangePwd) {
    els.btnChangePwd.addEventListener('click', () => showToast('Password change redirecting to Auth Service', 'info'));
  }

  if (els.btnRefresh) {
    els.btnRefresh.addEventListener('click', async () => {
      els.btnRefresh.textContent = 'Refreshing...';
      await loadProfile();
      els.btnRefresh.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M1 4v16a3 3 0 0 0 3 3h16"></path><polyline points="8 12 4 16 8 16"></polyline><polyline points="16 12 20 16 16 16"></polyline></svg> Refresh';
      showToast('Security status refreshed', 'success');
    });
  }

  if (els.btnSignOut) {
    els.btnSignOut.addEventListener('click', () => {
      localStorage.removeItem('vigilia_analyst_token');
      localStorage.removeItem('vigilia_token');
      window.location.href = '../auth/login.html';
    });
  }

  // ── Init ─────────────────────────────────────────────────────────
  void loadProfile();
});
