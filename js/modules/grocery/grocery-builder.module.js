// "Preparar compra" (T7): el catálogo con checkboxes — marcar = agregar a la lista abierta,
// desmarcar = quitar, stepper − / + para la cantidad. AUTO-SAVE: cada acción llama a
// groceryListBuilderService y persiste al instante. Solo se actualiza la fila tocada y la barra
// inferior (sin repintar toda la pantalla: se conservan scroll y foco). Sin cálculos aquí.

import State from '../../core/state.js';
import GroceryListRepository from './grocery-list.repository.js';
import { createCategoryRepository } from '../shared/category-repository.js';
import { frequentProductIds } from '../../services/groceryService.js';
import {
  catalogEntries, catalogEntry, hasCatalog, ensureOpenList, setListItemQuantity, repeatLastList,
  shoppingProgress, quantityStep, createProductWithVariant, normalizeSearch,
} from '../../services/groceryListBuilderService.js';
import { renderEmptyState } from '../../components/empty-state.js';
import { openModal } from '../../components/modal.js';
import { showToast } from '../../components/toast.js';
import { navigateTo } from '../../core/router.js';
import { formatMoney } from '../../core/currency.js';
import { escapeHtml } from '../../core/validators.js';
import { openProductImport } from './product-import.js';
import { unitLabel, unitOptionsHtml } from './units.js';

const categoryRepo = createCategoryRepository('groceryCategories');
const formatQty = (q) => (Number.isInteger(q) ? String(q) : String(Math.round(q * 100) / 100));

