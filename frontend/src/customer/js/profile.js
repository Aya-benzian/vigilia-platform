/**
 * Vigilia Platform — Customer Profile & Settings Controller
 * ──────────────────────────────────────────────────────────
 * 100% Connected to Real Backend Microservices:
 *  - Customer Profile:    GET/PATCH /api/v1/customers/me              (customer-service)
 *  - Customer Prefs:      GET/PUT   /api/v1/customers/me/preferences  (customer-service)
 *  - Beneficiaries Count: GET       /api/v1/customers/me/beneficiaries(customer-service)
 *  - Auth Identity:       GET/POST  /api/v1/auth/me, /api/v1/auth/logout (auth-service)
 *  - Wallet & Card Freeze:GET/PATCH /api/v1/transactions/wallet*      (transaction-service)
 *  - Funding Cards:       GET       /api/v1/transactions/funding-cards(transaction-service)
 *  - Transactions Count:  GET       /api/v1/transactions?size=50      (transaction-service)
 *  - Notification Prefs:  GET/PUT   /api/v1/notifications/preferences (notification-service)
 *  - Security Events:     GET       /api/v1/notifications?category=SECURITY (notification-service)
 */

import { apiClient } from '../../js/api-client.js';
import { VigiliaAuth } from '../../js/auth.js';
import { escapeHtml, formatRelativeTime } from '../../js/notification-store.js';
import '../../js/components/customer/sidebar.js';
import '../../js/components/customer/top-navbar.js';

const sessionUser = VigiliaAuth.getUser();
if (!sessionUser || (sessionUser.role && sessionUser.role.toUpperCase() !== 'CUSTOMER')) {
  window.location.replace('/login.html');
}

const state = {
  customer: null,
  authUser: null,
  wallet: null,
  fundingCards: [],
  beneficiaries: [],
  transactions: [],
  transactionsTotalCount: 0,
  securityEvents: [],
  customerPrefs: {
    emailNotifications: true,
    inAppNotifications: true,
    language: 'en',
  },
  notifPrefs: {
    transactionUpdates: true,
    securityAlerts: true,
    transferReviews: true,
    promotionalUpdates: false,
    emailNotifications: true,
    inAppNotifications: true,
  },
  geoEditUnlocked: false,
  toastTimer: null,
};

const SECTION_MAP = {
  personal: 'sectionPersonal',
  security: 'sectionSecurity',
  preferences: 'sectionPreferences',
};

function unwrap(res) {
  if (res && typeof res === 'object' && res.data !== undefined && res.meta !== undefined) {
    return res.data;
  }
  return res?.data !== undefined ? res.data : res;
}

function showToast(message) {
  const el = document.getElementById('profToast');
  if (!el) return;
  el.textContent = message;
  el.hidden = false;
  clearTimeout(state.toastTimer);
  state.toastTimer = setTimeout(() => {
    el.hidden = true;
  }, 2800);
}

function computeInitials(name, fallbackEmail = '') {
  const clean = String(name || '').replace(/[^\p{L}\p{N}\s]/gu, '').trim();
  if (clean) {
    return clean
      .split(/\s+/)
      .map((part) => Array.from(part)[0] || '')
      .join('')
      .slice(0, 2)
      .toUpperCase();
  }
  const emailPart = String(fallbackEmail || '').split('@')[0];
  return (emailPart.slice(0, 2) || 'VG').toUpperCase();
}

function formatDate(iso, withTime = false) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    ...(withTime ? { hour: '2-digit', minute: '2-digit' } : {}),
  });
}

function formatMonthYear(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-US', { month: 'short', year: 'numeric' });
}

function formatDobWithAge(dobStr) {
  if (!dobStr) return '—';
  const d = new Date(`${dobStr}T00:00:00`);
  if (Number.isNaN(d.getTime())) return dobStr;
  const now = new Date();
  let age = now.getFullYear() - d.getFullYear();
  const m = now.getMonth() - d.getMonth();
  if (m < 0 || (m === 0 && now.getDate() < d.getDate())) {
    age -= 1;
  }
  const formatted = d.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
  return age > 0 && age < 130 ? `${formatted} (${age} yrs)` : formatted;
}

function shortenUuid(uuid) {
  if (!uuid) return '—';
  const s = String(uuid);
  if (s.length <= 14) return s;
  return `${s.slice(0, 8)}…${s.slice(-4)}`;
}

function syncSessionUserProfile(fullName, email, accountNumber) {
  const current = VigiliaAuth.getUser() || {};
  const updated = {
    ...current,
    ...(fullName ? { fullName } : {}),
    ...(email ? { email } : {}),
    ...(accountNumber ? { accountNumber } : {}),
  };
  const token = VigiliaAuth.getToken();
  const refresh = VigiliaAuth.getRefreshToken();
  const remember = !!localStorage.getItem(VigiliaAuth.TOKEN_KEY);
  VigiliaAuth.saveSession(token, refresh, updated, remember);

  const navbar = document.querySelector('customer-navbar');
  if (navbar && typeof navbar.updateUser === 'function' && fullName) {
    navbar.updateUser(fullName, computeInitials(fullName, email));
  }
}

