import { api } from '../api.js';
import {
  html,
  icon,
  money,
  moneyCompact,
  number,
  date,
  dateTime,
  statusBadge,
  statCard,
  emptyState,
  avatar,
  dueMeta,
  debounce,
  pluralize,
  toast
} from '../ui.js';

const SORT_OPTIONS = [
  { value: 'recent', label: 'Recently added' },
  { value: 'name', label: 'Name (A–Z)' },
  { value: 'due', label: 'Next due date' },
  { value: 'meeting', label: 'Next meeting' },
  { value: 'quote', label: 'Quote value' }
];

const STATUS_LABELS = { active: 'Active clients', completed: 'Completed clients', archived: 'Archived clients' };

function summaryCards(clients, status) {
  const total = clients.reduce((sum, client) => sum + Number(client.total_amount || 0), 0);
  const openWorks = clients.reduce((sum, client) => sum + Number(client.open_count || 0), 0);
  const overdue = clients.reduce((sum, client) => sum + Number(client.overdue_count || 0), 0);
  if (status === 'completed') {
    const thisMonth = clients.filter((client) => {
      if (!client.completed_at) return false;
      const when = new Date(client.completed_at);
      const now = new Date();
      return when.getMonth() === now.getMonth() && when.getFullYear() === now.getFullYear();
    }).length;
    return html`
      ${statCard({ label: 'Completed clients', value: number(clients.length), icon: 'check-circle', tone: 'success', foot: 'In your history' })}
      ${statCard({ label: 'Delivered value', value: moneyCompact(total), icon: 'wallet', tone: 'accent', foot: 'Across completed work' })}
      ${statCard({ label: 'Completed this month', value: number(thisMonth), icon: 'calendar', tone: 'info', foot: 'Recently wrapped' })}
      ${statCard({ label: 'Archived work items', value: number(clients.reduce((sum, client) => sum + Number(client.service_count || 0), 0)), icon: 'briefcase', tone: 'purple', foot: 'With full details' })}
    `;
  }
  return html`
    ${statCard({ label: 'Active clients', value: number(clients.length), icon: 'users', tone: 'accent', foot: 'Growing your studio' })}
    ${statCard({ label: 'Open work items', value: number(openWorks), icon: 'briefcase', tone: 'info', foot: 'In production' })}
    ${statCard({ label: 'Needs attention', value: number(overdue), icon: 'alert', tone: overdue ? 'danger' : 'success', foot: overdue ? 'Overdue work' : 'All on track' })}
    ${statCard({ label: 'Open quote value', value: moneyCompact(total), icon: 'wallet', tone: 'success', foot: 'Active engagements' })}
  `;
}

function clientRow(client, status) {
  const due = dueMeta(client.next_due);
  const meeting = client.next_meeting_at ? dateTime(client.next_meeting_at) : '—';
  const finished = client.completed_at ? date(client.completed_at) : '—';
  return html`
    <tr data-href="#/clients/${client.id}">
      <td data-label="Client">
        <div class="client-cell">
          ${avatar(client.name, 'avatar avatar-sm')}
          <div class="client-cell-main">
            <a class="client-name" href="#/clients/${client.id}">${client.name}</a>
            <span class="client-business">${client.business_name || '—'}</span>
          </div>
          ${client.is_sample ? html`<span class="badge badge-muted tiny-badge">Sample</span>` : ''}
        </div>
      </td>
      <td data-label="Work">
        <span class="work-chip">
          <strong>${number(client.open_count || 0)}</strong> open
          <span class="muted">/ ${number(client.service_count || 0)} total</span>
        </span>
        ${client.overdue_count ? html`<span class="badge badge-danger tiny-badge">${client.overdue_count} overdue</span>` : ''}
      </td>
      <td data-label="${status === 'completed' ? 'Completed' : 'Next due'}">
        ${status === 'completed'
          ? html`<span class="muted">${finished}</span>`
          : html`<span class="badge ${due.badgeClass}">${due.label}</span>`}
      </td>
      <td data-label="Quote value" class="right">
        <span class="cell-strong tabular">${money(client.total_amount || 0)}</span>
      </td>
      <td data-label="Next meeting">
        ${status === 'completed' ? html`<span class="muted">${number(client.service_count || 0)} ${pluralize(client.service_count || 0, 'work item')}</span>` : html`<span class="nowrap">${meeting}</span>`}
      </td>
      <td class="row-chevron">${icon('chevron-right')}</td>
    </tr>
  `;
}

