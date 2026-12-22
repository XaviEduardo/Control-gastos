// Un registro de precio es una observación, no una actualización del producto.
import ProductRepository from '../grocery/product.repository.js';
import VariantRepository from '../grocery/product-variant.repository.js';
import StoreRepository from '../stores/store.repository.js';
import PriceRepository from './price.repository.js';
import { renderProductPicker, branchLabel, historyPath } from '../price-comparison/comparison-format.js';
import { formatVariantLabel } from '../grocery/variant-format.js';
import { unitLabel } from '../grocery/units.js';
import { matchesPresentation, comparablePrice, formatNormalizedPrice, newestPrices, priceSeries, priceOpportunity } from '../../services/priceService.js';
import { renderEmptyState } from '../../components/empty-state.js';
import { createActionMenu, ensureActionMenuOutsideClick } from '../../components/action-menu.js';
import { confirmDialog } from '../../components/confirm-dialog.js';
import { showToast } from '../../components/toast.js';
import { formatMoney, formatPercent } from '../../core/currency.js';
import { formatDateShort, toISODate } from '../../core/dates.js';
import { escapeHtml } from '../../core/validators.js';
import { openPriceForm } from './price-form.js';
import { getChartPalette, getChartOptions } from '../../core/chart-theme.js';

function storeLabel(id) {
  const store = StoreRepository.getById(id);
  return store ? branchLabel(store) : 'Sucursal no disponible';
}
const branchOf = row => row.branchId || row.storeId;
const sourceLabel = source => source === 'purchase' ? 'Compra' : source === 'external' ? 'Externo' : 'Manual';
const option = (id, label) => `<option value="${escapeHtml(id)}">${escapeHtml(label)}</option>`;

