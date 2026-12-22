// En listas abiertas se puede comparar solo lo que falta o volver a cotizar toda la lista.
import State from '../../core/state.js';
import ProductRepository from '../grocery/product.repository.js';
import ProductVariantRepository from '../grocery/product-variant.repository.js';
import { formatVariantSuffix } from '../grocery/variant-format.js';
import GroceryListRepository from '../grocery/grocery-list.repository.js';
import StoreBranchRepository from '../stores/store-branch.repository.js';
import { compareListAcrossStores } from '../../services/comparisonService.js';
import { updateListItem } from '../../services/groceryListBuilderService.js';
import { renderEmptyState } from '../../components/empty-state.js';
import { openModal } from '../../components/modal.js';
import { showToast } from '../../components/toast.js';
import { iconMarkup } from '../../components/icons.js';
import { formatMoney } from '../../core/currency.js';
import { formatDateShort } from '../../core/dates.js';
import { escapeHtml } from '../../core/validators.js';
import { branchLabel, historyPath, priceAge, quantityLabel } from './comparison-format.js';

function itemName(item) {
  const product = ProductRepository.getById(item.productId);
  const variant = ProductVariantRepository.getById(item.productVariantId);
  return [product?.name || 'Producto eliminado', formatVariantSuffix(variant)].filter(Boolean).join(' · ');
}

function listLabel(list, repeated) {
  return [repeated && list.startDate && formatDateShort(list.startDate), list.name, list.status === 'closed' && 'Terminada']
    .filter(Boolean).join(' · ');
}

export function renderLevelTwo(state, onChange) {
  const lists = [...GroceryListRepository.list()].sort((a, b) =>
    Number(a.status === 'closed') - Number(b.status === 'closed') ||
    (b.startDate || '').localeCompare(a.startDate || ''));
  if (!lists.length) return renderEmptyState({
    iconMarkup: 'cart', title: 'Todavía no tienes listas',
    message: 'Elige los productos que quieres comprar para comparar el costo por sucursal.',
    action: { label: 'Armar mi lista', href: '#/mandado/armar' },
  });

  const selected = lists.find(l => l.id === state.listId)
    || lists.find(l => l.id === State.getSettings().selectedGroceryListId && l.status === 'open')
    || lists[0];
  state.listId = selected.id;
  if (selected.status !== 'open') state.scope = 'all';
  const result = compareListAcrossStores(selected.id, { scope: state.scope });
  // La fecha queda fuera del select angosto. En listas homónimas también va primero en la opción.
  const names = new Map();
  for (const list of lists) names.set(list.name, (names.get(list.name) || 0) + 1);
  const view = document.createElement('div');
  view.className = 'cmp-view';
  view.innerHTML = `
    <div class="card cmp-controls">
      <label><span class="cmp-heading">Lista de mandado
          ${selected.startDate ? `<span>${escapeHtml(formatDateShort(selected.startDate))}</span>` : ''}
        </span>
        <select id="compareListSelect">
          ${lists.map(list => `<option value="${escapeHtml(list.id)}">${escapeHtml(listLabel(list, names.get(list.name) > 1))}</option>`).join('')}
        </select>
      </label>
      <a class="btn btn--ghost" href="#/mandado/lista">${iconMarkup('cart', { size: 17 })} Abrir lista</a>
      ${selected.status === 'open' && result.listItemCount ? `
        <div class="filter-switch cmp-scope" role="group" aria-label="Productos a comparar">
          <button type="button" class="filter-switch__button" data-scope="pending" aria-pressed="${state.scope === 'pending'}">Solo pendientes (${result.pendingCount})</button>
          <button type="button" class="filter-switch__button" data-scope="all" aria-pressed="${state.scope === 'all'}">Lista completa (${result.listItemCount})</button>
        </div>` : ''}
    </div>`;
  for (const button of view.querySelectorAll('[data-scope]')) {
    button.addEventListener('click', () => {
      if (state.scope === button.dataset.scope) return;
      state.scope = button.dataset.scope;
      onChange(`[data-scope="${state.scope}"]`);
    });
  }
  const select = view.querySelector('select');
  select.value = selected.id;
  select.addEventListener('change', () => {
    state.listId = select.value;
    onChange('#compareListSelect');
  });
  view.querySelector('a').addEventListener('click', () => {
    if (State.getSettings().selectedGroceryListId !== selected.id) {
      State.setSettings({ selectedGroceryListId: selected.id });
    }
  });

  if (!result.totalItemCount) {
    view.appendChild(renderEmptyState(result.listItemCount ? {
      iconMarkup: 'check', title: 'Ya compraste todo',
      message: 'Elige «Lista completa» para comparar los precios de todos los productos.',
    } : {
      iconMarkup: 'cart', title: 'Esta lista está vacía',
      message: selected.status === 'open' ? 'Abre la lista para agregar productos.' : 'Elige otra lista para comparar precios.',
    }));
    return view;
  }
  if (!StoreBranchRepository.list({ includeInactive: false }).length) {
    view.appendChild(renderEmptyState({
      iconMarkup: 'store', title: 'Sin sucursales activas',
      message: 'Agrega o activa una sucursal para registrar precios.',
      action: { label: 'Ver tiendas', href: '#/mandado/tiendas' },
    }));
    return view;
  }
  if (result.comparableCount) view.appendChild(renderSavingsSummary(result, state.scope));
  if (result.unavailableItems.length) view.appendChild(renderMissing(result));
  if (result.comparableCount) {
    const columns = document.createElement('div');
    columns.className = 'cmp-columns';
    const plan = renderOptimizedCart(result, selected);
    columns.append(plan, renderStoreTotals(result));
    const jump = document.createElement('button');
    jump.type = 'button';
    jump.className = 'btn btn--secondary cmp-show-plan';
    jump.textContent = 'Ver plan de compra';
    jump.addEventListener('click', () => {
      plan.querySelectorAll('details').forEach(group => { group.open = true; });
      plan.querySelector('.section-title').focus({ preventScroll: true });
      plan.scrollIntoView?.({ block: 'start' });
    });
    view.querySelector('.cmp-summary').appendChild(jump);
    view.appendChild(columns);
  }
  return view;
}

