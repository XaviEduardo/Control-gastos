// Modal "Importar varios": alta masiva de productos (una línea por producto) con vista previa
// en vivo. Todo el parseo/alta vive en groceryListBuilderService.js; aquí solo hay UI.

import { openModal } from '../../components/modal.js';
import { showToast } from '../../components/toast.js';
import { createCategoryRepository } from '../shared/category-repository.js';
import { parseBulkProducts, importProducts } from '../../services/groceryListBuilderService.js';
import { escapeHtml } from '../../core/validators.js';

const categoryRepo = createCategoryRepository('groceryCategories');
const EXAMPLE = 'Leche, pza, 28.5\nManzana, kg, 45\nJabón; pza\nPollo, kg, 95, Carnes';

export function openProductImport({ onDone } = {}) {
  const categories = categoryRepo.list({ includeInactive: false });
  if (!categories.length) {
    showToast('Primero agrega una categoría de mandado.', { type: 'error' });
    return;
  }

  const formId = `product-import-${Date.now()}`;
  const form = document.createElement('form');
  form.id = formId;
  form.className = 'form-grid';
  form.innerHTML = `
    <div>
      <label for="${formId}-text">Productos (uno por línea)</label>
      <textarea id="${formId}-text" rows="8" placeholder="${escapeHtml(EXAMPLE)}" autocomplete="off"></textarea>
      <p class="text-muted text-xs mt-md">Formato: nombre, unidad, precio, categoría. Solo el nombre es obligatorio. Ejemplo: <code>Leche, pza, 28.5</code></p>
    </div>
    <div>
      <label for="${formId}-category">Categoría para todos</label>
      <select id="${formId}-category">${categories.map((c) => `<option value="${c.id}">${escapeHtml(c.name)}</option>`).join('')}</select>
    </div>
    <div class="import-preview" aria-live="polite"></div>
  `;

  const textarea = form.querySelector('textarea');
  const select = form.querySelector('select');
  const preview = form.querySelector('.import-preview');

  const footer = document.createElement('div');
  const cancelBtn = document.createElement('button');
  cancelBtn.type = 'button';
  cancelBtn.className = 'btn btn--ghost';
  cancelBtn.textContent = 'Cancelar';
  const importBtn = document.createElement('button');
  importBtn.type = 'submit';
  importBtn.className = 'btn btn--primary';
  importBtn.setAttribute('form', formId);
  footer.append(cancelBtn, importBtn);

  let parsed = { toCreate: [], duplicates: [], errors: [] };

  function update() {
    parsed = parseBulkProducts(textarea.value, { defaultCategoryId: select.value, defaultUnit: 'pza' });
    const { toCreate, duplicates, errors } = parsed;
    const hasText = textarea.value.trim().length > 0;
    preview.innerHTML = hasText
      ? `<div class="text-sm"><strong>${toCreate.length} nuevos</strong> · ${duplicates.length} duplicados (omitidos) · ${errors.length} con error</div>
         ${errors.length ? `<ul class="import-preview__errors">${errors.map((e) => `<li>Línea ${e.line}: ${escapeHtml(e.reason)}</li>`).join('')}</ul>` : ''}`
      : '';
    importBtn.textContent = `Importar ${toCreate.length}`;
    importBtn.disabled = toCreate.length === 0;
  }

  textarea.addEventListener('input', update);
  select.addEventListener('change', update);
  update();

  const modal = openModal({ title: 'Importar varios productos', content: form, footer });
  cancelBtn.addEventListener('click', () => modal.close());

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (!parsed.toCreate.length) return;
    try {
      const created = importProducts(parsed.toCreate);
      modal.close();
      showToast(`${created.length} productos importados`);
      if (onDone) onDone(created);
    } catch (error) {
      showToast(error.message, { type: 'error' });
    }
  });
}