function populateCountrySelect() {
  const select = document.getElementById('profCountrySelect');
  if (!select) return;

  const countries = [];
  if (typeof Intl !== 'undefined' && Intl.DisplayNames) {
    const regionNames = new Intl.DisplayNames(['en'], { type: 'region' });
    for (let i = 65; i <= 90; i += 1) {
      for (let j = 65; j <= 90; j += 1) {
        const code = String.fromCharCode(i, j);
        const name = regionNames.of(code);
        if (name && name !== code && !/unknown region/i.test(name)) {
          countries.push({ code, name });
        }
      }
    }
    countries.sort((a, b) => a.name.localeCompare(b.name));
  } else {
    countries.push(
      { code: 'FR', name: 'France' },
      { code: 'MA', name: 'Morocco' },
      { code: 'DE', name: 'Germany' },
      { code: 'ES', name: 'Spain' },
      { code: 'GB', name: 'United Kingdom' },
      { code: 'US', name: 'United States' }
    );
  }

  select.innerHTML = '<option value="">Select country</option>';
  countries.forEach(({ code, name }) => {
    const opt = document.createElement('option');
    opt.value = code;
    opt.textContent = `${name} (${code})`;
    select.appendChild(opt);
  });
}

function setPersonalAlert(type, message) {
  const el = document.getElementById('profPersonalAlert');
  if (!el) return;
  if (!message) {
    el.hidden = true;
    el.className = 'prof-alert';
    el.textContent = '';
    return;
  }
  el.hidden = false;
  el.className = `prof-alert ${type}`;
  el.textContent = message;
}

function setPrefsSyncBadge(mode, text) {
  const el = document.getElementById('profPrefsStatusBadge');
  if (!el) return;
  el.className = `prof-sync-badge${mode ? ` ${mode}` : ''}`;
  el.textContent = text;
}

function switchSection(sectionKey) {
  const key = SECTION_MAP[sectionKey] ? sectionKey : 'personal';
  document.querySelectorAll('.prof-nav-item').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.section === key);
  });
  Object.entries(SECTION_MAP).forEach(([k, id]) => {
    const el = document.getElementById(id);
    if (el) el.hidden = k !== key;
  });
  try {
    const url = new URL(window.location.href);
    url.searchParams.set('section', key);
    window.history.replaceState({}, '', url.pathname + url.search);
  } catch (_) {}
}

