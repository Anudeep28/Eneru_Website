/**
 * Command palette (⌘K / Ctrl-K).
 *
 * A dependency-free fuzzy command list, modelled on Documenso's command menu
 * and cmdk: one input, a filtered list, arrow keys to move, Enter to run,
 * Escape to close. Client results come from the same `/api/clients` endpoint
 * the list view uses, so the palette never invents its own data path.
 *
 *   const palette = createCommandPalette({ ctx });
 *   palette.open();     // bound to ⌘K globally inside this module
 */

import { api } from './api.js';
import { html } from './ui.js';

/* Static commands: always available, filtered by the typed query. */
function staticCommands(ctx) {
  return [
    { id: 'new-client', label: 'New client', hint: 'Create a client and quotation', icon: '+', group: 'Create',
      keywords: 'add create customer quotation', run: () => ctx.navigate('#/clients/new') },
    { id: 'go-dashboard', label: 'Go to Dashboard', icon: '›', group: 'Go to',
      keywords: 'home overview today', run: () => ctx.navigate('#/dashboard') },
    { id: 'go-clients', label: 'Go to Clients', icon: '›', group: 'Go to',
      keywords: 'active roster people', run: () => ctx.navigate('#/clients') },
    { id: 'go-leads', label: 'Go to Leads board', icon: '›', group: 'Go to',
      keywords: 'pipeline enquiries follow up board kanban', run: () => ctx.navigate('#/leads') },
    { id: 'go-leads-list', label: 'Go to Leads (list)', icon: '›', group: 'Go to',
      keywords: 'leads table list enquiries', run: () => ctx.navigate('#/clients?status=lead') },
    { id: 'go-history', label: 'Go to History', icon: '›', group: 'Go to',
      keywords: 'completed archive past', run: () => ctx.navigate('#/history') },
    { id: 'go-usage', label: 'Go to Usage & costs', icon: '›', group: 'Go to',
      keywords: 'software subscriptions spend purchases', run: () => ctx.navigate('#/usage') },
    { id: 'go-messages', label: 'Go to Messages', icon: '›', group: 'Go to',
      keywords: 'notifications email whatsapp alerts', run: () => ctx.navigate('#/notifications') },
    { id: 'go-settings', label: 'Go to Settings', icon: '›', group: 'Go to',
      keywords: 'business profile reminders catalog', run: () => ctx.navigate('#/settings') }
  ];
}

/* Subsequence fuzzy match: 'ncl' matches 'New Client'. Returns a score or -1. */
function fuzzyScore(query, text) {
  if (!query) return 0;
  const q = query.toLowerCase();
  const t = text.toLowerCase();
  const direct = t.indexOf(q);
  if (direct === 0) return 1000 - t.length;      // prefix match beats everything
  if (direct > 0) return 700 - direct - t.length; // word-boundary-ish substring
  let ti = 0;
  let score = 0;
  let streak = 0;
  for (const char of q) {
    const found = t.indexOf(char, ti);
    if (found === -1) return -1;
    streak = found === ti ? streak + 1 : 0;
    score += 10 + streak * 4 - Math.min(found - ti, 6);
    ti = found + 1;
  }
  return score;
}

function scoreItem(query, item) {
  const haystack = [item.label, item.hint || '', item.keywords || '', item.group || ''].join(' ');
  return fuzzyScore(query, haystack);
}

