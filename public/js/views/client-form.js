import { api } from '../api.js';
import {
  html,
  icon,
  money,
  toast,
  addDaysISO,
  todayISO,
  date
} from '../ui.js';

const SERVICE_TYPES = [
  { value: 'one-time', label: 'One-time' },
  { value: 'short-term', label: 'Short-term' },
  { value: 'long-term', label: 'Long-term' },
  { value: 'monthly', label: 'Monthly retainer' },
  { value: 'weekly', label: 'Weekly' },
  { value: 'daily', label: 'Daily' }
];

const PRIORITIES = [
  { value: 'normal', label: 'Normal' },
  { value: 'high', label: 'High' },
  { value: 'urgent', label: 'Urgent' },
  { value: 'low', label: 'Low' }
];

const BILLING_CYCLES = [
  { value: 'monthly', label: 'Monthly' },
  { value: 'yearly', label: 'Yearly' },
  { value: 'quarterly', label: 'Quarterly' },
  { value: 'one-time', label: 'One-time' },
  { value: 'weekly', label: 'Weekly' }
];

// How a software tool is billed. 'both' = a subscription that ALSO has
// pay-as-you-go usage (e.g. a monthly plan plus extra API credits).
const BILLING_MODES = [
  { value: 'subscription', label: 'Subscription' },
  { value: 'usage', label: 'Pay-as-you-go' },
  { value: 'both', label: 'Subscription + usage' }
];

const uid = () => Math.random().toString(36).slice(2, 9);

function emptySoftware() {
  return {
    uid: uid(),
    software_name: '',
    vendor_name: '',
    subscription_amount: '',
    billing_cycle: 'monthly',
    billing_mode: 'subscription'
  };
}

function emptyService() {
  return {
    uid: uid(),
    service_id: null,
    service_name: '',
    short_name: '',
    custom: false,
    service_type: 'one-time',
    priority: 'normal',
    due_date: addDaysISO(todayISO(), 7),
    vendor_name: '',
    outsourced_amount: '',
    my_amount: '',
    notes: '',
    software: []
  };
}

function serviceTotal(service) {
  return (Number(service.outsourced_amount) || 0) + (Number(service.my_amount) || 0);
}

