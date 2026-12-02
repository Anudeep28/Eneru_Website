import { api } from '../api.js';
import {
  html,
  icon,
  money,
  moneyCompact,
  number,
  statCard,
  emptyState,
  toast,
  pluralize
} from '../ui.js';

const PALETTE = ['#7c3aed', '#ec4899', '#2563eb', '#0f9d76', '#f59e0b', '#0d9488', '#8b5cf6', '#ef4444', '#64748b'];

function donut(categories) {
  const total = categories.reduce((sum, item) => sum + Number(item.total || 0), 0);
  const radius = 54;
  const circumference = 2 * Math.PI * radius;
  let offset = 0;
  const segments = categories.slice(0, 7).map((item, index) => {
    const share = total > 0 ? Number(item.total) / total : 0;
    const length = share * circumference;
    const segment = html`
      <circle
        cx="70" cy="70" r="${radius}"
        fill="none"
        stroke="${PALETTE[index % PALETTE.length]}"
        stroke-width="18"
        stroke-dasharray="${length} ${circumference - length}"
        stroke-dashoffset="${-offset}"
        transform="rotate(-90 70 70)"
        stroke-linecap="butt"
      ></circle>
    `;
    offset += length;
    return segment;
  });
  return html`
    <div class="donut-wrap">
      <svg viewBox="0 0 140 140" class="donut" role="img" aria-label="Service value split by category">
        <circle cx="70" cy="70" r="${radius}" fill="none" stroke="var(--surface-3)" stroke-width="18"></circle>
        ${segments}
        <text x="70" y="66" text-anchor="middle" class="donut-value">${moneyCompact(total)}</text>
        <text x="70" y="84" text-anchor="middle" class="donut-label">quoted value</text>
      </svg>
      <div class="donut-legend">
        ${categories.slice(0, 7).map(
          (item, index) => html`
            <div class="legend-row">
              <span class="legend-dot" style="background:${PALETTE[index % PALETTE.length]}"></span>
              <span class="legend-name">${item.category}</span>
              <span class="legend-value tabular">${money(item.total)}</span>
              <span class="legend-share">${Math.round((item.share || 0) * 100)}%</span>
            </div>
          `
        )}
      </div>
    </div>
  `;
}

