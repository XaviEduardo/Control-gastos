import ProductRepository from '../grocery/product.repository.js';
import GroceryListRepository from '../grocery/grocery-list.repository.js';
import StoreRepository from '../stores/store.repository.js';
import PriceRepository from '../prices/price.repository.js';
import { getPeriodRange } from '../../services/financeService.js';
import { itemsForList, itemEffectiveSubtotal } from '../../services/groceryService.js';
import { compareProductAcrossStores, compareListAcrossStores } from '../../services/comparisonService.js';
import { normalizePrice, getUnitDimension } from '../../services/priceService.js';
import { renderEmptyState } from '../../components/empty-state.js';
import { formatMoney } from '../../core/currency.js';
import { formatDateShort, parseFlexibleDate } from '../../core/dates.js';
import { escapeHtml } from '../../core/validators.js';
import { getChartPalette } from '../../core/chart-theme.js';
import { renderSeries } from './reports-charts.js';

function listsInPeriod(period) {
  const [start, end] = getPeriodRange(period);
  return GroceryListRepository.list().filter((l) => {
    if (!l.startDate) return false;
    const d = parseFlexibleDate(l.startDate);
    return d >= start && d <= end;
  });
}

// ---------- Principales productos (por gasto efectivo, listas del periodo) ----------

function topProducts(period, limit = 5) {
  const lists = listsInPeriod(period);
  const totals = new Map();
  lists.forEach((list) => {
    itemsForList(list.id).forEach((item) => {
      const amount = itemEffectiveSubtotal(item);
      if (amount <= 0) return;
      totals.set(item.productId, (totals.get(item.productId) || 0) + amount);
    });
  });
  return [...totals.entries()]
    .map(([productId, total]) => ({ product: ProductRepository.getById(productId), total }))
    .filter((entry) => entry.product)
    .sort((a, b) => b.total - a.total)
    .slice(0, limit);
}

export function renderTopProducts(period) {
  const card = document.createElement('div');
  card.className = 'card mb-md';
  card.innerHTML = '<h3 class="card-title mb-md">Productos con mayor gasto</h3>';

  const entries = topProducts(period);
  if (!entries.length) {
    card.appendChild(renderEmptyState({
      iconMarkup: 'box',
      title: 'Sin datos de mandado en este periodo',
      message: 'Agrega cantidades y precios a tu lista.',
      action: { label: 'Mi lista', href: '#/mandado/lista' },
    }));
    return card;
  }

  const list = document.createElement('ul');
  list.className = 'breakdown-list';
  entries.forEach(({ product, total }) => {
    const li = document.createElement('li');
    li.innerHTML = `<span>${escapeHtml(product.name)}</span><span>${formatMoney(total)}</span>`;
    list.appendChild(li);
  });
  card.appendChild(list);
  return card;
}

// ---------- Historial/evolución de precios (producto seleccionable) ----------

// `state` es un objeto mutable ({ selectedPriceProductId }) que el módulo principal conserva
// entre renders (mismo patrón que `view` en grocery-list.module.js) para que el <select> de
// producto recuerde la selección; `charts` es el arreglo compartido de instancias Chart.js
// que el módulo principal destruye en cada render.
export function renderPriceEvolutionSection(parent, state, charts, onChange) {
  const wrap = document.createElement('div');
  wrap.className = 'card overview-prices';
  parent.appendChild(wrap); // insertar antes de instanciar Chart.js (evita canvas 0x0)

  const products = ProductRepository.list({ includeInactive: false }).filter((p) => PriceRepository.forProduct(p.id).length);
  const header = document.createElement('div');
  header.className = 'flex justify-between items-center gap-sm mb-md';
  header.style.flexWrap = 'wrap';
  header.innerHTML = '<h3 class="card-title">Evolución de precios</h3>';
  wrap.appendChild(header);

  if (!products.length) {
    wrap.appendChild(renderEmptyState({
      iconMarkup: 'trending-up',
      title: 'Sin precios registrados todavía',
      message: 'Guarda precios de un producto para ver cómo cambian.',
      action: { label: 'Historial de precios', href: '#/mandado/historial' },
    }));
    return;
  }

  if (!state.selectedPriceProductId || !products.some((p) => p.id === state.selectedPriceProductId)) {
    state.selectedPriceProductId = products[0].id;
  }

  const selectWrap = document.createElement('div');
  selectWrap.className = 'flex items-center gap-sm mb-md';
  selectWrap.innerHTML = '<label for="reportsPriceProduct" style="margin:0;">Producto</label><select id="reportsPriceProduct"></select>';
  const select = selectWrap.querySelector('select');
  select.innerHTML = products.map((p) => `<option value="${escapeHtml(p.id)}">${escapeHtml(p.name)}</option>`).join('');
  select.value = state.selectedPriceProductId;
  select.addEventListener('change', () => { state.selectedPriceProductId = select.value; onChange(); });
  wrap.appendChild(selectWrap);

  const prices = PriceRepository.forProduct(state.selectedPriceProductId);
  const dimensionCounts = new Map();
  prices.forEach((p) => {
    const dim = getUnitDimension(p.unit);
    if (dim) dimensionCounts.set(dim, (dimensionCounts.get(dim) || 0) + 1);
  });
  let dominantDim = null;
  let bestCount = 0;
  dimensionCounts.forEach((count, dim) => { if (count > bestCount) { bestCount = count; dominantDim = dim; } });
  const relevant = prices.filter((p) => getUnitDimension(p.unit) === dominantDim);

  if (relevant.length < 2) {
    const p = document.createElement('p');
    p.className = 'text-muted';
    p.textContent = 'Registra al menos 2 precios con presentaciones compatibles de este producto para ver su evolución.';
    wrap.appendChild(p);
    return;
  }

  const sorted = [...relevant].sort((a, b) => parseFlexibleDate(a.date) - parseFlexibleDate(b.date));
  const dateLabels = [...new Set(sorted.map((p) => p.date))].sort();
  const storeIds = [...new Set(sorted.map((p) => p.storeId))];
  const baseUnit = normalizePrice(sorted[0].price, sorted[0].quantity, sorted[0].unit)?.baseUnit || '';

  const note = document.createElement('p');
  note.className = 'overview-caption';
  note.textContent = `Precio por ${baseUnit} en cada tienda`;
  wrap.appendChild(note);

  const chartColors = getChartPalette();
  const datasets = storeIds.map((storeId, i) => {
    const store = StoreRepository.getById(storeId);
    const byDate = new Map();
    sorted.filter((p) => p.storeId === storeId).forEach((p) => {
      const norm = normalizePrice(p.price, p.quantity, p.unit);
      byDate.set(p.date, norm ? norm.pricePerBaseUnit : null);
    });
    return {
      label: store?.name || 'Tienda',
      data: dateLabels.map((d) => (byDate.has(d) ? byDate.get(d) : null)),
      borderColor: chartColors[i % chartColors.length],
      backgroundColor: chartColors[i % chartColors.length],
      spanGaps: false,
      tension: 0.2,
    };
  });

  renderSeries(wrap, charts, { labels: dateLabels.map(formatDateShort), datasets, unit: baseUnit, title: 'Evolución de precios' });
}