function renderIdentityAndKpis() {
  const c = state.customer;
  const a = state.authUser;
  const w = state.wallet;

  const fullName = c?.fullName || a?.email?.split('@')[0] || 'Customer';
  const email = a?.email || sessionUser?.email || '—';
  const role = (a?.role || sessionUser?.role || 'CUSTOMER').toUpperCase();
  const isActive = a?.isActive !== false;
  const accountNumber = c?.accountNumber || w?.accountNumber || '';
  const memberDate = a?.createdAt || c?.createdAt;
  const updatedDate = c?.updatedAt || c?.createdAt;

  const avatarEl = document.getElementById('profAvatarCircle');
  const nameEl = document.getElementById('profDisplayName');
  const emailEl = document.getElementById('profDisplayEmail');
  const authBadgeEl = document.getElementById('profAuthBadge');
  const roleBadgeEl = document.getElementById('profRoleBadge');
  const accountChipEl = document.getElementById('profAccountChip');
  const copyCardBtn = document.getElementById('profCopyAccountBtn');
  const headerCopyBtn = document.getElementById('profHeaderCopyAcctBtn');
  const custIdEl = document.getElementById('profCustomerId');
  const memberSinceEl = document.getElementById('profMemberSince');
  const lastUpdatedEl = document.getElementById('profLastUpdated');

  if (avatarEl) avatarEl.textContent = computeInitials(fullName, email);
  if (nameEl) nameEl.textContent = fullName;
  if (emailEl) emailEl.textContent = email;
  if (roleBadgeEl) roleBadgeEl.textContent = role;

  if (authBadgeEl) {
    authBadgeEl.className = `pg-badge ${isActive ? 'green' : 'red'}`;
    authBadgeEl.innerHTML = `<span class="dot"></span>${isActive ? 'Verified & Active' : 'Suspended'}`;
  }

  if (accountChipEl) accountChipEl.textContent = accountNumber || 'Pending assignment';
  if (copyCardBtn) copyCardBtn.disabled = !accountNumber;
  if (headerCopyBtn) headerCopyBtn.disabled = !accountNumber;

  if (custIdEl) {
    custIdEl.textContent = shortenUuid(c?.id || a?.userId);
    custIdEl.title = c?.id || a?.userId || '';
  }
  if (memberSinceEl) memberSinceEl.textContent = formatDate(memberDate);
  if (lastUpdatedEl) lastUpdatedEl.textContent = formatDate(updatedDate);

  // KPI 1: Account Status
  const kpiStatus = document.getElementById('profKpiStatus');
  const kpiMember = document.getElementById('profKpiMemberSince');
  if (kpiStatus) kpiStatus.textContent = isActive ? 'Active' : 'Inactive';
  if (kpiMember) {
    kpiMember.textContent = memberDate ? `Member since ${formatMonthYear(memberDate)}` : 'Verified customer';
  }

  // KPI 2: Home Baseline
  const kpiLoc = document.getElementById('profKpiLocation');
  const kpiCoords = document.getElementById('profKpiCoords');
  if (kpiLoc) {
    kpiLoc.textContent = c?.homeCity && c?.homeCountry
      ? `${c.homeCity}, ${c.homeCountry}`
      : (c?.homeCity || c?.homeCountry || '—');
  }
  if (kpiCoords) {
    if (c?.homeLat != null && c?.homeLon != null) {
      kpiCoords.textContent = `${Number(c.homeLat).toFixed(4)}°, ${Number(c.homeLon).toFixed(4)}°`;
    } else {
      kpiCoords.textContent = 'Coordinates unavailable';
    }
  }

  // KPI 3: Saved Network
  const benCount = state.beneficiaries.length;
  const cardCount = state.fundingCards.length;
  const kpiNetwork = document.getElementById('profKpiNetwork');
  const kpiCards = document.getElementById('profKpiCards');
  if (kpiNetwork) kpiNetwork.textContent = `${benCount} Beneficiar${benCount === 1 ? 'y' : 'ies'}`;
  if (kpiCards) kpiCards.textContent = `${cardCount} linked funding card${cardCount === 1 ? '' : 's'}`;

  // KPI 4: Activity & Standing
  const txCount = state.transactionsTotalCount || state.transactions.length;
  const flaggedCount = state.transactions.filter((tx) => {
    const s = String(tx.status || '').toUpperCase();
    return s === 'PENDING' || s === 'PENDING_REVIEW' || s === 'REVIEW' || s === 'UNDER_REVIEW' || s === 'FLAGGED' || s === 'HOLD';
  }).length;
  const kpiTx = document.getElementById('profKpiTxCount');
  const kpiAlerts = document.getElementById('profKpiAlerts');
  if (kpiTx) kpiTx.textContent = `${txCount} Transaction${txCount === 1 ? '' : 's'}`;
  if (kpiAlerts) {
    kpiAlerts.textContent = flaggedCount > 0
      ? `${flaggedCount} under risk review`
      : 'All clear · No holds';
  }

  syncSessionUserProfile(c?.fullName, a?.email, accountNumber);
}

function populatePersonalForm() {
  const c = state.customer;
  const a = state.authUser;

  const fullNameInput = document.getElementById('profFullNameInput');
  const emailInput = document.getElementById('profEmailInput');
  const countrySelect = document.getElementById('profCountrySelect');
  const cityInput = document.getElementById('profCityInput');
  const dobInput = document.getElementById('profDobInput');
  const acctInput = document.getElementById('profAccountInput');
  const latInput = document.getElementById('profLatInput');
  const lonInput = document.getElementById('profLonInput');
  const popInput = document.getElementById('profPopInput');

  if (fullNameInput) fullNameInput.value = c?.fullName || '';
  if (emailInput) emailInput.value = a?.email || sessionUser?.email || '';

  if (countrySelect && c?.homeCountry) {
    const code = String(c.homeCountry).toUpperCase();
    const hasOption = Array.from(countrySelect.options).some((o) => o.value === code);
    if (!hasOption) {
      const opt = document.createElement('option');
      opt.value = code;
      opt.textContent = code;
      countrySelect.appendChild(opt);
    }
    countrySelect.value = code;
  }

  if (cityInput) cityInput.value = c?.homeCity || '';
  if (dobInput) dobInput.value = formatDobWithAge(c?.dateOfBirth);
  if (acctInput) acctInput.value = c?.accountNumber || state.wallet?.accountNumber || '—';

  if (latInput) latInput.value = c?.homeLat != null ? String(c.homeLat) : '';
  if (lonInput) lonInput.value = c?.homeLon != null ? String(c.homeLon) : '';
  if (popInput) popInput.value = c?.cityPopulation != null ? String(c.cityPopulation) : '';

  updatePersonalDirtyState();
}

