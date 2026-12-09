/**
 * Leads pipeline board.
 *
 * A kanban-style board over the SAME `/api/clients?status=lead` rows the list
 * view uses — no new endpoint, no new columns. The columns are derived from
 * state the CRM already tracks, so the board cannot disagree with the reminder
 * engine:
 *
 *   Due now     next_follow_up_at <= now, follow_up_count < max
 *   This week   next follow_up within 7 days
 *   Scheduled   has a next_follow_up_at beyond 7 days
 *   Cooling     follow_up_count >= max - 1  (one nudge from stale)
 *   Unscheduled no next_follow_up_at at all
 *
 * Deliberately NO drag-and-drop: moving a lead between these columns would
 * mean "send a nudge" or "confirm the deal", which are actions with real
 * side effects (email, status change). A card links to the client page where
 * those actions already live, behind a confirmation.
 */

import { api } from '../api.js';
import {
  html,
  icon,
  number,
  date,
  relativeTime,
  emptyState,
  avatar,
  toast,
  debounce
} from '../ui.js';

/* Mirrors server/lib/reminders.js defaults; overridden by settings when known. */
const DEFAULT_MAX_NUDGES = 5;

const DAY = 86_400_000;

function followUpDate(value) {
  if (!value) return null;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

/**
 * Bucket one lead. Returns a column id plus the facts the card renders.
 * Date maths uses `next_follow_up_at` (a timestamptz, so a real Date) and
 * never `String().slice()` — see feature-build-discipline §9.
 */
function classify(lead, maxNudges, nowArg) {
  // Accept a Date, epoch ms, or nothing — a caller passing a number must not
  // throw a TypeError and blank the whole board.
  const now = nowArg instanceof Date ? nowArg : new Date(nowArg ?? Date.now());
  const due = followUpDate(lead.next_follow_up_at);
  const count = Number(lead.follow_up_count || 0);
  const cooling = count >= Math.max(0, maxNudges - 1);
  const days = due ? Math.round((due.getTime() - now.getTime()) / DAY) : null;

  let column;
  if (cooling) column = 'cooling';
  else if (due && due.getTime() <= now.getTime()) column = 'due';
  else if (due && days <= 7) column = 'week';
  else if (due) column = 'scheduled';
  else column = 'unscheduled';

  return { ...lead, column, dueDate: due, daysUntil: days, nudgeCount: count, cooling };
}

const COLUMNS = [
  { id: 'due', label: 'Due now', tone: 'danger', hint: 'Follow-up due' },
  { id: 'week', label: 'This week', tone: 'warning', hint: 'Next 7 days' },
  { id: 'scheduled', label: 'Scheduled', tone: 'info', hint: 'Later' },
  { id: 'cooling', label: 'Cooling', tone: 'warning', hint: 'One nudge from stale' },
  { id: 'unscheduled', label: 'Unscheduled', tone: 'muted', hint: 'No follow-up set' }
];

function leadCard(lead) {
  const headline = lead.business_name || lead.name;
  const sub = lead.business_name ? lead.name : '';
  const source = lead.lead_source ? String(lead.lead_source) : '';

  /* One line of timing. Which line depends on the column, but there is
     only ever one — the board is for scanning, the client page is for detail.
     NOTE: relativeTime() is past-tense ("3d ago"), so it must only be used for
     follow-ups already due; a future date renders as a calendar date. */
  let when = 'No follow-up set';
  let whenClass = 'muted';
  if (lead.cooling) {
    when = `${lead.nudgeCount} of ${lead.maxNudges} nudges sent`;
    whenClass = 'warn';
  } else if (lead.dueDate) {
    const overdue = lead.dueDate.getTime() <= Date.now();
    when = overdue
      ? `Follow-up due ${relativeTime(lead.next_follow_up_at)}`
      : `Follow-up on ${date(lead.next_follow_up_at, { short: true })}`;
    whenClass = overdue ? 'danger' : '';
  }

  return html`
    <a class="lead-card" href="#/clients/${lead.id}" data-column="${lead.column}">
      <div class="lead-card-main">
        ${avatar(lead.name, 'avatar avatar-sm')}
        <div class="lead-card-text">
          <span class="lead-card-title">${headline}</span>
          ${sub ? html`<span class="lead-card-sub">${sub}</span>` : ''}
        </div>
      </div>
      <div class="lead-card-foot">
        <span class="lead-card-when ${whenClass}">${when}</span>
        ${source ? html`<span class="lead-card-source">${source}</span>` : ''}
      </div>
    </a>
  `;
}

export default {
  async mount({ root, ctx, params }) {
    const maxNudges = Number(ctx.settings?.notifications?.reminder_max_nudges) || DEFAULT_MAX_NUDGES;

    const state = {
      leads: [],
      q: '',
      counts: {}
    };

    ctx.setPageMeta({
      title: 'Leads',
      subtitle: 'Enquiries still in discussion, grouped by what needs doing next.'
    });

    async function fetchLeads() {
      const query = new URLSearchParams({ status: 'lead', sort: 'recent', limit: '200', page: '1' });
      if (state.q) query.set('q', state.q);
      return api(`/clients?${query.toString()}`);
    }

    const initial = await fetchLeads();
    state.leads = initial.clients || [];
    state.counts = initial.counts || {};

    root.innerHTML = html`
      <div class="page leads-page">
        <div class="page-intro">
          <div>
            <p class="eyebrow">Pipeline</p>
            <h2>Leads</h2>
            <p>A lead becomes a client when you confirm it. Until then the CRM nudges you every few days.</p>
          </div>
          <div class="page-intro-actions">
            <a class="btn btn-outline" href="#/clients?status=lead">${icon('list')} List view</a>
            <a class="btn btn-primary" href="#/clients/new">${icon('plus')} Add lead</a>
          </div>
        </div>

        <div class="card toolbar-card">
          <div class="toolbar">
            <div class="search-box">
              ${icon('search')}
              <input id="lead-search" type="search" class="input input-sm"
                     placeholder="Search leads…" aria-label="Search leads">
            </div>
            <div class="toolbar-spacer"></div>
            <span class="muted small" id="lead-total"></span>
          </div>
        </div>

        <div class="lead-board" id="lead-board"></div>
        <div id="lead-board-empty" hidden></div>
      </div>
    `.toString();

    const board = root.querySelector('#lead-board');
    const emptyBox = root.querySelector('#lead-board-empty');
    const searchInput = root.querySelector('#lead-search');
    const totalLabel = root.querySelector('#lead-total');

    function paint() {
      const now = Date.now();
      const classified = state.leads.map((lead) => {
        const bucket = classify(lead, maxNudges, now);
        bucket.maxNudges = maxNudges;
        return bucket;
      });

      const total = classified.length;
      totalLabel.textContent = total
        ? `${number(total)} ${total === 1 ? 'lead' : 'leads'} in the pipeline`
        : '';

      if (total === 0) {
        board.hidden = true;
        emptyBox.hidden = false;
        emptyBox.innerHTML = emptyState({
          icon: state.q ? 'search' : 'users',
          title: state.q ? `No leads match “${state.q}”` : 'No leads yet',
          text: state.q
            ? 'Try a different name or clear the search.'
            : 'When an enquiry comes in and the discussion is still open, add it as a lead. The CRM will remind you to follow up.',
          action: state.q
            ? html`<button class="btn btn-outline" type="button" id="lead-clear">${icon('x')} Clear search</button>`
            : html`<a class="btn btn-primary" href="#/clients/new">${icon('plus')} Add your first lead</a>`
        }).toString();
        emptyBox.querySelector('#lead-clear')?.addEventListener('click', () => {
          searchInput.value = '';
          state.q = '';
          reload();
        });
        return;
      }

      board.hidden = false;
      emptyBox.hidden = true;

      board.innerHTML = COLUMNS.map((column) => {
        const items = classified.filter((lead) => lead.column === column.id);
        return html`
          <section class="lead-column" data-column="${column.id}">
            <header class="lead-column-head">
              <span class="lead-column-dot tone-${column.tone}"></span>
              <h3>${column.label}</h3>
              <span class="lead-column-count">${items.length}</span>
            </header>
            <div class="lead-column-body">
              ${items.length
                ? items
                    .sort((a, b) => {
                      const at = a.dueDate ? a.dueDate.getTime() : Infinity;
                      const bt = b.dueDate ? b.dueDate.getTime() : Infinity;
                      return at - bt;
                    })
                    .map(leadCard)
                : html`<p class="lead-column-empty">${column.hint}</p>`}
            </div>
          </section>
        `;
      }).join('');
    }

    async function reload() {
      try {
        const data = await fetchLeads();
        state.leads = data.clients || [];
        state.counts = data.counts || {};
        paint();
      } catch (error) {
        toast(error.message || 'Could not load leads.', 'error');
      }
    }

    searchInput.addEventListener(
      'input',
      debounce(() => {
        state.q = searchInput.value.trim();
        reload();
      }, 260)
    );

    paint();
  }
};
