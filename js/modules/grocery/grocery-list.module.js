// "Mi lista" (T7 — modo "En la tienda"). No calcula nada: totales/progreso/terminar vienen de
// groceryService + groceryListBuilderService. Marcar comprado mueve SOLO esa fila a "Comprados"
// (sin repintar la pantalla ni perder el scroll) y actualiza progreso y barra inferior. La gestión
// de listas (nueva, editar, duplicar, cerrar/reabrir, eliminar) vive en un menú ⋮ con texto.

import { addScanner } from './barcode-scanner.js';
import State from '../../core/state.js';
import GroceryListRepository from './grocery-list.repository.js';
import GroceryListItemRepository from './grocery-list-item.repository.js';
import ExpenseRepository from '../expenses/expense.repository.js';
import { itemsForList } from '../../services/groceryService.js';
import {
  catalogEntries, setListItemQuantity, shoppingProgress, finishShopping, updateListItem, removeListItem, restoreListItem, clearListItems,
} from '../../services/groceryListBuilderService.js';
import { renderEmptyState } from '../../components/empty-state.js';
import { createActionMenu, ensureActionMenuOutsideClick } from '../../components/action-menu.js';
import { openModal } from '../../components/modal.js';
import { confirmDialog } from '../../components/confirm-dialog.js';
import { showToast } from '../../components/toast.js';
import { navigateTo } from '../../core/router.js';
import { formatMoney } from '../../core/currency.js';
import { toISODate, formatDateShort } from '../../core/dates.js';
import { isRequired, validate, escapeHtml } from '../../core/validators.js';
import { renderBranchSection } from './grocery-branch-section.js';
import {
  pendingGroups, groupKeyFor, renderGroup, updateGroupHeader, renderPurchasedSection, updatePurchasedSummary,
} from './grocery-item-groups.js';
import { renderItemRow, describeItem } from './grocery-item-row.js';
import { openShoppingItemSheet } from './shopping-item-sheet.js';
import { openGroceryItemForm } from './grocery-list-item-form.js';
import { groceryBudgetCheck } from '../../services/budgetPlanService.js';

const FILTERS = [
  { id: 'pending', label: 'Pendientes' },
  { id: 'purchased', label: 'Comprados' },
  { id: 'all', label: 'Todos' },
];