function isPersonalFormDirty() {
  const c = state.customer;
  if (!c) return false;
  const fullName = document.getElementById('profFullNameInput')?.value.trim() || '';
  const homeCountry = document.getElementById('profCountrySelect')?.value.trim().toUpperCase() || '';
  const homeCity = document.getElementById('profCityInput')?.value.trim() || '';

  if (fullName !== (c.fullName || '').trim()) return true;
  if (homeCountry !== (c.homeCountry || '').trim().toUpperCase()) return true;
  if (homeCity !== (c.homeCity || '').trim()) return true;
  const email = document.getElementById('profEmailInput')?.value.trim().toLowerCase() || '';
  if (email !== String(state.authUser?.email || '').trim().toLowerCase()) return true;

  if (state.geoEditUnlocked) {
    const lat = document.getElementById('profLatInput')?.value.trim() || '';
    const lon = document.getElementById('profLonInput')?.value.trim() || '';
    const pop = document.getElementById('profPopInput')?.value.trim() || '';
    if (lat !== String(c.homeLat ?? '')) return true;
    if (lon !== String(c.homeLon ?? '')) return true;
    if (pop !== String(c.cityPopulation ?? '')) return true;
  }
  return false;
}

function updatePersonalDirtyState() {
  const dirty = isPersonalFormDirty();
  const dirtyBadge = document.getElementById('profDirtyBadge');
  const saveBtn = document.getElementById('profSavePersonalBtn');
  const resetBtn = document.getElementById('profResetPersonalBtn');

  if (dirtyBadge) dirtyBadge.hidden = !dirty;
  if (saveBtn) saveBtn.disabled = !state.customer || !dirty;
  if (resetBtn) resetBtn.disabled = !state.customer || !dirty;
}

function renderSecurityTab() {
  const a = state.authUser;
  const w = state.wallet;
  const isActive = a?.isActive !== false;
  const isFrozen = Boolean(w?.cardFrozen);

  const overallBadge = document.getElementById('profSecOverallBadge');
  if (overallBadge) {
    if (!isActive) {
      overallBadge.className = 'pg-badge red';
      overallBadge.innerHTML = '<span class="dot"></span>Account Locked';
    } else if (isFrozen) {
      overallBadge.className = 'pg-badge amber';
      overallBadge.innerHTML = '<span class="dot"></span>Card Frozen';
    } else {
      overallBadge.className = 'pg-badge green';
      overallBadge.innerHTML = '<span class="dot"></span>Protected';
    }
  }

  const secAuthSub = document.getElementById('profSecAuthSub');
  const secAuthState = document.getElementById('profSecAuthState');
  if (secAuthSub) {
    const email = a?.email || sessionUser?.email || '—';
    const created = formatDate(a?.createdAt || state.customer?.createdAt);
    secAuthSub.textContent = `${email} · Created ${created}`;
  }
  if (secAuthState) {
    secAuthState.className = `pg-badge ${isActive ? 'green' : 'red'}`;
    secAuthState.innerHTML = `<span class="dot"></span>${isActive ? 'Active' : 'Inactive'}`;
  }

  const cardSub = document.getElementById('profSecCardSub');
  const cardBadge = document.getElementById('profSecCardBadge');
  const freezeBtn = document.getElementById('profToggleFreezeBtn');
  if (w) {
    const acct = w.accountNumber || state.customer?.accountNumber || '';
    const last4 = acct.replace(/-/g, '').slice(-4) || '0000';
    if (cardSub) {
      cardSub.textContent = isFrozen
        ? `Virtual card •••• ${last4} is frozen — outgoing payments & transfers paused`
        : `Virtual card •••• ${last4} (${w.currency || 'EUR'}) is active for payments`;
    }
    if (cardBadge) {
      cardBadge.className = `pg-badge ${isFrozen ? 'amber' : 'green'}`;
      cardBadge.innerHTML = `<span class="dot"></span>${isFrozen ? 'Frozen' : 'Active'}`;
    }
    if (freezeBtn) {
      freezeBtn.disabled = false;
      freezeBtn.textContent = isFrozen ? 'Unfreeze Card' : 'Freeze Card';
      freezeBtn.className = `btn prof-btn-sm ${isFrozen ? 'btn-copper' : 'btn-outline'}`;
    }
  } else {
    if (cardSub) cardSub.textContent = 'Wallet data unavailable';
    if (freezeBtn) freezeBtn.disabled = true;
  }

  const fundingSub = document.getElementById('profSecFundingSub');
  if (fundingSub) {
    const n = state.fundingCards.length;
    if (n === 0) {
      fundingSub.textContent = 'No external bank cards linked yet';
    } else {
      const summary = state.fundingCards.slice(0, 2).map((fc) => `${fc.brand || 'CARD'} •••• ${fc.last4}`).join(', ');
      fundingSub.textContent = `${n} linked card${n === 1 ? '' : 's'} (${summary}${n > 2 ? '…' : ''})`;
    }
  }

  const txSub = document.getElementById('profSecTxSub');
  if (txSub) {
    const total = state.transactionsTotalCount || state.transactions.length;
    const held = state.transactions.filter((tx) => {
      const s = String(tx.status || '').toUpperCase();
      return s === 'PENDING' || s === 'PENDING_REVIEW' || s === 'REVIEW' || s === 'UNDER_REVIEW' || s === 'FLAGGED' || s === 'HOLD';
    }).length;
    const declined = state.transactions.filter((tx) => {
      const s = String(tx.status || '').toUpperCase();
      return s === 'REJECTED' || s === 'DECLINED' || s === 'BLOCKED';
    }).length;
    txSub.textContent = `${total} total transactions · ${held} in review · ${declined} declined`;
  }

  renderSecurityEvents();
}

