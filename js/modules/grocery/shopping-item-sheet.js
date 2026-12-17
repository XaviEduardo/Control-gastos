// Hoja inferior de edición de un item de "Mi lista" (T7). AUTO-SAVE: cada campo persiste al
// cambiar (vía groceryListBuilderService#updateListItem, que sincroniza la PriceObservation);
// no hay botón "Guardar", solo "Listo". Reemplaza el window.prompt de notas y el modal suelto
// de "Cambiar tienda" de la fila anterior.

import GroceryListItemRepository from './grocery-list-item.repository.js';
import StoreChainRepository from '../stores/store-chain.repository.js';
import StoreBranchRepository from '../stores/store-branch.repository.js';
import { updateListItem } from '../../services/groceryListBuilderService.js';
import { openModal } from '../../components/modal.js';
import { showToast } from '../../components/toast.js';
import { escapeHtml } from '../../core/validators.js';
import { UNIT_OPTIONS } from './units.js';
import { describeItem } from './grocery-item-row.js';

/**
 * @param {object} opts { itemId, list, onChange(itemId), onRemove(itemId) }
 */
export function openShoppingItemSheet({ itemId, list, onChange, onRemove }) {
  const item = GroceryListItemRepository.getById(itemId);
  if (!item) return;
  const { name, detail } = describeItem(item);
  const formId = `shop-item-${Date.now()}`;
  const activeBranch = list.activeBranchId ? StoreBranchRepository.getById(list.activeBranchId) : null;
  const chains = StoreChainRepository.list({ includeInactive: false });

  const form = document.createElement('form');
  form.id = formId;
  form.className = 'form-grid';
  form.noValidate = true;
  form.innerHTML = `
    ${detail ? `<p class="text-muted">${escapeHtml(detail)}</p>` : ''}
    <div class="form-row">
      <div>
        <label for="${formId}-qty">Cantidad</label>
        <input type="number" inputmode="decimal" id="${formId}-qty" name="quantity" min="0" step="any" value="${escapeHtml(String(item.quantity ?? ''))}">
      </div>
      <div>
        <label for="${formId}-unit">Unidad</label>
        <select id="${formId}-unit" name="unit">${UNIT_OPTIONS.map((u) => `<option value="${u.value}"${u.value === item.unit ? ' selected' : ''}>${u.label}</option>`).join('')}</select>
      </div>
    </div>
    <div class="form-row">
      <div>
        <label for="${formId}-real">Precio real por unidad</label>
        <input type="number" inputmode="decimal" id="${formId}-real" name="actualPrice" min="0" step="0.01" placeholder="Lo que pagaste" value="${escapeHtml(String(item.actualPrice ?? ''))}">
      </div>
      <div>
        <label for="${formId}-est">Precio estimado por unidad</label>
        <input type="number" inputmode="decimal" id="${formId}-est" name="estimatedPrice" min="0" step="0.01" value="${escapeHtml(String(item.estimatedPrice ?? ''))}">
      </div>
    </div>
    <div>
      <label for="${formId}-notes">Notas</label>
      <textarea id="${formId}-notes" name="notes" rows="2" placeholder="Ej. la más madura">${escapeHtml(item.notes || '')}</textarea>
    </div>
    <div>
      <label for="${formId}-branch">Sucursal</label>
      <select id="${formId}-branch" name="branchId">
        <option value="">Usar la de la lista${activeBranch ? ` (${escapeHtml(activeBranch.name)})` : ''}</option>
        ${chains.map((chain) => `
          <optgroup label="${escapeHtml(chain.name)}">
            ${StoreBranchRepository.forChain(chain.id, { includeInactive: false }).map((b) => `<option value="${b.id}"${b.id === item.selectedBranchId ? ' selected' : ''}>${escapeHtml(b.name)}</option>`).join('')}
          </optgroup>`).join('')}
      </select>
    </div>
    <p class="form-error hidden" role="alert"></p>
  `;

  const errorEl = form.querySelector('.form-error');
  function setError(message) {
    errorEl.textContent = message || '';
    errorEl.classList.toggle('hidden', !message);
  }

  function save(patch) {
    setError('');
    const { synced } = updateListItem(itemId, patch);
    if (synced && ('actualPrice' in patch || 'purchased' in patch)) showToast('Precio guardado en Historial');
    onChange(itemId);
  }

  function priceField(fieldName, label) {
    form.querySelector(`[name="${fieldName}"]`).addEventListener('change', (event) => {
      const raw = event.target.value;
      if (raw !== '' && !(Number(raw) >= 0)) { setError(`El ${label} no puede ser negativo.`); return; }
      save({ [fieldName]: raw === '' ? null : Number(raw) });
    });
  }

  form.querySelector('[name="quantity"]').addEventListener('change', (event) => {
    const value = Number(event.target.value);
    if (!(value > 0)) { setError('La cantidad debe ser mayor a 0.'); return; }
    save({ quantity: value });
  });
  form.querySelector('[name="unit"]').addEventListener('change', (event) => save({ unit: event.target.value }));
  priceField('actualPrice', 'precio real');
  priceField('estimatedPrice', 'precio estimado');
  form.querySelector('[name="notes"]').addEventListener('change', (event) => save({ notes: event.target.value.trim() }));
  form.querySelector('[name="branchId"]').addEventListener('change', (event) => {
    const branchId = event.target.value || null;
    save({ selectedStoreId: branchId, selectedBranchId: branchId });
  });
  form.addEventListener('submit', (event) => { event.preventDefault(); modal.close(); });
  // Cerrar con Escape no dispara "change" del campo enfocado: se marca lo editado y se guarda
  // al cerrar (auto-save sin perder lo último que se escribió).
  form.addEventListener('input', (event) => { event.target.dataset.dirty = '1'; });
  form.addEventListener('change', (event) => { delete event.target.dataset.dirty; });
  let removing = false;
  function flushDirty() {
    if (removing) return;
    form.querySelectorAll('[data-dirty]').forEach((el) => el.dispatchEvent(new Event('change')));
  }

  const footer = document.createElement('div');
  footer.className = 'shop-sheet__footer';
  const removeBtn = document.createElement('button');
  removeBtn.type = 'button';
  removeBtn.className = 'btn btn--ghost shop-sheet__remove';
  removeBtn.textContent = 'Quitar de la lista';
  const doneBtn = document.createElement('button');
  doneBtn.type = 'submit';
  doneBtn.setAttribute('form', formId);
  doneBtn.className = 'btn btn--primary';
  doneBtn.textContent = 'Listo';
  footer.append(removeBtn, doneBtn);

  const modal = openModal({ title: name, content: form, footer, onClose: flushDirty });
  removeBtn.addEventListener('click', () => {
    removing = true;
    modal.close();
    onRemove(itemId);
  });
}