export function renderGroceryListModule(container, { directory = false } = {}) {
  ensureActionMenuOutsideClick();
  if (!directory) document.body.classList.add('has-bottom-bar');
  let listStatus = 'open';
  let selectedListId = State.getSettings().selectedGroceryListId || null;
  // Preferencias de esta sesión de UI (no del modelo de datos).
  const view = { branchPickerOpen: false, groupMode: 'category', filter: null, purchasedOpen: true };

  const root = document.createElement('div');
  root.className = directory ? 'module-view list-directory' : 'module-view shop';
  container.appendChild(root);

  const handlers = { onRemove: removeItem, onToggle: togglePurchased, onOpen: (item, field) => openSheet(item.id, field) };

  function persistSelection() {
    State.setSettings({ selectedGroceryListId: selectedListId });
  }

  function currentLists() {
    return [...GroceryListRepository.list()].sort((a, b) => (b.startDate || '').localeCompare(a.startDate || ''));
  }

  function currentList() {
    return selectedListId ? GroceryListRepository.getById(selectedListId) : null;
  }

  function ensureSelection(lists) {
    if (selectedListId && lists.some((l) => l.id === selectedListId)) return;
    if (!lists.length && !selectedListId) return;
    selectedListId = (lists.find((l) => l.status === 'open') || lists[0])?.id || null;
    persistSelection();
  }

  // ---------- Render completo (solo al entrar o al cambiar de lista/estado) ----------
  function render() {
    root.innerHTML = '';
    const lists = currentLists();
    if (directory) {
      renderDirectory(lists);
      return;
    }
    ensureSelection(lists);
    const list = currentList();

    if (!list) {

      const empty = renderEmptyState({
        iconMarkup: 'cart',
        title: '¿Qué necesitas comprar?',
        message: 'Agrega el primer producto para empezar tu lista.',
        actionLabel: 'Agregar productos',
        onAction: () => navigateTo('/mandado/armar'),
      });
      const manual = document.createElement('button');
      manual.type = 'button';
      manual.className = 'btn btn--ghost mt-md';
      manual.textContent = '+ Crear lista vacía';
      manual.addEventListener('click', () => openListForm());
      empty.appendChild(manual);
      root.appendChild(empty);
      return;
    }

    const progress = shoppingProgress(list);
    if (view.listId !== list.id || view.status !== list.status || !progress.total) {
      view.listId = list.id;
      view.status = list.status;
      view.filter = progress.total && !progress.pending ? 'purchased' : 'pending';
      if (list.status === 'closed') view.filter = 'all';
      view.purchasedOpen = true;
      view.branchPickerOpen = false;
    }
    root.classList.toggle('shop--closed', list.status === 'closed');
    applyFilterClass();

    const layout = document.createElement('div');
    layout.className = 'shop-layout';
    const main = document.createElement('div');
    main.className = 'shop-main';
    main.appendChild(renderHead(list, lists));
    const hasItems = progress.total > 0;
    if (list.status === 'open') main.appendChild(renderSearch());
    if (hasItems) main.append(renderBranch(list), renderToolbar());
    main.appendChild(renderItems(list));
    layout.appendChild(main);
    if (hasItems || list.status === 'closed') layout.appendChild(renderBar(list));
    root.appendChild(layout);
    refreshEmptyHint();
    refreshProgress(progress);
  }

  function openSelected(id, path) {
    if (selectedListId !== id) {
      selectedListId = id;
      persistSelection();
    }
    navigateTo(path);
  }

  function renderDirectory(lists) {
    const head = document.createElement('div');
    head.className = 'list-directory__head';
    head.innerHTML = '<h2 class="dashboard-header__title visually-hidden">Mis listas</h2><button type="button" class="btn btn--primary">+ Nueva lista</button>';
    head.querySelector('button').addEventListener('click', () => openListForm());
    const filters = document.createElement('div');
    filters.className = 'filter-switch pv-switch';
    filters.setAttribute('role', 'group');
    filters.setAttribute('aria-label', 'Estado de las listas');
    for (const [id, label] of [['open', 'Activas'], ['closed', 'Terminadas']]) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'filter-switch__button';
      button.dataset.listStatus = id;
      button.setAttribute('aria-pressed', String(id === listStatus));
      button.textContent = label + ' (' + lists.filter(l => l.status === id).length + ')';
      button.addEventListener('click', () => {
        listStatus = id;
        render();
        root.querySelector(`[data-list-status="${id}"]`)?.focus({ preventScroll: true });
      });
      filters.appendChild(button);
    }
    root.append(head, filters);
    const grid = document.createElement('div');
    grid.className = 'list-directory__grid';
    const closed = listStatus === 'closed';
    lists.filter(l => l.status === listStatus).forEach(list => {
      const progress = shoppingProgress(list);
      const linked = list.linkedExpenseId && ExpenseRepository.getById(list.linkedExpenseId);
      const card = document.createElement('article');
      card.className = 'card list-card';
      const count = progress.total;
      const amount = linked ? linked.amount : progress.estimatedTotal;
      const status = closed ? 'Comprados' : 'En el carrito';
      card.innerHTML = `
        <div><small>${escapeHtml(formatDateShort(list.startDate))}</small>
          <h3>${escapeHtml(list.name)}</h3></div>
        ${count ? `<div class="list-card__line"><span>${status}</span><strong>${progress.purchased} de ${count}</strong></div>
        <progress aria-label="${status}" max="${count}" value="${progress.purchased}"></progress>` : '<p class="text-secondary">Lista vacía</p>'}
        ${count || linked ? `<div class="list-card__line"><span>${linked ? 'Gasto registrado' : progress.unpriced ? 'Estimación parcial' : 'Total estimado'}</span><strong>${formatMoney(amount)}</strong></div>` : ''}
        <div class="list-card__actions"></div>`;
      const actions = card.querySelector('.list-card__actions');
      function action(label, primary, onClick) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = primary ? 'btn btn--primary' : 'btn btn--secondary';
        button.textContent = label;
        button.setAttribute('aria-label', label + ' · ' + list.name);
        button.addEventListener('click', onClick);
        actions.appendChild(button);
      }
      if (closed) {
        action('Ver detalle', false, () => openSelected(list.id, '/mandado/lista'));
        if (count) action('Repetir lista', true, () => {
          const copy = GroceryListRepository.duplicate(list.id);
          if (copy) openSelected(copy.id, '/mandado/lista');
        });
      } else {
        action(count ? 'Editar productos' : 'Elegir productos', !count, () => openSelected(list.id, '/mandado/armar'));
        if (count) action(progress.pending ? (progress.purchased ? 'Continuar' : 'Comprar') : 'Revisar', true, () => openSelected(list.id, '/mandado/lista'));
        else action('Ver lista', false, () => openSelected(list.id, '/mandado/lista'));
      }
      grid.appendChild(card);
    });
    root.appendChild(grid.firstElementChild ? grid : renderEmptyState({
      iconMarkup: 'cart',
      title: closed ? 'Aún no hay compras terminadas' : 'Sin listas activas',
      message: closed ? 'Cuando termines una compra, podrás consultarla o repetirla aquí.' : 'Usa «Nueva lista» para darle un nombre y elegir productos del catálogo.',
    }));
  }

  function applyFilterClass() {
    FILTERS.forEach((f) => root.classList.toggle(`shop--filter-${f.id}`, view.filter === f.id));
  }

  // ---------- Cabecera sticky: lista, acciones, progreso, filtros ----------
  function renderHead(list, lists) {
    const head = document.createElement('div');
    head.className = 'shop-head';

    const top = document.createElement('div');
    top.className = 'shop-head__top';
    const titleWrap = document.createElement('div');
    titleWrap.className = 'shop-head__title-wrap';
    const meta = [list.startDate ? formatDateShort(list.startDate) : '', list.status === 'closed' ? 'Terminada' : 'Modo supermercado'].filter(Boolean).join(' · ');
    if (lists.length > 1) {
      titleWrap.innerHTML = `<select class="shop-head__select" aria-label="Lista de mandado">${lists.map((l) => `<option value="${escapeHtml(l.id)}"${l.id === list.id ? ' selected' : ''}>${escapeHtml(l.name)}${l.status === 'closed' ? ' (terminada)' : ''}</option>`).join('')}</select>`;
      titleWrap.querySelector('select').addEventListener('change', (event) => {
        selectedListId = event.target.value || null;
        persistSelection();
        render();
      });
    } else {
      titleWrap.innerHTML = `<h2 class="shop-head__title">${escapeHtml(list.name)}</h2>`;
    }
    if (meta) titleWrap.insertAdjacentHTML('beforeend', `<div class="shop-head__meta">${escapeHtml(meta)}</div>`);

    const actions = document.createElement('div');
    actions.className = 'shop-head__actions';
    actions.appendChild(renderListMenu(list));
    top.append(titleWrap, actions);
    const navigation = document.createElement('div');
    navigation.className = 'list-directory__head';
    navigation.innerHTML = '<a class="builder-back" href="#/mandado/listas">← Mis listas</a>';
    if (list.status === 'open') {
      const compare = document.createElement('a');
      compare.className = 'builder-back shop-compare';
      compare.href = '#/mandado/comparar?list=' + encodeURIComponent(list.id) + '&scope=pending';
      compare.textContent = 'Comparar pendientes';
      navigation.appendChild(compare);
    }
    head.append(navigation, top);
    return head;
  }

  function renderSearch() {
    const form = document.createElement('form');
    form.className = 'shop-add';
    form.setAttribute('role', 'search');
    form.innerHTML = `
      <input type="search" placeholder="Producto o código…" aria-label="Buscar por producto, marca o código de barras" autocomplete="off">
      <button type="submit" class="btn btn--primary">+ Agregar</button>
      <div class="shop-matches" hidden></div>
    `;
    const search = form.querySelector('input');
    const results = form.querySelector('.shop-matches');
    const submit = form.querySelector('button');
    const scanner = document.createElement('div');
    addScanner(scanner, search, { compact: true });
    if (scanner.firstElementChild) {
      scanner.className = 'shop-scan';
      form.classList.add('shop-add--scanner');
      submit.before(scanner);
    }
    search.addEventListener('input', () => {
      const term = search.value.trim();
      results.innerHTML = '';
      results.hidden = !term;
      submit.textContent = term ? 'Ver todos' : '+ Agregar';
      if (!term) return;
      const groups = catalogEntries({ search: term, listId: selectedListId });
      const matches = groups.flatMap((group) => group.entries).slice(0, 5);
      if (!matches.length) {
        submit.textContent = 'Catálogo';
        results.textContent = 'Sin coincidencias. Puedes registrar o activar el producto en Configuración → Mandado.';
      }
      matches.forEach((entry) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.disabled = Boolean(entry.itemId);
        button.innerHTML = `<span>${escapeHtml(entry.label)}</span><strong>${entry.itemId ? 'En tu lista' : '+ Agregar'}</strong>`;
        button.addEventListener('click', () => {
          setListItemQuantity(selectedListId, entry.variantId, 1);
          view.filter = 'pending';
          render();
          showToast(`${entry.name} agregado a la lista`);
        });
        results.appendChild(button);
      });
    });
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      const term = search.value.trim();
      const query = term ? `?q=${encodeURIComponent(term)}` : '';
      const missing = term && !catalogEntries({ search: term, listId: selectedListId }).length;
      navigateTo((missing ? '/mandado/productos' : '/mandado/armar') + query);
    });
    return form;
  }

  // ---------- Barra sticky compacta: progreso + filtros (lo único fijo al hacer scroll) ----------
  function renderToolbar() {
    const head = document.createElement('div');
    head.className = 'shop-toolbar';

    const progress = document.createElement('div');
    progress.className = 'shop-progress';
    progress.innerHTML = `
      <div class="shop-progress__row">
        <div class="shop-progress__text" data-progress-text aria-live="polite"></div>
        <span class="shop-progress__pct" data-progress-pct aria-hidden="true"></span>
      </div>
      <div class="progress-bar shop-progress__bar"><div class="progress-bar__fill" data-progress-fill style="width:0%"></div></div>
    `;

    const chips = document.createElement('div');
    chips.className = 'chip-row shop-filters';
    chips.setAttribute('role', 'group');
    chips.setAttribute('aria-label', 'Filtrar productos');
    FILTERS.forEach((f) => {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = `chip${view.filter === f.id ? ' chip--active' : ''}`;
      chip.setAttribute('aria-pressed', String(view.filter === f.id));
      chip.dataset.filter = f.id;
      chip.innerHTML = `<span>${f.label}</span> <strong data-count></strong>`;
      chip.addEventListener('click', () => {
        view.filter = f.id;
        chips.querySelectorAll('.chip').forEach((el) => {
          const on = el === chip;
          el.classList.toggle('chip--active', on);
          el.setAttribute('aria-pressed', String(on));
        });
        applyFilterClass();
        if (f.id === 'purchased') {
          const details = root.querySelector('.shop-purchased');
          if (details) details.open = true;
        }
        refreshEmptyHint();
        // Si se cambió de filtro a media lista, mostrar desde el primer resultado.
        if (root.querySelector('.shop-items').getBoundingClientRect().top < head.getBoundingClientRect().bottom) {
          root.querySelector('.shop-items').scrollIntoView?.({ block: 'start' });
        }
      });
      chips.appendChild(chip);
    });

    head.append(progress, chips);
    return head;
  }

  function renderListMenu(list) {
    const open = list.status === 'open';
    const items = [
      { label: 'Nueva lista', onClick: () => openListForm() },
      { label: 'Comparar lista completa', onClick: () => navigateTo('/mandado/comparar?list=' + encodeURIComponent(list.id)) },
      { label: 'Editar / renombrar', onClick: () => openListForm(list) },
      {
        label: 'Duplicar lista',
        onClick: () => {
          const clone = GroceryListRepository.duplicate(list.id);
          if (!clone) return;
          selectedListId = clone.id;
          persistSelection();
          showToast('Lista duplicada');
          render();
        },
      },
      ...(open ? [{ label: 'Agregar manualmente', onClick: () => openGroceryItemForm({ list, onSaved: render }) }] : []),
      {
        label: view.groupMode === 'branch' ? 'Agrupar por categoría' : 'Agrupar por sucursal',
        onClick: () => { view.groupMode = view.groupMode === 'branch' ? 'category' : 'branch'; render(); },
      },
      {
        label: open ? 'Cerrar sin registrar gasto' : 'Reabrir lista',
        onClick: () => {
          GroceryListRepository.update(list.id, { status: open ? 'closed' : 'open' });
          showToast(open ? 'Lista cerrada' : 'Lista reabierta');
          render();
        },
      },
      ...(open && itemsForList(list.id).length ? [{
        label: 'Vaciar lista',
        danger: true,
        onClick: async () => {
          const count = itemsForList(list.id).length;
          const confirmed = await confirmDialog({
            title: 'Vaciar lista',
            message: `¿Quitar los ${count} productos de "${escapeHtml(list.name)}"? Los productos siguen en tu catálogo y la lista se conserva vacía.`,
            confirmText: 'Vaciar lista',
            danger: true,
          });
          if (!confirmed) return;
          clearListItems(list.id);
          showToast('Lista vaciada');
          render();
        },
      }] : []),
      {
        label: 'Eliminar lista',
        danger: true,
        onClick: async () => {
          const confirmed = await confirmDialog({
            title: 'Eliminar lista',
            message: `¿Eliminar "${escapeHtml(list.name)}" y todos sus productos? Esta acción no se puede deshacer. Si ya registraste un gasto vinculado, ese gasto NO se elimina.`,
            confirmText: 'Eliminar',
            danger: true,
          });
          if (!confirmed) return;
          GroceryListRepository.remove(list.id);
          selectedListId = null;
          persistSelection();
          showToast('Lista eliminada');
          render();
        },
      },
    ];
    return createActionMenu('Opciones de la lista', items);
  }

  // Sucursal: si ya hay una, indicador compacto; si no, el picker queda plegado (opcional).
  function renderBranch(list) {
    const wrap = document.createElement('div');
    wrap.className = 'shop-branch';
    const section = renderBranchSection(list, view, { onChange: render });
    if (list.activeBranchId || view.branchPickerOpen) {
      wrap.appendChild(section);
      return wrap;
    }
    const details = document.createElement('details');
    details.className = 'shop-branch__details';
    details.innerHTML = '<summary>Elegir sucursal <span class="text-muted">(opcional)</span></summary>';
    details.appendChild(section);
    wrap.appendChild(details);
    return wrap;
  }

  // ---------- Items ----------
  function renderItems(list) {
    const wrap = document.createElement('div');
    wrap.className = 'shop-items';
    const items = itemsForList(list.id);

    if (!items.length) {
      const empty = renderEmptyState({
        iconMarkup: 'box',
        title: 'Tu lista está vacía',
        message: list.status === 'open' ? 'Busca un producto arriba o abre el catálogo para elegir varios.' : 'Reabre la lista para agregar productos.',
        actionLabel: list.status === 'open' ? 'Elegir del catálogo' : undefined,
        onAction: () => navigateTo('/mandado/armar'),
      });
      wrap.appendChild(empty);
      return wrap;
    }

    const pending = document.createElement('div');
    pending.className = 'shop-pending';
    pendingGroups(items, list, view.groupMode).forEach((g) => pending.appendChild(renderGroup(g, list, handlers)));

    const hint = document.createElement('p');
    hint.className = 'shop-empty-hint text-muted hidden';

    const purchased = renderPurchasedSection(items, list, handlers, {
      open: view.purchasedOpen,
      onToggleOpen: (isOpen) => { view.purchasedOpen = isOpen; },
    });
    wrap.append(pending, hint, purchased);
    if (list.status === 'open') {
      const guide = document.createElement('p');
      guide.className = 'shop-gesture-hint';
      guide.textContent = 'Desliza a la derecha para marcar o desmarcar y a la izquierda para quitar.';
      wrap.appendChild(guide);
    }
    return wrap;
  }

  function refreshEmptyHint() {
    const hint = root.querySelector('.shop-empty-hint');
    if (!hint) return;
    const pendingCount = root.querySelectorAll('.shop-pending .shop-row').length;
    const purchasedCount = root.querySelectorAll('.shop-purchased .shop-row').length;
    let text = '';
    const closed = view.status === 'closed';
    if (view.filter === 'pending' && pendingCount === 0 && purchasedCount > 0) text = closed ? 'Sin productos pendientes.' : '¡Todo en el carrito! Revisa los precios en Comprados antes de terminar.';
    if (view.filter === 'purchased' && purchasedCount === 0) text = closed ? 'Sin productos marcados como comprados.' : 'Marca los productos en Pendientes para verlos aquí.';
    hint.textContent = text;
    hint.classList.toggle('hidden', !text);
  }

  function groupItems(list, key) {
    return itemsForList(list.id).filter((i) => !i.purchased && groupKeyFor(i, list, view.groupMode) === key);
  }

  // Quita la fila `itemId` de donde esté y, si `item` existe, la vuelve a colocar en su sitio
  // (grupo pendiente o "Comprados"). Solo toca esa fila + encabezados de grupo afectados.
  function placeRow(itemId) {
    const list = currentList();
    if (!list) return;
    const old = root.querySelector(`.shop-row[data-item-id="${CSS.escape(itemId)}"]`);
    const oldGroup = old?.closest('.shop-group');
    const restoreFocus = focusAfterEdit(old);
    const item = GroceryListItemRepository.getById(itemId);
    const pending = root.querySelector('.shop-pending');
    const purchasedSection = root.querySelector('.shop-purchased');
    if (!pending || !purchasedSection) { render(); return; }

    let row = null;
    if (item) {
      row = renderItemRow(item, list, handlers);
      // Feedback inmediato (animación corta; se anula con prefers-reduced-motion).
      if (old && Boolean(item.purchased) !== old.classList.contains('shop-row--purchased')) row.classList.add('shop-row--just-changed');
      if (item.purchased) {
        const rows = purchasedSection.querySelector('.shop-group__rows');
        if (old && old.parentElement === rows) old.replaceWith(row);
        else rows.prepend(row);
      } else {
        const key = groupKeyFor(item, list, view.groupMode);
        let group = [...pending.querySelectorAll('.shop-group')].find((g) => g.dataset.group === key);
        if (!group) {
          // Grupo nuevo (ej. desmarcar el último de su categoría): se re-arma solo la sección de
          // pendientes, en el orden correcto.
          old?.remove();
          rebuildPending(list);
          finishPlacement(oldGroup, list, restoreFocus);
          return;
        }
        const rows = group.querySelector('.shop-group__rows');
        if (old && old.parentElement === rows) old.replaceWith(row);
        else rows.appendChild(row);
        updateGroupHeader(group, groupItems(list, key));
      }
    }
    if (old && old.isConnected) old.remove();
    finishPlacement(oldGroup, list, restoreFocus);
  }

  // Al mover una compra, el siguiente producto visible queda listo para marcar con Espacio.
  function focusAfterEdit(row) {
    if (!row?.contains(document.activeElement)) return null;
    const section = row.closest('.shop-pending') || row.closest('.shop-purchased');
    const index = [...section.querySelectorAll('.shop-row')].indexOf(row);
    const control = document.activeElement.classList.contains('shop-row__price') ? '.shop-row__price'
      : document.activeElement.classList.contains('shop-row__body') ? '.shop-row__body' : 'input';
    return () => {
      if (!section.isConnected) return;
      const rows = section.querySelectorAll('.shop-row');
      const next = rows[index] || rows[index - 1];
      const target = next?.querySelector(control) || root.querySelector('.shop-filters .chip--active');
      target?.focus({ preventScroll: true });
    };
  }

  function finishPlacement(oldGroup, list, restoreFocus) {
    if (oldGroup && oldGroup.isConnected) {
      const remaining = groupItems(list, oldGroup.dataset.group);
      if (remaining.length) updateGroupHeader(oldGroup, remaining);
      else oldGroup.remove();
    }
    const purchasedSection = root.querySelector('.shop-purchased');
    if (purchasedSection) updatePurchasedSummary(purchasedSection);
    restoreFocus?.();
    if (!itemsForList(list.id).length) { render(); return; }
    refreshEmptyHint();
    refreshProgress();
  }

  function rebuildPending(list) {
    const pending = root.querySelector('.shop-pending');
    pending.innerHTML = '';
    pendingGroups(itemsForList(list.id), list, view.groupMode).forEach((g) => pending.appendChild(renderGroup(g, list, handlers)));
  }

  function togglePurchased(item, checked, swiped = false) {
    const { item: updated, synced } = updateListItem(item.id, { purchased: checked });
    placeRow(item.id);
    if (!swiped) {
      if (synced) showToast('Precio guardado en Historial');
      return;
    }
    const { name } = describeItem(item);
    showToast(`${name} · ${checked ? 'En el carrito' : 'Pendiente'}${synced ? ' · Precio guardado en Historial' : ''}`, {
      action: { label: 'Deshacer', onClick: () => {
        if (GroceryListItemRepository.getById(item.id) !== updated ||
            GroceryListRepository.getById(item.groceryListId)?.status !== 'open') {
          showToast('La lista cambió. Revisa el producto.', { type: 'error' });
          return;
        }
        updateListItem(item.id, { purchased: !checked });
        if (root.isConnected && selectedListId === item.groceryListId) placeRow(item.id);
      } },
    });
  }

  function openSheet(itemId, field) {
    const list = currentList();
    if (!list) return;
    const restoreFocus = focusAfterEdit(root.querySelector(`.shop-row[data-item-id="${CSS.escape(itemId)}"]`));
    openShoppingItemSheet({ itemId, list, field, onChange: placeRow, onRemove: removeItem, onClose: restoreFocus });
  }

  function removeItem(itemId) {
    const item = GroceryListItemRepository.getById(itemId);
    if (!item) return;
    const { name } = describeItem(item);
    const snapshot = removeListItem(itemId);
    placeRow(itemId);
    showToast(`"${name}" quitado de la lista`, {
      action: {
        label: 'Deshacer',
        onClick: () => {
          const list = GroceryListRepository.getById(snapshot.groceryListId);
          if (list?.status !== 'open' || (snapshot.productVariantId &&
              itemsForList(list.id).some(i => i.productVariantId === snapshot.productVariantId))) {
            showToast('La lista cambió. Revisa el producto.', { type: 'error' });
            return;
          }
          restoreListItem(snapshot);
          if (root.isConnected && selectedListId === snapshot.groceryListId) {
            if (root.querySelector('.shop-pending')) placeRow(snapshot.id);
            else render();
          }
        },
      },
      duration: 5000,
    });
  }

  // ---------- Progreso + barra inferior / panel lateral ----------
  function refreshProgress(progress) {
    const list = currentList();
    if (!list) return;
    const p = progress || shoppingProgress(list);
    const compare = root.querySelector('.shop-compare');
    if (compare) compare.hidden = !p.pending;
    root.querySelectorAll('.shop-filters .chip').forEach((chip) => {
      chip.querySelector('[data-count]').textContent = String(chip.dataset.filter === 'all' ? p.total : p[chip.dataset.filter]);
    });
    const pct = p.total ? Math.round((p.purchased / p.total) * 100) : 0;
    const fill = root.querySelector('[data-progress-fill]');
    if (fill) fill.style.width = `${pct}%`;
    const pctEl = root.querySelector('[data-progress-pct]');
    if (pctEl) pctEl.textContent = `${pct}%`;
    root.classList.toggle('shop--complete', p.total > 0 && p.pending === 0);
    const text = root.querySelector('[data-progress-text]');
    if (text) text.textContent = `${p.purchased} de ${p.total} en el carrito`;
    const cart = root.querySelector('[data-bar-cart]');
    if (cart) {
      cart.textContent = formatMoney(p.cartTotal);
      cart.classList.toggle('shop-bar__amount--over', p.budget !== null && p.cartTotal > p.budget);
      root.querySelector('[data-bar-label]').textContent = p.cartUnpriced ? 'Carrito parcial' : p.cartMissingPrices ? 'Carrito estimado' : 'Total del carrito';
      root.querySelector('[data-bar-missing]').textContent = p.cartMissingPrices ? `${p.cartMissingPrices} sin precio real` : '';
    }
    const sub = root.querySelector('[data-bar-sub]');
    if (sub) {
      const parts = [p.unpriced ? `Parcial ${formatMoney(p.estimatedTotal)} · ${p.unpriced} sin precio` : `Lista estimada ${formatMoney(p.estimatedTotal)}`];
      if (p.budget !== null) parts.push(`Presupuesto ${formatMoney(p.budget)}`);
      const check = p.total && !p.unpriced && list.status === 'open' && !list.linkedExpenseId ? groceryBudgetCheck(p.estimatedTotal, { type: 'month', date: new Date() }) : null;
      if (check) parts.push(check.over ? `Excede tu presupuesto de mandado por ${formatMoney(Math.abs(check.after))}` : `Tras esta compra quedarían ${formatMoney(check.after)} este mes`);
      sub.textContent = parts.join(' · ');
    }
    const finishBtn = root.querySelector('[data-finish]');
    if (finishBtn) finishBtn.disabled = p.total === 0;
  }

  function renderBar(list) {
    const bar = document.createElement('aside');
    bar.className = 'shop-bar';
    bar.setAttribute('aria-label', 'Resumen del mandado');
    const linked = list.linkedExpenseId ? ExpenseRepository.getById(list.linkedExpenseId) : null;

    const summary = document.createElement('div');
    summary.className = 'shop-bar__summary';
    summary.setAttribute('aria-live', 'polite');
    summary.setAttribute('aria-atomic', 'true');
    summary.innerHTML = `
      <span class="shop-bar__label" data-bar-label></span>
      <span class="shop-bar__amount" data-bar-cart></span>
      <span class="shop-bar__sub" data-bar-missing></span>
    `;

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn btn--primary btn--lg shop-bar__btn';
    if (list.status === 'open') {
      btn.dataset.finish = '1';
      btn.textContent = linked ? 'Terminar mandado' : 'Terminar y registrar gasto';
      btn.addEventListener('click', () => handleFinish(list.id));
    } else {
      btn.className = 'btn btn--secondary btn--lg shop-bar__btn';
      btn.textContent = 'Reabrir lista';
      btn.addEventListener('click', () => {
        GroceryListRepository.update(list.id, { status: 'open' });
        showToast('Lista reabierta');
        render();
      });
    }
    const detail = document.createElement('div');
    detail.className = 'shop-bar__detail shop-bar__sub';
    detail.innerHTML = `<span data-bar-sub></span>
      ${linked ? `<strong>Gasto registrado: ${escapeHtml(formatMoney(linked.amount))}</strong>` : ''}`;
    bar.append(summary, btn, detail);
    return bar;
  }

  async function handleFinish(listId, amount = null) {
    const list = GroceryListRepository.getById(listId);
    if (!list) return;
    if (amount === null) {
      const p = shoppingProgress(list);
      if (p.pending > 0) {
        const ok = await confirmDialog({
          title: 'Terminar mandado',
          message: `Te faltan ${p.pending} producto${p.pending === 1 ? '' : 's'} por marcar. ¿Terminar de todos modos?`,
          confirmText: 'Terminar',
        });
        if (!ok) return;
      }
    }
    const result = finishShopping(listId, { amount });
    if (result.needsCategory) {
      showToast('Elige tu "Categoría de mandado" en Configuración para registrar el gasto.', { type: 'error', duration: 4000 });
      navigateTo('/configuracion');
      return;
    }
    if (result.needsAmount) {
      askPaidAmount(listId, result.suggestedAmount, result.partial ? result.missingPrices : 0);
      return;
    }
    if (!result.ok) return;
    showToast(result.created
      ? `Mandado terminado · gasto de ${formatMoney(result.expense.amount)} registrado`
      : 'Mandado terminado');
    render();
  }

  // Sin precios reales capturados (o solo algunos): se pide el total pagado (ticket) en vez de
  // inventarlo o registrar un total parcial.
  function askPaidAmount(listId, suggested, missingPrices = 0) {
    const question = missingPrices > 0
      ? `${missingPrices} producto${missingPrices === 1 ? '' : 's'} comprado${missingPrices === 1 ? '' : 's'} no tiene${missingPrices === 1 ? '' : 'n'} precio real. ¿Cuánto pagaste en total?`
      : 'No capturaste precios reales. ¿Cuánto pagaste en total?';
    const formId = `shop-paid-${Date.now()}`;
    const form = document.createElement('form');
    form.id = formId;
    form.className = 'form-grid';
    form.noValidate = true;
    form.innerHTML = `
      <p class="text-muted">${escapeHtml(question)}</p>
      <div>
        <label for="${formId}-amount">Total pagado</label>
        <input type="number" inputmode="decimal" id="${formId}-amount" name="amount" min="0" step="0.01" value="${suggested > 0 ? suggested : ''}">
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
    save.textContent = 'Registrar gasto';
    footer.append(cancel, save);
    const modal = openModal({ title: 'Total del mandado', content: form, footer, variant: 'compact' });
    cancel.addEventListener('click', () => modal.close());
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      const value = Number(new FormData(form).get('amount'));
      if (!(value > 0)) {
        const err = form.querySelector('.form-error');
        err.textContent = 'Escribe un monto mayor a 0.';
        err.classList.remove('hidden');
        return;
      }
      modal.close();
      handleFinish(listId, value);
    });
  }

  // ---------- Formularios de lista ----------
  function openListForm(existing) {
    const formId = `grocery-list-form-${Date.now()}`;
    const form = document.createElement('form');
    form.id = formId;
    form.className = 'form-grid';
    form.innerHTML = `
      <div>
        <label for="${formId}-name">Nombre</label>
        <input type="text" id="${formId}-name" name="name" required value="${escapeHtml(existing?.name || '')}" placeholder="Ej. Mandado Semana 34">
      </div>
      <div>
        <label for="${formId}-date">Fecha</label>
        <input type="date" id="${formId}-date" name="startDate" required value="${existing?.startDate || toISODate(new Date())}">
      </div>
      <div>
        <label for="${formId}-budget">Presupuesto (opcional)</label>
        <input type="number" inputmode="decimal" id="${formId}-budget" name="budget" min="0" step="0.01" value="${existing?.budget ?? ''}">
      </div>
      <div>
        <label for="${formId}-notes">Notas (opcional)</label>
        <textarea id="${formId}-notes" name="notes" rows="2">${escapeHtml(existing?.notes || '')}</textarea>
      </div>
      <p class="form-error hidden"></p>
    `;

    const footer = document.createElement('div');
    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'btn btn--ghost';
    cancelBtn.textContent = 'Cancelar';
    const saveBtn = document.createElement('button');
    saveBtn.type = 'submit';
    saveBtn.className = 'btn btn--primary';
    saveBtn.setAttribute('form', formId);
    saveBtn.textContent = existing ? 'Guardar cambios' : 'Crear lista';
    footer.append(cancelBtn, saveBtn);

    const modal = openModal({ title: existing ? 'Editar lista' : 'Nueva lista de mandado', content: form, footer });
    cancelBtn.addEventListener('click', () => modal.close());

    form.addEventListener('submit', (event) => {
      event.preventDefault();
      const data = new FormData(form);
      const name = data.get('name');
      const startDate = data.get('startDate');
      const budget = data.get('budget');
      const notes = data.get('notes');

      const { valid, errors } = validate([
        { valid: isRequired(name), message: 'El nombre es obligatorio.' },
        { valid: isRequired(startDate), message: 'La fecha es obligatoria.' },
      ]);
      const errorEl = form.querySelector('.form-error');
      if (!valid) {
        errorEl.textContent = errors.join(' ');
        errorEl.classList.remove('hidden');
        return;
      }
      errorEl.classList.add('hidden');

      if (existing) {
        GroceryListRepository.update(existing.id, {
          name: name.trim(),
          startDate,
          budget: budget !== undefined && budget !== '' ? Number(budget) : null,
          notes: (notes || '').trim(),
        });
      } else {
        const created = GroceryListRepository.create({ name, startDate, budget, notes });
        selectedListId = created.id;
        persistSelection();
      }

      modal.close();
      showToast(existing ? 'Lista actualizada' : 'Lista creada');
      if (directory) {
        navigateTo('/mandado/lista');
        return;
      }
      render();
    });
  }

  render();
  return () => document.body.classList.remove('has-bottom-bar');
}
