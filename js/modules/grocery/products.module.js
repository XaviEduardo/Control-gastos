// Catálogo de productos (V2-1 + T6): Product es el concepto general ("Leche"); ProductVariant es
// el SKU real que se compra (marca+presentación+unidad). Aquí se da de alta TODO en un paso
// (Product + primera variante, vía groceryListBuilderService) y la lista muestra una fila por
// producto con su variante principal. Ningún cálculo financiero vive aquí.

import State from '../../core/state.js';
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
import { createProductWithVariant, suggestedPrice, ensureOpenList, catalogEntry, setListItemQuantity, normalizeSearch } from '../../services/groceryListBuilderService.js';
import { UNIT_OPTIONS } from './units.js';
import { formatVariantLabel, formatVariantSuffix } from './variant-format.js';
import { openProductImport } from './product-import.js';

const categoryRepo = createCategoryRepository('groceryCategories');
const unitLabel = (value) => UNIT_OPTIONS.find((u) => u.value === value)?.label || value;
const unitOptionsHtml = (selected) => UNIT_OPTIONS
  .map((u) => `<option value="${u.value}"${u.value === selected ? ' selected' : ''}>${u.label}</option>`).join('');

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

export function renderGroceryProductsModule(container) {
  ensureActionMenuOutsideClick();
  const view = { search: '', categoryFilter: 'all' };
  const root = document.createElement('div');
  root.className = 'module-view';
  container.appendChild(root);

  const activeCategories = () => categoryRepo.list({ includeInactive: false });
  const categoryName = (id) => categoryRepo.list().find((c) => c.id === id)?.name || 'Sin categoría';

  function filteredProducts() {
    const term = normalizeSearch(view.search.trim());
    return ProductRepository.list()
      .filter((p) => (view.categoryFilter === 'all' ? true : p.categoryId === view.categoryFilter))
      .filter((p) => (!term ? true : normalizeSearch(p.name).includes(term)))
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
        <a class="btn btn--ghost" href="#/mandado/armar">Agregar productos →</a>
      </div>
      <div class="flex gap-sm catalog-header__actions">
        <button type="button" class="btn btn--secondary" data-act="import">Importar productos</button>
        <button type="button" class="btn btn--primary" data-act="new">+ Agregar producto</button>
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
    search.placeholder = 'Buscar producto...';
    search.setAttribute('aria-label', 'Buscar producto');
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
    wrap.append(search, chips);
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
        actionLabel: view.search.trim() ? 'Crear producto con este nombre' : undefined,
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

  function addToShoppingList(variant, keepEditing = false) {
    const preferId = State.getSettings().selectedGroceryListId;
    const list = ensureOpenList({ preferId });
    const entry = catalogEntry(variant.id, list.id);
    if (!entry) return;
    if (!entry.itemId) setListItemQuantity(list.id, variant.id, 1);
    if (preferId !== list.id) State.setSettings({ selectedGroceryListId: list.id });
    showToast(entry.itemId ? 'Ya está en tu lista' : 'Producto agregado a tu lista', {
      action: keepEditing ? undefined : { label: 'Ver lista', onClick: () => navigateTo('/mandado/lista') },
    });
  }

  function shoppingAction(product, variant) {
    if (product.status !== 'active' || variant?.status !== 'active') return [];
    return [{ label: 'Agregar a mi lista', onClick: () => addToShoppingList(variant) }];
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
      <div class="catalog-row__meta">${escapeHtml(categoryName(product.categoryId))} · ${escapeHtml(detail)}${escapeHtml(extra)}</div>
    `;
    const price = document.createElement('div');
    price.innerHTML = priceMarkup(primary);

    const menu = createActionMenu(`Más acciones para ${product.name}`, [
      ...shoppingAction(product, primary),
      { label: 'Editar', onClick: () => openProductForm(product) },
      { label: 'Agregar presentación', onClick: () => openVariantForm(product) },
      { label: 'Ver historial de precios', onClick: () => navigateTo('/mandado/historial') },
      {
        label: inactive ? 'Activar' : 'Desactivar',
        onClick: () => {
          ProductRepository.setStatus(product.id, inactive ? 'active' : 'inactive');
          showToast(inactive ? 'Producto activado' : 'Producto desactivado');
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
      <div class="catalog-row__meta">Presentación de ${escapeHtml(product.name)}</div>
    `;
    const price = document.createElement('div');
    price.innerHTML = priceMarkup(variant);
    const menu = createActionMenu(`Más acciones para ${formatVariantLabel(variant)}`, [
      ...shoppingAction(product, variant),
      { label: 'Editar', onClick: () => openVariantForm(product, variant) },
      {
        label: variant.status === 'active' ? 'Desactivar' : 'Activar',
        onClick: () => {
          ProductVariantRepository.setStatus(variant.id, variant.status === 'active' ? 'inactive' : 'active');
          showToast(variant.status === 'active' ? 'Presentación desactivada' : 'Presentación activada');
          render();
        },
      },
    ]);
    row.append(body, price.firstElementChild, menu);
    return row;
  }

  function dupMessage(name, ignoreId) {
    const dup = ProductRepository.findByName(name);
    return dup && dup.id !== ignoreId ? [`Ya existe un producto llamado "${dup.name}".`] : [];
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

    const formId = `grocery-product-form-${Date.now()}`;
    const form = document.createElement('form');
    form.id = formId;
    form.className = 'form-grid';
    form.noValidate = true;
    form.innerHTML = `
      <div>
        <label for="${formId}-name">Nombre *</label>
        <input type="text" id="${formId}-name" name="name" autocomplete="off" value="${escapeHtml(existing?.name ?? view.search.trim())}">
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
      ${existing ? '' : '<label class="choice"><input type="checkbox" name="addToList"> También agregar a mi lista</label>'}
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

    let addAnotherBtn = null;
    if (!existing) {
      addAnotherBtn = document.createElement('button');
      addAnotherBtn.type = 'button';
      addAnotherBtn.className = 'btn btn--secondary';
      addAnotherBtn.textContent = 'Guardar y agregar otro';
    }
    const { footer, cancelBtn } = buildFooter(formId, existing ? 'Guardar cambios' : 'Guardar', addAnotherBtn);
    const modal = openModal({ title: existing ? 'Editar producto' : 'Nuevo producto', content: form, footer });
    cancelBtn.addEventListener('click', () => modal.close());
    form.querySelector('input[name="name"]').focus();

    function save(addAnother) {
      const data = new FormData(form);
      const name = String(data.get('name') || '').trim();
      const categoryId = data.get('categoryId');
      const errors = [];
      if (!name) errors.push('El nombre es obligatorio.');
      if (!categoryId) errors.push('Selecciona una categoría.');
      if (name) errors.push(...dupMessage(name, existing?.id));
      const priceRaw = data.get('defaultPrice');
      if (priceRaw !== '' && !(Number(priceRaw) >= 0)) errors.push('El precio no es válido.');
      if (errors.length) { showError(form, errors); return; }
      showError(form, []);

      const variantFields = {
        brand: data.get('brand'),
        presentationAmount: data.get('presentationAmount'),
        presentationUnit: data.get('presentationUnit') || null,
        preferredBranchId: data.get('preferredBranchId') || null,
        defaultPrice: priceRaw,
      };
      const notes = data.get('notes');
      let addedToList = false;
      try {
        if (existing) {
          ProductRepository.update(existing.id, { name, categoryId, notes: String(notes || '').trim(), preferredUnit: data.get('unit') });
          if (primary) ProductVariantRepository.update(primary.id, { ...variantFields, purchaseUnit: data.get('unit') });
          else ProductVariantRepository.create({ ...variantFields, productId: existing.id, purchaseUnit: data.get('unit') });
        } else {
          const created = createProductWithVariant({ name, categoryId, unit: data.get('unit'), notes, ...variantFields });
          if (form.querySelector('[name="addToList"]').checked) {
            addToShoppingList(created.variant, addAnother);
            addedToList = true;
          }
        }
      } catch (error) {
        showError(form, [error.message]);
        return;
      }

      if (addAnother) {
        if (!addedToList) showToast(`"${name}" agregado`);
        form.querySelector('input[name="name"]').value = '';
        form.querySelector('input[name="defaultPrice"]').value = '';
        form.querySelector('input[name="brand"]').value = '';
        form.querySelector('input[name="presentationAmount"]').value = '';
        form.querySelector('textarea[name="notes"]').value = '';
        form.querySelector('input[name="name"]').focus();
        refreshList();
        return;
      }
      modal.close();
      if (!addedToList) showToast(existing ? 'Producto actualizado' : 'Producto agregado');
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
  function openVariantForm(product, existing) {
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
    const { footer, cancelBtn } = buildFooter(formId, existing ? 'Guardar cambios' : 'Agregar presentación');
    const modal = openModal({ title: existing ? 'Editar presentación' : 'Agregar presentación', content: form, footer });
    cancelBtn.addEventListener('click', () => modal.close());

    form.addEventListener('submit', (event) => {
      event.preventDefault();
      const data = new FormData(form);
      const priceRaw = data.get('defaultPrice');
      if (priceRaw !== '' && !(Number(priceRaw) >= 0)) { showError(form, ['El precio no es válido.']); return; }
      const payload = {
        brand: data.get('brand'),
        presentationAmount: data.get('presentationAmount'),
        presentationUnit: data.get('presentationUnit') || null,
        purchaseUnit: data.get('purchaseUnit') || 'pza',
        preferredBranchId: data.get('preferredBranchId') || null,
        defaultPrice: priceRaw,
      };
      if (existing) ProductVariantRepository.update(existing.id, payload);
      else ProductVariantRepository.create({ ...payload, productId: product.id });
      modal.close();
      showToast(existing ? 'Presentación actualizada' : 'Presentación agregada');
      render();
    });
  }

  render();
}
