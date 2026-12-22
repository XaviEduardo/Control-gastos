// Fila simple de un GroceryListItem en "Mi lista" (T7 — modo "En la tienda"): checkbox grande
// (comprado), nombre + presentación, cantidad+unidad y precio (real si ya hay, si no estimado).
// La edición completa vive en shopping-item-sheet.js (tocar el nombre). Toda mutación pasa por
// groceryListBuilderService#updateListItem, que SIEMPRE sincroniza la PriceObservation
// (syncPurchaseObservation) — esta fila nunca escribe en el repositorio directo.

import ProductRepository from './product.repository.js';
import ProductVariantRepository from './product-variant.repository.js';
import StoreBranchRepository from '../stores/store-branch.repository.js';
import { itemEffectiveSubtotal } from '../../services/groceryService.js';
import { formatMoney } from '../../core/currency.js';
import { escapeHtml } from '../../core/validators.js';
import { unitLabel } from './units.js';
import { formatVariantSuffix } from './variant-format.js';


function hasValue(v) {
  return v !== null && v !== undefined && v !== '';
}

/** Nombre legible + detalle de un item (también para items legacy sin variante). */
export function describeItem(item) {
  const variant = item.productVariantId ? ProductVariantRepository.getById(item.productVariantId) : null;
  const product = variant ? ProductRepository.getById(variant.productId) : ProductRepository.getById(item.productId);
  const overrideBranch = item.selectedBranchId ? StoreBranchRepository.getById(item.selectedBranchId) : null;
  return {
    name: product?.name || '(producto eliminado)',
    detail: [variant ? formatVariantSuffix(variant) : '', overrideBranch?.name].filter(Boolean).join(' · '),
  };
}

function formatQty(q) {
  const n = Number(q) || 0;
  return Number.isInteger(n) ? String(n) : String(Math.round(n * 100) / 100);
}

/**
 * @param {object} handlers { onToggle(item, checked), onOpen(item) }
 */
export function renderItemRow(item, list, { onToggle, onOpen, onRemove }) {
  const { name, detail } = describeItem(item);
  const closed = list.status === 'closed';
  const isReal = hasValue(item.actualPrice);
  const subtotal = itemEffectiveSubtotal(item);

  const row = document.createElement('div');
  row.className = `shop-row${item.purchased ? ' shop-row--purchased' : ''}`;
  row.dataset.itemId = item.id;

  const check = document.createElement('label');
  check.className = 'shop-row__check';
  const checkbox = document.createElement('input');
  checkbox.type = 'checkbox';
  checkbox.checked = Boolean(item.purchased);
  checkbox.disabled = closed;
  checkbox.setAttribute('aria-label', `Marcar ${name} como comprado`);
  checkbox.addEventListener('change', () => onToggle(item, checkbox.checked));
  check.appendChild(checkbox);

  const body = document.createElement('button');
  body.type = 'button';
  body.className = 'shop-row__body';
  body.setAttribute('aria-label', `Editar ${name}`);
  body.innerHTML = `
    <span class="shop-row__name">${escapeHtml(name)}</span>
    <span class="shop-row__meta">${escapeHtml(formatQty(item.quantity))} ${escapeHtml(unitLabel(item.unit))}${detail ? ` · ${escapeHtml(detail)}` : ''}${item.notes ? ` · ${escapeHtml(item.notes)}` : ''}</span>
  `;
  body.addEventListener('click', () => onOpen(item));

  const price = document.createElement('button');
  price.type = 'button';
  price.setAttribute('aria-label', `Editar precio de ${name}`);
  price.addEventListener('click', () => onOpen(item, 'actualPrice'));
  price.className = 'shop-row__price';
  price.innerHTML = subtotal > 0 || isReal
    ? `<span class="shop-row__amount">${escapeHtml(formatMoney(subtotal))}</span><span class="shop-row__caption">${isReal ? 'Total real' : 'Total estimado'}</span>`
    : '<span class="shop-row__caption">+ Precio</span>';

  row.append(check, body, price);
  if (!closed && onRemove) {
    attachSwipe(row, item.purchased, direction => {
      if (direction === 'remove') onRemove(item.id);
      else onToggle(item, !item.purchased, true);
    });
  }
  return row;
}

// La casilla y el editor siguen disponibles con teclado y ratón. El gesto solo se
// confirma al soltar, de modo que volver al centro permite cancelarlo.
function attachSwipe(row, purchased, commit) {
  let start = null;
  let horizontal = false;
  const threshold = 76;
  function reset() {
    start = null;
    horizontal = false;
    row.removeAttribute('data-swipe');
    row.removeAttribute('data-ready');
    row.style.removeProperty('--swipe-offset');
  }
  row.addEventListener('pointerdown', event => {
    if (!event.isPrimary || event.pointerType !== 'touch' || event.target.closest('input, label')) return;
    start = { id: event.pointerId, x: event.clientX, y: event.clientY };
  });
  row.addEventListener('pointermove', event => {
    if (event.pointerId !== start?.id) return;
    const dx = event.clientX - start.x;
    const dy = Math.abs(event.clientY - start.y);
    if (!horizontal) {
      if (Math.max(Math.abs(dx), dy) < 12) return;
      if (Math.abs(dx) < dy * 1.6) { reset(); return; }
      horizontal = true;
      row.setPointerCapture(event.pointerId);
    }
    row.dataset.swipe = dx < 0 ? 'Quitar' : purchased ? 'Pendiente' : 'Al carrito';
    row.dataset.ready = String(Math.abs(dx) >= threshold);
    row.style.setProperty('--swipe-offset', Math.max(-96, Math.min(96, dx)) + 'px');
  });
  row.addEventListener('pointerup', event => {
    if (event.pointerId !== start?.id) return;
    const dx = event.clientX - start.x;
    const ready = horizontal && Math.abs(dx) >= threshold && Math.abs(dx) > Math.abs(event.clientY - start.y) * 1.6;
    reset();
    if (ready) commit(dx < 0 ? 'remove' : 'toggle');
  });
  row.addEventListener('pointercancel', reset);
  row.addEventListener('lostpointercapture', event => {
    if (event.target === row) reset();
  });
}