function getSecurityEventMeta(item) {
  const sev = String(item.severity || '').toUpperCase();
  if (sev === 'CRITICAL') {
    return {
      cls: 'danger',
      svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" width="15" height="15"><circle cx="12" cy="12" r="10"/><line x1="15" y1="9" x2="9" y2="15"/><line x1="9" y1="9" x2="15" y2="15"/></svg>',
    };
  }
  if (sev === 'WARNING') {
    return {
      cls: 'warn',
      svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" width="15" height="15"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>',
    };
  }
  if (sev === 'SUCCESS') {
    return {
      cls: 'ok',
      svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" width="15" height="15"><polyline points="20 6 9 17 4 12"/></svg>',
    };
  }
  return {
    cls: 'info',
    svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" width="15" height="15"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>',
  };
}

function renderSecurityEvents() {
  const container = document.getElementById('profSecurityEventsList');
  if (!container) return;

  if (!state.securityEvents || state.securityEvents.length === 0) {
    container.innerHTML = '<div class="prof-events-empty">No recent security events recorded for your account.</div>';
    return;
  }

  container.innerHTML = state.securityEvents
    .map((ev) => {
      const meta = getSecurityEventMeta(ev);
      const ip = ev.metadata?.ipAddress;
      return `
        <div class="prof-event-row">
          <div class="prof-event-left">
            <div class="prof-event-dot ${meta.cls}">${meta.svg}</div>
            <div class="prof-event-body">
              <strong>${escapeHtml(ev.title || 'Security Event')}</strong>
              <p>${escapeHtml(ev.message || '')}</p>
              ${ip ? `<span class="prof-event-ip font-mono">IP: ${escapeHtml(String(ip))}</span>` : ''}
            </div>
          </div>
          <span class="prof-event-time" title="${escapeHtml(formatDate(ev.createdAt, true))}">
            ${escapeHtml(formatRelativeTime(ev.createdAt))}
          </span>
        </div>
      `;
    })
    .join('');
}

function renderPreferencesTab() {
  const langSelect = document.getElementById('profLanguageSelect');
  const currSelect = document.getElementById('profCurrencySelect');

  if (langSelect && state.customerPrefs?.language) {
    const lang = String(state.customerPrefs.language).toLowerCase();
    if (Array.from(langSelect.options).some((o) => o.value === lang)) {
      langSelect.value = lang;
    }
  }

  if (currSelect && state.wallet?.currency) {
    const curr = String(state.wallet.currency).toUpperCase();
    if (Array.from(currSelect.options).some((o) => o.value === curr)) {
      currSelect.value = curr;
    }
  }

  const mergedPrefs = {
    emailNotifications: state.notifPrefs.emailNotifications ?? state.customerPrefs.emailNotifications ?? true,
    inAppNotifications: state.notifPrefs.inAppNotifications ?? state.customerPrefs.inAppNotifications ?? true,
    transactionUpdates: state.notifPrefs.transactionUpdates ?? true,
    securityAlerts: state.notifPrefs.securityAlerts ?? true,
    transferReviews: state.notifPrefs.transferReviews ?? true,
  };

  document.querySelectorAll('input[data-pref]').forEach((input) => {
    const key = input.dataset.pref;
    if (key in mergedPrefs) {
      input.checked = Boolean(mergedPrefs[key]);
    }
  });
}

async function copyAccountNumber() {
  const acct = state.customer?.accountNumber || state.wallet?.accountNumber;
  if (!acct) return;
  try {
    await navigator.clipboard.writeText(acct);
    showToast('Account number copied to clipboard');
  } catch {
    showToast('Could not copy account number');
  }
}

