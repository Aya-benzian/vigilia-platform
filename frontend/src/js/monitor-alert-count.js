import './monitor-api.js';

/** Keeps the Monitor sidebar and notification bell on the same Alertmanager count. */
const sidebarBadge = () => document.getElementById('monitorAlertsBadge');
const notificationBadge = () => document.getElementById('notificationBadge');
const unreadTag = () => document.getElementById('notifUnreadTag');

function setBadgeVisibility(visible) {
  const sidebar = sidebarBadge();
  const notification = notificationBadge();
  const tag = unreadTag();
  if (sidebar) sidebar.style.display = visible ? '' : 'none';
  if (notification) notification.style.display = visible ? 'flex' : 'none';
  if (tag) tag.style.display = visible ? '' : 'none';
}

async function refresh() {
  setBadgeVisibility(false);
  try {
    if (!window.VigiliaMonitorAPI?.fetchAlerts) throw new Error('Monitor API is not available.');
    const alerts = await window.VigiliaMonitorAPI.fetchAlerts();
    if (!Array.isArray(alerts)) throw new Error('Alertmanager returned an unexpected response.');

    const count = alerts.length;
    const sidebar = sidebarBadge();
    const notification = notificationBadge();
    const tag = unreadTag();
    if (sidebar) sidebar.textContent = String(count);
    if (notification) notification.textContent = String(count);
    if (tag) tag.textContent = `${count} New`;
    setBadgeVisibility(true);
    document.dispatchEvent(new CustomEvent('vigilia:monitor-alerts-updated', {
      detail: { alerts, count, error: null }
    }));
    return alerts;
  } catch (error) {
    setBadgeVisibility(false);
    document.dispatchEvent(new CustomEvent('vigilia:monitor-alerts-updated', {
      detail: { alerts: null, count: null, error }
    }));
    return null;
  }
}

window.VigiliaMonitorAlertCount = { refresh };

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', refresh, { once: true });
} else {
  void refresh();
}
