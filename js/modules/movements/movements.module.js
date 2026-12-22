// Vista "Movimientos": ingresos y gastos del periodo en una sola lista (V2-8), pensada para el
// uso diario en móvil y laptop. Arriba: periodo (Semana/Mes/Año con ‹ ›) y resumen
// (ingresos, gastos, balance). Filtros con chips (tipo), categoría y búsqueda en vivo. La lista
// se agrupa por día con subtotal; cada fila tiene un menú ⋮ con texto (editar, duplicar,
// marcar pagado/pendiente, eliminar con deshacer).
//
// Sin cálculos aquí: ocurrencias, filtros, subtotales y resumen salen de
// services/movementsViewService.js (que reutiliza recurrenceService y financeService). Lee y
// escribe a través de los MISMOS repositorios que Ingresos/Gastos; esas pantallas siguen
// existiendo para la gestión avanzada (enlaces al final).

import { renderEmptyState } from '../../components/empty-state.js';
import { createActionMenu, ensureActionMenuOutsideClick } from '../../components/action-menu.js';
import { confirmDialog } from '../../components/confirm-dialog.js';
import { showToast } from '../../components/toast.js';
import { iconMarkup } from '../../components/icons.js';
import { openMovementForm } from '../shared/movement-form.js';
import { setQuickAddContext, clearQuickAddContext } from '../../components/quick-add.js';
import {
  setHeaderControls, clearHeaderControls, headerControlsInHeader, DISMISS_EVENT,
} from '../../components/header-controls.js';
import { createCategoryRepository } from '../shared/category-repository.js';
import IncomeRepository from '../income/income.repository.js';
import ExpenseRepository from '../expenses/expense.repository.js';
import ExpensePaymentRepository from '../expenses/expense-payment.repository.js';
import { formatMoney } from '../../core/currency.js';
import { toISODate, formatDateShort, parseISODate } from '../../core/dates.js';
import { periodEntryDate } from '../../services/periodViewService.js';
import { frequencyLabel } from '../../services/recurrenceService.js';
import {
  PERIOD_TYPES, listMovements, shiftPeriod, periodLabel, isCurrentPeriod,
} from '../../services/movementsViewService.js';
import { escapeHtml } from '../../core/validators.js';
import { generateId } from '../../core/id.js';

const incomeTypeRepo = createCategoryRepository('incomeTypes');
const expenseCategoryRepo = createCategoryRepository('expenseCategories');

const KIND_FILTERS = [
  ['all', 'Todos'],
  ['income', 'Ingresos'],
  ['expense', 'Gastos'],
];

// Filtros de la sesión: al volver a Movimientos se conservan (no son datos del usuario).
let savedView = null;

function freshView() {
  return { kind: 'all', categoryId: 'all', search: '', period: { type: 'month', date: toISODate(new Date()) } };
}

function signedMoney(kind, amount) {
  return `${kind === 'income' ? '+' : '−'}${formatMoney(amount)}`;
}

function netMoney(amount) {
  if (amount > 0) return `+${formatMoney(amount)}`;
  if (amount < 0) return `−${formatMoney(Math.abs(amount))}`;
  return formatMoney(0);
}

