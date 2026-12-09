import { api, fetchSession, fetchBrand, logout, ApiError } from './api.js';
import {
  html,
  icon,
  applyBrand,
  initials,
  toast,
  date,
  statusBadge,
  skeletonRows
} from './ui.js';
import dashboardView from './views/dashboard.js';
import clientsView from './views/clients.js';
import leadsBoardView from './views/leads-board.js';
import clientDetailView from './views/client-detail.js';
import clientFormView from './views/client-form.js';
import usageView from './views/usage.js';
import notificationsView from './views/notifications.js';
import settingsView from './views/settings.js';
import { createCommandPalette } from './palette.js';

const NAV_ITEMS = [
  { id: 'dashboard', label: 'Dashboard', icon: 'dashboard', href: '#/dashboard', route: 'dashboard' },
  { id: 'clients', label: 'Clients', icon: 'users', href: '#/clients', route: 'clients' },
  { id: 'leads', label: 'Leads', icon: 'target', href: '#/leads', route: 'leads' },
  { id: 'history', label: 'History', icon: 'folder', href: '#/history', route: 'history' },
  { id: 'usage', label: 'Usage & costs', icon: 'chart', href: '#/usage', route: 'usage' },
  { id: 'notifications', label: 'Messages', icon: 'bell', href: '#/notifications', route: 'notifications' },
  { id: 'settings', label: 'Settings', icon: 'settings', href: '#/settings', route: 'settings' }
];

const BOTTOM_ITEMS = [
  { id: 'dashboard', label: 'Home', icon: 'dashboard', href: '#/dashboard' },
  { id: 'clients', label: 'Clients', icon: 'users', href: '#/clients' },
  { id: 'usage', label: 'Usage', icon: 'chart', href: '#/usage' },
  { id: 'notifications', label: 'Messages', icon: 'bell', href: '#/notifications' },
  { id: 'settings', label: 'More', icon: 'settings', href: '#/settings' }
];

const ROUTES = [
  { name: 'dashboard', pattern: /^\/?dashboard\/?$/, title: 'Dashboard', view: dashboardView },
  { name: 'clients', pattern: /^\/?clients\/?$/, title: 'Clients', view: clientsView },
  { name: 'leads', pattern: /^\/?leads\/?$/, title: 'Leads', view: leadsBoardView },
  { name: 'client-new', pattern: /^\/?clients\/new\/?$/, title: 'New client', view: clientFormView },
  { name: 'client-detail', pattern: /^\/?clients\/([0-9a-f-]{36})\/?$/i, title: 'Client', view: clientDetailView },
  { name: 'history', pattern: /^\/?history\/?$/, title: 'Completed history', view: clientsView, props: { status: 'completed', history: true } },
  { name: 'usage', pattern: /^\/?usage\/?$/, title: 'Usage & costs', view: usageView },
  { name: 'notifications', pattern: /^\/?notifications\/?$/, title: 'Notification centre', view: notificationsView },
  { name: 'settings', pattern: /^\/?settings\/?$/, title: 'Settings', view: settingsView }
];

const shell = {
  view: document.getElementById('view'),
  nav: document.getElementById('primary-nav'),
  bottomNav: document.getElementById('bottom-nav'),
  topTitle: document.getElementById('page-title'),
  topSubtitle: document.getElementById('page-subtitle'),
  topActions: document.getElementById('topbar-actions'),
  sidebar: document.getElementById('sidebar'),
  backdrop: document.getElementById('nav-backdrop'),
  toggle: document.getElementById('nav-toggle'),
  close: document.getElementById('nav-close'),
  userChip: document.getElementById('user-chip'),
  userName: document.getElementById('user-name'),
  userEmail: document.getElementById('user-email'),
  userAvatar: document.getElementById('user-avatar'),
  logout: document.getElementById('logout-btn'),
  sampleNote: document.getElementById('sidebar-note')
};

const state = {
  user: null,
  settings: null,
  system: null,
  catalog: null,
  alertCount: 0,
  cleanups: [],
  currentRoute: null,
  loading: false
};

let alertTimer = null;
let searchCache = null;
let commandPalette = null;

function repoInitials() {
  return initials(state.user?.name || 'Admin');
}

function buildNav() {
  shell.nav.innerHTML = NAV_ITEMS.map(
    (item) => html`
      <a class="nav-link" data-route="${item.route}" href="${item.href}" title="${item.label}">
        <span class="nav-icon">${icon(item.icon)}</span>
        <span class="nav-label">${item.label}</span>
        ${item.id === 'notifications' ? html`<span class="nav-badge" data-alert-badge hidden></span>` : ''}
      </a>
    `
  ).join('');

  shell.bottomNav.innerHTML = BOTTOM_ITEMS.map(
    (item) => html`
      <a class="bottom-link" data-route="${item.route || item.id}" href="${item.href}">
        <span class="bottom-icon">${icon(item.icon)}</span>
        <span>${item.label}</span>
        ${item.id === 'notifications' ? html`<span class="bottom-badge" data-alert-dot hidden></span>` : ''}
      </a>
    `
  ).join('');
}