export default {
  async mount({ root, ctx }) {
    let catalog = [];
    try {
      catalog = await ctx.loadCatalog();
    } catch (error) {
      toast('Could not load the service catalogue.', 'error');
    }

    const settings = ctx.settings || {};
    const taxPercent = Number(settings.quote?.tax_percent) || 0;
    const taxLabel = settings.quote?.tax_label || 'GST';
    const services = [emptyService()];
    let dirty = false;

    // Default the first follow-up nudge to 3 days from now.
    const firstFollowUp = (() => {
      const d = new Date(Date.now() + 3 * 86_400_000);
      const pad = (n) => String(n).padStart(2, '0');
      return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
    })();

    ctx.setPageMeta({ title: 'New client', subtitle: 'Create the client, build the quotation and notify them.' });

    const serviceOptions = (service) => {
      return html`
        <option value="" ${!service.service_id && !service.custom ? 'selected' : ''}>Select a service…</option>
        ${catalog.map(
          (item) =>
            html`<option value="${item.id}" ${service.service_id === item.id ? 'selected' : ''}>${item.name}${item.category && item.category !== 'General' ? ` · ${item.category}` : ''}</option>`
        )}
        <option value="__custom" ${service.custom ? 'selected' : ''}>+ Custom service</option>
      `;
    };

    const softwareRow = (service, software) => html`
      <div class="software-row" data-sw-row data-sw-uid="${software.uid}" data-sw-mode="${software.billing_mode || 'subscription'}">
        <div class="field">
          <label class="sr-only">Software</label>
          <input class="input input-sm" data-sw-field="software_name" placeholder="Software / tool e.g. Canva Pro" value="${software.software_name}">
          <p class="field-error"></p>
        </div>
        <div class="field">
          <label class="sr-only">Vendor</label>
          <input class="input input-sm" data-sw-field="vendor_name" placeholder="Vendor (optional)" value="${software.vendor_name}">
        </div>
        <div class="field">
          <label class="sr-only">Subscription amount</label>
          <div class="input-affix" data-sw-sub-wrap>
            <span>₹</span>
            <input class="input input-sm" data-sw-field="subscription_amount" type="number" min="0" step="1" placeholder="Subscription" value="${software.subscription_amount}">
          </div>
        </div>
        <div class="field">
          <select class="select input-sm" data-sw-field="billing_cycle" aria-label="Billing cycle">
            ${BILLING_CYCLES.map((cycle) => html`<option value="${cycle.value}" ${software.billing_cycle === cycle.value ? 'selected' : ''}>${cycle.label}</option>`)}
          </select>
        </div>
        <div class="field">
          <select class="select input-sm" data-sw-field="billing_mode" aria-label="Billing mode">
            ${BILLING_MODES.map((mode) => html`<option value="${mode.value}" ${(software.billing_mode || 'subscription') === mode.value ? 'selected' : ''}>${mode.label}</option>`)}
          </select>
        </div>
        <button class="icon-btn sm danger" type="button" data-remove-software title="Remove software">${icon('trash')}</button>
      </div>
    `;

    const serviceCard = (service, index) => html`
      <article class="service-card" data-service-card data-service-uid="${service.uid}">
        <header class="service-card-head">
          <div class="service-card-title">
            <span class="service-number">${String(index + 1).padStart(2, '0')}</span>
            <div>
              <h3 data-service-heading>${service.service_name || 'New service'}</h3>
              <p>${serviceTotal(service) > 0 ? money(serviceTotal(service)) : 'Set the scope and quote'}</p>
            </div>
          </div>
          <button class="icon-btn sm danger" type="button" data-remove-service title="Remove service" ${services.length === 1 ? 'disabled' : ''}>
            ${icon('trash')}
          </button>
        </header>

        <div class="form-grid service-fields">
          <div class="field col-6">
            <label>Work service <span class="required-mark">*</span></label>
            <select class="select" data-service-select>
              ${serviceOptions(service)}
            </select>
            <div data-custom-wrap ${service.custom ? '' : 'hidden'}>
              <input class="input mt-1" data-field="service_name" placeholder="Name the custom service e.g. Podcast production" value="${service.custom ? service.service_name : ''}">
            </div>
            <p class="field-error"></p>
          </div>
          <div class="field col-3">
            <label>Service type</label>
            <select class="select" data-field="service_type">
              ${SERVICE_TYPES.map((type) => html`<option value="${type.value}" ${service.service_type === type.value ? 'selected' : ''}>${type.label}</option>`)}
            </select>
          </div>
          <div class="field col-3">
            <label>Short name <span class="field-hint">(optional)</span></label>
            <input class="input" data-field="short_name" maxlength="40" placeholder="e.g. Web App" value="${service.short_name || ''}">
            <p class="field-hint">Shown on the dashboard so similar services stay distinguishable.</p>
          </div>
          <div class="field col-3">
            <label>Due date <span class="required-mark">*</span></label>
            <input class="input" type="date" data-field="due_date" value="${service.due_date || ''}">
            <p class="field-error"></p>
          </div>

          <div class="field col-6">
            <label>Outsourced to (vendor)</label>
            <input class="input" data-field="vendor_name" placeholder="Business or freelancer name" value="${service.vendor_name}">
          </div>
          <div class="field col-3">
            <label>Outsourced amount</label>
            <div class="input-affix">
              <span>₹</span>
              <input class="input" type="number" min="0" step="1" data-field="outsourced_amount" placeholder="0" value="${service.outsourced_amount}">
            </div>
          </div>
          <div class="field col-3">
            <label>My quoted amount</label>
            <div class="input-affix">
              <span>₹</span>
              <input class="input" type="number" min="0" step="1" data-field="my_amount" placeholder="0" value="${service.my_amount}">
            </div>
          </div>

          <div class="field col-4">
            <label>Total quote (outsourced + mine)</label>
            <div class="total-display" data-service-total>${money(serviceTotal(service))}</div>
          </div>
          <div class="field col-4">
            <label>Priority</label>
            <select class="select" data-field="priority">
              ${PRIORITIES.map((priority) => html`<option value="${priority.value}" ${service.priority === priority.value ? 'selected' : ''}>${priority.label}</option>`)}
            </select>
          </div>
          <div class="field col-4">
            <label>Notes</label>
            <input class="input" data-field="notes" placeholder="Brief, deliverables, links…" value="${service.notes}">
          </div>
        </div>

        <div class="software-block">
          <div class="software-head">
            <div>
              <span class="software-title">${icon('package')} Software & subscriptions</span>
              <p class="hint">Tools needed for this work — add each one and its recurring cost.</p>
            </div>
            <button class="btn btn-ghost btn-sm" type="button" data-add-software>${icon('plus')} Add software</button>
          </div>
          <div class="software-list" data-software-list>
            ${service.software.length
              ? service.software.map((item) => softwareRow(service, item))
              : html`<p class="software-empty">No software added — skip if not required.</p>`}
          </div>
        </div>
      </article>
    `;

    root.innerHTML = html`
      <div class="page client-form-page">
        <div class="page-intro">
          <div>
            <a class="back-link" href="#/clients">${icon('chevron-left')} Back to clients</a>
            <h2>Add a new client</h2>
            <p id="form-subtitle">Capture the enquiry, build the quotation and send it automatically.</p>
          </div>
          <div class="page-intro-actions">
            <button class="btn btn-primary mobile-submit" type="submit" form="client-form">Create client</button>
            <a class="btn btn-outline" href="#/clients">Cancel</a>
          </div>
        </div>

        <form id="client-form" class="client-form" novalidate>
          <div class="client-form-grid">
            <div class="client-form-main">
              <section class="card">
                <div class="card-head bordered">
                  <div>
                    <h3 class="card-title">What are you adding?</h3>
                    <p class="card-subtitle">A confirmed client gets a quotation and welcome note. A lead is still in discussion.</p>
                  </div>
                </div>
                <div class="card-body">
                  <div class="stage-toggle" role="radiogroup" aria-label="Record type">
                    <label class="stage-option is-selected" data-stage-option="lead">
                      <input type="radio" name="record-status" value="lead" checked>
                      <span class="stage-body">
                        <strong>Lead / in discussion</strong>
                        <small>Not confirmed yet. No messages sent — you get follow-up reminders.</small>
                      </span>
                    </label>
                    <label class="stage-option" data-stage-option="active">
                      <input type="radio" name="record-status" value="active">
                      <span class="stage-body">
                        <strong>Confirmed client</strong>
                        <small>Ready to go. Build a quotation and send the welcome note.</small>
                      </span>
                    </label>
                  </div>
                </div>
              </section>

              <section class="card">
                <div class="card-head bordered">
                  <div>
                    <h3 class="card-title">Client details</h3>
                    <p class="card-subtitle">Who are we working with, and when do you meet next?</p>
                  </div>
                  <span class="badge badge-accent" data-quote-badge>${settings.quote?.prefix ? `Quote ${settings.quote.prefix} · auto` : 'Auto quote'}</span>
                </div>
                <div class="card-body">
                  <div class="form-grid">
                    <div class="field col-6">
                      <label for="client-name">Client name <span class="required-mark">*</span></label>
                      <input class="input" id="client-name" name="name" data-autofocus autocomplete="name" placeholder="e.g. Riya Deshmukh" value="">
                      <p class="field-error"></p>
                    </div>
                    <div class="field col-6">
                      <label for="client-business">Business name</label>
                      <input class="input" id="client-business" name="business_name" placeholder="e.g. Bloom Studio" value="">
                    </div>
                    <div class="field col-6">
                      <label for="client-mobile">Mobile / WhatsApp <span class="required-mark">*</span></label>
                      <input class="input" id="client-mobile" name="mobile" type="tel" autocomplete="tel" inputmode="tel" placeholder="+91 98765 43210" value="">
                      <p class="field-error"></p>
                    </div>
                    <div class="field col-6">
                      <label for="client-email">Email address</label>
                      <input class="input" id="client-email" name="email" type="email" autocomplete="email" placeholder="hello@bloomstudio.in" value="">
                      <p class="field-error"></p>
                    </div>
                    <div class="field col-6">
                      <label for="client-meeting">Next meeting</label>
                      <input class="input" id="client-meeting" name="next_meeting_at" type="datetime-local" value="">
                      <p class="hint">Appears on your dashboard to keep follow-ups on track.</p>
                    </div>
                    <div class="field col-6" data-lead-only>
                      <label for="client-followup">First follow-up reminder</label>
                      <input class="input" id="client-followup" name="next_follow_up_at" type="datetime-local" value="${firstFollowUp}">
                      <p class="hint">Leave as-is — you will be nudged every 3 days after this.</p>
                    </div>
                    <div class="field col-6" data-lead-only>
                      <label for="client-source">Where did this lead come from?</label>
                      <input class="input" id="client-source" name="lead_source" placeholder="e.g. referral, WhatsApp, Instagram" value="">
                    </div>
                    <div class="field col-6">
                      <label for="client-address">Address</label>
                      <input class="input" id="client-address" name="address" placeholder="City, state (optional)" value="">
                    </div>
                    <div class="field col-12">
                      <label for="client-notes">Notes / brief</label>
                      <textarea class="textarea" id="client-notes" name="notes" rows="2" placeholder="Anything important about this client or the enquiry…"></textarea>
                    </div>
                  </div>
                </div>
              </section>

              <section class="card services-card" data-client-only>
                <div class="card-head bordered">
                  <div>
                    <h3 class="card-title">Work & quotation</h3>
                    <p class="card-subtitle">Every service gets its own due date, vendor cost and subscription tools.</p>
                  </div>
                  <span class="badge badge-muted" id="service-count">1 service</span>
                </div>
                <div class="card-body">
                  <div class="services-list" id="services-list">
                    ${services.map((service, index) => serviceCard(service, index))}
                  </div>
                  <button class="add-service-btn" type="button" id="add-service">
                    <span class="add-service-icon">${icon('plus')}</span>
                    <span>
                      <strong>Add another service</strong>
                      <small>Instagram + meta ads, logo + flyers, and so on.</small>
                    </span>
                  </button>
                  <p class="field-error" id="services-error"></p>
                </div>
              </section>
            </div>

            <aside class="client-form-side">
              <section class="card quote-summary">
                <div class="quote-summary-head" data-client-only>
                  <span class="eyebrow">Live quotation</span>
                  <h3>${settings.business?.name || 'Eneru'}</h3>
                  <p>${settings.business?.tagline || 'AI Solutions & Software Studio'}</p>
                </div>
                <div class="quote-summary-body" data-client-only>
                  <div class="summary-row"><span>Services</span><strong id="summary-count">1</strong></div>
                  <div class="summary-row"><span>Outsourced total</span><strong id="summary-outsourced">₹0</strong></div>
                  <div class="summary-row"><span>My amount</span><strong id="summary-mine">₹0</strong></div>
                  <div class="summary-row subtotal"><span>Subtotal</span><strong id="summary-subtotal">₹0</strong></div>
                  ${taxPercent > 0
                    ? html`<div class="summary-row"><span>${taxLabel} (${taxPercent}%)</span><strong id="summary-tax">₹0</strong></div>`
                    : ''}
                  <div class="summary-total"><span>Total quote</span><strong id="summary-total">₹0</strong></div>
                  <p class="summary-note" id="summary-validity">
                    Valid until ${date(addDaysISO(todayISO(), Number(settings.quote?.validity_days) || 15))}
                  </p>
                </div>
                <div class="quote-summary-foot">
                  <label class="switch" data-client-only>
                    <input type="checkbox" id="send-welcome" checked>
                    <span class="switch-track"></span>
                    <span class="switch-label">Send welcome + quotation on WhatsApp &amp; email</span>
                  </label>
                  <div class="lead-next" data-lead-only>
                    <strong>Lead / in discussion</strong>
                    <p>No quotation or message is sent. Saving the lead starts its follow-up reminders.</p>
                  </div>
                  <button class="btn btn-primary btn-block btn-lg" type="submit" id="save-client">
                    ${icon('send')} Create client &amp; send quote
                  </button>
                  <p class="hint center" data-client-only>The quotation PDF and a public link are generated automatically.</p>
                </div>
              </section>

              <div class="callout summary-callout" data-client-only>
                ${icon('sparkles')}
                <div>
                  <strong>What happens next?</strong>
                  <p>The client receives a welcome message with the itemised quotation. You can resend it any time from their page.</p>
                </div>
              </div>

              <div class="callout lead-callout" data-lead-only>
                ${icon('users')}
                <div>
                  <strong>What happens next?</strong>
                  <p>You get a follow-up reminder every 3 days until this lead is confirmed. Nothing is sent to the client while it stays a lead.</p>
                </div>
              </div>
            </aside>
          </div>
        </form>
      </div>
    `.toString();

    const page = root.querySelector('.client-form-page');
    const form = root.querySelector('#client-form');
    const servicesList = root.querySelector('#services-list');
    const servicesError = root.querySelector('#services-error');

    /* -------------------------------------------------------------- */
    /* Lead vs confirmed client                                        */
    /* -------------------------------------------------------------- */
    let recordStatus = 'lead';

    function applyStage(status) {
      recordStatus = status;
      page.querySelectorAll('[data-stage-option]').forEach((node) => {
        const selected = node.dataset.stageOption === status;
        node.classList.toggle('is-selected', selected);
        const radio = node.querySelector('input[type="radio"]');
        if (radio) radio.checked = selected;
      });
      page.querySelectorAll('[data-client-only]').forEach((node) => {
        node.hidden = status !== 'active';
      });
      page.querySelectorAll('[data-lead-only]').forEach((node) => {
        node.hidden = status !== 'lead';
      });
      const submit = page.querySelector('#save-client');
      if (submit) {
        submit.innerHTML = html`${icon(status === 'lead' ? 'users' : 'send')} ${status === 'lead' ? 'Save lead' : 'Create client & send quote'}`.toString();
      }
      const mobileSubmit = page.querySelector('.mobile-submit');
      if (mobileSubmit) mobileSubmit.textContent = status === 'lead' ? 'Save lead' : 'Create client';
      const badge = page.querySelector('[data-quote-badge]');
      if (badge) badge.hidden = status !== 'active';
      const subtitle = page.querySelector('#form-subtitle');
      if (subtitle) {
        subtitle.textContent = status === 'lead'
          ? 'Capture the enquiry now. You can build the quotation once the lead confirms.'
          : 'Capture the enquiry, build the quotation and send it automatically.';
      }
      const summaryCard = page.querySelector('.quote-summary');
      if (summaryCard) summaryCard.classList.toggle('is-lead', status === 'lead');
    }

    page.addEventListener('change', (event) => {
      const target = event.target;
      if (!(target instanceof HTMLElement)) return;
      if (target.name === 'record-status') applyStage(target.value);
    });
    page.addEventListener('click', (event) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      const option = target.closest('[data-stage-option]');
      if (option) applyStage(option.dataset.stageOption);
    });
    applyStage('lead');

    const markDirty = () => {
      dirty = true;
    };
    const onBeforeUnload = (event) => {
      if (!dirty) return;
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    ctx.onCleanup(() => window.removeEventListener('beforeunload', onBeforeUnload));

    function renderServices() {
      servicesList.innerHTML = services.map((service, index) => serviceCard(service, index)).join('');
      root.querySelector('#service-count').textContent = `${services.length} ${services.length === 1 ? 'service' : 'services'}`;
      updateSummary();
    }

    function updateCard(service) {
      const card = servicesList.querySelector(`[data-service-uid="${service.uid}"]`);
      if (!card) return;
      card.querySelector('[data-service-total]').textContent = money(serviceTotal(service));
      card.querySelector('[data-service-heading]').textContent = service.service_name || 'New service';
      const sub = card.querySelector('.service-card-title p');
      if (sub) sub.textContent = serviceTotal(service) > 0 ? money(serviceTotal(service)) : 'Set the scope and quote';
    }

    function updateSummary() {
      const outsourced = services.reduce((sum, service) => sum + (Number(service.outsourced_amount) || 0), 0);
      const mine = services.reduce((sum, service) => sum + (Number(service.my_amount) || 0), 0);
      const subtotal = outsourced + mine;
      const tax = Math.round(((subtotal * taxPercent) / 100) * 100) / 100;
      root.querySelector('#summary-count').textContent = String(services.length);
      root.querySelector('#summary-outsourced').textContent = money(outsourced);
      root.querySelector('#summary-mine').textContent = money(mine);
      root.querySelector('#summary-subtotal').textContent = money(subtotal);
      const taxNode = root.querySelector('#summary-tax');
      if (taxNode) taxNode.textContent = money(tax);
      root.querySelector('#summary-total').textContent = money(subtotal + tax);
      root.querySelector('#service-count').textContent = `${services.length} ${services.length === 1 ? 'service' : 'services'}`;
    }

    function clearServicesError() {
      servicesError.textContent = '';
    }

    page.addEventListener('input', (event) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      markDirty();
      const card = target.closest('[data-service-card]');
      if (!card) return;
      const service = services.find((item) => item.uid === card.dataset.serviceUid);
      if (!service) return;

      const softwareRowEl = target.closest('[data-sw-row]');
      if (softwareRowEl) {
        const software = service.software.find((item) => item.uid === softwareRowEl.dataset.swUid);
        if (software && target.dataset.swField) {
          software[target.dataset.swField] = target.value;
        }
        return;
      }

      if (target.dataset.field) {
        service[target.dataset.field] = target.value;
        if (['outsourced_amount', 'my_amount'].includes(target.dataset.field)) {
          updateCard(service);
          updateSummary();
        }
        if (target.dataset.field === 'service_name') {
          updateCard(service);
        }
      }
    });

    page.addEventListener('change', (event) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      markDirty();
      const card = target.closest('[data-service-card]');
      if (!card) return;
      const service = services.find((item) => item.uid === card.dataset.serviceUid);
      if (!service) return;

      if (target.matches('[data-service-select]')) {
        const value = target.value;
        if (value === '__custom') {
          service.custom = true;
          service.service_id = null;
          service.service_name = '';
          card.querySelector('[data-custom-wrap]').hidden = false;
          card.querySelector('[data-field="service_name"]')?.focus();
        } else {
          service.custom = false;
          service.service_id = value || null;
          service.service_name = value ? catalog.find((item) => item.id === value)?.name || '' : '';
          card.querySelector('[data-custom-wrap]').hidden = true;
        }
        updateCard(service);
      }
    });

    // Billing-mode change: a pure pay-as-you-go tool has no fixed subscription,
    // so hide the amount + cycle fields rather than letting a stale figure sit
    // there looking like a recurring charge.
    page.addEventListener('change', (event) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      if (target.dataset.swField !== 'billing_mode') return;
      const row = target.closest('[data-sw-row]');
      const card = target.closest('[data-service-card]');
      if (!row || !card) return;
      const service = services.find((item) => item.uid === card.dataset.serviceUid);
      if (!service) return;
      const software = service.software.find((item) => item.uid === row.dataset.swUid);
      if (!software) return;

      software.billing_mode = target.value;
      // Visibility is driven by the row's data-sw-mode attribute in app.css —
      // toggling `hidden` on the inputs would collapse the grid cell and shift
      // the billing-mode select out of its column.
      row.dataset.swMode = target.value;
      if (target.value === 'usage') software.subscription_amount = '';
      markDirty();
    });

    page.addEventListener('click', (event) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      const card = target.closest('[data-service-card]');
      if (!card) return;
      const service = services.find((item) => item.uid === card.dataset.serviceUid);
      if (!service) return;

      if (target.closest('[data-add-software]')) {
        service.software.push(emptySoftware());
        const list = card.querySelector('[data-software-list]');
        list.innerHTML = service.software.map((item) => softwareRow(service, item)).join('');
        list.querySelector('[data-sw-row]:last-child [data-sw-field="software_name"]')?.focus();
        markDirty();
        return;
      }
      if (target.closest('[data-remove-software]')) {
        const row = target.closest('[data-sw-row]');
        service.software = service.software.filter((item) => item.uid !== row?.dataset.swUid);
        card.querySelector('[data-software-list]').innerHTML = service.software.length
          ? service.software.map((item) => softwareRow(service, item)).join('')
          : html`<p class="software-empty">No software added — skip if not required.</p>`.toString();
        return;
      }
      if (target.closest('[data-remove-service]')) {
        if (services.length === 1) return;
        services.splice(services.indexOf(service), 1);
        renderServices();
      }
    });

    root.querySelector('#add-service').addEventListener('click', () => {
      services.push(emptyService());
      renderServices();
      const cards = servicesList.querySelectorAll('[data-service-card]');
      cards[cards.length - 1]?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      markDirty();
    });

    root.querySelector('#client-form').addEventListener('input', markDirty);

    function setError(input, message) {
      if (!input) return;
      const field = input.closest('.field');
      field?.classList.add('has-error');
      const error = field?.querySelector('.field-error');
      if (error) error.textContent = message;
      if (!window.__firstInvalid) {
        window.__firstInvalid = input;
      }
    }

    function clearErrors() {
      page.querySelectorAll('.has-error').forEach((node) => node.classList.remove('has-error'));
      page.querySelectorAll('.field-error').forEach((node) => {
        node.textContent = '';
      });
      window.__firstInvalid = null;
    }

    function collectServices() {
      return services.map((service) => ({
        service_id: service.service_id,
        service_name: String(service.service_name || '').trim(),
        short_name: String(service.short_name || '').trim() || null,
        service_type: service.service_type,
        priority: service.priority,
        status: 'open',
        due_date: service.due_date || null,
        vendor_name: String(service.vendor_name || '').trim() || null,
        outsourced_amount: Number(service.outsourced_amount) || 0,
        my_amount: Number(service.my_amount) || 0,
        notes: String(service.notes || '').trim() || null,
        software: service.software
          .filter((software) => String(software.software_name || '').trim())
          .map((software) => ({
            software_name: String(software.software_name).trim(),
            vendor_name: String(software.vendor_name || '').trim() || null,
            subscription_amount: Number(software.subscription_amount) || 0,
            billing_cycle: software.billing_cycle,
            billing_mode: software.billing_mode || 'subscription'
          }))
      }));
    }

    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (form.dataset.submitting === '1') return;
      clearErrors();
      clearServicesError();

      const nameInput = form.querySelector('#client-name');
      const mobileInput = form.querySelector('#client-mobile');
      const emailInput = form.querySelector('#client-email');

      const name = nameInput.value.trim();
      const mobile = mobileInput.value.trim();
      const email = emailInput.value.trim();

      if (name.length < 2) setError(nameInput, 'Please enter the client name.');
      if (mobile.replace(/\D/g, '').length < 6) setError(mobileInput, 'Please enter a valid mobile number.');
      if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) setError(emailInput, 'Please enter a valid email address.');

      for (const service of services) {
        if (recordStatus !== 'active') break;
        const card = servicesList.querySelector(`[data-service-uid="${service.uid}"]`);
        if (!service.service_name.trim()) {
          const target = service.custom
            ? card?.querySelector('[data-field="service_name"]')
            : card?.querySelector('[data-service-select]');
          setError(target ?? null, 'Choose or name the service.');
        }
        if (!service.due_date) {
          setError(card?.querySelector('[data-field="due_date"]'), 'Please set a due date.');
        }
        for (const software of service.software) {
          if (!String(software.software_name || '').trim() && Number(software.subscription_amount) > 0) {
            const row = card?.querySelector(`[data-sw-uid="${software.uid}"]`);
            setError(row?.querySelector('[data-sw-field="software_name"]'), 'Name this software or clear the amount.');
          }
        }
      }

      if (window.__firstInvalid) {
        toast('Please fix the highlighted fields before saving.', 'error');
        window.__firstInvalid.focus({ preventScroll: true });
        window.__firstInvalid.scrollIntoView({ behavior: 'smooth', block: 'center' });
        return;
      }

      const meetingValue = form.querySelector('#client-meeting').value;
      const followUpInput = form.querySelector('#client-followup');
      const payload = {
        name,
        business_name: form.querySelector('#client-business').value.trim(),
        mobile,
        email: email || null,
        address: form.querySelector('#client-address').value.trim() || null,
        notes: form.querySelector('#client-notes').value.trim() || null,
        next_meeting_at: meetingValue ? new Date(meetingValue).toISOString() : null,
        status: recordStatus,
        services: recordStatus === 'active' ? collectServices() : [],
        send_welcome: recordStatus === 'active' ? form.querySelector('#send-welcome').checked : false
      };
      if (recordStatus === 'lead') {
        payload.lead_source = form.querySelector('#client-source')?.value.trim() || null;
        payload.next_follow_up_at = followUpInput?.value ? new Date(followUpInput.value).toISOString() : null;
      }

      const submit = form.querySelector('#save-client');
      form.dataset.submitting = '1';
      submit.disabled = true;
      submit.innerHTML = html`<span class="spinner"></span> ${recordStatus === 'lead' ? 'Saving lead…' : 'Creating client…'}`.toString();
      try {
        const result = await api('/clients', { method: 'POST', body: payload });
        dirty = false;
        toast(result.message || 'Client created.', 'success', 5200);
        window.location.hash = `#/clients/${result.client.id}`;
      } catch (error) {
        toast(error.message || 'Could not create the client.', 'error', 6000);
        for (const detail of error.details || []) {
          if (detail.field === 'name') setError(nameInput, detail.message);
          if (detail.field === 'mobile') setError(mobileInput, detail.message);
          if (detail.field === 'email') setError(emailInput, detail.message);
          if (detail.field?.startsWith('services')) {
            servicesError.textContent = detail.message;
          }
        }
        window.__firstInvalid?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        window.__firstInvalid?.focus({ preventScroll: true });
        window.__firstInvalid = null;
      } finally {
        form.dataset.submitting = '0';
        submit.disabled = false;
        submit.innerHTML = html`${icon(recordStatus === 'lead' ? 'users' : 'send')} ${recordStatus === 'lead' ? 'Save lead' : 'Create client & send quote'}`.toString();
      }
    });

    updateSummary();
    setTimeout(() => root.querySelector('#client-name')?.focus(), 80);
  }
};