export default {
  async mount({ root, ctx }) {
    let scope = 'active';
    let data = null;

    ctx.setPageMeta({
      title: 'Usage & costs',
      subtitle: 'Where your services, work and subscriptions are consuming money.'
    });

    async function fetchData() {
      return api(`/usage?scope=${scope}`);
    }

    function render() {
      const totals = data.totals;
      const softwareMax = Math.max(1, ...data.software.map((software) => Number(software.monthly_equivalent) || 0));
      const timelineMax = Math.max(1, ...data.timeline.map((item) => Number(item.total) || 0));

      root.innerHTML = html`
        <div class="page usage-page">
          <div class="page-intro">
            <div>
              <p class="eyebrow">Consumption</p>
              <h2>Usage & cost breakdown</h2>
              <p>Which services, clients and tools are consuming how much — across ${scope === 'active' ? 'active clients' : 'all clients'}.</p>
            </div>
            <div class="page-intro-actions">
              <div class="segmented" id="usage-scope">
                <button type="button" data-scope="active" class="${scope === 'active' ? 'active' : ''}">Active clients</button>
                <button type="button" data-scope="all" class="${scope === 'all' ? 'active' : ''}">All clients</button>
              </div>
              <button class="btn btn-outline" type="button" id="usage-refresh">${icon('refresh')} Refresh</button>
            </div>
          </div>

          <section class="summary-grid summary-grid-5">
            ${statCard({ label: 'Total quoted', value: money(totals.service_total), icon: 'receipt', tone: 'accent', foot: `${number(totals.work_count)} ${pluralize(totals.work_count, 'work item')}` })}
            ${statCard({ label: 'Studio revenue', value: money(totals.mine), icon: 'wallet', tone: 'success', foot: 'My amounts' })}
            ${statCard({ label: 'Outsourced spend', value: money(totals.outsourced), icon: 'package', tone: 'info', foot: 'Vendor amounts' })}
            ${statCard({ label: 'Software / month', value: money(totals.software_monthly), icon: 'refresh', tone: 'warning', foot: `${data.software.length} tools tracked` })}
            ${statCard({ label: 'Software / year', value: money(totals.software_annual), icon: 'chart', tone: 'purple', foot: totals.software_one_time ? `+ ${money(totals.software_one_time)} one-time` : 'Recurring spend' })}
          </section>

          <div class="usage-grid">
            <section class="card usage-services-card">
              <div class="card-head bordered">
                <div>
                  <h3 class="card-title">Service consumption</h3>
                  <p class="card-subtitle">Value quoted by service, with studio and vendor split.</p>
                </div>
                <span class="badge badge-accent">${data.services.length} services</span>
              </div>
              <div class="card-body">
                ${data.services.length
                  ? html`
                      <div class="usage-service-list">
                        ${data.services.map(
                          (service) => {
                            const total = Number(service.total) || 0;
                            const mineShare = total > 0 ? (Number(service.mine) / total) * 100 : 0;
                            const outShare = total > 0 ? (Number(service.outsourced) / total) * 100 : 0;
                            return html`
                            <div class="usage-service">
                              <div class="usage-service-top">
                                <div class="usage-service-name">
                                  <strong>${service.service_name}</strong>
                                  <span class="chip">${service.category}</span>
                                  ${service.in_catalog ? '' : html`<span class="badge badge-pink">Custom</span>`}
                                </div>
                                <div class="usage-service-value tabular">
                                  <strong>${money(service.total)}</strong>
                                  <span>${Math.round((service.share || 0) * 100)}% of value</span>
                                </div>
                              </div>
                              <div class="usage-bars" title="My amount ${money(service.mine)} · Outsourced ${money(service.outsourced)}">
                                <span class="usage-bar mine" style="width:${mineShare}%"></span>
                                <span class="usage-bar outsourced" style="width:${outShare}%"></span>
                              </div>
                              <div class="usage-service-meta">
                                <span>${number(service.work_count)} ${pluralize(service.work_count, 'work')}</span>
                                <span>${number(service.client_count)} ${pluralize(service.client_count, 'client')}</span>
                                <span>${number(service.active_works)} active</span>
                                <span>${number(service.software_count)} ${pluralize(service.software_count, 'tool')}</span>
                                <span class="muted">My ${money(service.mine)} · Vendor ${money(service.outsourced)}</span>
                              </div>
                            </div>
                          `;
                          }
                        )}
                      </div>
                    `
                  : emptyState({ icon: 'chart', title: 'No service data yet', text: 'Add clients and work items to see consumption.' })}
              </div>
            </section>

            <section class="card usage-donut-card">
              <div class="card-head bordered">
                <div>
                  <h3 class="card-title">Category split</h3>
                  <p class="card-subtitle">How value is distributed across service categories.</p>
                </div>
              </div>
              <div class="card-body">
                ${data.categories.length
                  ? donut(data.categories)
                  : emptyState({ icon: 'pie', title: 'Nothing to chart yet', text: 'Add service work to see the split.' })}
              </div>
            </section>

            <section class="card usage-software-card">
              <div class="card-head bordered">
                <div>
                  <h3 class="card-title">Software & subscriptions</h3>
                  <p class="card-subtitle">Recurring tools consumed by client work.</p>
                </div>
                <span class="badge badge-warning">${money(totals.software_monthly)} / month</span>
              </div>
              <div class="card-body">
                ${data.software.length
                  ? html`
                      <div class="software-usage-list">
                        ${data.software.map((software, index) => html`
                          <div class="software-usage">
                            <span class="software-rank">${String(index + 1).padStart(2, '0')}</span>
                            <div class="software-usage-main">
                              <div class="software-usage-top">
                                <strong>${software.software_name}</strong>
                                <span class="tabular">${money(software.monthly_equivalent)}<small>/mo</small></span>
                              </div>
                              <div class="progress"><span style="width:${Math.max(2, (Number(software.monthly_equivalent) / softwareMax) * 100)}%;background:${PALETTE[index % PALETTE.length]}"></span></div>
                              <div class="software-usage-meta">
                                <span>${software.vendors || 'Vendor not set'}</span>
                                <span>${number(software.client_count)} ${pluralize(software.client_count, 'client')} · ${number(software.work_count)} ${pluralize(software.work_count, 'work')}</span>
                              </div>
                            </div>
                          </div>
                        `)}
                      </div>
                    `
                  : emptyState({ icon: 'package', title: 'No software tracked', text: 'Add software and subscriptions to a service to see this breakdown.' })}
              </div>
            </section>

            <section class="card usage-timeline-card">
              <div class="card-head bordered">
                <div>
                  <h3 class="card-title">Quoted value by month</h3>
                  <p class="card-subtitle">Last six months of new work added.</p>
                </div>
              </div>
              <div class="card-body">
                ${data.timeline.some((item) => item.total > 0)
                  ? html`
                      <div class="bar-chart">
                        ${data.timeline.map(
                          (item) => html`
                            <div class="bar-col">
                              <span class="bar-value">${item.total ? moneyCompact(item.total) : '—'}</span>
                              <div class="bar-track">
                                <span class="bar-fill" style="height:${Math.max(item.total > 0 ? 4 : 0, (Number(item.total) / timelineMax) * 100)}%"></span>
                              </div>
                              <span class="bar-label">${item.label}</span>
                            </div>
                          `
                        )}
                      </div>
                    `
                  : emptyState({ icon: 'trend-up', title: 'No recent work', text: 'New work in the last six months will show up here.' })}
              </div>
            </section>

            <section class="card usage-clients-card">
              <div class="card-head bordered">
                <div>
                  <h3 class="card-title">Clients consuming most</h3>
                  <p class="card-subtitle">Top clients by quoted work value.</p>
                </div>
              </div>
              <div class="card-body">
                ${data.clients.length
                  ? html`
                      <div class="consumption-list">
                        ${data.clients.map(
                          (client) => html`
                            <a class="consumption-row" href="#/clients/${client.id}">
                              <span class="consumption-name">
                                <strong>${client.name}</strong>
                                <small>${client.business_name || '—'}</small>
                              </span>
                              <span class="consumption-meta">
                                <span>${number(client.work_count)} ${pluralize(client.work_count, 'work')}</span>
                                <span>${money(client.software_monthly)}/mo tools</span>
                              </span>
                              <span class="consumption-value tabular">${money(client.total)}</span>
                            </a>
                          `
                        )}
                      </div>
                    `
                  : emptyState({ icon: 'users', title: 'No clients in this view', text: 'Switch the scope or add clients.' })}
              </div>
            </section>
          </div>

          <p class="page-footnote">
            ${icon('sparkles')}
            Costs are calculated from the amounts on each work item and software entry. Monthly software cost normalises yearly, quarterly and weekly plans.
          </p>
        </div>
      `;

      root.querySelectorAll('#usage-scope button').forEach((button) => {
        button.addEventListener('click', async () => {
          if (button.dataset.scope === scope) return;
          scope = button.dataset.scope;
          try {
            data = await fetchData();
            render();
          } catch (error) {
            toast(error.message, 'error');
          }
        });
      });
      root.querySelector('#usage-refresh')?.addEventListener('click', async () => {
        try {
          data = await fetchData();
          render();
          toast('Usage figures refreshed.', 'success');
        } catch (error) {
          toast(error.message, 'error');
        }
      });
    }

    try {
      data = await fetchData();
    } catch (error) {
      toast(error.message, 'error');
      throw error;
    }
    render();
  }
};
