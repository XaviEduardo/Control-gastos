import ProductRepository from '../grocery/product.repository.js';
import ProductVariantRepository from '../grocery/product-variant.repository.js';
import { formatVariantLabel } from '../grocery/variant-format.js';
import { normalizeSearch } from '../../services/groceryListBuilderService.js';
import { openModal } from '../../components/modal.js';
import { iconMarkup } from '../../components/icons.js';
import { on } from '../../core/events.js';
import StoreChainRepository from '../stores/store-chain.repository.js';
import { formatDateShort } from '../../core/dates.js';
import { escapeHtml } from '../../core/validators.js';
import { priceFreshness } from '../../services/priceService.js';
import { getUnitLabel } from '../../services/unitService.js';

export function branchLabel(branch) {
  if (!branch) return 'Sucursal eliminada';
  const chain = StoreChainRepository.getById(branch.chainId)?.name;
  // Algunas sucursales migradas ya incluyen la cadena en su nombre.
  return chain && !branch.name.toLowerCase().startsWith(chain.toLowerCase())
    ? `${chain} · ${branch.name}` : branch.name;
}

export function quantityLabel(item) {
  return `${item.quantity} ${getUnitLabel(item.unit)}`;
}

export function priceAge(date) {
  const { tone, label } = priceFreshness(date);
  return `<span class="cmp-age" data-tone="${tone}">${escapeHtml(label)} · ${escapeHtml(formatDateShort(date))}</span>`;
}

export function historyPath(productId, variantId, add = false) {
  const target = variantId ? `variant=${encodeURIComponent(variantId)}` : `product=${encodeURIComponent(productId)}`;
  return `#/mandado/historial?${target}${add ? '&add=1' : ''}`;
}

// Selector compartido con Historial. Las coincidencias por nombre incluyen todas las
// presentaciones. Buscar una marca también permite saltar directamente a su presentación.
export function renderProductPicker({ productId, variantId, onSelect }) {
  const product = ProductRepository.getById(productId);
  const variants = ProductVariantRepository.forProduct(productId)
    .filter(v => v.status === 'active' || v.id === variantId);
  const picker = document.createElement('div');
  picker.className = 'cmp-picker';
  picker.innerHTML = `
    <div>
      <span class="form-label">Producto</span>
      <button type="button" class="cmp-picker__product" aria-haspopup="dialog"
        aria-label="Buscar producto. Selección actual, ${escapeHtml(product.name)}">
        <strong>${escapeHtml(product.name)}</strong>${iconMarkup('chevron-down', { size: 18 })}
      </button>
    </div>
    ${variants.length ? `<label>Presentación
      <select class="cmp-picker__variant">
        <option value="">Todas las presentaciones</option>
        ${variants.map(v => `<option value="${escapeHtml(v.id)}">${escapeHtml(formatVariantLabel(v))}${v.status === 'inactive' ? ' (inactiva)' : ''}</option>`).join('')}
      </select>
    </label>` : ''}`;
  picker.querySelector('button').addEventListener('click', () => openProductPicker(productId, onSelect));
  const select = picker.querySelector('select');
  if (select) {
    select.value = variantId || '';
    select.addEventListener('change', () => onSelect({ productId, variantId: select.value || null }, '.cmp-picker__variant'));
  }
  return picker;
}

function openProductPicker(productId, onSelect) {
  const products = ProductRepository.list({ includeInactive: false }).sort((a, b) => a.name.localeCompare(b.name, 'es'));
  const byProduct = new Map();
  for (const variant of ProductVariantRepository.list({ includeInactive: false })) {
    if (!byProduct.has(variant.productId)) byProduct.set(variant.productId, []);
    byProduct.get(variant.productId).push(variant);
  }
  const content = document.createElement('div');
  content.className = 'cmp-search';
  content.innerHTML = `
    <input type="search" placeholder="Buscar producto o marca…" aria-label="Buscar producto o marca" autocomplete="off">
    <p class="cmp-note" role="status"></p>
    <div class="cmp-search__results"></div>`;
  const search = content.querySelector('input');
  const results = content.querySelector('.cmp-search__results');
  const status = content.querySelector('p');
  const modal = openModal({ title: 'Elegir producto', content, onClose: () => unsubscribe() });
  const unsubscribe = on('route:change', modal.close);

  function showMatches() {
    const term = normalizeSearch(search.value);
    const options = [];
    for (const product of products) {
      const variants = byProduct.get(product.id) || [];
      if (normalizeSearch(product.name).includes(term)) {
        const detail = variants.length === 1 ? formatVariantLabel(variants[0]) : variants.length ? `${variants.length} presentaciones` : '';
        options.push({ product, detail });
      } else {
        for (const variant of variants) {
          const detail = formatVariantLabel(variant);
          if (normalizeSearch(`${product.name} ${variant.brand} ${detail}`).includes(term)) {
            options.push({ product, detail, variantId: variant.id });
          }
        }
      }
    }
    status.textContent = options.length
      ? `${options.length} ${options.length === 1 ? 'coincidencia' : 'coincidencias'}`
      : 'Sin coincidencias. Prueba con otro nombre o marca.';
    results.replaceChildren();
    results.scrollTop = 0;
    for (const { product, detail, variantId = null } of options) {
      const button = document.createElement('button');
      button.type = 'button';
      button.innerHTML = `<span><strong>${escapeHtml(product.name)}</strong>
        ${detail ? `<span class="cmp-note">${escapeHtml(detail)}</span>` : ''}</span>
        ${iconMarkup(product.id === productId && !variantId ? 'check' : 'chevron-right', { size: 18 })}`;
      button.addEventListener('click', () => {
        modal.close();
        onSelect({ productId: product.id, variantId }, '.cmp-picker__product');
      });
      results.appendChild(button);
    }
  }
  search.addEventListener('input', showMatches);
  search.addEventListener('keydown', event => {
    if (event.key === 'Enter' && !event.isComposing && results.children.length === 1) results.firstElementChild.click();
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      results.firstElementChild?.focus();
    }
  });
  showMatches();
  search.focus();
}