function renderSavingsSummary(result, scope) {
  const { bestSingleStoreFullCoverage: single, optimizedByStore, comparableCount, totalItemCount } = result;
  const partial = comparableCount < totalItemCount;
  const wrap = document.createElement('section');
  wrap.className = 'card cmp-summary';
  wrap.innerHTML = `
    <h2 class="card-title">${scope === 'pending' ? 'Pendientes' : 'Productos'} con precio · ${comparableCount} de ${totalItemCount}</h2>
    ${totalItemCount > result.pendingCount ? '<p class="cmp-note">Incluye lo comprado a los últimos precios registrados. El total puede diferir de lo que pagaste.</p>' : ''}
    <div class="cmp-metrics">
      <div>
        <span>${partial ? 'Subtotal' : 'Total'} al mejor precio</span>
        <strong>${formatMoney(result.optimizedTotal)}</strong>
        <span>${optimizedByStore.length} ${optimizedByStore.length === 1 ? 'sucursal' : 'sucursales'}</span>
      </div>
      ${single ? `<div>
        <span>En una sola sucursal</span>
        <strong>${formatMoney(single.total)}</strong>
        <span>${escapeHtml(branchLabel(single.store))}</span>
      </div>
      <div>
        <span>Ahorro potencial</span>
        <strong class="${result.potentialSavings > 0 ? 'cmp-saving' : ''}">${formatMoney(result.potentialSavings)}</strong>
        <span>${result.potentialSavings > 0 ? 'Al dividir la compra' : 'Conviene una sola sucursal'}</span>
      </div>` : `<p>Ninguna sucursal tiene precios para los ${comparableCount} productos comparables. Aún no se puede estimar el ahorro.</p>`}
    </div>`;
  return wrap;
}

function renderMissing({ unavailableItems, comparableCount }) {
  const panel = document.createElement('details');
  panel.className = 'card cmp-missing';
  panel.open = !comparableCount;
  panel.innerHTML = `
    <summary>${unavailableItems.length} sin precio compatible${comparableCount ? ' · fuera del cálculo' : ''}</summary>
    <p class="cmp-note">Registra un precio de la misma presentación y con una unidad compatible.</p>
    <ul>${unavailableItems.map(item => {
      const active = ProductRepository.getById(item.productId)?.status === 'active'
        && (!item.productVariantId || ProductVariantRepository.getById(item.productVariantId)?.status === 'active');
      return `<li class="cmp-row">
        <div><strong>${escapeHtml(itemName(item))}</strong><span class="cmp-note">${escapeHtml(quantityLabel(item))}</span></div>
        ${active ? `<a class="btn btn--ghost" href="${escapeHtml(historyPath(item.productId, item.productVariantId, true))}"
          aria-label="Registrar precio de ${escapeHtml(itemName(item))}">Registrar precio</a>` : '<span class="cmp-note">Fuera del catálogo activo</span>'}
      </li>`;
    }).join('')}</ul>`;
  return panel;
}

function renderStoreTotals(result) {
  const wrap = document.createElement('section');
  wrap.className = 'card cmp-section';
  wrap.innerHTML = `
    <h2 class="section-title">Por sucursal</h2>
    <p class="cmp-note">Primero las que tienen más productos con precio.</p>
    <ul>${result.storeTotals.map(entry => {
      const best = result.bestSingleStoreFullCoverage === entry;
      return `<li class="cmp-row">
        <div>
          ${best ? '<span class="cmp-best">Mejor opción en una sucursal</span>' : ''}
          <strong>${escapeHtml(branchLabel(entry.store))}</strong>
          <span class="cmp-note">${entry.covered} de ${result.totalItemCount} con precio</span>
        </div>
        <div class="cmp-amount">
          <strong>${formatMoney(entry.total)}</strong>
          ${entry.covered < result.totalItemCount ? '<span class="cmp-note">Parcial</span>' : ''}
        </div>
      </li>`;
    }).join('')}</ul>`;
  return wrap;
}