async function loadAllProfileData() {
  const [
    custRes,
    authRes,
    custPrefRes,
    notifPrefRes,
    walletRes,
    cardsRes,
    benRes,
    txRes,
    secEventsRes,
  ] = await Promise.allSettled([
    apiClient.get('/api/v1/customers/me'),
    apiClient.get('/api/v1/auth/me'),
    apiClient.get('/api/v1/customers/me/preferences'),
    apiClient.get('/api/v1/notifications/preferences'),
    apiClient.get('/api/v1/transactions/wallet'),
    apiClient.get('/api/v1/transactions/funding-cards'),
    apiClient.get('/api/v1/customers/me/beneficiaries'),
    apiClient.get('/api/v1/transactions?size=100'),
    apiClient.get('/api/v1/notifications?category=SECURITY&size=6'),
  ]);

  if (custRes.status === 'fulfilled') {
    state.customer = unwrap(custRes.value);
  } else {
    setPersonalAlert('error', custRes.reason?.message || 'Unable to load customer profile from backend.');
  }

  if (authRes.status === 'fulfilled') {
    state.authUser = unwrap(authRes.value);
  }

  if (custPrefRes.status === 'fulfilled' && custPrefRes.value) {
    state.customerPrefs = { ...state.customerPrefs, ...(unwrap(custPrefRes.value) || {}) };
  }

  if (notifPrefRes.status === 'fulfilled' && notifPrefRes.value) {
    state.notifPrefs = { ...state.notifPrefs, ...(unwrap(notifPrefRes.value) || {}) };
  }

  if (walletRes.status === 'fulfilled') {
    state.wallet = unwrap(walletRes.value);
  }

  if (cardsRes.status === 'fulfilled') {
    const list = unwrap(cardsRes.value);
    state.fundingCards = Array.isArray(list) ? list : [];
  }

  if (benRes.status === 'fulfilled') {
    const list = unwrap(benRes.value);
    state.beneficiaries = Array.isArray(list) ? list : [];
  }

  if (txRes.status === 'fulfilled') {
    const body = unwrap(txRes.value);
    const list = Array.isArray(body) ? body : (body?.content || []);
    state.transactions = Array.isArray(list) ? list : [];
    state.transactionsTotalCount = typeof body?.meta?.totalElements === 'number'
      ? body.meta.totalElements
      : state.transactions.length;
  }

  if (secEventsRes.status === 'fulfilled') {
    const body = unwrap(secEventsRes.value);
    state.securityEvents = Array.isArray(body?.items) ? body.items : [];
  }

  renderIdentityAndKpis();
  populatePersonalForm();
  renderSecurityTab();
  renderPreferencesTab();
}

async function refreshSecurityEvents() {
  const btn = document.getElementById('profRefreshSecEventsBtn');
  if (btn) btn.disabled = true;
  try {
    const res = await apiClient.get('/api/v1/notifications?category=SECURITY&size=6');
    const body = unwrap(res);
    state.securityEvents = Array.isArray(body?.items) ? body.items : [];
    renderSecurityEvents();
    showToast('Security events refreshed');
  } catch (err) {
    showToast(err.message || 'Unable to refresh security events');
  } finally {
    if (btn) btn.disabled = false;
  }
}

