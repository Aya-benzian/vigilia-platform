import '../../js/components/analyst/sidebar.js';
import '../../js/components/analyst/top-navbar.js';
import { apiClient } from '../../js/api-client.js';
import { VigiliaAuth } from '../../js/auth.js';
import { escapeHtml, formatRelativeTime } from '../../js/notification-store.js';

const sessionUser = VigiliaAuth.getUser();
const allowedRoles = ['ANALYST', 'FRAUD_ANALYST', 'ROLE_ANALYST', 'ROLE_FRAUD_ANALYST'];
if (!sessionUser || (sessionUser.role && !allowedRoles.includes(sessionUser.role.toUpperCase()))) {
  window.location.replace('/login.html');
}

const unwrap = (res) => res?.data !== undefined ? res.data : res;

function prettyDate(value, includeTime = false) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return date.toLocaleString('en-US', {
    month: 'short', day: 'numeric', year: 'numeric',
    ...(includeTime ? { hour: '2-digit', minute: '2-digit' } : {}),
  });
}

function setText(id, value) {
  const element = document.getElementById(id);
  if (element) element.textContent = value || '—';
}

function showToast(message) {
  const toast = document.getElementById('apToast');
  if (!toast) return;
  toast.textContent = message;
  toast.hidden = false;
  clearTimeout(showToast.timer);
  showToast.timer = setTimeout(() => { toast.hidden = true; }, 2600);
}

function setInlineMessage(id, message = '', type = '') {
  const element = document.getElementById(id);
  if (!element) return;
  element.textContent = message;
  element.className = `ap-inline-message${type ? ` ${type}` : ''}`;
  element.hidden = !message;
}

function setInlineEditMode(field, editing) {
  const input = document.getElementById(`${field}Input`);
  const editButton = document.getElementById(`${field}EditBtn`);
  const actions = document.getElementById(`${field}Actions`);
  if (!input || !editButton || !actions) return;
  input.readOnly = !editing;
  editButton.hidden = editing;
  actions.hidden = !editing;
  if (editing) {
    input.focus();
    input.select();
  }
}

function renderSecurityEvents(items) {
  const container = document.getElementById('apSecurityEvents');
  if (!container) return;
  const events = Array.isArray(items) ? items : [];
  if (!events.length) {
    container.innerHTML = '<div class="prof-events-empty">No recent security events recorded for this account.</div>';
    return;
  }
  container.innerHTML = events.map((event) => {
    const severity = String(event.severity || '').toUpperCase();
    const color = severity === 'CRITICAL' ? 'danger' : severity === 'WARNING' ? 'warn' : severity === 'SUCCESS' ? 'ok' : 'info';
    const icon = severity === 'CRITICAL'
      ? '<circle cx="12" cy="12" r="10"/><path d="m15 9-6 6m0-6 6 6"/>'
      : '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>';
    return `<div class="prof-event-row"><div class="prof-event-left"><div class="prof-event-dot ${color}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="15" height="15">${icon}</svg></div><div class="prof-event-body"><strong>${escapeHtml(event.title || 'Security event')}</strong><p>${escapeHtml(event.message || '')}</p></div></div><span class="prof-event-time" title="${escapeHtml(prettyDate(event.createdAt, true))}">${escapeHtml(formatRelativeTime(event.createdAt))}</span></div>`;
  }).join('');
}