function emptyMarkup(status) {
  if (status === 'completed') {
    return emptyState({
      icon: 'folder',
      title: 'No completed clients yet',
      text: 'When a client’s work is finished, mark them complete and their full history will be kept here.',
      action: html`<a class="btn btn-primary" href="#/clients">${icon('users')} Go to active clients</a>`
    });
  }
  return emptyState({
    icon: 'users',
    title: 'No clients here yet',
    text: 'Add your first client and the CRM will build a quotation, schedule the welcome message and track the work for you.',
    action: html`<a class="btn btn-primary" href="#/clients/new">${icon('plus')} Add your first client</a>`
  });
}

export default {
  async mount({ root, ctx, params }) {
    const isHistory = Boolean(params.history);
    const state = {
      status: params.status || 'active',
      q: '',
      sort: isHistory ? 'completed' : 'recent',
      sortOptions: isHistory
        ? [
            { value: 'completed', label: 'Recently completed' },
            { value: 'name', label: 'Name (A–Z)' },
            { value: 'quote', label: 'Value' }
          ]
        : SORT_OPTIONS,
      clients: [],
      counts: { active: 0, completed: 0, archived: 0 },
      pagination: { total: 0, page: 1, limit: 200, hasMore: false }
    };

    async function fetchList() {
      const query = new URLSearchParams({ status: state.status, sort: state.sort, limit: '200', page: '1' });
      if (state.q) query.set('q', state.q);
      return api(`/clients?${query.toString()}`);
    }

    const initial = await fetchList();
    state.clients = initial.clients;
    state.counts = initial.counts;
    state.pagination = initial.pagination || state.pagination;

    ctx.setPageMeta({
      title: isHistory ? 'History' : 'Clients',
      subtitle: isHistory
        ? 'Every completed client, with their full work and quote details.'
        : 'Your studio roster — work, deadlines and quotations in one place.'
    });

    const tabs = isHistory
      ? html``
      : html`
          <div class="client-tabs" role="tablist" aria-label="Client status">
            ${['active', 'completed', 'archived'].map(
              (status) => html`
                <button class="client-tab ${state.status === status ? 'active' : ''}" type="button" data-status="${status}" role="tab">
                  ${status === 'active' ? 'Active' : status === 'completed' ? 'Completed' : 'Archived'}
                  <span class="tab-count" data-count="${status}">${state.counts[status] ?? 0}</span>
                </button>
              `
            )}
          </div>
        `;

    const summary = isHistory ? html`<section class="summary-grid">${summaryCards(state.clients, 'completed')}</section>` : '';

    root.innerHTML = html`
      <div class="page clients-page">
        <div class="page-intro">
          <div>
            <p class="eyebrow">${isHistory ? 'Client history' : 'Workspace'}</p>
            <h2>${isHistory ? 'Completed clients' : 'Clients'}</h2>
            <p>${isHistory ? 'The full record of every client whose work is finished.' : 'Manage the people and businesses you work with.'}</p>
          </div>
          <div class="page-intro-actions">
            ${isHistory ? html`<a class="btn btn-outline" href="#/clients">${icon('users')} Active clients</a>` : ''}
          </div>
        </div>

        ${summary}

        <div class="card toolbar-card">
          <div class="toolbar">
            ${tabs}
            ${isHistory ? html`<span class="muted small">Completed records</span>` : ''}
            <div class="toolbar-spacer"></div>
            <div class="search-box">
              ${icon('search')}
              <input id="client-search" type="search" class="input input-sm" placeholder="Search name, business, phone…" value="${state.q}" aria-label="Search clients">
            </div>
            <select id="client-sort" class="select input-sm sort-select" aria-label="Sort clients">
              ${state.sortOptions.map((option) => html`<option value="${option.value}" ${option.value === state.sort ? 'selected' : ''}>${option.label}</option>`)}
            </select>
          </div>
        </div>

        <div class="card table-card">
          <div class="table-wrap">
            <table class="table clients-table">
              <thead>
                <tr>
                  <th>Client</th>
                  <th>Work</th>
                  <th>${state.status === 'completed' ? 'Completed' : 'Next due'}</th>
                  <th class="right">Quote value</th>
                  <th>${state.status === 'completed' ? 'Scope' : 'Next meeting'}</th>
                  <th class="row-chevron"></th>
                </tr>
              </thead>
              <tbody id="clients-body">${state.clients.map((client) => clientRow(client, state.status))}</tbody>
            </table>
          </div>
          <div id="clients-empty" ${state.clients.length ? html`hidden` : ''}>${emptyMarkup(state.status)}</div>
          <div class="table-foot" id="clients-foot">
            <span id="clients-count">${state.clients.length} ${pluralize(state.clients.length, 'client')}</span>
            <span class="muted tiny">Click a row to open the client workspace</span>
          </div>
        </div>
      </div>
    `.toString();

    const tbody = root.querySelector('#clients-body');
    const empty = root.querySelector('#clients-empty');
    const tableWrap = root.querySelector('.table-wrap');
    const countLabel = root.querySelector('#clients-count');
    const searchInput = root.querySelector('#client-search');
    const sortSelect = root.querySelector('#client-sort');

    function renderRows() {
      tbody.innerHTML = state.clients.map((client) => clientRow(client, state.status)).join('');
      empty.innerHTML = emptyMarkup(state.status).toString();
      empty.hidden = state.clients.length > 0;
      tableWrap.hidden = state.clients.length === 0;
      const total = state.pagination?.total ?? state.clients.length;
      const shown = state.clients.length;
      countLabel.textContent =
        total > shown
          ? `${shown} of ${total} ${pluralize(total, 'client')} shown — search to narrow the list`
          : `${total} ${pluralize(total, 'client')}`;
      bindRows();
    }

    function bindRows() {
      tbody.querySelectorAll('tr[data-href]').forEach((row) => {
        row.addEventListener('click', (event) => {
          if (event.target.closest('a')) return;
          window.location.hash = row.dataset.href;
        });
      });
    }

    const reload = async () => {
      try {
        const data = await fetchList();
        state.clients = data.clients;
        state.counts = data.counts;
        state.pagination = data.pagination || state.pagination;
        renderRows();
        root.querySelectorAll('[data-count]').forEach((node) => {
          node.textContent = state.counts[node.dataset.count] ?? 0;
        });
      } catch (error) {
        toast(error.message || 'Could not load clients.', 'error');
      }
    };

    searchInput.addEventListener(
      'input',
      debounce(() => {
        state.q = searchInput.value.trim();
        reload();
      }, 260)
    );

    sortSelect.addEventListener('change', () => {
      state.sort = sortSelect.value;
      reload();
    });

    root.querySelectorAll('[data-status]').forEach((button) => {
      button.addEventListener('click', () => {
        if (button.dataset.status === state.status) return;
        state.status = button.dataset.status;
        root.querySelectorAll('[data-status]').forEach((item) => item.classList.toggle('active', item === button));
        const header = root.querySelectorAll('.clients-table thead th');
        if (header[2]) header[2].textContent = state.status === 'completed' ? 'Completed' : 'Next due';
        if (header[4]) header[4].textContent = state.status === 'completed' ? 'Scope' : 'Next meeting';
        reload();
      });
    });

    bindRows();
  }
};