function buildTopbar() {
  shell.topActions.innerHTML = html`
    <button class="topbar-search" id="cmdk-trigger" type="button" title="Search (⌘K)" aria-label="Search clients and pages">
      ${icon('search')}
      <span class="topbar-search-label">Search…</span>
      <kbd class="topbar-kbd">⌘K</kbd>
    </button>
    <button class="icon-btn alert-btn" id="alerts-btn" type="button" title="Notification centre" aria-label="Notification centre">
      ${icon('bell')}
      <span class="alert-dot" data-alert-badge hidden></span>
    </button>
    <a class="btn btn-primary new-client-btn" href="#/clients/new" title="Add a new client">
      ${icon('plus')}
      <span>New client</span>
    </a>
  `;
  document.getElementById('alerts-btn')?.addEventListener('click', () => {
    window.location.hash = '#/notifications';
  });
  document.getElementById('cmdk-trigger')?.addEventListener('click', () => commandPalette?.open());
}

function hydrateUser() {
  const name = state.user?.name || 'Admin';
  shell.userName.textContent = name;
  shell.userEmail.textContent = state.user?.email || '';
  shell.userAvatar.textContent = repoInitials();
  shell.logout.innerHTML = icon('logout');
  shell.logout.setAttribute('aria-label', 'Sign out');
  shell.toggle.innerHTML = icon('menu');
  shell.close.innerHTML = icon('x');
  const brand = state.settings?.business;
  if (brand) applyBrand({ ...brand, name: brand.name, owner_name: brand.owner_name });
  if (state.system?.sampleClients > 0) {
    shell.sampleNote.hidden = false;
    shell.sampleNote.querySelector('.sidebar-note-icon').innerHTML = icon('sparkles').toString();
  }
}

function updateAlertBadges() {
  const count = state.alertCount || 0;
  document.querySelectorAll('[data-alert-badge]').forEach((node) => {
    if (count > 0) {
      node.hidden = false;
      node.textContent = count > 99 ? '99+' : String(count);
    } else {
      node.hidden = true;
    }
  });
  document.querySelectorAll('[data-alert-dot]').forEach((node) => {
    node.hidden = count === 0;
  });
}

async function refreshAlerts() {
  try {
    const data = await api('/notifications/counts', { redirectOn401: false });
    const counts = data.counts || {};
    state.alertCount = (counts.pending || 0) + (counts.failed || 0);
    updateAlertBadges();
  } catch {
    /* quiet */
  }
}

function startAlertPolling() {
  clearInterval(alertTimer);
  alertTimer = setInterval(() => {
    if (!document.hidden) refreshAlerts();
  }, 60_000);
}

function closeDrawer() {
  document.body.classList.remove('nav-open');
  shell.toggle?.setAttribute('aria-expanded', 'false');
  shell.backdrop.hidden = true;
}

function openDrawer() {
  document.body.classList.add('nav-open');
  shell.toggle?.setAttribute('aria-expanded', 'true');
  shell.backdrop.hidden = false;
}

