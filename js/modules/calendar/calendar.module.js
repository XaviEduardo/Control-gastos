// Calendario financiero: representación pura de incomes/expenses existentes (vía
// recurrenceService). No crea ninguna colección propia — solo lee/escribe a través de
// IncomeRepository/ExpenseRepository, igual que las pantallas de Ingresos/Gastos.

import { setQuickAddContext, clearQuickAddContext } from '../../components/quick-add.js';
import { calendarPayments } from '../../services/calendarPaymentsService.js';
import State from '../../core/state.js';
import { renderMonthYearNav } from '../../components/month-year-nav.js';
import { setHeaderControls, clearHeaderControls } from '../../components/header-controls.js';
import { renderEmptyState } from '../../components/empty-state.js';
import { confirmDialog } from '../../components/confirm-dialog.js';
import { showToast } from '../../components/toast.js';
import { createActionMenu, ensureActionMenuOutsideClick } from '../../components/action-menu.js';
import { iconMarkup } from '../../components/icons.js';
import { openMovementForm } from '../shared/movement-form.js';
import { createCategoryRepository } from '../shared/category-repository.js';
import IncomeRepository from '../income/income.repository.js';
import ExpenseRepository from '../expenses/expense.repository.js';
import ExpensePaymentRepository from '../expenses/expense-payment.repository.js';
import { formatMoney } from '../../core/currency.js';
import {
  MONTH_NAMES, startOfMonth, endOfMonth, toISODate, formatDateShort, formatDateLong,
} from '../../core/dates.js';
import { frequencyLabel } from '../../services/recurrenceService.js';
import { getMandadoCategoryId } from '../../services/financeService.js';
import { escapeHtml } from '../../core/validators.js';

const STATUSES = {
  overdue: { label: 'Vencidos', icon: 'alert-triangle' },
  pending: { label: 'Por pagar', icon: 'history' },
  paid: { label: 'Pagados', icon: 'check' },
};
const WEEKDAY_LABELS = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];
const incomeTypeRepo = createCategoryRepository('incomeTypes');
const expenseCategoryRepo = createCategoryRepository('expenseCategories');

