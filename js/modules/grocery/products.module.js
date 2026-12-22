// Catálogo de productos (V2-1 + T6): Product es el concepto general ("Leche"); ProductVariant es
// el SKU real que se compra (marca+presentación+unidad). Aquí se da de alta TODO en un paso
// (Product + primera variante, vía groceryListBuilderService) y la lista muestra una fila por
// producto con su variante principal. Ningún cálculo financiero vive aquí.

import { addScanner } from './barcode-scanner.js';
import ProductRepository from './product.repository.js';
import ProductVariantRepository from './product-variant.repository.js';
import StoreChainRepository from '../stores/store-chain.repository.js';
import StoreBranchRepository from '../stores/store-branch.repository.js';
import { createCategoryRepository } from '../shared/category-repository.js';
import { createActionMenu, ensureActionMenuOutsideClick } from '../../components/action-menu.js';
import { renderEmptyState } from '../../components/empty-state.js';
import { openModal } from '../../components/modal.js';
import { showToast } from '../../components/toast.js';
import { navigateTo } from '../../core/router.js';
import { formatMoney } from '../../core/currency.js';
import { escapeHtml } from '../../core/validators.js';
import {
  createProductWithVariant, suggestedPrice, setProductStatus, setVariantStatus, normalizeSearch,
  barcodeDigits, isBarcode, barcodeKey,
} from '../../services/groceryListBuilderService.js';
import { unitLabel, unitOptionsHtml } from './units.js';
import { formatVariantLabel, formatVariantSuffix } from './variant-format.js';
import { openProductImport } from './product-import.js';

const categoryRepo = createCategoryRepository('groceryCategories');

function branchOptionsHtml(selectedId) {
  const chains = StoreChainRepository.list({ includeInactive: false });
  return `<option value="">Sin preferencia</option>${chains.map((chain) => `
    <optgroup label="${escapeHtml(chain.name)}">
      ${StoreBranchRepository.forChain(chain.id, { includeInactive: false })
    .map((b) => `<option value="${b.id}"${b.id === selectedId ? ' selected' : ''}>${escapeHtml(b.name)}</option>`).join('')}
    </optgroup>`).join('')}`;
}

function buildFooter(formId, saveLabel, extra) {
  const footer = document.createElement('div');
  const cancelBtn = document.createElement('button');
  cancelBtn.type = 'button';
  cancelBtn.className = 'btn btn--ghost';
  cancelBtn.textContent = 'Cancelar';
  const saveBtn = document.createElement('button');
  saveBtn.type = 'submit';
  saveBtn.className = 'btn btn--primary';
  saveBtn.setAttribute('form', formId);
  saveBtn.textContent = saveLabel;
  footer.append(cancelBtn, ...(extra ? [extra] : []), saveBtn);
  return { footer, cancelBtn };
}

function showError(form, messages) {
  const el = form.querySelector('.form-error');
  el.textContent = messages.join(' ');
  el.classList.toggle('hidden', !messages.length);
}

function attachBarcode(form, initial, variantId) {
  const field = document.createElement('div');
  field.className = 'catalog-barcode';
  field.innerHTML = `<label for="${form.id}-code">Código de barras (opcional)</label>
    <div class="catalog-code-row">
      <input id="${form.id}-code" type="text" name="barcode" inputmode="numeric" autocomplete="off"
        placeholder="8, 12, 13 o 14 dígitos" aria-describedby="${form.id}-feedback">
    </div><span id="${form.id}-feedback" class="catalog-code-feedback" role="status"></span>`;
  const input = field.querySelector('input');
  input.value = initial || '';
  const feedback = field.querySelector('span');
  addScanner(field.querySelector('.catalog-code-row'), input);
  form.querySelector('.form-error').before(field);
  function validate(submit) {
    const code = barcodeDigits(input.value);
    const duplicate = isBarcode(code) && ProductVariantRepository.list().find(v =>
      v.id !== variantId && v.barcode && barcodeKey(v.barcode) === barcodeKey(code));
    const message = duplicate
      ? `Código registrado en ${ProductRepository.getById(duplicate.productId)?.name || 'otra presentación'}.`
      : submit && input.value.trim() && !isBarcode(code) ? 'Escribe 8, 12, 13 o 14 dígitos.' : '';
    feedback.textContent = message;
    input.setAttribute('aria-invalid', String(Boolean(message)));
    if (submit && message) input.focus();
    return !message;
  }
  input.addEventListener('input', () => validate(false));
  if (initial) validate(false);
  return () => validate(true);
}