export function renderPriceHistoryModule(container) {
  ensureActionMenuOutsideClick();
  const query = location.hash.split('?')[1];
  const params = query ? new URLSearchParams(query) : null;
  const variant = VariantRepository.getById(params?.get('variant'));
  const view = {
    productId: variant?.productId || params?.get('product'), variantId: variant?.status === 'active' ? variant.id : null,
    branch: '', days: '', dimension: '', limit: 20,
  };
  const root = document.createElement('div');
  root.className = 'module-view price-history';
  container.appendChild(root);
  let chart;
  function clearChart() { chart?.destroy(); chart = null; }

  function capture(existing) {
    openPriceForm({
      existing, defaultProductId: view.productId, defaultVariantId: view.variantId, defaultBranchId: view.branch,
      onSaved: ({ productVariantId, storeId }) => {
        if (view.variantId) view.variantId = productVariantId;
        if (view.branch) view.branch = storeId;
        view.days = '';
        view.dimension = '';
        render();
      },
    });
  }

  function render(focus) {
    clearChart();
    root.innerHTML = '';
    const products = ProductRepository.list({ includeInactive: false });
    if (!products.length) {
      root.appendChild(renderEmptyState({
        iconMarkup: 'box', title: 'Empieza por tu catálogo',
        message: 'Registra o activa un producto para consultar sus precios.',
        action: { label: 'Abrir catálogo', href: '#/mandado/productos' },
      }));
      return;
    }
    if (!products.some(p => p.id === view.productId)) {
      const ids = new Set(products.map(p => p.id));
      view.productId = newestPrices(PriceRepository.all()).find(row => ids.has(row.productId))?.productId || products[0].id;
      view.variantId = null;
    }
    if (window.history && !params?.has('add')) {
      window.history.replaceState(window.history.state, '', historyPath(view.productId, view.variantId));
    }
    const stores = StoreRepository.list({ includeInactive: false });
    const header = document.createElement('div');
    header.className = 'ph-heading';
    header.innerHTML = `<h2 class="dashboard-header__title visually-hidden">Historial de precios</h2>
      ${stores.length ? '<button class="btn btn--primary" type="button" data-register>+ Registrar precio</button>' : '<a class="btn btn--primary" href="#/mandado/tiendas">Configurar tiendas</a>'}`;
    header.querySelector('[data-register]')?.addEventListener('click', () => capture());
    root.appendChild(header);

    const filters = document.createElement('section');
    filters.className = 'card ph-filters';
    filters.setAttribute('aria-label', 'Consultar precios');
    filters.appendChild(renderProductPicker({
      productId: view.productId, variantId: view.variantId,
      onSelect: ({ productId, variantId }, selector) => {
        Object.assign(view, { productId, variantId, branch: '', dimension: '', limit: 20 });
        render(selector);
      },
    }));
    const rows = newestPrices(PriceRepository.forProduct(view.productId))
      .filter(row => matchesPresentation(row, view.variantId));
    const branches = [...new Set(rows.map(branchOf).filter(Boolean))];
    if (!branches.includes(view.branch)) view.branch = '';
    const controls = document.createElement('div');
    controls.className = 'ph-controls';
    const compare = view.variantId ? 'variant=' + encodeURIComponent(view.variantId) : 'product=' + encodeURIComponent(view.productId);
    controls.innerHTML = `
      <label>Sucursal<select data-branch>${option('', 'Todas')}${branches.map(id => option(id, storeLabel(id))).join('')}</select></label>
      <label>Periodo<select data-days><option value="">Todo</option><option value="30">30 días</option><option value="90">90 días</option><option value="365">365 días</option></select></label>
      <a class="btn btn--secondary" href="#/mandado/comparar?${escapeHtml(compare)}">Comparar precios →</a>`;
    for (const key of ['branch', 'days']) {
      const el = controls.querySelector('[data-' + key + ']');
      el.value = view[key];
      el.addEventListener('change', () => {
        view[key] = el.value;
        view.limit = 20;
        render('[data-' + key + ']');
      });
    }
    filters.appendChild(controls);
    root.appendChild(filters);
    if (focus && !focus.includes('data-dimension')) root.querySelector(focus)?.focus({ preventScroll: true });
    const start = new Date();
    const today = toISODate(start);
    start.setDate(start.getDate() - Number(view.days) + 1);
    const from = toISODate(start);
    const filtered = rows.filter(r => (!view.branch || branchOf(r) === view.branch) &&
      (!view.days || (r.date >= from && r.date <= today)));
    if (!filtered.length) {
      const narrowed = Boolean(view.days || view.branch || view.variantId);
      root.appendChild(renderEmptyState({
        iconMarkup: 'history',
        title: narrowed ? 'No hay registros con estos filtros' : 'Aún no hay precios para este producto',
        message: narrowed ? 'Prueba con todas las sucursales, fechas y presentaciones.' :
          'Registra el precio total y la cantidad. También aparecerán las compras con precio, presentación y sucursal de Mi lista.',
        action: narrowed ? { label: 'Quitar filtros', onClick: () => {
          Object.assign(view, { days: '', branch: '', variantId: null, dimension: '' });
          render('.cmp-picker__product');
        } } : null,
      }));
      return;
    }
    const groups = priceSeries(filtered);
    const group = groups.find(g => g.dimension === view.dimension) || groups[0];
    if (group) {
      if (groups.length > 1) {
        const units = document.createElement('div');
        units.className = 'filter-switch ph-units';
        units.setAttribute('role', 'group');
        units.setAttribute('aria-label', 'Unidad para el resumen y la gráfica');
        groups.forEach(g => {
          const button = document.createElement('button');
          button.type = 'button';
          button.className = 'filter-switch__button';
          button.textContent = 'Por ' + g.unit;
          button.dataset.dimension = g.dimension;
          button.setAttribute('aria-pressed', String(group === g));
          button.addEventListener('click', () => { view.dimension = g.dimension; render('[data-dimension="' + g.dimension + '"]'); });
          units.appendChild(button);
        });
        root.appendChild(units);
        if (focus?.includes('data-dimension')) units.querySelector(focus)?.focus({ preventScroll: true });
      }
      renderSummary(group, stores);
    }
    renderRecords(filtered);
  }

  function renderSummary(group, storesForComparison) {
    const { current, previous, unit, change, min, average, max } = group;
    const opportunity = priceOpportunity(group, new Set(storesForComparison.map(store => store.id)));
    const variant = VariantRepository.getById(current.row.productVariantId);
    const stats = document.createElement('section');
    stats.className = 'card ph-stats';
    const delta = change === null ? '' : change === 0 ? 'Sin cambio' :
      (change > 0 ? 'Subió ' : 'Bajó ') + formatPercent(Math.abs(change), 1);
    stats.innerHTML = `<div class="ph-current">
      <span>Último precio por ${escapeHtml(unit)}</span><strong>${formatMoney(current.amount)}</strong>
      <small>${escapeHtml(storeLabel(current.branch))} · ${escapeHtml(formatDateShort(current.row.date))}</small>
      ${variant && !view.variantId ? `<small>${escapeHtml(formatVariantLabel(variant))}</small>` : ''}
      ${delta ? `<small class="ph-delta" data-trend="${change > 0 ? 'up' : change < 0 ? 'down' : 'flat'}">${escapeHtml(delta)} · Antes ${formatMoney(previous.amount)} el ${escapeHtml(formatDateShort(previous.row.date))} en la misma sucursal y presentación</small>` : ''}
      </div>
      <dl>${[['Mínimo', min], ['Promedio', average], ['Máximo', max]].map(([label, value]) =>
        `<div><dt>${label}</dt><dd>${formatMoney(value)}</dd></div>`).join('')}</dl>`;
    if (opportunity && variant?.status === 'active') {
      const { best, savings } = opportunity;
      const deal = document.createElement('a');
      deal.className = 'ph-deal';
      deal.href = '#/mandado/comparar?variant=' + encodeURIComponent(variant.id);
      deal.innerHTML = `<strong>${formatMoney(savings)} menos por ${escapeHtml(unit)} en ${escapeHtml(storeLabel(best.branch))}</strong>
        <small>Misma presentación · ${formatMoney(best.amount)}/${escapeHtml(unit)} el ${escapeHtml(formatDateShort(best.row.date))}</small>
        <span>Comparar esta presentación →</span>`;
      stats.appendChild(deal);
    }
    root.appendChild(stats);
    const grid = document.createElement('div');
    grid.className = 'ph-insights';
    const stores = document.createElement('section');
    stores.className = 'card ph-stores';
    stores.innerHTML = `<h3>Último precio por sucursal</h3><small>Por ${escapeHtml(unit)} · de menor a mayor</small>`;
    const ranking = [...group.latest.values()].sort((a, b) => a.amount - b.amount);
    ranking.forEach(({ branch, row, amount }) => {
      const line = document.createElement('div');
      line.className = 'ph-line';
      line.innerHTML = `<div><strong>${escapeHtml(storeLabel(branch))}</strong><small>${escapeHtml(formatDateShort(row.date))}</small></div><strong>${formatMoney(amount)}</strong>`;
      stores.appendChild(line);
    });
    root.appendChild(grid);
    const days = [...new Set(group.points.map(p => p.row.date))].reverse();
    if (days.length >= 2 && typeof Chart !== 'undefined') {
      const graph = document.createElement('section');
      graph.className = 'card chart-card';
      graph.innerHTML = `<h3>Evolución por ${escapeHtml(unit)}</h3><small>Último registro de cada día por sucursal</small><div class="chart-wrapper"><canvas role="img" aria-label="Precios por fecha. Los importes se detallan en Registros."></canvas></div>`;
      grid.appendChild(graph);
      const colors = getChartPalette();
      const datasets = ranking.map(({ branch }, i) => {
        const points = new Map();
        group.points.forEach(p => {
          if (p.branch === branch && !points.has(p.row.date)) points.set(p.row.date, p.amount);
        });
        return { label: storeLabel(branch), data: days.map(day => points.get(day) ?? null),
          borderColor: colors[i % colors.length], backgroundColor: colors[i % colors.length],
          pointRadius: 3, borderWidth: 2, spanGaps: true, tension: 0 };
      });
      const options = getChartOptions();
      options.plugins.tooltip.callbacks = { label: ctx => ctx.dataset.label + ' · ' + formatMoney(ctx.parsed.y) };
      options.scales.x.ticks.maxTicksLimit = 5;
      options.animation = false;
      chart = new Chart(graph.querySelector('canvas'), { type: 'line', data: { labels: days.map(d => formatDateShort(d)), datasets }, options });
    }
    grid.appendChild(stores);
  }

  function renderRecords(rows) {
    const card = document.createElement('section');
    card.className = 'card ph-records';
    card.innerHTML = `<h3>Registros (${rows.length})</h3><small>Más recientes primero · todas las unidades</small>`;
    const more = document.createElement('button');
    more.type = 'button';
    more.className = 'btn btn--secondary';
    more.textContent = 'Ver más registros';
    function appendRows(start) {
      rows.slice(start, view.limit).forEach(row => {
        const entry = document.createElement('article');
        entry.className = 'ph-record';
        const norm = comparablePrice(row);
        const variant = VariantRepository.getById(row.productVariantId);
        const date = formatDateShort(row.date);
        const store = storeLabel(branchOf(row));
        entry.innerHTML = `<div><strong>${escapeHtml(store)}</strong><small>${escapeHtml(date)} · ${sourceLabel(row.source)}</small>
          <small>${escapeHtml(variant ? formatVariantLabel(variant) : 'Sin presentación')} · ${escapeHtml(row.quantity)} ${escapeHtml(unitLabel(row.unit))}</small>
          ${row.notes ? `<small>${escapeHtml(row.notes)}</small>` : ''}</div>
          <div class="ph-amount"><strong>${formatMoney(row.price)}</strong><small>${norm ? escapeHtml(formatNormalizedPrice(norm)) : 'Sin equivalencia'}</small></div>`;
        entry.appendChild(createActionMenu('Opciones para ' + store + ' del ' + date, [
          { label: 'Editar', onClick: () => capture(row) },
          { label: 'Eliminar', danger: true, onClick: async () => {
            if (!await confirmDialog({ title: 'Eliminar precio', message: '¿Quitar el registro de ' + formatMoney(row.price) + ' del ' + date + '? Esta acción no se puede deshacer.', confirmText: 'Eliminar', danger: true })) return;
            PriceRepository.remove(row.id);
            showToast('Precio eliminado');
            render();
          } },
        ]));
        card.appendChild(entry);
      });
      if (rows.length > view.limit) card.appendChild(more);
    }
    more.addEventListener('click', () => {
      more.remove();
      const start = view.limit;
      view.limit += 20;
      appendRows(start);
      card.querySelectorAll('.action-menu__toggle')[start]?.focus({ preventScroll: true });
    });
    appendRows(0);
    root.appendChild(card);
  }

  render();
  if (params?.get('add') === '1' && view.productId && ProductRepository.getById(view.productId)?.status === 'active' &&
      (!params.get('variant') || variant?.id === view.variantId) &&
      (!params.get('product') || params.get('product') === view.productId)) {
    params.delete('add');
    history.replaceState(history.state, '', location.hash.split('?')[0] + (params.size ? '?' + params : ''));
    requestAnimationFrame(() => { if (root.isConnected) capture(); });
  }
  return clearChart;
}