async function loadProfile() {
  const refresh = document.getElementById('apRefreshBtn');
  if (refresh) refresh.disabled = true;
  try {
    const [profileResult, eventsResult] = await Promise.allSettled([
      apiClient.get('/v1/auth/me'),
      apiClient.get('/v1/notifications?category=SECURITY&size=5'),
    ]);
    if (eventsResult.status === 'fulfilled' && eventsResult.value) {
      const result = unwrap(eventsResult.value);
      renderSecurityEvents(result?.items || result?.notifications || result);
    } else {
      const events = document.getElementById('apSecurityEvents');
      if (events) events.innerHTML = '<div class="prof-events-empty">Security activity is unavailable.</div>';
    }
    if (profileResult.status !== 'fulfilled') throw profileResult.reason;
    const profile = unwrap(profileResult.value);
    if (!profile) throw new Error('The profile service returned no analyst record.');
    const email = profile.email || '—';
    const fullName = profile.fullName || '';
    const id = profile.userId || '—';
    const rawRole = profile.role || '';
    const role = rawRole.replace(/^ROLE_/, '').replaceAll('_', ' ') || '—';
    const memberSince = prettyDate(profile.createdAt);
    const lastLogin = prettyDate(profile.lastLoginAt, true);
    const initialsSource = fullName || email;
    const initials = initialsSource !== '—' ? initialsSource.trim().split(/[\s@._-]+/).filter(Boolean).map((part) => part[0]).join('').slice(0, 2).toUpperCase() : '—';

    setText('apAvatar', initials);
    setText('apName', fullName || 'Name not set');
    setText('apEmail', email);
    const fullNameInput = document.getElementById('apFullNameInput');
    if (fullNameInput && fullNameInput.readOnly) {
      fullNameInput.value = fullName;
      fullNameInput.dataset.originalValue = fullName;
    }
    const emailInput = document.getElementById('apEmailInput');
    if (emailInput && emailInput.readOnly) {
      emailInput.value = email === '—' ? '' : email;
      emailInput.dataset.originalEmail = email === '—' ? '' : email;
    }
    setText('apId', id);
    setText('apProfileId', id);
    setText('apProfileRole', role);
    setText('apRoleBadge', role);
    setText('apMemberSince', memberSince);
    setText('apLastLogin', lastLogin);
    setText('apKpiMemberSince', memberSince);
    setText('apKpiLastLogin', lastLogin === '—' ? '—' : lastLogin.split(',').slice(-1)[0].trim());
    setText('apKpiRole', role);
    setText('apSecurityLastLogin', lastLogin);
    setText('apSecurityId', id);
    const accountStatus = profile.isActive === true ? 'Active' : profile.isActive === false ? 'Inactive' : '—';
    setText('apKpiStatus', accountStatus);
    const securityBadge = document.getElementById('apSecurityBadge');
    if (securityBadge) { securityBadge.textContent = 'Synced'; securityBadge.className = 'prof-sync-badge'; }
    const securityStatus = document.getElementById('apSecurityStatus');
    if (securityStatus) {
      securityStatus.className = `pg-badge ${profile.isActive === true ? 'green' : profile.isActive === false ? 'red' : 'grey'}`;
      securityStatus.innerHTML = `<span class="dot"></span>${escapeHtml(accountStatus)}`;
    }
    const statusBadge = document.getElementById('apStatusBadge');
    if (statusBadge) {
      statusBadge.className = `pg-badge ${profile.isActive === true ? 'green' : profile.isActive === false ? 'red' : 'grey'}`;
      statusBadge.innerHTML = `<span class="dot"></span>${escapeHtml(accountStatus)}`;
    }

    const message = document.getElementById('apProfileMessage');
    if (message) message.hidden = true;
    const cachedUser = VigiliaAuth.getUser() || {};
    const currentToken = VigiliaAuth.getToken();
    const refreshToken = VigiliaAuth.getRefreshToken();
    const remember = Boolean(localStorage.getItem(VigiliaAuth.TOKEN_KEY));
    const profileUser = { ...cachedUser, ...profile };
    VigiliaAuth.saveSession(currentToken, refreshToken, profileUser, remember);
    document.querySelector('analyst-navbar')?.updateProfile(profileUser);
  } catch (error) {
    const securityBadge = document.getElementById('apSecurityBadge');
    if (securityBadge) { securityBadge.textContent = 'Offline'; securityBadge.className = 'prof-sync-badge error'; }
    const message = document.getElementById('apProfileMessage');
    if (message) {
      message.textContent = error.message || 'Unable to load your analyst profile.';
      message.className = 'prof-alert error';
      message.hidden = false;
    }
    showToast('Unable to refresh profile');
  } finally {
    if (refresh) refresh.disabled = false;
  }
}

