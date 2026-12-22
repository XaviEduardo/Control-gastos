// Precio por unidad como referencia principal. Cada grupo contiene solo unidades compatibles.
import ProductRepository from '../grocery/product.repository.js';
import PriceRepository from '../prices/price.repository.js';
import StoreBranchRepository from '../stores/store-branch.repository.js';
import { compareProductAcrossStores } from '../../services/comparisonService.js';
import { newestPrices, comparablePrice } from '../../services/priceService.js';
import ProductVariantRepository from '../grocery/product-variant.repository.js';
import { formatVariantSuffix } from '../grocery/variant-format.js';
import { renderEmptyState } from '../../components/empty-state.js';
import { iconMarkup } from '../../components/icons.js';
import { formatMoney } from '../../core/currency.js';
import { escapeHtml } from '../../core/validators.js';
import { branchLabel, historyPath, priceAge, quantityLabel, renderProductPicker } from './comparison-format.js';

export function renderLevelOne(state, onChange) {
  const products = ProductRepository.list({ includeInactive: false });
  if (!products.length) return renderEmptyState({
    iconMarkup: 'box', title: 'Aún no tienes productos activos',
    message: 'Agrega un producto al catálogo para comparar sus precios.',
    action: { label: 'Abrir catálogo', href: '#/mandado/productos' },
  });
  const branches = StoreBranchRepository.list({ includeInactive: false });
  const ids = new Set(products.map(p => p.id));
  if (!ids.has(state.productId)) {
    const active = new Set(branches.map(branch => branch.id));
    const latest = newestPrices(PriceRepository.all()).find(row =>
      ids.has(row.productId) && active.has(row.branchId || row.storeId) && comparablePrice(row));
    state.productId = latest?.productId || products[0].id;
    state.variantId = null;
  }
  const view = document.createElement('div');
  view.className = 'cmp-view';
  const controls = document.createElement('div');
  controls.className = 'card cmp-controls';
  controls.appendChild(renderProductPicker({
    ...state,
    onSelect(selection, focusSelector) {
      Object.assign(state, selection);
      onChange(focusSelector);
    },
  }));
  view.appendChild(controls);

  if (!branches.length) {
    view.appendChild(renderEmptyState({
      iconMarkup: 'store', title: 'Sin sucursales activas',
      message: 'Agrega o activa una sucursal para registrar precios.',
      action: { label: 'Ver tiendas', href: '#/mandado/tiendas' },
    }));
    return view;
  }

  const { productId, variantId } = state;
  const history = historyPath(productId, variantId);
  const add = historyPath(productId, variantId, true);
  const groups = compareProductAcrossStores(productId, variantId);
  const actions = document.createElement('div');
  actions.className = 'cmp-actions';
  actions.innerHTML = `
    <a class="btn btn--ghost" href="${escapeHtml(history)}">${iconMarkup('history', { size: 17 })} Historial</a>
    ${groups.length ? `<a class="btn btn--primary" href="${escapeHtml(add)}">${iconMarkup('plus', { size: 17 })} Registrar precio</a>` : ''}`;
  controls.appendChild(actions);

  if (!groups.length) {
    view.appendChild(renderEmptyState({
      iconMarkup: 'tag', title: 'Sin precios para comparar',
      message: 'Registra un precio en una sucursal activa o elige otra presentación.',
      action: { label: 'Registrar precio', href: add },
    }));
    return view;
  }
  const note = document.createElement('p');
  note.className = 'cmp-note';
  note.textContent = groups.length > 1
    ? 'Último precio por sucursal. Las unidades incompatibles se comparan por separado.'
    : 'Último precio por sucursal, de menor a mayor por unidad.';
  view.appendChild(note);
  for (const group of groups) view.appendChild(renderProductGroup(group, branches.length));
  return view;
}

function renderProductGroup({ entries, chains, baseUnit }, branchCount) {
  const section = document.createElement('section');
  section.className = 'card cmp-section';
  const unit = escapeHtml(baseUnit);
  const multiple = entries.length > 1;
  const tied = multiple && entries[1].differenceVsBest === 0;
  section.innerHTML = `
    <div class="cmp-heading">
      <h2 class="section-title">Precio por ${unit}</h2>
      <span class="cmp-note">${entries.length} de ${branchCount} ${branchCount === 1 ? 'sucursal' : 'sucursales'}</span>
    </div>
    <ol class="cmp-ranking">${entries.map(({ store, priceEntry, normalized, differenceVsBest }) => {
      const best = multiple && differenceVsBest === 0;
      const variant = ProductVariantRepository.getById(priceEntry.productVariantId);
      const detail = formatVariantSuffix(variant);
      return `<li class="cmp-row${best ? ' cmp-row--best' : ''}">
        <div class="cmp-place">
          ${best ? `<span class="cmp-best">${iconMarkup('check', { size: 15 })}${tied ? 'Empate en el mejor precio' : 'Mejor precio'}</span>` : ''}
          <strong>${escapeHtml(branchLabel(store))}</strong>
          ${detail ? `<span class="cmp-note">${escapeHtml(detail)}</span>` : ''}
        </div>
        <div class="cmp-pack">
          <span class="cmp-note">${formatMoney(priceEntry.price)} por ${escapeHtml(quantityLabel(priceEntry))}</span>
          ${priceAge(priceEntry.date)}
        </div>
        <div class="cmp-amount">
          <strong>${formatMoney(normalized.pricePerBaseUnit)}<small>/${unit}</small></strong>
          ${multiple && !best ? `<span class="cmp-note">+${formatMoney(differenceVsBest)}/${unit}</span>` : ''}
        </div>
      </li>`;
    }).join('')}</ol>
    ${multiple ? '' : `<p class="cmp-note">${branchCount > 1
      ? 'Registra un precio en otra sucursal para comparar.'
      : 'Para comparar necesitas otra sucursal activa con precio. <a class="cmp-link" href="#/mandado/tiendas">Ver tiendas</a>'}</p>`}
    ${chains.length > 1 ? `
      <details class="cmp-chains">
        <summary>Mejor sucursal de cada cadena (${chains.length})</summary>
        <ol>${chains.map(({ chainName, bestEntry, branchCount: count }) => `
          <li class="cmp-row">
            <div><strong>${escapeHtml(chainName)}</strong>
              <span class="cmp-note">${escapeHtml(bestEntry.store.name)} · ${count} con precio</span></div>
            <strong class="cmp-amount">${formatMoney(bestEntry.normalized.pricePerBaseUnit)}/${unit}</strong>
          </li>`).join('')}</ol>
      </details>` : ''}`;
  return section;
}