async function handleSavePersonalInfo(event) {
  event.preventDefault();
  setPersonalAlert(null, '');

  const fullName = document.getElementById('profFullNameInput')?.value.trim() || '';
  const homeCountry = document.getElementById('profCountrySelect')?.value.trim().toUpperCase() || '';
  const homeCity = document.getElementById('profCityInput')?.value.trim() || '';
  const emailInput = document.getElementById('profEmailInput');
  const email = emailInput?.value.trim() || '';

  if (fullName.length < 2 || fullName.length > 200) {
    setPersonalAlert('error', 'Full name must be between 2 and 200 characters.');
    return;
  }
  if (!/^[A-Z]{2}$/.test(homeCountry)) {
    setPersonalAlert('error', 'Please select a valid 2-letter ISO home country.');
    return;
  }
  if (homeCity.length < 1 || homeCity.length > 100) {
    setPersonalAlert('error', 'Home city must be between 1 and 100 characters.');
    return;
  }
  if (!emailInput?.validity.valid || !email) {
    setPersonalAlert('error', 'Please enter a valid email address.');
    emailInput?.focus();
    return;
  }

  const payload = { fullName, homeCountry, homeCity };

  if (state.geoEditUnlocked) {
    const latRaw = document.getElementById('profLatInput')?.value.trim() || '';
    const lonRaw = document.getElementById('profLonInput')?.value.trim() || '';
    const popRaw = document.getElementById('profPopInput')?.value.trim() || '';

    const lat = Number(latRaw);
    const lon = Number(lonRaw);
    const pop = Number.parseInt(popRaw, 10);

    if (latRaw === '' || Number.isNaN(lat) || lat < -90 || lat > 90) {
      setPersonalAlert('error', 'Home latitude must be a number between -90 and 90.');
      return;
    }
    if (lonRaw === '' || Number.isNaN(lon) || lon < -180 || lon > 180) {
      setPersonalAlert('error', 'Home longitude must be a number between -180 and 180.');
      return;
    }
    if (popRaw === '' || Number.isNaN(pop) || pop < 1) {
      setPersonalAlert('error', 'City population must be at least 1.');
      return;
    }
    payload.homeLat = lat;
    payload.homeLon = lon;
    payload.cityPopulation = pop;
  }

  const saveBtn = document.getElementById('profSavePersonalBtn');
  if (saveBtn) {
    saveBtn.disabled = true;
    saveBtn.textContent = 'Saving...';
  }

  try {
    const res = await apiClient.patch('/api/v1/customers/me', payload);
    state.customer = unwrap(res);
    const emailChanged = email.toLowerCase() !== String(state.authUser?.email || '').toLowerCase();
    if (emailChanged) {
      try {
        const authRes = unwrap(await apiClient.patch('/api/v1/auth/me/email', { email }));
        state.authUser = { ...state.authUser, email: authRes.email };
        if (authRes.accessToken) VigiliaAuth.updateAccessToken(authRes.accessToken);
        syncSessionUserProfile(state.customer?.fullName, state.authUser.email, state.customer?.accountNumber);
      } catch (emailError) {
        renderIdentityAndKpis();
        populatePersonalForm();
        setPersonalAlert('error', `Profile details were saved, but the login email was not changed: ${emailError.message || 'Please try again.'}`);
        return;
      }
    }
    setGeoEditMode(false);
    renderIdentityAndKpis();
    populatePersonalForm();
    setPersonalAlert('success', emailChanged
      ? 'Your profile and login email have been updated.'
      : 'Your profile has been updated and synced with Customer Service.');
    showToast(emailChanged ? 'Profile and email saved successfully' : 'Profile saved successfully');
  } catch (err) {
    setPersonalAlert('error', err.message || 'Failed to update profile.');
  } finally {
    if (saveBtn) {
      saveBtn.textContent = 'Save Changes';
      updatePersonalDirtyState();
    }
  }
}

function setGeoEditMode(unlocked) {
  state.geoEditUnlocked = unlocked;
  const btn = document.getElementById('profToggleGeoEditBtn');
  const inputs = ['profLatInput', 'profLonInput', 'profPopInput'].map((id) => document.getElementById(id));
  inputs.forEach((input) => {
    if (!input) return;
    input.readOnly = !unlocked;
    input.classList.toggle('prof-input-readonly', !unlocked);
  });
  if (btn) {
    btn.textContent = unlocked ? 'Lock Coordinates' : 'Edit Coordinates';
  }
  updatePersonalDirtyState();
}