async function loadPreferences() {
  const badge = document.getElementById('apPrefsBadge');
  try {
    const prefs = unwrap(await apiClient.get('/v1/notifications/preferences'));
    if (!prefs) throw new Error('Notification preferences are unavailable.');
    const inputs = [...document.querySelectorAll('input[data-pref]')];
    if (inputs.some((input) => typeof prefs[input.dataset.pref] !== 'boolean')) {
      throw new Error('The preferences response is incomplete.');
    }
    inputs.forEach((input) => {
      input.checked = prefs[input.dataset.pref];
      input.disabled = false;
    });
    if (badge) { badge.textContent = 'Synced'; badge.className = 'prof-sync-badge'; }
  } catch (_) {
    document.querySelectorAll('input[data-pref]').forEach((input) => { input.disabled = true; });
    if (badge) { badge.textContent = 'Offline'; badge.className = 'prof-sync-badge error'; }
  }
}

function bindPreferences() {
  document.querySelectorAll('input[data-pref]').forEach((input) => {
    input.addEventListener('change', async () => {
      const changed = input;
      const oldValue = !changed.checked;
      const payload = Object.fromEntries([...document.querySelectorAll('input[data-pref]')].map((item) => [item.dataset.pref, item.checked]));
      const badge = document.getElementById('apPrefsBadge');
      if (badge) { badge.textContent = 'Saving…'; badge.className = 'prof-sync-badge saving'; }
      try {
        await apiClient.put('/v1/notifications/preferences', payload);
        if (badge) { badge.textContent = 'Saved'; badge.className = 'prof-sync-badge'; }
        showToast('Notification preferences saved');
      } catch (error) {
        changed.checked = oldValue;
        if (badge) { badge.textContent = 'Error'; badge.className = 'prof-sync-badge error'; }
        showToast(error.message || 'Unable to save preferences');
      }
    });
  });
}

document.querySelectorAll('.prof-nav-item').forEach((button) => {
  button.addEventListener('click', () => {
    const active = button.dataset.section;
    document.querySelectorAll('.prof-nav-item').forEach((item) => item.classList.toggle('active', item === button));
    document.querySelectorAll('.prof-section').forEach((section) => { section.hidden = section.id !== `section${active[0].toUpperCase()}${active.slice(1)}`; });
  });
});