export function createCommandPalette({ ctx }) {
  const commands = staticCommands(ctx);

  const backdrop = document.createElement('div');
  backdrop.className = 'cmdk-backdrop';
  backdrop.hidden = true;
  backdrop.innerHTML = html`
    <div class="cmdk" role="dialog" aria-modal="true" aria-label="Command palette">
      <div class="cmdk-search">
        <span class="cmdk-search-icon" aria-hidden="true">⌕</span>
        <input id="cmdk-input" type="text" class="cmdk-input" autocomplete="off" spellcheck="false"
               placeholder="Search clients or jump to a page…" role="combobox"
               aria-expanded="true" aria-controls="cmdk-list" aria-autocomplete="list">
        <kbd class="cmdk-kbd">Esc</kbd>
      </div>
      <div class="cmdk-list" id="cmdk-list" role="listbox"></div>
      <div class="cmdk-foot">
        <span><kbd>↑</kbd><kbd>↓</kbd> navigate</span>
        <span><kbd>↵</kbd> open</span>
        <span><kbd>⌘K</kbd> toggle</span>
      </div>
    </div>
  `.toString();
  document.body.append(backdrop);

  const input = backdrop.querySelector('#cmdk-input');
  const list = backdrop.querySelector('#cmdk-list');
  const cmdk = backdrop.querySelector('.cmdk');

  let results = [];
  let activeIndex = 0;
  let clientCache = null;     // loaded once per open
  let clientRequest = null;
  let isOpen = false;
  let previousFocus = null;

  function setResults(items) {
    results = items;
    if (activeIndex >= results.length) activeIndex = Math.max(0, results.length - 1);
    paint();
  }

  function paint() {
    if (results.length === 0) {
      list.innerHTML = html`
        <div class="cmdk-empty">
          <p>No matches</p>
          <span>Try a client name, or type “new” to create one.</span>
        </div>
      `.toString();
      return;
    }
    let lastGroup = null;
    list.innerHTML = results
      .map((item, index) => {
        const heading = item.group && item.group !== lastGroup
          ? html`<div class="cmdk-group">${item.group}</div>`.toString()
          : '';
        lastGroup = item.group || lastGroup;
        return `${heading}${html`
          <button class="cmdk-item ${index === activeIndex ? 'is-active' : ''}" type="button"
                  role="option" aria-selected="${index === activeIndex}" data-index="${index}">
            <span class="cmdk-item-icon" aria-hidden="true">${item.icon || '•'}</span>
            <span class="cmdk-item-text">
              <strong>${item.label}</strong>
              ${item.hint ? html`<small>${item.hint}</small>` : ''}
            </span>
            ${item.meta ? html`<span class="cmdk-item-meta">${item.meta}</span>` : ''}
          </button>`.toString()}`;
      })
      .join('');
    list.querySelector('.cmdk-item.is-active')?.scrollIntoView({ block: 'nearest' });
  }

  function moveActive(delta) {
    if (results.length === 0) return;
    activeIndex = (activeIndex + delta + results.length) % results.length;
    paint();
  }

  function runActive() {
    const item = results[activeIndex];
    if (!item) return;
    close();
    // Defer so the palette closes before navigation repaints the view.
    setTimeout(() => item.run(), 0);
  }

  function clientCommands(clients, query) {
    return clients
      .map((client) => {
        const label = client.business_name || client.name;
        const sub = client.business_name ? client.name : '';
        const item = {
          id: `client-${client.id}`,
          label,
          hint: [sub, client.status].filter(Boolean).join(' · '),
          meta: client.status === 'lead' ? 'Lead' : '',
          icon: '👤',
          group: 'Clients',
          keywords: `${client.name || ''} ${client.business_name || ''} ${client.mobile || ''}`,
          run: () => ctx.navigate(`#/clients/${client.id}`)
        };
        item._score = scoreItem(query, item) + 200; // clients rank above static nav for name queries
        return item;
      })
      .filter((item) => !query || item._score >= 200)
      .sort((a, b) => b._score - a._score)
      .slice(0, 8);
  }

  function render(query) {
    const q = query.trim();
    const scored = commands
      .map((cmd) => ({ ...cmd, _score: scoreItem(q, cmd) }))
      .filter((cmd) => cmd._score >= 0)
      .sort((a, b) => b._score - a._score);

    // When the query is empty show navigation and create commands only.
    const base = q ? scored : scored;
    const clientItems = clientCache ? clientCommands(clientCache, q) : [];
    activeIndex = 0;
    setResults([...clientItems, ...base]);
  }

  async function loadClients() {
    if (clientCache || clientRequest) return;
    clientRequest = (async () => {
      const [active, leads] = await Promise.all([
        api('/clients?limit=200&page=1&status=active').catch(() => ({ clients: [] })),
        api('/clients?limit=200&page=1&status=lead').catch(() => ({ clients: [] }))
      ]);
      return [...(active.clients || []), ...(leads.clients || [])];
    })()
      .then((clients) => {
        clientCache = clients;
        // Re-render only if the user has not typed yet — otherwise the typed
        // query already produced its results and this would clobber them.
        if (isOpen && !input.value.trim()) render('');
      })
      .catch(() => {
        clientCache = [];
      })
      .finally(() => {
        clientRequest = null;
      });
  }

  function open() {
    if (isOpen) return;
    isOpen = true;
    previousFocus = document.activeElement;
    backdrop.hidden = false;
    document.body.classList.add('cmdk-open');
    clientCache = null;
    input.value = '';
    render('');
    requestAnimationFrame(() => input.focus());
    loadClients();
  }

  function close() {
    if (!isOpen) return;
    isOpen = false;
    backdrop.hidden = true;
    document.body.classList.remove('cmdk-open');
    if (previousFocus instanceof HTMLElement) previousFocus.focus?.();
  }

  input.addEventListener('input', () => render(input.value));

  input.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      moveActive(1);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      moveActive(-1);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      runActive();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      close();
    }
  });

  list.addEventListener('click', (event) => {
    const button = event.target.closest('.cmdk-item');
    if (!button) return;
    activeIndex = Number(button.dataset.index);
    runActive();
  });

  backdrop.addEventListener('mousedown', (event) => {
    if (!cmdk.contains(event.target)) close();
  });

  document.addEventListener('keydown', (event) => {
    const isToggle = (event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k';
    if (isToggle) {
      event.preventDefault();
      if (isOpen) close();
      else open();
      return;
    }
    if (isOpen && event.key === 'Escape') {
      event.preventDefault();
      close();
    }
  });

  return { open, close, isOpen: () => isOpen };
}