export function renderCalendarModule(container) {
  ensureActionMenuOutsideClick();
  const settings = State.getSettings();
  const now = new Date();
  let year = settings.selectedYear ?? now.getFullYear();
  let month = settings.selectedMonth ?? now.getMonth();
  const initialDay = (m, y) => toISODate(m === now.getMonth() && y === now.getFullYear() ? now : new Date(y, m, 1));
  let selectedDate = initialDay(month, year);

  const root = document.createElement('div');
  root.className = 'module-view calendar-view';
  container.appendChild(root);

  // Región aria-live persistente (se reinserta en cada render) para anunciar mes y día elegidos.
  const live = document.createElement('div');
  live.className = 'visually-hidden';
  live.setAttribute('role', 'status');
  live.setAttribute('aria-live', 'polite');

  function persist() {
    State.setSettings({ selectedMonth: month, selectedYear: year });
  }

  function renderPayments(groups) {
    const summary = document.createElement('div');
    summary.className = 'calendar-payments';
    summary.setAttribute('role', 'group');
    summary.setAttribute('aria-label', 'Pagos del mes por fecha programada');
    for (const [key, { label, icon }] of Object.entries(STATUSES)) {
      const { count, total, dates } = groups[key];
      const target = dates.find(date => date > selectedDate) || dates[0];
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'calendar-payment card';
      button.dataset.status = key;
      button.disabled = !count;
      button.innerHTML = `
        <span class="calendar-payment__label">${iconMarkup(icon, { size: 15 })}${label}</span>
        <strong>${formatMoney(total)}</strong>
        <span class="calendar-payment__jump">${target ? `Ver ${formatDateShort(target).slice(0, 5)} ${iconMarkup('chevron-right', { size: 14 })}` : 'Sin pagos'}</span>`;
      if (target) {
        button.setAttribute('aria-label', `${label}, ${count} en el mes, ${formatMoney(total)}. Ver ${formatDateLong(target)}`);
        button.addEventListener('click', () => selectDay(target, true));
      }
      summary.appendChild(button);
    }
    return summary;
  }

  function selectDay(iso, showDetail = false) {
    const target = new Date(iso + 'T12:00:00');
    selectedDate = iso;
    if (month !== target.getMonth() || year !== target.getFullYear()) {
      month = target.getMonth();
      year = target.getFullYear();
      persist();
    }
    render();
    if (showDetail) {
      const title = root.querySelector('.calendar-detail__head .card-title');
      title.focus({ preventScroll: true });
      title.scrollIntoView?.({ block: 'nearest' });
    } else focusSelected();
  }

  // Mes visible (‹ Mes Año › + Hoy): sube a la barra global cuando hay espacio
  // (header-controls.js). El h2 queda para lectores de pantalla; la etiqueta ya muestra el mes.
  function renderControls() {
    const wrap = document.createElement('div');
    wrap.className = 'calendar-head';
    const isCurrentMonth = month === now.getMonth() && year === now.getFullYear();
    wrap.appendChild(renderMonthYearNav({
      month,
      year,
      onChange: (m, y) => { month = m; year = y; selectedDate = initialDay(m, y); persist(); render(); },
    }));
    const today = document.createElement('button');
    today.type = 'button';
    today.className = 'btn btn--ghost calendar-head__today';
    today.textContent = 'Hoy';
    today.hidden = isCurrentMonth && selectedDate === toISODate(now);
    today.addEventListener('click', () => {
      month = now.getMonth(); year = now.getFullYear(); selectedDate = toISODate(now);
      persist(); render(); focusSelected();
    });
    wrap.appendChild(today);
    return wrap;
  }

  function focusSelected() {
    root.querySelector('.calendar-day--selected')?.focus({ preventScroll: true });
  }

  // Flechas: mueven el día seleccionado (±1 / ±7); si sale del mes, cambia de mes. Inicio/Fin:
  // primer/último día del mes.
  function onGridKey(event) {
    const steps = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };
    let target = null;
    if (event.key in steps) {
      target = new Date(`${selectedDate}T12:00:00`);
      target.setDate(target.getDate() + steps[event.key]);
    } else if (event.key === 'Home') target = new Date(year, month, 1, 12);
    else if (event.key === 'End') target = new Date(year, month + 1, 0, 12);
    if (!target) return;
    event.preventDefault();
    selectDay(toISODate(target));
  }

  function render() {
    root.innerHTML = '';

    root.appendChild(live);
    const heading = document.createElement('h2');
    heading.className = 'dashboard-header__title visually-hidden';
    heading.textContent = `${MONTH_NAMES[month]} ${year}`;
    const controls = renderControls();
    root.append(heading, controls);
    setHeaderControls(controls, { root });

    const monthStart = startOfMonth(year, month);
    const monthEnd = endOfMonth(year, month);
    const { gridStart, gridEnd, days: occurrenceMap, groups } = calendarPayments(monthStart, monthEnd);
    if (Object.values(groups).some(group => group.count)) root.appendChild(renderPayments(groups));
    const mandadoId = getMandadoCategoryId();

    const layout = document.createElement('div');
    layout.className = 'calendar-layout';
    layout.append(
      renderGrid({ monthStart, monthEnd, gridStart, gridEnd, occurrenceMap, mandadoId }),
      renderDayDetail(occurrenceMap),
    );
    root.appendChild(layout);
    const dayCounts = occurrenceMap.get(selectedDate) || { incomes: [], expenses: [] };
    live.textContent = '';
    setTimeout(() => {
      live.textContent = `${MONTH_NAMES[month]} ${year}. ${formatDateLong(selectedDate)}: ${dayCounts.incomes.length} ingresos, ${dayCounts.expenses.length} gastos.`;
    }, 50);
  }

  function renderGrid({ monthStart, monthEnd, gridStart, gridEnd, occurrenceMap, mandadoId }) {
    const card = document.createElement('div');
    card.className = 'card calendar-card';

    const headerRow = document.createElement('div');
    headerRow.className = 'calendar-grid calendar-grid--header';
    WEEKDAY_LABELS.forEach((label) => {
      const cell = document.createElement('div');
      cell.className = 'calendar-weekday';
      cell.textContent = label;
      headerRow.appendChild(cell);
    });

    const grid = document.createElement('div');
    grid.className = 'calendar-grid';
    grid.setAttribute('role', 'group');
    grid.setAttribute('aria-label', 'Días del mes. Usa las flechas para moverte entre días.');
    grid.addEventListener('keydown', onGridKey);
    let monthEvents = 0;

    const todayIso = toISODate(new Date());
    let cursor = new Date(gridStart);
    while (cursor <= gridEnd) {
      const iso = toISODate(cursor);
      const inMonth = cursor >= monthStart && cursor <= monthEnd;
      const dayData = occurrenceMap.get(iso) || { incomes: [], expenses: [] };
      if (inMonth) monthEvents += dayData.incomes.length + dayData.expenses.length;
      const hasMandado = mandadoId && dayData.expenses.some((e) => e.categoryId === mandadoId);
      const statuses = Object.keys(STATUSES).filter(key => dayData.counts?.[key]);
      const statusText = statuses.map(key => `${STATUSES[key].label} ${dayData.counts[key]}.`).join(' ');

      const cell = document.createElement('button');
      cell.type = 'button';
      cell.className = [
        'calendar-day',
        inMonth ? '' : 'calendar-day--outside',
        iso === todayIso ? 'calendar-day--today' : '',
        iso === selectedDate ? 'calendar-day--selected' : '',
      ].filter(Boolean).join(' ');
      cell.setAttribute('aria-label', `${formatDateLong(cursor)}. Ingresos: ${dayData.incomes.length}. Gastos: ${dayData.expenses.length}. ${statusText}${hasMandado ? ' Incluye mandado.' : ''}`);
      cell.setAttribute('aria-pressed', String(iso === selectedDate));
      cell.tabIndex = iso === selectedDate ? 0 : -1; // un solo tab-stop; flechas dentro de la cuadrícula
      if (iso === todayIso) cell.setAttribute('aria-current', 'date');
      // El texto (icono SVG+conteo) vive en un <span> aparte para poder ocultarlo por CSS en
      // móvil y dejar el badge como un punto de color compacto (ver css/responsive.css) —
      // el detalle completo siempre está disponible en el panel del día seleccionado.
      // Iconos en vez de emoji (ver rediseño "Minimal Finance") — mismo lenguaje que
      // .movement-row__icon en Dashboard/Ingresos/Gastos.
      cell.innerHTML = `
        <span class="calendar-day__number">${cursor.getDate()}</span>
        <span class="calendar-day__badges">
          ${dayData.incomes.length ? `<span class="calendar-badge calendar-badge--income">${iconMarkup('trending-up', { size: 12 })}<span class="calendar-badge__count">${dayData.incomes.length}</span></span>` : ''}
          ${statuses.map(key => `<span class="calendar-badge" data-status="${key}">${iconMarkup(STATUSES[key].icon, { size: 13 })}<span class="calendar-badge__count">${dayData.counts[key]}</span></span>`).join('')}
          ${hasMandado ? `<span class="calendar-badge calendar-badge--mandado">${iconMarkup('cart', { size: 12 })}</span>` : ''}
        </span>
      `;
      cell.addEventListener('click', () => selectDay(iso));

      grid.appendChild(cell);
      const next = new Date(cursor);
      next.setDate(next.getDate() + 1);
      cursor = next;
    }

    const legend = document.createElement('div');
    legend.className = 'calendar-legend';
    legend.innerHTML = `<span class="calendar-badge calendar-badge--income">${iconMarkup('trending-up', { size: 12 })}Ingresos</span>
      <span class="calendar-badge calendar-badge--mandado">${iconMarkup('cart', { size: 12 })}Mandado</span>
      <span class="calendar-legend__today">Hoy</span>`;
    card.append(headerRow, grid);
    if (!monthEvents) {
      const hint = document.createElement('p');
      hint.className = 'calendar-hint';
      hint.textContent = 'Sin movimientos este mes. Toca un día para agregar un ingreso o gasto.';
      card.appendChild(hint);
    }
    card.appendChild(legend);
    return card;
  }

  function renderDayDetail(occurrenceMap) {
    const card = document.createElement('div');
    card.className = 'card calendar-detail';

    const dayData = occurrenceMap.get(selectedDate) || { incomes: [], expenses: [] };
    const header = document.createElement('div');
    header.className = 'calendar-detail__head';

    const title = document.createElement('div');
    title.className = 'card-title';
    title.tabIndex = -1;
    title.textContent = formatDateLong(selectedDate);

    const actions = document.createElement('div');
    actions.className = 'calendar-detail__actions';

    const addIncomeBtn = document.createElement('button');
    addIncomeBtn.type = 'button';
    addIncomeBtn.className = 'btn btn--ghost';
    addIncomeBtn.innerHTML = `${iconMarkup('plus', { size: 16 })} Ingreso`;
    addIncomeBtn.addEventListener('click', () => openMovementForm({ type: 'income', defaultDate: selectedDate, onSaved: render }));

    const addExpenseBtn = document.createElement('button');
    addExpenseBtn.type = 'button';
    addExpenseBtn.className = 'btn btn--primary';
    addExpenseBtn.innerHTML = `${iconMarkup('plus', { size: 16 })} Gasto`;
    addExpenseBtn.addEventListener('click', () => openMovementForm({ type: 'expense', defaultDate: selectedDate, onSaved: render }));

    actions.append(addIncomeBtn, addExpenseBtn);
    header.append(title, actions);
    card.appendChild(header);

    if (!dayData.incomes.length && !dayData.expenses.length) {
      card.appendChild(renderEmptyState({
        iconMarkup: 'calendar',
        title: 'Sin movimientos este día',
        message: 'Agrega un ingreso o gasto para esta fecha con los botones de arriba.',
      }));
      return card;
    }

    if (dayData.incomes.length) card.appendChild(renderMovementList(dayData.incomes, 'income', dayData.incomeTotal));
    if (dayData.expenses.length) card.appendChild(renderMovementList(dayData.expenses, 'expense', dayData.expenseTotal, dayData.states));

    return card;
  }

  // Mismo lenguaje visual que "Próximos movimientos" del Dashboard e Ingresos/Gastos (icono +
  // cuerpo + monto + menú ⋮) — ver .movement-row* en css/components.css.
  function renderMovementList(items, kind, total, states) {
    const isIncome = kind === 'income';
    const categoryRepo = isIncome ? incomeTypeRepo : expenseCategoryRepo;

    const section = document.createElement('div');
    section.className = 'mb-md';
    section.innerHTML = `<div class="card-title mb-md">${isIncome ? 'Ingresos' : 'Gastos'} del día — ${formatMoney(total)}</div>`;

    const list = document.createElement('div');
    list.className = 'movement-list';

    items.forEach((item) => {
      const categoryId = isIncome ? item.incomeTypeId : item.categoryId;
      const categoryName = categoryRepo.list().find((c) => c.id === categoryId)?.name || 'Sin categoría';
      const recurrent = item.frequency !== 'once';
      // "Marcar como pagado" aplica solo a gastos, y a ESTA ocurrencia (selectedDate), nunca al
      // Expense completo — así una recurrencia puede tener unos meses pagados y otros no, sin
      // generar ningún registro duplicado (ver expense-payment.repository.js).
      const { payment, status } = states?.get(item.id) || {};
      const isPaid = !!payment;

      const row = document.createElement('div');
      row.className = `movement-row${isPaid ? ' movement-row--paid' : ''}`;

      if (!isIncome) {
        const checkboxWrap = document.createElement('label');
        checkboxWrap.className = 'movement-row__checkbox-wrap';
        const checkbox = document.createElement('input');
        checkbox.type = 'checkbox';
        checkbox.checked = isPaid;
        checkbox.dataset.paymentId = item.id;
        checkbox.setAttribute('aria-label', `Pago de ${item.description}`);
        checkbox.addEventListener('change', () => {
          const date = selectedDate;
          const paid = checkbox.checked;
          const created = paid ? ExpensePaymentRepository.markPaid(item.id, date, toISODate(new Date())) : null;
          if (!paid) ExpensePaymentRepository.markUnpaid(item.id, date);
          const refresh = () => {
            if (!root.isConnected) return;
            render();
            if (date === selectedDate) Array.from(root.querySelectorAll('[data-payment-id]'))
              .find(input => input.dataset.paymentId === item.id)?.focus({ preventScroll: true });
          };
          refresh();
          showToast(paid ? 'Pago registrado' : 'Pago desmarcado', {
            action: { label: 'Deshacer', onClick: () => {
              if (!ExpenseRepository.getById(item.id)) return;
              const current = ExpensePaymentRepository.find(item.id, date);
              if (created && current?.id === created.id) ExpensePaymentRepository.markUnpaid(item.id, date);
              if (!paid && payment && !current) ExpensePaymentRepository.restoreMany([payment]);
              refresh();
            } },
          });
        });
        checkboxWrap.appendChild(checkbox);
        row.appendChild(checkboxWrap);
      }

      const icon = document.createElement('span');
      icon.className = `movement-row__icon${isIncome ? ' movement-row__icon--income' : ' movement-row__icon--expense'}`;
      icon.innerHTML = iconMarkup(isIncome ? 'trending-up' : 'trending-down', { size: 18 });

      const body = document.createElement('div');
      body.className = 'movement-row__body';
      body.innerHTML = `
        <div class="movement-row__title">${escapeHtml(item.description)}</div>
        <div class="movement-row__subtitle">${escapeHtml(categoryName)}${recurrent ? ` · ${escapeHtml(frequencyLabel(item.frequency))}` : ''}</div>
        ${!isIncome ? `<span class="calendar-state" data-status="${status}">${iconMarkup(STATUSES[status].icon, { size: 14 })}${isPaid ? 'Pagado el ' + escapeHtml(formatDateShort(payment.paidDate)) : status === 'overdue' ? 'Vencido' : selectedDate === toISODate(new Date()) ? 'Vence hoy' : 'Por pagar'}</span>` : ''}
      `;

      const amount = document.createElement('span');
      amount.className = `movement-row__amount${isIncome ? ' movement-row__amount--income' : ''}`;
      amount.textContent = `${isIncome ? '+' : '-'}${formatMoney(item.amount)}`;

      const menu = createActionMenu(`Más acciones para ${item.description}`, [
        { label: 'Editar', onClick: () => openMovementForm({ type: kind, existing: item, onSaved: render }) },
        {
          label: 'Eliminar',
          danger: true,
          onClick: async () => {
            const confirmed = await confirmDialog({
              title: `Eliminar ${isIncome ? 'ingreso' : 'gasto'}`,
              message: recurrent
                ? `"${escapeHtml(item.description)}" es recurrente (${escapeHtml(frequencyLabel(item.frequency))}). Eliminarlo quitará TODAS sus ocurrencias, no solo este día. ¿Continuar?`
                : `¿Eliminar "${escapeHtml(item.description)}"? Esta acción no se puede deshacer.`,
              confirmText: 'Eliminar',
              danger: true,
            });
            if (confirmed) {
              (isIncome ? IncomeRepository : ExpenseRepository).remove(item.id);
              showToast(`${isIncome ? 'Ingreso' : 'Gasto'} eliminado`);
              render();
            }
          },
        },
      ]);

      row.append(icon, body, amount, menu);
      list.appendChild(row);
    });

    section.appendChild(list);
    return section;
  }

  render();
  setQuickAddContext({ root, defaultDate: () => selectedDate, onSaved: render });
  return () => { clearQuickAddContext(root); clearHeaderControls(root); };
}