document.getElementById('apRefreshBtn')?.addEventListener('click', () => { void loadProfile(); void loadPreferences(); });
document.getElementById('apFullNameEditBtn')?.addEventListener('click', () => {
  const input = document.getElementById('apFullNameInput');
  if (input) input.dataset.originalValue = input.value;
  setInlineMessage('apFullNameMessage');
  setInlineEditMode('apFullName', true);
});
document.getElementById('apFullNameCancelBtn')?.addEventListener('click', () => {
  setInlineEditMode('apFullName', false);
  setInlineMessage('apFullNameMessage');
  void loadProfile();
});
document.getElementById('apFullNameSaveBtn')?.addEventListener('click', async () => {
  const input = document.getElementById('apFullNameInput');
  const saveButton = document.getElementById('apFullNameSaveBtn');
  const cancelButton = document.getElementById('apFullNameCancelBtn');
  const fullName = input?.value.trim() || '';
  if (!input || !input.reportValidity()) return;
  if (!fullName) {
    input.setCustomValidity('Enter your full name.');
    input.reportValidity();
    input.setCustomValidity('');
    return;
  }
  if (fullName === input.dataset.originalValue) {
    setInlineMessage('apFullNameMessage', 'This is already your current name.');
    return;
  }

  if (saveButton) { saveButton.disabled = true; saveButton.textContent = 'Saving…'; }
  if (cancelButton) cancelButton.disabled = true;
  setInlineMessage('apFullNameMessage');
  try {
    const response = unwrap(await apiClient.patch('/v1/auth/me/name', { fullName }));
    if (!response?.fullName) throw new Error('The Auth Service returned an incomplete update response.');
    const currentUser = VigiliaAuth.getUser() || {};
    const updatedUser = { ...currentUser, fullName: response.fullName };
    const remember = Boolean(localStorage.getItem(VigiliaAuth.TOKEN_KEY));
    VigiliaAuth.saveSession(VigiliaAuth.getToken(), VigiliaAuth.getRefreshToken(), updatedUser, remember);
    document.querySelector('analyst-navbar')?.updateProfile({ ...updatedUser, ...response });
    input.value = response.fullName;
    input.dataset.originalValue = response.fullName;
    setInlineEditMode('apFullName', false);
    setInlineMessage('apFullNameMessage', 'Name updated.', 'success');
    showToast('Name updated');
    await loadProfile();
  } catch (error) {
    setInlineMessage('apFullNameMessage', error.message || 'Unable to update your name.', 'error');
    showToast(error.message || 'Unable to update your name');
  } finally {
    if (saveButton) { saveButton.disabled = false; saveButton.textContent = 'Save name'; }
    if (cancelButton) cancelButton.disabled = false;
  }
});
document.getElementById('apEmailEditBtn')?.addEventListener('click', () => {
  const emailInput = document.getElementById('apEmailInput');
  if (emailInput) emailInput.dataset.originalEmail = emailInput.value;
  setInlineMessage('apEmailMessage');
  setInlineEditMode('apEmail', true);
});
document.getElementById('apEmailCancelBtn')?.addEventListener('click', () => {
  const emailInput = document.getElementById('apEmailInput');
  emailInput?.setCustomValidity('');
  setInlineMessage('apEmailMessage');
  setInlineEditMode('apEmail', false);
  void loadProfile();
});
document.getElementById('apEmailSaveBtn')?.addEventListener('click', async () => {
  const input = document.getElementById('apEmailInput');
  const saveButton = document.getElementById('apEmailSaveBtn');
  const cancelButton = document.getElementById('apEmailCancelBtn');
  const requestedEmail = input?.value.trim().toLowerCase() || '';
  if (!input || !input.reportValidity()) return;

  const currentEmail = input.dataset.originalEmail?.trim().toLowerCase();
  if (requestedEmail === currentEmail) {
    setInlineMessage('apEmailMessage', 'This is already your current email address.');
    return;
  }

  if (saveButton) { saveButton.disabled = true; saveButton.textContent = 'Saving…'; }
  if (cancelButton) cancelButton.disabled = true;
  setInlineMessage('apEmailMessage');
  try {
    const response = unwrap(await apiClient.patch('/v1/auth/me/email', { email: requestedEmail }));
    if (!response?.accessToken || !response.email) throw new Error('The Auth Service returned an incomplete update response.');

    const currentUser = VigiliaAuth.getUser() || {};
    const updatedUser = { ...currentUser, email: response.email };
    const remember = Boolean(localStorage.getItem(VigiliaAuth.TOKEN_KEY));
    VigiliaAuth.saveSession(response.accessToken, VigiliaAuth.getRefreshToken(), updatedUser, remember);
    document.querySelector('analyst-navbar')?.updateProfile(updatedUser);
    input.value = response.email;
    input.dataset.originalEmail = response.email;
    setInlineEditMode('apEmail', false);
    setInlineMessage('apEmailMessage', 'Email address updated.', 'success');
    showToast('Email address updated');
    await loadProfile();
  } catch (error) {
    setInlineMessage('apEmailMessage', error.message || 'Unable to update email address.', 'error');
    showToast(error.message || 'Unable to update email address');
  } finally {
    if (saveButton) { saveButton.disabled = false; saveButton.textContent = 'Save email'; }
    if (cancelButton) cancelButton.disabled = false;
  }
});
document.getElementById('apSignOutBtn')?.addEventListener('click', async () => {
  await apiClient.auth.logout();
  window.location.replace('/login.html');
});
bindPreferences();
void loadProfile();
void loadPreferences();