function resolveRoute() {
  const raw = window.location.hash.replace(/^#/, '') || '/dashboard';
  for (const route of ROUTES) {
    const match = raw.match(route.pattern);
    if (match) {
      return { ...route, params: { id: match[1] ?? null } };
    }
  }
  return null;
}

function setActiveNav(routeName) {
  const navId =
    routeName === 'client-new' || routeName === 'client-detail' ? 'clients' : routeName;
  document.querySelectorAll('.nav-link, .bottom-link').forEach((link) => {
    const isActive = link.dataset.route === navId;
    link.classList.toggle('active', isActive);
    if (isActive) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  });
}

function setPageMeta({ title, subtitle }) {
  if (title) shell.topTitle.textContent = title;
  if (subtitle !== undefined) {
    shell.topSubtitle.textContent = subtitle || '';
    shell.topSubtitle.hidden = !subtitle;
  }
  document.title = `${shell.topTitle.textContent} · ${state.settings?.business?.name || 'Eneru'} CRM`;
}

function runCleanups() {
  for (const cleanup of state.cleanups.splice(0)) {
    try {
      cleanup();
    } catch (error) {
      console.warn('Cleanup failed', error);
    }
  }
}

const ctx = {
  get user() {
    return state.user;
  },
  get settings() {
    return state.settings;
  },
  get system() {
    return state.system;
  },
  get catalog() {
    return state.catalog;
  },
  async loadCatalog(force = false) {
    if (!state.catalog || force) {
      const data = await api('/catalog');
      state.catalog = data.services;
    }
    return state.catalog;
  },
  invalidateCatalog() {
    state.catalog = null;
  },
  navigate(hash) {
    const target = hash.startsWith('#') ? hash : `#/${String(hash).replace(/^\/+/, '')}`;
    if (window.location.hash === target) renderRoute();
    else window.location.hash = target;
  },
  setPageMeta,
  onCleanup(cleanup) {
    state.cleanups.push(cleanup);
  },
  setUser(user) {
    if (!user) return;
    state.user = { ...state.user, ...user };
    hydrateUser();
  },
  refreshAlerts,
  async reloadSettings() {
    const data = await api('/settings');
    state.settings = data.settings;
    state.system = data.system;
    applyBrand(state.settings.business);
    return data;
  }
};

function loadingMarkup() {
  return html`
    <div class="page-loading">
      <div class="skeleton skeleton-title"></div>
      <div class="skeleton skeleton-sub"></div>
      <div class="skeleton-grid">
        ${Array.from({ length: 4 }, () => html`<div class="skeleton skeleton-card"></div>`)}
      </div>
      ${skeletonRows(5)}
    </div>
  `;
}

function errorMarkup(error) {
  return html`
    <div class="error-state">
      <span class="empty-state-icon">${icon('alert')}</span>
      <h3>We could not load this page</h3>
      <p>${error?.message || 'An unexpected error occurred.'}</p>
      <div class="row" style="justify-content:center">
        <button class="btn btn-primary" id="retry-route" type="button">${icon('refresh')} Try again</button>
        <a class="btn btn-outline" href="#/dashboard">Go to dashboard</a>
      </div>
    </div>
  `;
}

async function renderRoute() {
  if (state.loading) return;
  const route = resolveRoute();
  closeDrawer();
  runCleanups();
  setActiveNav(route?.name);
  shell.view.innerHTML = loadingMarkup().toString();

  if (!route) {
    setPageMeta({ title: 'Not found', subtitle: '' });
    shell.view.innerHTML = html`
      <div class="error-state">
        <span class="empty-state-icon">${icon('search')}</span>
        <h3>Page not found</h3>
        <p>That page does not exist. Try the dashboard instead.</p>
        <a class="btn btn-primary" href="#/dashboard">Back to dashboard</a>
      </div>
    `.toString();
    return;
  }

  setPageMeta({ title: route.title, subtitle: '' });
  const newClientButton = document.querySelector('.new-client-btn');
  if (newClientButton) newClientButton.hidden = route.name === 'client-new';
  state.loading = true;
  window.scrollTo({ top: 0, behavior: 'instant' });
  try {
    await route.view.mount({ root: shell.view, ctx, params: { ...route.params, ...(route.props || {}) } });
    shell.view.querySelectorAll('[data-autofocus]').forEach((node) => node.focus());
    state.currentRoute = route;
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) {
      window.location.replace('/login');
      return;
    }
    console.error('Route failed:', error);
    shell.view.innerHTML = errorMarkup(error).toString();
    shell.view.querySelector('#retry-route')?.addEventListener('click', () => renderRoute());
  } finally {
    state.loading = false;
    refreshAlerts();
  }
}

function attachShellEvents() {
  shell.toggle?.addEventListener('click', () => {
    if (document.body.classList.contains('nav-open')) closeDrawer();
    else openDrawer();
  });
  shell.close?.addEventListener('click', closeDrawer);
  shell.backdrop?.addEventListener('click', closeDrawer);
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && document.body.classList.contains('nav-open')) closeDrawer();
  });
  window.addEventListener('hashchange', renderRoute);
  shell.logout?.addEventListener('click', async () => {
    try {
      await logout();
    } catch {
      /* ignore */
    }
    window.location.replace('/login');
  });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) refreshAlerts();
  });
  window.addEventListener('unhandledrejection', (event) => {
    if (event.reason instanceof ApiError) {
      toast(event.reason.message, 'error');
      event.preventDefault();
    }
  });
}

/* Placeholder until `ctx` exists (declared below); boot() swaps in the real
   palette once the session is known, so the ⌘K listener is live immediately. */
commandPalette = {
  open: () => {},
  close: () => {},
  isOpen: () => false
};

async function boot() {
  try {
    const session = await fetchSession();
    if (!session.authenticated) {
      window.location.replace('/login');
      return;
    }
    state.user = session.user;

    const [settingsData, brand] = await Promise.all([
      api('/settings').catch(() => null),
      fetchBrand()
    ]);
    if (settingsData) {
      state.settings = settingsData.settings;
      state.system = settingsData.system;
      applyBrand(state.settings.business);
    } else if (brand) {
      applyBrand(brand);
      state.settings = { business: brand };
    }

    buildNav();
    buildTopbar();
    hydrateUser();
    commandPalette = createCommandPalette({ ctx });
    attachShellEvents();
    updateAlertBadges();
    refreshAlerts();
    startAlertPolling();
    await renderRoute();
  } catch (error) {
    console.error('Boot failed:', error);
    shell.view.innerHTML = errorMarkup(error).toString();
  }
}

boot();