export function renderGroceryBuilderModule(container) {
  document.body.classList.add('has-bottom-bar');
  const query = location.hash.split('?')[1];
  const view = { search: query ? new URLSearchParams(query).get('q') || '' : '', categoryId: 'all' };
  let listId = ensureOpenList({ preferId: State.getSettings().selectedGroceryListId, create: false })?.id || null;

  const root = document.createElement('div');
  root.className = 'module-view builder';
  container.appendChild(root);

  function currentList() {
    return listId ? GroceryListRepository.getById(listId) : null;
  }

  // Crea la lista recién al primer producto marcado (abrir la pantalla no genera listas vacías).
  function requireList() {
    const list = ensureOpenList({ preferId: listId || State.getSettings().selectedGroceryListId });
    if (list.id !== listId) {
      listId = list.id;
      refreshListName();
    }
    if (State.getSettings().selectedGroceryListId !== list.id) State.setSettings({ selectedGroceryListId: list.id });
    return list;
  }

  function render() {
    root.innerHTML = '';
    if (!hasCatalog()) {
      const empty = renderEmptyState({
        iconMarkup: 'cart',
        title: '¿Qué necesitas comprar?',
        message: 'Tu primer producto se guardará en el catálogo y en tu lista. También puedes registrar productos desde Configuración.',
        actionLabel: 'Agregar primer producto',
        onAction: () => openQuickAdd(view.search),
      });
      const catalog = document.createElement('button');
      catalog.type = 'button';
      catalog.className = 'btn btn--ghost mt-md';
      catalog.addEventListener('click', () => openProductImport({ onDone: render }));
      catalog.textContent = 'Importar productos';
      empty.appendChild(catalog);
      root.appendChild(empty);
      return;
    }
    const body = document.createElement('div');
    body.className = 'builder-body';
    root.append(renderHead(), renderToolbar(), body, renderBar());
    refreshListName();
    refreshBody();
    refreshBar();
  }

  function renderHead() {
    const head = document.createElement('div');
    head.className = 'builder-head';

    const top = document.createElement('div');
    top.className = 'builder-head__top';
    const name = document.createElement('div');
    name.className = 'builder-head__list';
    name.dataset.listName = '1';
    const back = document.createElement('a');
    back.href = '#/mandado/lista';
    back.className = 'builder-back';
    back.textContent = '← Mi lista';
    top.append(back, name);
    head.appendChild(top);

    const hasClosed = GroceryListRepository.list().some((l) => l.status === 'closed');
    if (hasClosed) {
      const repeatBtn = document.createElement('button');
      repeatBtn.type = 'button';
      repeatBtn.className = 'btn btn--ghost';
      repeatBtn.textContent = 'Repetir último mandado';
      repeatBtn.addEventListener('click', handleRepeat);
      head.appendChild(repeatBtn);
    }

    return head;
  }

  // ---------- Barra sticky compacta: búsqueda + chips (lo único fijo al hacer scroll) ----------
  function renderToolbar() {
    const head = document.createElement('div');
    head.className = 'builder-toolbar';

    const search = document.createElement('input');
    search.type = 'search';
    search.className = 'builder-search';
    search.placeholder = 'Buscar producto';
    search.setAttribute('aria-label', 'Buscar producto');
    search.autocomplete = 'off';
    search.value = view.search;
    search.addEventListener('input', () => { view.search = search.value; refreshBody(); });

    const chips = document.createElement('div');
    chips.className = 'chip-row';
    chips.setAttribute('role', 'group');
    chips.setAttribute('aria-label', 'Filtrar por categoría');
    const options = [{ id: 'all', name: 'Todos' }];
    if (frequentProductIds().size) options.push({ id: 'frequent', name: 'Frecuentes' });
    options.push(...categoryRepo.list({ includeInactive: false }).map((c) => ({ id: c.id, name: c.name })));
    options.forEach((opt) => {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = `chip${view.categoryId === opt.id ? ' chip--active' : ''}`;
      chip.setAttribute('aria-pressed', String(view.categoryId === opt.id));
      chip.textContent = opt.name;
      chip.addEventListener('click', () => {
        view.categoryId = opt.id;
        chips.querySelectorAll('.chip').forEach((el) => {
          const on = el === chip;
          el.classList.toggle('chip--active', on);
          el.setAttribute('aria-pressed', String(on));
        });
        refreshBody();
      });
      chips.appendChild(chip);
    });

    const add = document.createElement('button');
    add.type = 'button';
    add.className = 'btn btn--secondary';
    add.textContent = '+ Crear nuevo';
    add.addEventListener('click', () => openQuickAdd(view.search.trim()));
    const controls = document.createElement('div');
    controls.className = 'shop-add';
    controls.append(search, add);
    head.append(controls, chips);
    return head;
  }

  function refreshListName() {
    const el = root.querySelector('[data-list-name]');
    if (!el) return;
    const list = currentList();
    el.innerHTML = list
      ? `<span class="text-muted">Lista</span> <strong>${escapeHtml(list.name)}</strong>`
      : '<strong>Nueva lista</strong>';
  }

  // ---------- Cuerpo: grupos por categoría ----------
  function refreshBody() {
    const body = root.querySelector('.builder-body');
    if (!body) return;
    body.innerHTML = '';
    const groups = catalogEntries({ search: view.search, categoryId: view.categoryId, listId });
    if (!groups.length) {
      body.appendChild(renderNoResults());
      return;
    }
    groups.forEach((group) => body.appendChild(renderGroup(group)));
    const term = view.search.trim();
    if (term && !groups.some((g) => g.entries.some((e) => normalizeSearch(e.name) === normalizeSearch(term)))) {
      body.appendChild(renderQuickAddRow(term));
    }
  }

  // Alta rápida desde la búsqueda aunque haya coincidencias parciales ("leche" → "Leche de almendra").
  function renderQuickAddRow(term) {
    const add = document.createElement('button');
    add.type = 'button';
    add.className = 'builder-quick-add';
    add.dataset.quickAdd = '1';
    add.innerHTML = `<span class="builder-quick-add__icon" aria-hidden="true">+</span><span>Agregar <strong>“${escapeHtml(term)}”</strong> como producto nuevo</span>`;
    add.addEventListener('click', () => openQuickAdd(term));
    return add;
  }

  function renderNoResults() {
    const term = view.search.trim();
    const wrap = renderEmptyState({
      iconMarkup: 'box',
      title: 'Sin resultados',
      message: term ? 'Ese producto no está en tu catálogo.' : 'No hay productos en este filtro.',
    });
    if (view.categoryId !== 'all') {
      const reset = document.createElement('button');
      reset.type = 'button';
      reset.className = 'btn btn--secondary mt-md';
      reset.textContent = 'Buscar en todo el catálogo';
      reset.addEventListener('click', () => {
        view.categoryId = 'all';
        render();
        root.querySelector('.builder-search')?.focus();
      });
      wrap.querySelector('.empty-state__message').textContent = 'No hay coincidencias en esta categoría.';
      wrap.appendChild(reset);
    } else if (term) {
      const add = document.createElement('button');
      add.type = 'button';
      add.className = 'btn btn--primary mt-md';
      add.textContent = `Crear “${term}” y agregarlo`;
      add.addEventListener('click', () => openQuickAdd(term));
      wrap.appendChild(add);
    }
    return wrap;
  }

  function renderGroup(group) {
    const section = document.createElement('section');
    section.className = 'builder-group';
    section.innerHTML = `
      <div class="builder-group__header">
        <span class="builder-group__title">${escapeHtml(group.name)}</span>
        <span class="badge badge--neutral" data-count></span>
      </div>
    `;
    const rows = document.createElement('div');
    rows.className = 'catalog-list';
    group.entries.forEach((entry) => rows.appendChild(renderRow(entry)));
    section.appendChild(rows);
    refreshGroupCount(section);
    return section;
  }

  function refreshGroupCount(section) {
    const rows = section.querySelectorAll('.builder-row');
    const checked = section.querySelectorAll('.builder-row.is-checked');
    section.querySelector('[data-count]').textContent = `${checked.length}/${rows.length}`;
  }

  function renderRow(entry) {
    const row = document.createElement('div');
    row.className = 'catalog-row builder-row';
    row.dataset.variantId = entry.variantId;

    const main = document.createElement('div');
    main.className = 'builder-row__main';
    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.className = 'btn builder-toggle';
    toggle.addEventListener('click', () => {
      const current = catalogEntry(entry.variantId, listId);
      applyQuantity(entry.variantId, current?.inListQty ? 0 : 1, row);
    });
    const body = document.createElement('span');
    body.className = 'catalog-row__body';
    body.innerHTML = `
      <span class="catalog-row__title">${escapeHtml(entry.name)}${entry.frequent ? ' <span class="badge badge--neutral">Frecuente</span>' : ''}</span>
      <span class="catalog-row__meta">${escapeHtml([entry.detail, unitLabel(entry.unit)].filter(Boolean).join(' · '))}</span>
    `;
    const price = document.createElement('span');
    price.className = 'catalog-row__price';
    price.dataset.price = '1';
    body.appendChild(price);
    main.append(body, toggle);

    const stepper = document.createElement('div');
    stepper.className = 'builder-stepper';
    stepper.innerHTML = `
      <button type="button" class="btn btn--ghost btn--icon" data-step="-1" aria-label="Menos ${escapeHtml(entry.name)}">−</button>
      <span class="builder-stepper__qty" data-qty aria-live="polite"></span>
      <button type="button" class="btn btn--ghost btn--icon" data-step="1" aria-label="Más ${escapeHtml(entry.name)}">+</button>
    `;
    stepper.querySelectorAll('[data-step]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const current = catalogEntry(entry.variantId, listId);
        const step = quantityStep(current?.unit || entry.unit);
        const next = Math.round(((current?.inListQty || 0) + Number(btn.dataset.step) * step) * 100) / 100;
        if (next > 0) applyQuantity(entry.variantId, next, row);
      });
    });

    row.append(main, stepper);
    paintRow(row, entry);
    return row;
  }

  function paintRow(row, entry) {
    const inList = entry.inListQty > 0;
    row.classList.toggle('is-checked', inList);
    const toggle = row.querySelector('.builder-toggle');
    toggle.textContent = inList ? 'Quitar' : '+ Agregar';
    toggle.setAttribute('aria-label', inList ? `Quitar ${entry.label} de la lista` : `Agregar ${entry.label} a la lista`);
    row.querySelector('[data-price]').textContent = entry.suggestedPrice ? `${formatMoney(entry.suggestedPrice)} / ${unitLabel(entry.unit)}` : '';
    const stepper = row.querySelector('.builder-stepper');
    stepper.hidden = !inList;
    row.querySelector('[data-qty]').textContent = `${formatQty(entry.inListQty)} ${unitLabel(entry.unit)}`;
    row.querySelector('[data-step="-1"]').disabled = entry.inListQty - quantityStep(entry.unit) <= 0;
  }

  function applyQuantity(variantId, qty, row) {
    const list = qty > 0 ? requireList() : currentList();
    if (!list) return;
    setListItemQuantity(list.id, variantId, qty);
    const entry = catalogEntry(variantId, list.id);
    if (entry && row?.isConnected) {
      paintRow(row, entry);
      refreshGroupCount(row.closest('.builder-group'));
    }
    refreshBar();
  }

  function handleRepeat() {
    const list = requireList();
    const result = repeatLastList(list.id);
    if (!result.source) {
      showToast('Todavía no tienes un mandado terminado para repetir.', { type: 'error' });
      return;
    }
    showToast(result.added
      ? `${result.added} producto${result.added === 1 ? '' : 's'} de "${result.source.name}" agregado${result.added === 1 ? '' : 's'}`
      : 'Ya tenías todo lo de tu último mandado');
    refreshBody();
    refreshBar();
  }

  // ---------- Barra inferior ----------
  function renderBar() {
    const bar = document.createElement('div');
    bar.className = 'builder-bar';
    bar.innerHTML = `
      <div class="builder-bar__summary" data-bar-summary aria-live="polite"></div>
      <a class="btn btn--primary btn--lg builder-bar__btn" href="#/mandado/lista" data-go>Ver mi lista →</a>
    `;
    const go = bar.querySelector('[data-go]');
    go.addEventListener('click', (event) => {
      if (go.getAttribute('aria-disabled') === 'true') event.preventDefault();
      else if (State.getSettings().selectedGroceryListId !== listId) State.setSettings({ selectedGroceryListId: listId });
    });
    return bar;
  }

  function refreshBar() {
    const summary = root.querySelector('[data-bar-summary]');
    const go = root.querySelector('[data-go]');
    if (!summary || !go) return;
    const p = shoppingProgress(currentList());
    summary.innerHTML = p.total
      ? `<strong>${p.total} producto${p.total === 1 ? '' : 's'}</strong> · Est. ${escapeHtml(formatMoney(p.estimatedTotal))}`
      : '<span class="builder-bar__hint">Agrega un producto</span>';
    const empty = p.total === 0;
    go.setAttribute('aria-disabled', String(empty));
    go.classList.toggle('btn--disabled', empty);
    go.tabIndex = empty ? -1 : 0;
  }

  // ---------- Alta rápida al catálogo (cuando la búsqueda no encuentra nada) ----------
  function openQuickAdd(name) {
    const categories = categoryRepo.list({ includeInactive: false });
    if (!categories.length) {
      showToast('Primero agrega una categoría de mandado.', { type: 'error' });
      navigateTo('/mandado/categorias');
      return;
    }
    const preselect = categories.some((c) => c.id === view.categoryId) ? view.categoryId : categories[0].id;
    const formId = `builder-quick-${Date.now()}`;
    const form = document.createElement('form');
    form.id = formId;
    form.className = 'form-grid';
    form.noValidate = true;
    form.innerHTML = `
      <div>
        <label for="${formId}-name">Nombre *</label>
        <input type="text" id="${formId}-name" name="name" autocomplete="off" value="${escapeHtml(name)}">
      </div>
      <div>
        <label for="${formId}-category">Categoría *</label>
        <select id="${formId}-category" name="categoryId">${categories.map((c) => `<option value="${escapeHtml(c.id)}"${c.id === preselect ? ' selected' : ''}>${escapeHtml(c.name)}</option>`).join('')}</select>
      </div>
      <div class="grocery-quick-pair">
        <div>
          <label for="${formId}-qty">Cantidad</label>
          <input type="number" inputmode="decimal" id="${formId}-qty" name="quantity" min="0.01" step="0.01" value="1" required>
        </div>
        <div>
          <label for="${formId}-unit">Unidad de compra</label>
          <select id="${formId}-unit" name="unit">${unitOptionsHtml('pza')}</select>
        </div>
      </div>
      <div>
        <label for="${formId}-price">Precio habitual por unidad (opcional)</label>
        <input type="number" inputmode="decimal" id="${formId}-price" name="defaultPrice" min="0" step="0.01">
      </div>
      <p class="form-error hidden" role="alert"></p>
    `;
    const footer = document.createElement('div');
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.className = 'btn btn--ghost';
    cancel.textContent = 'Cancelar';
    const save = document.createElement('button');
    save.type = 'submit';
    save.className = 'btn btn--primary';
    save.setAttribute('form', formId);
    save.textContent = 'Crear y agregar a mi lista';
    const catalogOnly = document.createElement('button');
    catalogOnly.type = 'button';
    catalogOnly.className = 'btn btn--secondary';
    catalogOnly.textContent = 'Solo guardar en catálogo';
    footer.append(cancel, catalogOnly, save);
    const modal = openModal({ title: 'Nuevo producto', content: form, footer });
    form.querySelector(name ? '[name="quantity"]' : '[name="name"]').focus();
    cancel.addEventListener('click', () => modal.close());

    // Crear un producto desde aquí es una acción explícita: "Crear y agregar" lo pone en la lista;
    // "Solo guardar en catálogo" lo registra sin tocar la lista.
    function submitQuick(addToList) {
      const data = new FormData(form);
      const errorEl = form.querySelector('.form-error');
      const priceRaw = data.get('defaultPrice');
      const quantity = Number(data.get('quantity'));
      let created;
      try {
        if (!Number.isFinite(quantity) || quantity <= 0) throw new Error('Escribe una cantidad mayor a cero.');
        if (priceRaw !== '' && !(Number(priceRaw) >= 0)) throw new Error('El precio no es válido.');
        created = createProductWithVariant({
          name: String(data.get('name') || '').trim(),
          categoryId: data.get('categoryId'),
          unit: data.get('unit'),
          defaultPrice: priceRaw,
        });
      } catch (error) {
        errorEl.textContent = error.message;
        errorEl.classList.remove('hidden');
        return;
      }
      if (addToList) {
        const list = requireList();
        setListItemQuantity(list.id, created.variant.id, quantity);
      }
      modal.close();
      showToast(addToList ? `"${created.product.name}" agregado al catálogo y a tu lista` : `"${created.product.name}" guardado en el catálogo`);
      view.search = '';
      view.categoryId = 'all';
      render();
      root.querySelector('.builder-search')?.focus();
    }
    form.addEventListener('submit', (event) => { event.preventDefault(); submitQuick(true); });
    catalogOnly.addEventListener('click', () => submitQuick(false));
  }

  render();
  if (view.search && !catalogEntries({ search: view.search, listId }).length) {
    openQuickAdd(view.search);
  }
  return () => document.body.classList.remove('has-bottom-bar');
}
