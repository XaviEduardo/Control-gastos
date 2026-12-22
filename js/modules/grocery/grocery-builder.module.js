// Elegir productos del catálogo. Solo una acción explícita modifica la lista.
import { addScanner } from './barcode-scanner.js';
import State from '../../core/state.js';
import GroceryListRepository from './grocery-list.repository.js';
import { createCategoryRepository } from '../shared/category-repository.js';
import { frequentProductIds } from '../../services/groceryService.js';
import {
  catalogEntries, catalogEntry, hasCatalog, ensureOpenList, setListItemQuantity, repeatLastList,
  shoppingProgress, quantityStep, repeatSuggestions,
} from '../../services/groceryListBuilderService.js';
import { renderEmptyState } from '../../components/empty-state.js';
import { showToast } from '../../components/toast.js';
import { formatMoney } from '../../core/currency.js';
import { escapeHtml } from '../../core/validators.js';
import { unitLabel } from './units.js';
import { groceryBudgetCheck } from '../../services/budgetPlanService.js';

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
        title: 'Sin productos activos',
        message: 'Registra o activa productos en Configuración → Mandado. Después elige cuáles agregar a tu lista.',
        action: { label: 'Abrir catálogo de productos', href: '#/mandado/productos' },
      });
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
    search.placeholder = 'Producto, marca o código de barras';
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

    const searchRow = document.createElement('div');
    searchRow.className = 'catalog-code-row';
    searchRow.appendChild(search);
    addScanner(searchRow, search);
    head.append(searchRow, chips);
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
    if (!view.search.trim() && view.categoryId === 'all') {
      const picks = repeatSuggestions(listId);
      if (picks.length) {
        const byId = new Map(groups.flatMap(group => group.entries.map(entry => [entry.variantId, entry])));
        const entries = picks.map(pick => ({ ...byId.get(pick.variantId), pick }));
        body.appendChild(renderGroup({ name: 'Volver a comprar', entries }));
        const ids = new Set(picks.map(pick => pick.variantId));
        for (const group of groups) group.entries = group.entries.filter(entry => !ids.has(entry.variantId));
      }
    }
    groups.filter(group => group.entries.length).forEach(group => body.appendChild(renderGroup(group)));
  }

  function renderNoResults() {
    const term = view.search.trim();
    const wrap = renderEmptyState({
      iconMarkup: 'box',
      title: 'Sin resultados',
      message: view.categoryId !== 'all' ? 'No hay coincidencias en este filtro.' : 'No encontramos productos activos para esta búsqueda.',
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
      const catalog = document.createElement('a');
      catalog.className = 'btn btn--primary mt-md';
      catalog.href = '#/mandado/productos?q=' + encodeURIComponent(term);
      catalog.textContent = 'Abrir catálogo en Configuración';
      wrap.appendChild(catalog);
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
    if (entry.pick) row.dataset.suggested = String(entry.pick.quantity);
    row.dataset.variantId = entry.variantId;

    const main = document.createElement('div');
    main.className = 'builder-row__main';
    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.className = 'btn builder-toggle';
    toggle.addEventListener('click', () => {
      const current = catalogEntry(entry.variantId, listId);
      applyQuantity(entry.variantId, current?.inListQty ? 0 : entry.pick?.quantity || 1, row);
    });
    const body = document.createElement('span');
    body.className = 'catalog-row__body';
    body.innerHTML = `
      <span class="catalog-row__title">${escapeHtml(entry.name)}${entry.frequent && !entry.pick ? ' <span class="badge badge--neutral">Frecuente</span>' : ''}</span>
      <span class="catalog-row__meta">${escapeHtml([entry.detail, unitLabel(entry.unit)].filter(Boolean).join(' · '))}</span>
    `;
    if (entry.pick) {
      const hint = document.createElement('span');
      hint.className = 'catalog-row__meta';
      hint.textContent = `En ${entry.pick.times} compras · Última cantidad ${entry.pick.quantity} ${unitLabel(entry.unit)}`;
      body.appendChild(hint);
    }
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
    const suggestion = row.dataset.suggested ? `${formatQty(row.dataset.suggested)} ${unitLabel(entry.unit)}` : '';
    toggle.textContent = inList ? 'Quitar' : suggestion ? `+ ${suggestion}` : '+ Agregar';
    toggle.setAttribute('aria-label', inList ? `Quitar ${entry.label} de la lista` : `Agregar ${suggestion ? suggestion + ' de ' : ''}${entry.label} a la lista`);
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
      ? `<strong>${p.total} producto${p.total === 1 ? '' : 's'}</strong> · ${p.unpriced ? 'Parcial' : 'Est.'} ${escapeHtml(formatMoney(p.estimatedTotal))}${p.unpriced ? ` · ${p.unpriced} sin precio` : ''}`
      : '<span class="builder-bar__hint">Agrega un producto</span>';
    const check = p.total && !p.unpriced && !currentList()?.linkedExpenseId ? groceryBudgetCheck(p.estimatedTotal, { type: 'month', date: new Date() }) : null;
    if (check) {
      summary.insertAdjacentHTML('beforeend', `<div class="grocery-budget-note${check.over ? ' grocery-budget-note--over' : ''}">${escapeHtml(check.text)}</div>`);
    }
    const empty = p.total === 0;
    go.setAttribute('aria-disabled', String(empty));
    go.classList.toggle('btn--disabled', empty);
    go.tabIndex = empty ? -1 : 0;
  }

  render();
  return () => document.body.classList.remove('has-bottom-bar');
}