// ---------- Tiendas más económicas (cuando existan datos suficientes) ----------

function cheapestStores(limit = 5) {
  const products = ProductRepository.list({ includeInactive: false });
  const wins = new Map();
  let comparableProducts = 0;

  products.forEach((product) => {
    const groups = compareProductAcrossStores(product.id);
    groups.forEach((group) => {
      if (group.entries.length < 2) return;
      comparableProducts += 1;
      const best = group.entries.find((e) => e.isBest);
      wins.set(best.store.id, (wins.get(best.store.id) || 0) + 1);
    });
  });

  const ranked = [...wins.entries()]
    .map(([storeId, count]) => ({ store: StoreRepository.getById(storeId), wins: count }))
    .filter((entry) => entry.store)
    .sort((a, b) => b.wins - a.wins)
    .slice(0, limit);

  return { ranked, comparableProducts };
}

export function renderCheapestStores() {
  const card = document.createElement('div');
  card.className = 'card mb-md';
  card.innerHTML = '<h3 class="card-title mb-md">Tiendas más económicas</h3>';

  const { ranked, comparableProducts } = cheapestStores();
  if (!comparableProducts) {
    card.appendChild(renderEmptyState({
      iconMarkup: 'store',
      title: 'Sin datos suficientes todavía',
      message: 'Registra el precio de al menos un mismo producto en 2 o más tiendas para comparar.',
    }));
    return card;
  }

  const p = document.createElement('p');
  p.className = 'text-muted mb-md';
  p.textContent = `Veces que cada tienda ofreció el precio más bajo por unidad en ${comparableProducts} ${comparableProducts === 1 ? 'comparación' : 'comparaciones'} entre tiendas.`;
  card.appendChild(p);

  const list = document.createElement('ul');
  list.className = 'breakdown-list';
  ranked.forEach(({ store, wins }) => {
    const li = document.createElement('li');
    li.innerHTML = `<span>${escapeHtml(store.name)}</span><span>${wins} ${wins === 1 ? 'vez' : 'veces'}</span>`;
    list.appendChild(li);
  });
  card.appendChild(list);
  return card;
}

// ---------- Ahorro potencial (comparador aplicado a las listas del periodo) ----------

export function renderSavingsSection(period) {
  const card = document.createElement('div');
  card.className = 'card';
  card.innerHTML = '<h3 class="card-title mb-md">Ahorro potencial</h3>';

  const lists = listsInPeriod(period);
  if (!lists.length) {
    card.appendChild(renderEmptyState({
      iconMarkup: 'wallet',
      title: 'Sin listas de mandado en este periodo',
      message: 'Crea una lista para comparar precios entre tiendas.',
      action: { label: 'Agregar productos', href: '#/mandado/armar' },
    }));
    return card;
  }

  const rows = lists.map((list) => ({ list, result: compareListAcrossStores(list.id) }));
  const withSavings = rows.filter((r) => r.result.potentialSavings !== null);

  if (!withSavings.length) {
    card.appendChild(renderEmptyState({
      iconMarkup: 'wallet',
      title: 'Sin datos suficientes para calcular ahorro',
      message: 'Faltan precios para comparar toda la lista en una sola tienda.',
    }));
    return card;
  }

  const totalSavings = withSavings.reduce((sum, r) => sum + r.result.potentialSavings, 0);
  const totalP = document.createElement('p');
  totalP.className = 'mb-md';
  totalP.innerHTML = `<strong>${formatMoney(totalSavings)}</strong> si eliges la tienda más barata para cada producto en vez de hacer toda la compra en una sola tienda.`;
  card.appendChild(totalP);

  const list = document.createElement('ul');
  list.className = 'breakdown-list';
  withSavings.forEach(({ list: groceryList, result }) => {
    const li = document.createElement('li');
    li.innerHTML = `<span>${escapeHtml(groceryList.name)}</span><span>${formatMoney(result.potentialSavings)}</span>`;
    list.appendChild(li);
  });
  card.appendChild(list);

  return card;
}