export function renderGroceryProductsModule(container) {
  ensureActionMenuOutsideClick();
  const query = location.hash.split('?')[1];
  const view = { search: query ? new URLSearchParams(query).get('q') || '' : '', categoryFilter: 'all' };
  const root = document.createElement('div');
  root.className = 'module-view';
  container.appendChild(root);

  const activeCategories = () => categoryRepo.list({ includeInactive: false });
  const categoryName = (id) => categoryRepo.list().find((c) => c.id === id)?.name || 'Sin categoría';

  function filteredProducts() {
    const term = isBarcode(barcodeDigits(view.search)) ? barcodeDigits(view.search) : normalizeSearch(view.search);
    return ProductRepository.list()
      .filter((p) => (view.categoryFilter === 'all' ? true : p.categoryId === view.categoryFilter))
      .filter(p => !term || normalizeSearch(p.name).includes(term) ||
        ProductVariantRepository.forProduct(p.id).some(v =>
          normalizeSearch(`${p.name} ${formatVariantLabel(v).replaceAll(' · ', ' ')}`).includes(term) ||
          normalizeSearch(v.brand).includes(term) ||
          (v.barcode && (String(v.barcode).includes(term) || (isBarcode(term) && barcodeKey(v.barcode) === barcodeKey(term))))))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  function render() {
    root.innerHTML = '';
    root.append(renderHeader(), renderFilters(), renderListSection());
  }

  function renderHeader() {
    const wrap = document.createElement('div');
    wrap.className = 'dashboard-header mb-md catalog-header';
    wrap.innerHTML = `
      <div>
        <p class="text-muted">Guarda productos aquí y elige cuáles llevar desde Mi lista.</p>
        <a class="btn btn--ghost" href="#/mandado/armar">Elegir para mi lista →</a>
      </div>
      <div class="flex gap-sm catalog-header__actions">
        <button type="button" class="btn btn--secondary" data-act="import">Importar productos</button>
        <button type="button" class="btn btn--primary" data-act="new">+ Registrar producto</button>
      </div>
    `;
    wrap.querySelector('[data-act="import"]').addEventListener('click', () => openProductImport({ onDone: render }));
    wrap.querySelector('[data-act="new"]').addEventListener('click', () => openProductForm());
    return wrap;
  }

  function renderFilters() {
    const wrap = document.createElement('div');
    wrap.className = 'mb-md';
    const search = document.createElement('input');
    search.type = 'search';
    search.placeholder = 'Producto, marca, presentación o código';
    search.setAttribute('aria-label', search.placeholder);
    search.value = view.search;
    search.className = 'catalog-search';
    search.addEventListener('input', () => { view.search = search.value; refreshList(); });

    const chips = document.createElement('div');
    chips.className = 'chip-row';
    chips.setAttribute('role', 'group');
    chips.setAttribute('aria-label', 'Filtrar por categoría');
    const options = [{ id: 'all', name: 'Todas' }, ...activeCategories()];
    options.forEach((c) => {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = `chip${view.categoryFilter === c.id ? ' chip--active' : ''}`;
      chip.setAttribute('aria-pressed', String(view.categoryFilter === c.id));
      chip.textContent = c.name;
      chip.addEventListener('click', () => {
        view.categoryFilter = c.id;
        chips.querySelectorAll('.chip').forEach((el) => {
          const on = el === chip;
          el.classList.toggle('chip--active', on);
          el.setAttribute('aria-pressed', String(on));
        });
        refreshList();
      });
      chips.appendChild(chip);
    });
    const searchRow = document.createElement('div');
    searchRow.className = 'catalog-code-row catalog-code-row--search';
    searchRow.appendChild(search);
    addScanner(searchRow, search);
    wrap.append(searchRow, chips);
    return wrap;
  }

  function renderListSection() {
    const section = document.createElement('div');
    section.id = 'productListSection';
    section.appendChild(buildList());
    return section;
  }

  function refreshList() {
    const section = root.querySelector('#productListSection');
    if (!section) return;
    section.innerHTML = '';
    section.appendChild(buildList());
  }

  function buildList() {
    const products = filteredProducts();
    const hasAny = ProductRepository.list().length > 0;

    if (!products.length) {
      const empty = renderEmptyState({
        iconMarkup: 'box',
        title: hasAny ? 'Sin resultados' : 'Tu catálogo está vacío',
        message: hasAny ? 'Prueba otro nombre o categoría.' : 'Agrega un producto o importa varios de una vez.',
        actionLabel: isBarcode(barcodeDigits(view.search)) ? 'Registrar con este código' : view.search.trim() ? 'Crear producto con este nombre' : undefined,
        onAction: () => openProductForm(),
      });
      return empty;
    }

    const list = document.createElement('div');
    list.className = 'catalog-list';
    products.forEach((product) => renderProductRows(list, product));
    return list;
  }

  function priceMarkup(variant) {
    if (!variant) return '<span class="catalog-row__price text-muted">—</span>';
    if (variant.defaultPrice) return `<span class="catalog-row__price">${escapeHtml(formatMoney(variant.defaultPrice))}</span>`;
    const suggested = suggestedPrice(variant.id);
    return suggested
      ? `<span class="catalog-row__price catalog-row__price--suggested" title="Precio sugerido (último registrado)">${escapeHtml(formatMoney(suggested))}</span>`
      : '<span class="catalog-row__price text-muted">—</span>';
  }

  function renderProductRows(list, product) {
    const variants = ProductVariantRepository.forProduct(product.id);
    const primary = variants.find((v) => v.status === 'active') || variants[0];
    const inactive = product.status === 'inactive';

    const row = document.createElement('div');
    row.className = `catalog-row${inactive ? ' catalog-row--inactive' : ''}`;
    const detail = primary
      ? [formatVariantSuffix(primary), unitLabel(primary.purchaseUnit)].filter(Boolean).join(' · ')
      : 'Sin presentación';
    const extra = variants.length > 1 ? ` · +${variants.length - 1} presentación(es)` : '';
    const body = document.createElement('div');
    body.className = 'catalog-row__body';
    body.innerHTML = `
      <div class="catalog-row__title">${escapeHtml(product.name)}${inactive ? ' <span class="badge badge--neutral">Inactivo</span>' : ''}</div>
      <div class="catalog-row__meta">${escapeHtml(categoryName(product.categoryId))} · ${escapeHtml(detail)}${escapeHtml(extra)}${primary?.barcode ? ' · ' + escapeHtml(primary.barcode) : ''}</div>
    `;
    const price = document.createElement('div');
    price.innerHTML = priceMarkup(primary);

    const menu = createActionMenu(`Más acciones para ${product.name}`, [
      { label: 'Editar', onClick: () => openProductForm(product) },
      { label: 'Agregar presentación', onClick: () => openVariantForm(product) },
      { label: 'Ver historial de precios', onClick: () => navigateTo('/mandado/historial?product=' + encodeURIComponent(product.id)) },
      {
        label: inactive ? 'Activar' : 'Desactivar',
        onClick: () => {
          const removed = setProductStatus(product.id, inactive ? 'active' : 'inactive');
          showToast(inactive ? 'Producto activado' : `Producto desactivado${removed ? ` y quitado de tu lista (${removed})` : ''}`);
          render();
        },
      },
    ]);
    row.append(body, price.firstElementChild, menu);
    list.appendChild(row);

    variants.filter((v) => v !== primary).forEach((variant) => list.appendChild(renderExtraVariantRow(product, variant)));
  }

  function renderExtraVariantRow(product, variant) {
    const row = document.createElement('div');
    row.className = `catalog-row catalog-row--variant${variant.status === 'inactive' ? ' catalog-row--inactive' : ''}`;
    const body = document.createElement('div');
    body.className = 'catalog-row__body';
    body.innerHTML = `
      <div class="catalog-row__title">${escapeHtml(formatVariantLabel(variant))}${variant.status === 'inactive' ? ' <span class="badge badge--neutral">Inactivo</span>' : ''}</div>
      <div class="catalog-row__meta">Presentación de ${escapeHtml(product.name)}${variant.barcode ? ' · ' + escapeHtml(variant.barcode) : ''}</div>
    `;
    const price = document.createElement('div');
    price.innerHTML = priceMarkup(variant);
    const menu = createActionMenu(`Más acciones para ${formatVariantLabel(variant)}`, [
      { label: 'Editar', onClick: () => openVariantForm(product, variant) },
      { label: 'Ver historial de precios', onClick: () => navigateTo('/mandado/historial?variant=' + encodeURIComponent(variant.id)) },
      {
        label: variant.status === 'active' ? 'Desactivar' : 'Activar',
        onClick: () => {
          const wasActive = variant.status === 'active';
          const removed = setVariantStatus(variant.id, wasActive ? 'inactive' : 'active');
          showToast(wasActive ? `Presentación desactivada${removed ? ` y quitada de tu lista (${removed})` : ''}` : 'Presentación activada');
          render();
        },
      },
    ]);
    row.append(body, price.firstElementChild, menu);
    return row;
  }

  function duplicateProduct(name, ignoreId) {
    const key = normalizeSearch(name);
    return key && ProductRepository.list().find(p => p.id !== ignoreId && normalizeSearch(p.name) === key);
  }

  function duplicateVariant(productId, fields, existing) {
    const same = v => normalizeSearch(v.brand) === normalizeSearch(fields.brand) &&
      Number(v.presentationAmount || 0) === Number(fields.presentationAmount || 0) &&
      (v.presentationUnit || null) === fields.presentationUnit && v.purchaseUnit === fields.purchaseUnit;
    if (existing && same(existing)) return false;
    return ProductVariantRepository.forProduct(productId).some(v =>
      v.id !== existing?.id && normalizeSearch(v.name) === normalizeSearch(existing?.name) && same(v));
  }

  // Alta en un solo paso (Product + primera variante) o edición del producto + su variante principal.
  function openProductForm(existing) {
    const categories = activeCategories();
    if (!categories.length) {
      showToast('Primero agrega una categoría de mandado.', { type: 'error' });
      navigateTo('/mandado/categorias');
      return;
    }
    const primary = existing
      ? (ProductVariantRepository.forProduct(existing.id).find((v) => v.status === 'active') || ProductVariantRepository.forProduct(existing.id)[0])
      : null;
    const catOptions = [...categories, ...(existing && !categories.some((c) => c.id === existing.categoryId)
      ? categoryRepo.list().filter((c) => c.id === existing.categoryId) : [])];

    const searchedCode = isBarcode(barcodeDigits(view.search)) ? barcodeDigits(view.search) : '';
    const formId = `grocery-product-form-${Date.now()}`;
    const form = document.createElement('form');
    form.id = formId;
    form.className = 'form-grid';
    form.noValidate = true;
    form.innerHTML = `
      <div>
        <label for="${formId}-name">Nombre *</label>
        <input type="text" id="${formId}-name" name="name" autocomplete="off" aria-describedby="${formId}-match" value="${escapeHtml(existing?.name ?? (searchedCode ? '' : view.search.trim()))}">
        <div id="${formId}-match" data-match role="status" aria-live="polite"></div>
      </div>
      <div class="form-row">
        <div>
          <label for="${formId}-category">Categoría *</label>
          <select id="${formId}-category" name="categoryId">${catOptions.map((c) => `<option value="${escapeHtml(c.id)}"${c.id === (existing?.categoryId ?? view.categoryFilter) ? ' selected' : ''}>${escapeHtml(c.name)}</option>`).join('')}</select>
        </div>
        <div>
          <label for="${formId}-unit">Unidad de compra</label>
          <select id="${formId}-unit" name="unit">${unitOptionsHtml(primary?.purchaseUnit || existing?.preferredUnit || 'pza')}</select>
        </div>
      </div>
      <div>
        <label for="${formId}-price">Precio habitual (opcional)</label>
        <input type="number" inputmode="decimal" id="${formId}-price" name="defaultPrice" min="0" step="0.01" placeholder="Ej. 28.50" value="${primary?.defaultPrice ?? ''}">
      </div>
      <details class="form-more"${existing && (primary?.brand || primary?.presentationAmount || existing.notes) ? ' open' : ''}>
        <summary>Más detalles</summary>
        <div class="form-grid">
          <div>
            <label for="${formId}-brand">Marca</label>
            <input type="text" id="${formId}-brand" name="brand" value="${escapeHtml(primary?.brand || '')}" placeholder="Ej. Lala">
          </div>
          <div class="form-row">
            <div>
              <label for="${formId}-amount">Presentación</label>
              <input type="number" inputmode="decimal" id="${formId}-amount" name="presentationAmount" min="0" step="0.01" value="${primary?.presentationAmount ?? ''}" placeholder="Ej. 1.5">
            </div>
            <div>
              <label for="${formId}-pu">Unidad de presentación</label>
              <select id="${formId}-pu" name="presentationUnit"><option value="">Sin especificar</option>${unitOptionsHtml(primary?.presentationUnit)}</select>
            </div>
          </div>
          <div>
            <label for="${formId}-branch">Sucursal preferida</label>
            <select id="${formId}-branch" name="preferredBranchId">${branchOptionsHtml(primary?.preferredBranchId)}</select>
          </div>
          <div>
            <label for="${formId}-notes">Notas</label>
            <textarea id="${formId}-notes" name="notes" rows="2">${escapeHtml(existing?.notes || '')}</textarea>
          </div>
        </div>
      </details>
      <p class="form-error hidden" role="alert"></p>
    `;

    const validCode = attachBarcode(form, existing ? primary?.barcode : searchedCode, primary?.id);
    let addAnotherBtn = null;
    if (!existing) {
      addAnotherBtn = document.createElement('button');
      addAnotherBtn.type = 'button';
      addAnotherBtn.className = 'btn btn--secondary';
      addAnotherBtn.textContent = 'Guardar y agregar otro';
    }
    const { footer, cancelBtn } = buildFooter(formId, existing ? 'Guardar cambios' : 'Guardar en catálogo', addAnotherBtn);
    const modal = openModal({ title: existing ? 'Editar producto' : 'Nuevo producto', content: form, footer });
    cancelBtn.addEventListener('click', () => modal.close());
    const nameInput = form.querySelector('input[name="name"]');
    const match = form.querySelector('[data-match]');
    function checkName() {
      const duplicate = duplicateProduct(nameInput.value, existing?.id);
      nameInput.setAttribute('aria-invalid', String(Boolean(duplicate)));
      match.replaceChildren();
      if (!duplicate) return false;
      const inactive = duplicate.status === 'inactive';
      const note = document.createElement('p');
      note.className = 'text-muted';
      note.textContent = `«${duplicate.name}» ya existe en ${categoryName(duplicate.categoryId)}.${inactive ? ' Está inactivo.' : ''}`;
      match.appendChild(note);
      if (!existing) {
        const action = document.createElement('button');
        action.type = 'button';
        action.className = 'btn btn--secondary btn--block';
        action.textContent = inactive ? 'Reactivar producto' : 'Agregar otra presentación';
        action.addEventListener('click', () => {
          modal.close();
          if (inactive) {
            setProductStatus(duplicate.id, 'active');
            view.search = duplicate.name;
            view.categoryFilter = 'all';
            render();
            showToast('Producto reactivado en el catálogo');
          } else {
            openVariantForm(duplicate, null, new FormData(form));
          }
        });
        match.appendChild(action);
      }
      return true;
    }
    nameInput.addEventListener('input', checkName);
    checkName();
    nameInput.focus();

    function save(addAnother) {
      if (!validCode()) return;
      const data = new FormData(form);
      const name = String(data.get('name') || '').trim();
      const categoryId = data.get('categoryId');
      const errors = [];
      if (!name) errors.push('El nombre es obligatorio.');
      if (!categoryId) errors.push('Selecciona una categoría.');
      if (checkName()) { nameInput.focus(); return; }
      const priceRaw = data.get('defaultPrice');
      if (priceRaw !== '' && !(Number(priceRaw) >= 0)) errors.push('El precio no es válido.');
      if (errors.length) { showError(form, errors); return; }
      showError(form, []);

      const variantFields = {
        barcode: barcodeDigits(data.get('barcode')),
        brand: data.get('brand'),
        presentationAmount: data.get('presentationAmount'),
        presentationUnit: data.get('presentationUnit') || null,
        preferredBranchId: data.get('preferredBranchId') || null,
        defaultPrice: priceRaw,
      };
      const notes = data.get('notes');
      if (existing && duplicateVariant(existing.id, { ...variantFields, purchaseUnit: data.get('unit') }, primary)) {
        showError(form, ['Ya existe esa presentación. Revisa la marca, cantidad y unidad.']);
        return;
      }
      try {
        if (existing) {
          ProductRepository.update(existing.id, { name, categoryId, notes: String(notes || '').trim(), preferredUnit: data.get('unit') });
          if (primary) ProductVariantRepository.update(primary.id, { ...variantFields, purchaseUnit: data.get('unit') });
          else ProductVariantRepository.create({ ...variantFields, productId: existing.id, purchaseUnit: data.get('unit') });
        } else {
          // Registrar un producto NO lo agrega a ninguna lista: la lista se arma en "Agregar productos".
          createProductWithVariant({ name, categoryId, unit: data.get('unit'), notes, ...variantFields });
        }
      } catch (error) {
        showError(form, [error.message]);
        return;
      }

      if (addAnother) {
        showToast(`"${name}" agregado al catálogo`);
        form.querySelector('input[name="name"]').value = '';
        form.querySelector('input[name="barcode"]').value = '';
        form.querySelector('input[name="defaultPrice"]').value = '';
        form.querySelector('input[name="brand"]').value = '';
        form.querySelector('input[name="presentationAmount"]').value = '';
        form.querySelector('select[name="presentationUnit"]').value = '';
        form.querySelector('textarea[name="notes"]').value = '';
        form.querySelector('input[name="name"]').focus();
        refreshList();
        return;
      }
      modal.close();
      showToast(existing ? 'Producto actualizado' : 'Producto agregado al catálogo');
      if (!existing) {
        view.search = '';
        view.categoryFilter = 'all';
      }
      render();
    }

    form.addEventListener('submit', (event) => { event.preventDefault(); save(false); });
    addAnotherBtn?.addEventListener('click', () => save(true));
  }

  // "Agregar presentación" (variante extra) o edición de una variante adicional.
  function openVariantForm(product, existing, draft) {
    const formId = `product-variant-form-${Date.now()}`;
    const form = document.createElement('form');
    form.id = formId;
    form.className = 'form-grid';
    form.noValidate = true;
    form.innerHTML = `
      <div class="flex items-center gap-sm">
        <span class="text-muted">Producto</span>
        <span class="card-title">${escapeHtml(product.name)}</span>
      </div>
      <div>
        <label for="${formId}-brand">Marca (opcional)</label>
        <input type="text" id="${formId}-brand" name="brand" value="${escapeHtml(existing?.brand || '')}" placeholder="Ej. Lala">
      </div>
      <div class="form-row">
        <div>
          <label for="${formId}-amount">Presentación (opcional)</label>
          <input type="number" inputmode="decimal" id="${formId}-amount" name="presentationAmount" min="0" step="0.01" value="${existing?.presentationAmount ?? ''}" placeholder="Ej. 1.5">
        </div>
        <div>
          <label for="${formId}-pu">Unidad de presentación</label>
          <select id="${formId}-pu" name="presentationUnit"><option value="">Sin especificar</option>${unitOptionsHtml(existing?.presentationUnit)}</select>
        </div>
      </div>
      <div class="form-row">
        <div>
          <label for="${formId}-unit">Unidad de compra</label>
          <select id="${formId}-unit" name="purchaseUnit">${unitOptionsHtml(existing?.purchaseUnit || product.preferredUnit || 'pza')}</select>
        </div>
        <div>
          <label for="${formId}-price">Precio habitual (opcional)</label>
          <input type="number" inputmode="decimal" id="${formId}-price" name="defaultPrice" min="0" step="0.01" value="${existing?.defaultPrice ?? ''}">
        </div>
      </div>
      <div>
        <label for="${formId}-branch">Sucursal preferida</label>
        <select id="${formId}-branch" name="preferredBranchId">${branchOptionsHtml(existing?.preferredBranchId)}</select>
      </div>
      <p class="form-error hidden" role="alert"></p>
    `;
    const validCode = attachBarcode(form, existing?.barcode || draft?.get('barcode'), existing?.id);
    if (draft) {
      for (const key of ['brand', 'presentationAmount', 'presentationUnit', 'preferredBranchId', 'defaultPrice']) {
        form.querySelector(`[name="${key}"]`).value = draft.get(key) || '';
      }
      if (draft.get('unit')) form.querySelector('[name="purchaseUnit"]').value = draft.get('unit');
    }
    const { footer, cancelBtn } = buildFooter(formId, existing ? 'Guardar cambios' : 'Agregar presentación');
    const modal = openModal({ title: existing ? 'Editar presentación' : 'Agregar presentación', content: form, footer });
    cancelBtn.addEventListener('click', () => modal.close());

    form.addEventListener('submit', (event) => {
      event.preventDefault();
      if (!validCode()) return;
      const data = new FormData(form);
      const priceRaw = data.get('defaultPrice');
      if (priceRaw !== '' && !(Number(priceRaw) >= 0)) { showError(form, ['El precio no es válido.']); return; }
      const payload = {
        barcode: barcodeDigits(data.get('barcode')),
        brand: data.get('brand'),
        presentationAmount: data.get('presentationAmount'),
        presentationUnit: data.get('presentationUnit') || null,
        purchaseUnit: data.get('purchaseUnit') || 'pza',
        preferredBranchId: data.get('preferredBranchId') || null,
        defaultPrice: priceRaw,
      };
      if (duplicateVariant(product.id, payload, existing)) {
        showError(form, ['Ya existe esa presentación. Revisa la marca, cantidad y unidad.']);
        return;
      }
      if (existing) ProductVariantRepository.update(existing.id, payload);
      else ProductVariantRepository.create({ ...payload, productId: product.id });
      modal.close();
      showToast(existing ? 'Presentación actualizada' : 'Presentación agregada');
      render();
    });
  }

  render();
}