function planText(result, list) {
  const lines = [list.name, result.totalItemCount < result.listItemCount ? 'Solo pendientes' : 'Lista completa'];
  for (const { store, entries, total } of result.optimizedByStore) {
    lines.push('', `${branchLabel(store)} · ${formatMoney(total)}`);
    entries.forEach(({ item, cost }) => lines.push(
      `${item.purchased ? '✓' : '□'} ${itemName(item)} · ${quantityLabel(item)} · ${formatMoney(cost)}`,
    ));
  }
  if (result.unavailableItems.length) {
    lines.push('', 'Sin precio · fuera del cálculo');
    for (const item of result.unavailableItems) {
      lines.push(`${item.purchased ? '✓' : '□'} ${itemName(item)} · ${quantityLabel(item)}`);
    }
  }
  lines.push('', `${result.unavailableItems.length ? 'Subtotal' : 'Total'} estimado · ${formatMoney(result.optimizedTotal)}`);
  return lines.join('\n');
}

async function copyPlan(result, list) {
  const text = planText(result, list);
  try {
    await navigator.clipboard.writeText(text);
    showToast('Plan de compra copiado');
  } catch {
    // Algunos navegadores no permiten copiar automáticamente.
    const field = document.createElement('textarea');
    field.readOnly = true;
    field.rows = 10;
    field.value = text;
    field.setAttribute('aria-label', 'Plan de compra para copiar');
    openModal({ title: 'Selecciona y copia el plan', content: field, variant: 'compact' });
    field.focus();
    field.select?.();
  }
}

function renderOptimizedCart(result, list) {
  const wrap = document.createElement('section');
  wrap.className = 'card cmp-section cmp-plan';
  wrap.innerHTML = `<div class="cmp-heading">
      <h2 class="section-title" tabindex="-1">Plan de compra</h2>
      <button type="button" class="btn btn--ghost" data-copy-plan>Copiar plan</button>
    </div>
    <p class="cmp-note">${list.status === 'closed'
      ? 'Lista terminada. Los importes son estimaciones con los últimos precios.'
      : 'Elige una sucursal para actualizar el precio estimado de un producto pendiente.'}</p>`;
  wrap.querySelector('[data-copy-plan]').addEventListener('click', () => copyPlan(result, list));
  for (const { store, count, total, entries } of result.optimizedByStore) {
    const group = document.createElement('details');
    group.className = 'cmp-cart';
    group.open = result.optimizedByStore.length <= 3;
    group.innerHTML = `
      <summary><span>${escapeHtml(branchLabel(store))} (${count})</span><strong>${formatMoney(total)}</strong></summary>`;
    const items = document.createElement('ul');
    for (const entry of entries) items.appendChild(renderSuggestion(entry, list));
    group.appendChild(items);
    wrap.appendChild(group);
  }
  return wrap;
}

function renderSuggestion(entry, list) {
  const { item, store, cost, priceEntry } = entry;
  const name = itemName(item);
  const row = document.createElement('li');
  row.className = 'cmp-suggestion';
  row.innerHTML = `
    <div class="cmp-row">
      <div><strong>${escapeHtml(name)}</strong>
        <span class="cmp-note">${escapeHtml(quantityLabel(item))}${item.purchased ? ' · Comprado' : ''}${priceAge(priceEntry.date)}</span>
      </div>
      <strong class="cmp-amount">${formatMoney(cost)}</strong>
    </div>`;
  if (list.status !== 'open' || item.purchased) return row;

  const currentId = item.selectedBranchId || item.selectedStoreId;
  const branch = StoreBranchRepository.getById(currentId);
  const estimate = entry.pricePerItemUnit;
  const assigned = currentId === store.id && item.estimatedPrice === estimate;
  const status = document.createElement('span');
  status.className = 'cmp-note';
  if (branch && currentId !== store.id) status.textContent = `Elegiste ${branchLabel(branch)}`;
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'btn btn--ghost';
  button.textContent = currentId === store.id ? 'Actualizar estimado' : 'Usar esta sucursal';
  button.setAttribute('aria-label', `${button.textContent} para ${name} en ${branchLabel(store)}`);
  function markAssigned() {
    status.className = 'cmp-best';
    status.textContent = 'Sucursal asignada';
    button.remove();
  }
  row.append(status, button);
  if (assigned) markAssigned();
  button.addEventListener('click', () => {
    updateListItem(item.id, { selectedStoreId: store.id, estimatedPrice: estimate });
    markAssigned();
    status.tabIndex = -1;
    status.focus({ preventScroll: true });
    showToast(`Se actualizó el estimado de ${name} en ${list.name}.`);
  });
  return row;
}
