// Cada captura nueva conserva la presentación elegida. Los registros antiguos
// sin presentación permanecen sin asignar hasta que el usuario elija una.
import { formatVariantLabel } from '../grocery/variant-format.js';
import { normalizePrice, formatNormalizedPrice } from '../../services/priceService.js';
import { branchLabel } from '../price-comparison/comparison-format.js';
import ProductRepository from '../grocery/product.repository.js';
import ProductVariantRepository from '../grocery/product-variant.repository.js';
import StoreRepository from '../stores/store.repository.js';
import PriceRepository from './price.repository.js';
import { openModal } from '../../components/modal.js';
import { showToast } from '../../components/toast.js';
import { toISODate } from '../../core/dates.js';
import { isRequired, isPositiveNumber, isValidDate, validate, escapeHtml } from '../../core/validators.js';
import { unitOptionsHtml } from '../grocery/units.js';

/** Abre el modal de registrar/editar precio. `defaultProductId` es el producto actualmente
 * seleccionado en la pantalla (usado solo para un registro nuevo; al editar se usa
 * `existing.productId`). `onSaved()` se invoca tras guardar con éxito. */
export function openPriceForm({ existing, defaultProductId, defaultVariantId, defaultBranchId, onSaved } = {}) {
  const stores = StoreRepository.list({ includeInactive: false });
  // Si se edita un registro cuya tienda fue desactivada después, debe seguir apareciendo
  // como opción (si no, el <select> cae al primer valor y reasigna el precio a otra
  // tienda al guardar, o el formulario ni siquiera se puede abrir si no quedan activas).
  const branchId = existing?.branchId || existing?.storeId || defaultBranchId;
  if (existing && branchId && !stores.some((s) => s.id === branchId)) {
    const currentStore = StoreRepository.getById(branchId);
    if (currentStore) stores.push(currentStore);
  }
  if (!stores.length) {
    showToast('Registra una sucursal para guardar precios.', { action: { label: 'Tiendas', onClick: () => { location.hash = '#/mandado/tiendas'; } } });
    return;
  }

  // Contexto de solo lectura — el producto no es editable aquí, ya está fijado por el
  // selector de la página (o por el registro existente); deja explícita la relación
  // Producto + Presentación + Tienda + Precio + Fecha que pide el rediseño.
  const contextProductId = existing?.productId || defaultProductId;
  const contextProductName = ProductRepository.getById(contextProductId)?.name || 'Producto eliminado';

  const variants = ProductVariantRepository.forProduct(contextProductId)
    .filter(v => v.status === 'active' || v.id === existing?.productVariantId);
  const initialId = existing ? existing.productVariantId : (defaultVariantId || (variants.length === 1 ? variants[0].id : ''));
  const selected = variants.find(v => v.id === initialId);
  const initialUnit = existing?.unit || selected?.purchaseUnit || ProductRepository.getById(contextProductId)?.preferredUnit || 'pza';
  const formId = `price-form-${Date.now()}`;
  const form = document.createElement('form');
  form.id = formId;
  form.className = 'form-grid price-entry';
  form.innerHTML = `
    <div class="flex items-center gap-sm">
      <span class="text-muted">Producto</span>
      <span class="card-title">${escapeHtml(contextProductName)}</span>
    </div>
    <div>
      <label for="${formId}-store">Sucursal</label>
      <select id="${formId}-store" name="storeId" required>${stores.map(s => `<option value="${escapeHtml(s.id)}">${escapeHtml(branchLabel(s))}</option>`).join('')}</select>
    </div>
    ${variants.length ? `<div>
      <label for="${formId}-variant">Presentación</label>
      <select name="variant" id="${formId}-variant" ${existing && !existing.productVariantId ? '' : 'required'}>
        <option value="">${existing && !existing.productVariantId ? 'Sin especificar' : 'Elige una presentación'}</option>
        ${variants.map(v => `<option value="${escapeHtml(v.id)}">${escapeHtml(formatVariantLabel(v))}</option>`).join('')}
      </select>
    </div>` : ''}
    <div class="form-row">
      <div>
        <label for="${formId}-quantity">Cantidad total</label>
        <input type="number" inputmode="decimal" id="${formId}-quantity" name="quantity" min="0.001" step="0.001" required value="${escapeHtml(existing?.quantity ?? 1)}">
      </div>
      <div>
        <label for="${formId}-unit">Unidad</label>
        <select id="${formId}-unit" name="unit">${unitOptionsHtml(initialUnit)}</select>
      </div>
    </div>
    <div class="form-row">
      <div>
        <label for="${formId}-price">Precio total</label>
        <input type="number" inputmode="decimal" id="${formId}-price" name="price" min="0.01" step="0.01" required value="${escapeHtml(existing?.price ?? '')}">
      </div>
      <div>
        <label for="${formId}-date">Fecha</label>
        <input type="date" id="${formId}-date" name="date" required value="${escapeHtml(existing?.date || toISODate(new Date()))}">
      </div>
    </div>
    <output class="price-preview" aria-live="polite"></output>
    <details${existing?.notes ? ' open' : ''}>
      <summary>Notas (opcional)</summary>
      <label for="${formId}-notes">Detalles del precio</label>
      <input type="text" id="${formId}-notes" name="notes" value="${escapeHtml(existing?.notes || '')}">
    </details>
    <p class="form-error hidden" role="alert"></p>
  `;

  const storeSelect = form.querySelector(`#${formId}-store`);
  if (branchId && (existing || stores.some(s => s.id === branchId))) storeSelect.value = branchId;
  const variantSelect = form.querySelector('[name="variant"]');
  if (variantSelect) variantSelect.value = selected?.id || '';
  const unitSelect = form.querySelector(`#${formId}-unit`);
  const preview = form.querySelector('output');
  function refreshPreview() {
    const price = form.querySelector('[name="price"]').value;
    const quantity = form.querySelector('[name="quantity"]').value;
    const norm = normalizePrice(price, quantity, unitSelect.value);
    preview.textContent = norm && price > 0 ? 'Equivale a ' + formatNormalizedPrice(norm) : 'Escribe cuánto cuesta toda la cantidad indicada.';
  }
  variantSelect?.addEventListener('change', () => {
    const variant = variants.find(v => v.id === variantSelect.value);
    if (variant) unitSelect.innerHTML = unitOptionsHtml(variant.purchaseUnit);
    refreshPreview();
  });
  form.addEventListener('input', refreshPreview);
  refreshPreview();

  const footer = document.createElement('div');
  footer.className = 'price-entry-actions';
  const cancelBtn = document.createElement('button');
  cancelBtn.type = 'button';
  cancelBtn.className = 'btn btn--ghost';
  cancelBtn.textContent = 'Cancelar';
  const saveBtn = document.createElement('button');
  saveBtn.type = 'submit';
  saveBtn.className = 'btn btn--primary';
  saveBtn.setAttribute('form', formId);
  saveBtn.textContent = existing ? 'Guardar cambios' : 'Registrar precio';
  footer.append(cancelBtn, saveBtn);

  const modal = openModal({ title: existing ? 'Editar precio' : 'Registrar precio', content: form, footer });
  cancelBtn.addEventListener('click', () => modal.close());

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const data = new FormData(form);
    const storeId = data.get('storeId');
    const productVariantId = variantSelect ? data.get('variant') || null : existing?.productVariantId || null;
    const quantity = data.get('quantity');
    const unit = data.get('unit');
    const price = data.get('price');
    const date = data.get('date');
    const notes = data.get('notes');

    const { valid, errors } = validate([
      { valid: !variants.length || Boolean(productVariantId) || Boolean(existing && !existing.productVariantId), message: 'Selecciona una presentación.' },
      { valid: isRequired(storeId), message: 'Selecciona una tienda.' },
      { valid: isPositiveNumber(quantity), message: 'La cantidad debe ser mayor a 0.' },
      { valid: isPositiveNumber(price), message: 'El precio debe ser mayor a 0.' },
      { valid: isValidDate(date), message: 'La fecha no es válida.' },
    ]);
    const errorEl = form.querySelector('.form-error');
    if (!valid) {
      errorEl.textContent = errors.join(' ');
      errorEl.classList.remove('hidden');
      return;
    }
    errorEl.classList.add('hidden');

    if (existing) {
      PriceRepository.update(existing.id, {
        productVariantId,
        storeId,
        quantity: Number(quantity),
        unit,
        price: Number(price),
        date,
        notes: (notes || '').trim(),
      });
    } else {
      PriceRepository.create({
        productId: contextProductId,
        productVariantId,
        storeId,
        quantity,
        unit,
        price,
        date,
        notes,
        source: 'manual',
      });
    }

    modal.close();
    showToast(existing ? 'Precio actualizado' : 'Precio registrado');
    onSaved?.({ productVariantId, storeId, date });
  });
}
