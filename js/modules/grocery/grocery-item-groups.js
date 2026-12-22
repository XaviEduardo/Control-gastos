// Agrupación de items de "Mi lista" (T7 — modo "En la tienda"): pendientes agrupados por
// categoría (o por sucursal efectiva) y sección "Comprados" colapsable al final. Solo arma DOM;
// los datos vienen de groceryService (itemsForList, effectiveBranchId, itemEffectiveSubtotal).
// Cada grupo y cada fila llevan data-* para que el módulo pueda mover/actualizar UNA fila sin
// repintar la pantalla completa.

import StoreChainRepository from '../stores/store-chain.repository.js';
import StoreBranchRepository from '../stores/store-branch.repository.js';
import { createCategoryRepository } from '../shared/category-repository.js';
import { shoppingEstimate } from '../../services/groceryListBuilderService.js';
import { effectiveBranchId } from '../../services/groceryService.js';
import { formatMoney } from '../../core/currency.js';
import { escapeHtml } from '../../core/validators.js';
import { renderItemRow } from './grocery-item-row.js';

const groceryCategoryRepo = createCategoryRepository('groceryCategories');

/** Clave de grupo de un item según el modo ('category' | 'branch'). */
export function groupKeyFor(item, list, mode) {
  if (mode === 'branch') return effectiveBranchId(item, list) || 'none';
  return item.categoryId || 'none';
}

function branchGroupLabel(branchId) {
  if (branchId === 'none') return 'Sin sucursal asignada';
  const branch = StoreBranchRepository.getById(branchId);
  if (!branch) return 'Sucursal eliminada';
  const chain = StoreChainRepository.getById(branch.chainId);
  return chain ? `${chain.name} — ${branch.name}` : branch.name;
}

/** Grupos ordenados [{ key, label, items }] de los items PENDIENTES. */
export function pendingGroups(items, list, mode) {
  const groups = new Map();
  items.filter((i) => !i.purchased).forEach((item) => {
    const key = groupKeyFor(item, list, mode);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(item);
  });

  let ordered;
  if (mode === 'branch') {
    const named = [...groups.keys()].filter((k) => k !== 'none')
      .sort((a, b) => branchGroupLabel(a).localeCompare(branchGroupLabel(b)));
    ordered = groups.has('none') ? [...named, 'none'] : named;
    return ordered.map((key) => ({ key, label: branchGroupLabel(key), items: groups.get(key) }));
  }
  const categories = groceryCategoryRepo.list();
  const known = categories.filter((c) => groups.has(c.id)).map((c) => ({ key: c.id, label: c.name, items: groups.get(c.id) }));
  const unknown = [...groups.keys()].filter((k) => !categories.some((c) => c.id === k))
    .map((key) => ({ key, label: 'Sin categoría', items: groups.get(key) }));
  return [...known, ...unknown];
}

export function renderGroup({ key, label, items }, list, handlers) {
  const section = document.createElement('section');
  section.className = 'shop-group';
  section.dataset.group = key;

  const header = document.createElement('div');
  header.className = 'shop-group__header';
  section.appendChild(header);

  const rows = document.createElement('div');
  rows.className = 'shop-group__rows';
  items.forEach((item) => rows.appendChild(renderItemRow(item, list, handlers)));
  section.appendChild(rows);

  section.dataset.label = label;
  updateGroupHeader(section, items);
  return section;
}

/** Repinta solo el encabezado de un grupo (conteo + total) con sus items actuales. */
export function updateGroupHeader(section, items) {
  const { total, missing } = shoppingEstimate(items);
  const amount = missing === items.length ? 'Sin precio' : (missing ? 'Parcial · ' : '') + formatMoney(total);
  section.querySelector('.shop-group__header').innerHTML = `
    <span class="shop-group__title">${escapeHtml(section.dataset.label || '')}</span>
    <span class="badge badge--neutral">${items.length}</span>
    <span class="shop-group__total">${escapeHtml(amount)}</span>
  `;
}

/** Sección "Comprados (n)" colapsable; `open` controla si arranca expandida. */
export function renderPurchasedSection(items, list, handlers, { open, onToggleOpen }) {
  const details = document.createElement('details');
  details.className = 'shop-purchased';
  details.open = Boolean(open);
  const summary = document.createElement('summary');
  summary.className = 'shop-purchased__summary';
  details.appendChild(summary);
  const rows = document.createElement('div');
  rows.className = 'shop-group__rows';
  items.filter((i) => i.purchased).forEach((item) => rows.appendChild(renderItemRow(item, list, handlers)));
  details.appendChild(rows);
  details.addEventListener('toggle', () => onToggleOpen(details.open));
  updatePurchasedSummary(details);
  return details;
}

export function updatePurchasedSummary(details) {
  const count = details.querySelectorAll('.shop-row').length;
  details.querySelector('summary').textContent = `Comprados (${count})`;
  details.classList.toggle('hidden', count === 0);
}