export function renderMovementsModule(container) {
  ensureActionMenuOutsideClick();
  // Los enlaces desde Semana y Mes muestran el periodo completo, sin filtros de otra consulta.
  const requested = location.hash.match(/^#\/movimientos\?(week|month)=(\d{4}-\d{2}-\d{2})$/);
  const view = requested && toISODate(parseISODate(requested[2])) === requested[2]
    ? { ...freshView(), period: { type: requested[1], date: requested[2] } }
    : savedView || freshView();
  savedView = view;

  const root = document.createElement('div');
  root.className = 'module-view movements';
  container.appendChild(root);

  // Periodo + filtros: suben a la barra global cuando hay espacio (header-controls.js).
  let controls = null;

  // ---------- Estructura (una vez); los resultados se repintan sin perder el foco ----------
  function render() {
    root.innerHTML = '';
    const results = document.createElement('div');
    results.className = 'movements-results';
    results.dataset.results = '1';
    controls = renderToolbar();
    root.append(renderHeader(), controls, results, renderManageLinks());
    refresh();
    setHeaderControls(controls, { root });
  }

  // Título y alta rápida viven en la barra global (#pageTitle, "+ Gasto"/"+ Ingreso"): aquí
  // el h2 queda solo para lectores de pantalla y la vista registra su contexto de alta.
  function renderHeader() {
    const heading = document.createElement('h2');
    heading.className = 'dashboard-header__title visually-hidden';
    heading.textContent = 'Movimientos';
    return heading;
  }

  function openAdd(type) {
    openMovementForm({ type, quick: true, defaultDate: periodDefaultDate(), onSaved: () => refreshAfterAdd(type) });
  }

  function periodDefaultDate() {
    return periodEntryDate({ type: view.period.type, date: parseISODate(view.period.date) });
  }

  // Tras un alta se quitan los filtros que pueden ocultar el movimiento nuevo.
  function refreshAfterAdd(type) {
    if ((view.kind !== 'all' && view.kind !== type) || view.categoryId !== 'all' || view.search) {
      if (view.kind !== 'all') view.kind = type;
      view.categoryId = 'all';
      view.search = '';
      render();
      return;
    }
    refresh();
  }

  // ---------- Periodo + filtros ----------
  function renderToolbar() {
    const bar = document.createElement('div');
    bar.className = 'movements-toolbar card';

    const periodRow = document.createElement('div');
    periodRow.className = 'movements-period';

    const types = document.createElement('div');
    types.className = 'filter-switch movements-period__types';
    types.setAttribute('role', 'group');
    types.setAttribute('aria-label', 'Tipo de periodo');
    PERIOD_TYPES.forEach(({ id, label }) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'filter-switch__button';
      btn.dataset.periodType = id;
      btn.setAttribute('aria-pressed', String(view.period.type === id));
      btn.textContent = label;
      btn.addEventListener('click', () => {
        view.period = { type: id, date: view.period.date };
        types.querySelectorAll('[data-period-type]').forEach((el) => el.setAttribute('aria-pressed', String(el === btn)));
        refreshPeriodNav();
        refresh();
      });
      types.appendChild(btn);
    });

    const nav = document.createElement('div');
    nav.className = 'movements-period__nav';
    nav.innerHTML = `
      <button type="button" class="btn btn--icon btn--ghost" data-period-step="-1" aria-label="Periodo anterior">${iconMarkup('chevron-left', { size: 18 })}</button>
      <span class="movements-period__label" data-period-label aria-live="polite"></span>
      <button type="button" class="btn btn--icon btn--ghost" data-period-step="1" aria-label="Periodo siguiente">${iconMarkup('chevron-right', { size: 18 })}</button>
      <button type="button" class="btn btn--ghost movements-period__today" data-period-today>Hoy</button>
    `;
    nav.querySelectorAll('[data-period-step]').forEach((btn) => btn.addEventListener('click', () => {
      view.period = shiftPeriod(view.period, Number(btn.dataset.periodStep));
      refreshPeriodNav();
      refresh();
    }));
    nav.querySelector('[data-period-today]').addEventListener('click', () => {
      view.period = { type: view.period.type, date: toISODate(new Date()) };
      refreshPeriodNav();
      refresh();
    });
    periodRow.append(types, nav);

    const filters = document.createElement('div');
    filters.className = 'movements-filters';

    const kinds = document.createElement('div');
    kinds.className = 'chip-row movements-filters__kinds';
    kinds.setAttribute('role', 'group');
    kinds.setAttribute('aria-label', 'Filtrar por tipo');
    KIND_FILTERS.forEach(([value, label]) => {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = `chip${view.kind === value ? ' chip--active' : ''}`;
      chip.dataset.filter = value;
      chip.setAttribute('aria-pressed', String(view.kind === value));
      chip.textContent = label;
      chip.addEventListener('click', () => {
        view.kind = value;
        kinds.querySelectorAll('[data-filter]').forEach((el) => {
          const active = el === chip;
          el.classList.toggle('chip--active', active);
          el.setAttribute('aria-pressed', String(active));
        });
        fillCategorySelect(filters.querySelector('[data-category]'));
        refresh();
      });
      kinds.appendChild(chip);
    });

    const search = document.createElement('input');
    search.type = 'search';
    search.className = 'movements-filters__search';
    search.placeholder = 'Buscar descripción o nota…';
    search.setAttribute('aria-label', 'Buscar movimientos');
    search.autocomplete = 'off';
    search.value = view.search;
    search.dataset.search = '1';
    search.addEventListener('input', () => { view.search = search.value; refresh(); });

    const category = document.createElement('select');
    category.className = 'movements-filters__category';
    category.setAttribute('aria-label', 'Filtrar por categoría');
    category.dataset.category = '1';
    category.addEventListener('change', () => { view.categoryId = category.value || 'all'; refresh(); });
    fillCategorySelect(category);

    // En móvil despliega búsqueda y categoría; en la barra global abre el panel de filtros
    // (tipo, búsqueda, categoría) e indica cuántos hay activos.
    const panelId = `movements-filters-${generateId()}`;
    const more = document.createElement('button');
    more.type = 'button';
    more.className = 'movements-more';
    more.setAttribute('aria-controls', panelId);
    more.innerHTML = `<span class="movements-more__page">Buscar y filtrar</span><span class="movements-more__header">${iconMarkup('filter', { size: 16 })}Filtros</span><span class="movements-more__count" data-filter-count hidden></span>`;
    more.setAttribute('aria-expanded', String(Boolean(view.search || view.categoryId !== 'all')));
    more.addEventListener('click', () => {
      const expanding = more.getAttribute('aria-expanded') !== 'true';
      more.setAttribute('aria-expanded', String(expanding));
      if (expanding) search.focus();
    });
    const panel = document.createElement('div');
    panel.className = 'movements-filters__panel';
    panel.id = panelId;
    panel.append(kinds, search, category);
    filters.append(more, panel);
    bar.append(periodRow, filters);
    bar.addEventListener(DISMISS_EVENT, (event) => {
      const restore = event.reason === 'escape' && more.getAttribute('aria-expanded') === 'true' && panel.contains(document.activeElement);
      more.setAttribute('aria-expanded', String(!headerControlsInHeader(bar) && Boolean(view.search || view.categoryId !== 'all')));
      if (restore && headerControlsInHeader(bar)) more.focus({ preventScroll: true });
    });
    return bar;
  }

  // Opciones de categoría según el tipo elegido (ids, nunca nombres). Si la categoría elegida ya
  // no aplica al tipo, se vuelve a "Todas".
  function fillCategorySelect(select) {
    if (!select) return;
    const groups = [];
    if (view.kind !== 'expense') groups.push(['Tipos de ingreso', incomeTypeRepo.list()]);
    if (view.kind !== 'income') groups.push(['Categorías de gasto', expenseCategoryRepo.list()]);
    const valid = groups.some(([, list]) => list.some((c) => c.id === view.categoryId));
    if (!valid) view.categoryId = 'all';
    const option = (c) => `<option value="${escapeHtml(c.id)}"${c.id === view.categoryId ? ' selected' : ''}>${escapeHtml(c.name)}${c.status === 'inactive' ? ' (inactiva)' : ''}</option>`;
    select.innerHTML = `<option value="all">Todas las categorías</option>${groups
      .filter(([, list]) => list.length)
      .map(([label, list]) => (groups.length > 1
        ? `<optgroup label="${escapeHtml(label)}">${list.map(option).join('')}</optgroup>`
        : list.map(option).join('')))
      .join('')}`;
    select.value = view.categoryId;
  }

  function refreshPeriodNav() {
    if (!controls) return;
    const label = controls.querySelector('[data-period-label]');
    if (label) label.textContent = periodLabel(view.period);
    const today = controls.querySelector('[data-period-today]');
    if (today) today.hidden = isCurrentPeriod(view.period);
    const active = [view.kind !== 'all', view.categoryId !== 'all', Boolean(view.search)].filter(Boolean).length;
    const count = controls.querySelector('[data-filter-count]');
    if (count) {
      count.hidden = !active;
      count.innerHTML = active ? `${active}<span class="visually-hidden"> ${active === 1 ? 'filtro activo' : 'filtros activos'}</span>` : '';
    }
  }

  // ---------- Resultados: resumen + días ----------
  function refresh() {
    const results = root.querySelector('[data-results]');
    if (!results) return;
    refreshPeriodNav();
    const data = listMovements({ period: view.period, kind: view.kind, categoryId: view.categoryId, search: view.search });
    results.innerHTML = '';
    results.appendChild(renderSummary(data.summary, data.filtered));
    if (!data.days.length) {
      results.appendChild(renderEmpty(data));
      return;
    }
    const list = document.createElement('div');
    list.className = 'movements-days';
    data.days.forEach((day) => list.appendChild(renderDay(day)));
    results.appendChild(list);
  }

  function clearFilters() {
    view.kind = 'all';
    view.categoryId = 'all';
    view.search = '';
    render();
    (headerControlsInHeader(controls) ? controls.querySelector('.movements-more') : controls.querySelector('[data-filter="all"]'))?.focus();
  }

  function renderSummary(summary, filtered) {
    const wrap = document.createElement('div');
    wrap.className = 'movements-summary';
    wrap.setAttribute('aria-label', `Resumen de ${periodLabel(view.period)}`);
    wrap.setAttribute('role', 'group');
    const balanceClass = summary.balance < 0 ? ' movements-summary__value--negative' : '';
    wrap.innerHTML = `
      <div class="movements-summary__item">
        <span class="movements-summary__label">${iconMarkup('arrow-down-right', { size: 14 })}Ingresos</span>
        <strong class="movements-summary__value movements-summary__value--income">${escapeHtml(signedMoney('income', summary.income))}</strong>
      </div>
      <div class="movements-summary__item">
        <span class="movements-summary__label">${iconMarkup('arrow-up-right', { size: 14 })}Gastos</span>
        <strong class="movements-summary__value movements-summary__value--expense">${escapeHtml(signedMoney('expense', summary.expense))}</strong>
      </div>
      <div class="movements-summary__item movements-summary__item--balance">
        <span class="movements-summary__label">${filtered ? 'Balance filtrado' : 'Balance'}</span>
        <strong class="movements-summary__value${balanceClass}">${escapeHtml(netMoney(summary.balance))}</strong>
      </div>
      <div class="movements-summary__meta">
        <span>${summary.count} movimiento${summary.count === 1 ? '' : 's'}${summary.pendingCount ? ` · ${summary.pendingCount} gasto${summary.pendingCount === 1 ? ' pendiente' : 's pendientes'}` : ''}</span>
        ${filtered && summary.count ? '<button type="button" class="btn btn--ghost" data-clear-filters>Quitar filtros</button>' : ''}
      </div>
    `;
    wrap.querySelector('[data-clear-filters]')?.addEventListener('click', clearFilters);
    return wrap;
  }

  function renderEmpty(data) {
    if (!data.hasAny) {
      const empty = renderEmptyState({
        iconMarkup: 'receipt',
        title: 'Todavía no tienes movimientos',
        message: 'Registra tu primer gasto o ingreso; tarda unos segundos.',
        actionLabel: 'Registrar gasto',
        onAction: () => openAdd('expense'),
      });
      return empty;
    }
    if (data.filtered) {
      const empty = renderEmptyState({
        iconMarkup: 'receipt',
        title: 'Sin resultados con estos filtros',
        message: `No hay movimientos en ${periodLabel(view.period)} que coincidan.`,
        actionLabel: 'Quitar filtros',
        onAction: clearFilters,
      });
      return empty;
    }
    const current = isCurrentPeriod(view.period);
    return renderEmptyState({
      iconMarkup: 'calendar',
      title: `Sin movimientos en ${periodLabel(view.period)}`,
      message: current ? 'Lo que registres en este periodo aparecerá aquí.' : 'Cambia de periodo o vuelve al actual.',
      actionLabel: current ? undefined : 'Ir al periodo actual',
      onAction: () => {
        view.period = { type: view.period.type, date: toISODate(new Date()) };
        refresh();
      },
    });
  }

  function renderDay(day) {
    const section = document.createElement('section');
    section.className = 'movements-day';
    section.dataset.day = day.date;
    const headingId = `mv-day-${day.date}`;
    section.setAttribute('aria-labelledby', headingId);
    const netClass = day.net > 0 ? ' movements-day__net--income' : '';
    section.innerHTML = `
      <header class="movements-day__header">
        <h3 class="movements-day__title" id="${headingId}">${escapeHtml(day.label)} <span class="movements-day__date">${escapeHtml(formatDateShort(day.date))}</span></h3>
        <span class="movements-day__net${netClass}" title="Subtotal del día">${escapeHtml(netMoney(day.net))}</span>
      </header>
    `;
    const list = document.createElement('ul');
    list.className = 'movement-list movements-list';
    list.setAttribute('role', 'list');
    day.items.forEach((item) => list.appendChild(renderMovementRow(item)));
    section.appendChild(list);
    return section;
  }

  function renderMovementRow(item) {
    const { kind, row } = item;
    const isIncome = kind === 'income';
    const rowEl = document.createElement('li');
    rowEl.className = `movement-row movements-row${item.paid ? ' movements-row--paid' : ''}${item.upcoming ? ' movements-row--upcoming' : ''}`;
    rowEl.dataset.key = item.key;

    const icon = document.createElement('span');
    icon.className = `movement-row__icon movement-row__icon--${kind}`;
    icon.setAttribute('aria-hidden', 'true');
    if (item.categoryIcon) {
      icon.classList.add('movement-row__icon--emoji');
      icon.textContent = item.categoryIcon;
    } else {
      icon.innerHTML = iconMarkup(isIncome ? 'trending-up' : 'trending-down', { size: 18 });
    }

    const badges = [];
    if (item.recurrent) badges.push(`<span class="movements-tag">${escapeHtml(frequencyLabel(row.frequency))}</span>`);
    if (item.upcoming && !item.paid) badges.push('<span class="movements-tag">Programado</span>');

    const body = document.createElement('div');
    body.className = 'movement-row__body';
    body.innerHTML = `
      <div class="movement-row__title">${escapeHtml(row.description || '(sin descripción)')}</div>
      <div class="movement-row__subtitle">${escapeHtml(item.categoryName)}${badges.length ? ` ${badges.join('')}` : ''}</div>
    `;

    const amount = document.createElement('span');
    amount.className = `movement-row__amount movement-row__amount--${kind}`;
    amount.textContent = signedMoney(kind, item.amount);
    amount.setAttribute('aria-label', `${isIncome ? 'Ingreso' : 'Gasto'} de ${formatMoney(item.amount)}`);

    const detail = document.createElement('div');
    detail.className = 'movements-row__detail';
    detail.appendChild(amount);
    if (!isIncome) {
      const label = document.createElement('label');
      label.className = 'movements-payment';
      const check = document.createElement('input');
      check.type = 'checkbox';
      check.checked = item.paid;
      check.dataset.payment = item.key;
      check.setAttribute('aria-label', `${item.paid ? 'Pagado' : 'Marcar pago'} · ${row.description || 'Gasto'} · ${formatDateShort(item.date)}`);
      check.addEventListener('change', () => togglePaid(item, check.checked));
      const status = document.createElement('span');
      status.className = `movements-tag${item.paid ? ' movements-tag--paid' : ''}`;
      status.textContent = item.paid ? 'Pagado' : 'Marcar pago';
      label.append(check, status);
      detail.appendChild(label);
    }
    rowEl.append(icon, body, detail, renderRowMenu(item));
    return rowEl;
  }

  function renderRowMenu(item) {
    const { kind, row } = item;
    const isIncome = kind === 'income';
    const actions = [
      { label: 'Editar', onClick: () => openMovementForm({ type: kind, existing: currentRow(item) || row, onSaved: refresh }) },
      { label: 'Repetir hoy…', onClick: () => openMovementForm({
        type: kind, repeatFrom: currentRow(item) || row,
        onSaved: (date) => {
          view.period.date = date;
          view.search = '';
          view.categoryId = 'all';
          view.kind = 'all';
          render();
        },
      }) },
      { label: 'Duplicar', onClick: () => duplicateMovement(item) },
    ];
    if (!isIncome) {
      actions.push(item.paid
        ? { label: 'Marcar como pendiente', onClick: () => togglePaid(item, false) }
        : { label: 'Marcar como pagado', onClick: () => togglePaid(item, true) });
    }
    actions.push({ label: item.recurrent ? 'Eliminar serie…' : 'Eliminar', danger: true, onClick: () => deleteMovement(item) });
    return createActionMenu(`Acciones para ${row.description || 'movimiento'}`, actions);
  }

  function repoFor(kind) {
    return kind === 'income' ? IncomeRepository : ExpenseRepository;
  }

  function currentRow(item) {
    return repoFor(item.kind).getById(item.row.id);
  }

  function duplicateMovement(item) {
    const copy = repoFor(item.kind).duplicate(item.row.id);
    if (!copy) return;
    refresh();
    showToast(`${item.kind === 'income' ? 'Ingreso' : 'Gasto'} duplicado`, {
      action: { label: 'Editar copia', onClick: () => openMovementForm({ type: item.kind, existing: repoFor(item.kind).getById(copy.id) || copy, onSaved: refresh }) },
    });
  }

  function togglePaid(item, paid) {
    const previous = ExpensePaymentRepository.find(item.row.id, item.date);
    const payment = paid ? ExpensePaymentRepository.markPaid(item.row.id, item.date, toISODate(new Date())) : null;
    if (!paid) ExpensePaymentRepository.markUnpaid(item.row.id, item.date);
    refresh();
    Array.from(root.querySelectorAll('[data-payment]')).find((input) => input.dataset.payment === item.key)?.focus({ preventScroll: true });
    showToast(paid ? 'Marcado como pagado' : 'Marcado como pendiente', {
      action: {
        label: 'Deshacer',
        onClick: () => {
          if (!currentRow(item)) return;
          const current = ExpensePaymentRepository.find(item.row.id, item.date);
          if (paid && current?.id === payment.id) ExpensePaymentRepository.markUnpaid(item.row.id, item.date);
          else if (!paid && !current && previous) ExpensePaymentRepository.restoreMany([previous]);
          if (root.isConnected) refresh();
        },
      },
    });
  }

  // Un movimiento único se elimina al instante con "Deshacer". Una serie recurrente borra TODAS
  // sus ocurrencias: se confirma antes y además se ofrece "Deshacer".
  async function deleteMovement(item) {
    const { kind, row } = item;
    const isIncome = kind === 'income';
    if (item.recurrent) {
      const confirmed = await confirmDialog({
        title: `Eliminar ${isIncome ? 'ingreso' : 'gasto'} recurrente`,
        message: `"${escapeHtml(row.description)}" se repite (${escapeHtml(frequencyLabel(row.frequency))}). Eliminarlo quitará TODAS sus ocurrencias, también las de otros periodos. ¿Continuar?`,
        confirmText: 'Eliminar serie',
        danger: true,
      });
      if (!confirmed) return;
    }
    const snapshot = currentRow(item) || row;
    const payments = isIncome ? [] : ExpensePaymentRepository.forExpense(row.id);
    repoFor(kind).remove(row.id);
    refresh();
    showToast(`${isIncome ? 'Ingreso' : 'Gasto'} eliminado`, {
      action: {
        label: 'Deshacer',
        onClick: () => {
          if (isIncome) IncomeRepository.restore(snapshot);
          else ExpenseRepository.restore(snapshot, payments);
          if (root.isConnected) refresh();
        },
      },
    });
  }

  // Gestión avanzada (dueDay, método de pago, categorías) vive en las pantallas completas
  // de Ingresos/Gastos, a un toque desde aquí.
  function renderManageLinks() {
    const wrap = document.createElement('div');
    wrap.className = 'movements-manage';
    wrap.innerHTML = `
      <a href="#/ingresos" class="btn btn--ghost">Gestionar ingresos</a>
      <a href="#/gastos" class="btn btn--ghost">Gestionar gastos</a>
    `;
    return wrap;
  }

  render();
  setQuickAddContext({ root, defaultDate: periodDefaultDate, onSaved: refreshAfterAdd });
  return () => { clearQuickAddContext(root); clearHeaderControls(root); };
}