function wireEvents() {
  // Tab switching
  document.querySelectorAll('.prof-nav-item').forEach((btn) => {
    btn.addEventListener('click', () => {
      switchSection(btn.dataset.section);
    });
  });

  // Copy Account Number buttons
  document.getElementById('profCopyAccountBtn')?.addEventListener('click', copyAccountNumber);
  document.getElementById('profHeaderCopyAcctBtn')?.addEventListener('click', copyAccountNumber);
  document.getElementById('profFormCopyAcctBtn')?.addEventListener('click', copyAccountNumber);

  // Personal form tracking & submit
  ['profFullNameInput', 'profEmailInput', 'profCountrySelect', 'profCityInput', 'profLatInput', 'profLonInput', 'profPopInput'].forEach((id) => {
    const el = document.getElementById(id);
    el?.addEventListener('input', () => {
      setPersonalAlert(null, '');
      updatePersonalDirtyState();
    });
    el?.addEventListener('change', () => {
      setPersonalAlert(null, '');
      updatePersonalDirtyState();
    });
  });

  document.getElementById('profToggleGeoEditBtn')?.addEventListener('click', () => {
    setGeoEditMode(!state.geoEditUnlocked);
  });

  document.getElementById('profResetPersonalBtn')?.addEventListener('click', () => {
    setPersonalAlert(null, '');
    setGeoEditMode(false);
    populatePersonalForm();
    showToast('Changes discarded');
  });

  document.getElementById('personalInfoForm')?.addEventListener('submit', handleSavePersonalInfo);

  // Security tab actions
  const freezeBtn = document.getElementById('profToggleFreezeBtn');
  freezeBtn?.addEventListener('click', async () => {
    if (!state.wallet) return;
    const nextFrozen = !Boolean(state.wallet.cardFrozen);
    freezeBtn.disabled = true;
    try {
      const updated = unwrap(await apiClient.patch('/api/v1/transactions/wallet/freeze', { frozen: nextFrozen }));
      state.wallet = { ...state.wallet, ...(updated || {}), cardFrozen: updated?.cardFrozen ?? nextFrozen };
      renderSecurityTab();
      showToast(state.wallet.cardFrozen ? 'Virtual card frozen' : 'Virtual card unfrozen');
    } catch (err) {
      showToast(err.message || 'Unable to update virtual card state');
    } finally {
      freezeBtn.disabled = false;
    }
  });

  document.getElementById('profSignOutBtn')?.addEventListener('click', async () => {
    const btn = document.getElementById('profSignOutBtn');
    if (btn) {
      btn.disabled = true;
      btn.textContent = 'Signing out...';
    }
    await apiClient.auth.logout();
    window.location.replace('/login.html');
  });

  document.getElementById('profRefreshSecEventsBtn')?.addEventListener('click', refreshSecurityEvents);

  // Preferences: Language
  const langSelect = document.getElementById('profLanguageSelect');
  langSelect?.addEventListener('change', async () => {
    const prevLang = state.customerPrefs.language || 'en';
    const nextLang = langSelect.value;
    setPrefsSyncBadge('saving', 'Saving...');
    langSelect.disabled = true;
    try {
      const updated = unwrap(
        await apiClient.put('/api/v1/customers/me/preferences', {
          emailNotifications: Boolean(state.customerPrefs.emailNotifications ?? true),
          inAppNotifications: Boolean(state.customerPrefs.inAppNotifications ?? true),
          language: nextLang,
        })
      );
      state.customerPrefs = { ...state.customerPrefs, ...(updated || {}), language: nextLang };
      setPrefsSyncBadge('', 'Saved');
      showToast('Language preference saved');
    } catch (err) {
      langSelect.value = prevLang;
      setPrefsSyncBadge('error', 'Error');
      showToast(err.message || 'Failed to save language preference');
    } finally {
      langSelect.disabled = false;
    }
  });

  // Preferences: Currency
  const currSelect = document.getElementById('profCurrencySelect');
  currSelect?.addEventListener('change', async () => {
    const prevCurr = (state.wallet?.currency || 'EUR').toUpperCase();
    const nextCurr = currSelect.value;
    if (nextCurr === prevCurr) return;
    setPrefsSyncBadge('saving', 'Saving...');
    currSelect.disabled = true;
    try {
      const updated = unwrap(await apiClient.patch('/api/v1/transactions/wallet/currency', { currency: nextCurr }));
      state.wallet = { ...(state.wallet || {}), ...(updated || {}), currency: updated?.currency || nextCurr };
      renderSecurityTab();
      setPrefsSyncBadge('', 'Saved');
      showToast(`Wallet currency updated to ${nextCurr}`);
    } catch (err) {
      currSelect.value = prevCurr;
      setPrefsSyncBadge('error', 'Error');
      showToast(err.message || 'Failed to update wallet currency');
    } finally {
      currSelect.disabled = false;
    }
  });

  // Preferences: Notification Toggles
  document.querySelectorAll('input[data-pref]').forEach((input) => {
    input.addEventListener('change', async () => {
      const key = input.dataset.pref;
      const newVal = input.checked;
      const prevVal = !newVal;
      setPrefsSyncBadge('saving', 'Saving...');

      const nextNotifPayload = {
        ...state.notifPrefs,
        [key]: newVal,
      };
      const nextCustPayload = {
        emailNotifications: nextNotifPayload.emailNotifications,
        inAppNotifications: nextNotifPayload.inAppNotifications,
        language: state.customerPrefs.language || 'en',
      };

      try {
        const [notifRes, custRes] = await Promise.allSettled([
          apiClient.put('/api/v1/notifications/preferences', nextNotifPayload),
          apiClient.put('/api/v1/customers/me/preferences', nextCustPayload),
        ]);

        if (notifRes.status === 'rejected' && custRes.status === 'rejected') {
          throw notifRes.reason || custRes.reason;
        }
        if (notifRes.status === 'fulfilled') {
          state.notifPrefs = { ...nextNotifPayload, ...(unwrap(notifRes.value) || {}) };
        } else {
          state.notifPrefs = nextNotifPayload;
        }
        if (custRes.status === 'fulfilled') {
          state.customerPrefs = { ...nextCustPayload, ...(unwrap(custRes.value) || {}) };
        }

        setPrefsSyncBadge('', 'Saved');
        showToast('Notification preferences saved');
      } catch (err) {
        input.checked = prevVal;
        setPrefsSyncBadge('error', 'Error');
        showToast(err.message || 'Failed to save preferences');
      }
    });
  });
}

document.addEventListener('DOMContentLoaded', async () => {
  populateCountrySelect();
  wireEvents();

  const params = new URLSearchParams(window.location.search);
  const initialSection = params.get('section') || params.get('tab') || window.location.hash.replace('#', '');
  if (initialSection && SECTION_MAP[initialSection]) {
    switchSection(initialSection);
  }

  await loadAllProfileData();
});
