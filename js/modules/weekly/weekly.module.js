// Vista semanal: periodo + resumen + presupuesto + desglose por categoría + movimientos.
// Sin cálculos aquí: todo sale de services/periodViewService.js, financeService, budgetService y
// movementsViewService. No crea ni duplica ninguna entidad.

import State from '../../core/state.js';
import { createPeriodHeader } from '../../components/period-header.js';
import { renderPeriodSummary, renderIncomeUsage, renderCategoryShare } from '../../components/period-summary.js';
import { renderBudgetMeter } from '../../components/budget-meter.js';
import { renderEmptyState } from '../../components/empty-state.js';
import { iconMarkup } from '../../components/icons.js';
import { openMovementForm } from '../shared/movement-form.js';
import { renderLeftToSpend } from '../../components/period-quick.js';
import { setQuickAddContext, clearQuickAddContext } from '../../components/quick-add.js';
import { setHeaderControls, clearHeaderControls } from '../../components/header-controls.js';
import { escapeHtml } from '../../core/validators.js';
import { formatMoney, kpiDelta } from '../../core/currency.js';
import { formatDateShort, startOfWeek, endOfWeek, getISOWeekNumber, toISODate, parseFlexibleDate } from '../../core/dates.js';
import { budgetProgress } from '../../services/budgetService.js';
import { periodOverview, categoryShares, periodEntryDate } from '../../services/periodViewService.js';
import { leftToSpend } from '../../services/budgetPlanService.js';
import { listMovements, shiftPeriod, isCurrentPeriod } from '../../services/movementsViewService.js';
import BudgetRepository from '../budget/budget.repository.js';

export function renderWeeklyModule(container) {
  const settings = State.getSettings();
  let referenceDate = settings.selectedWeekDate ? parseFlexibleDate(settings.selectedWeekDate) : new Date();

  const root = document.createElement('div');
  root.className = 'module-view pv';
  container.appendChild(root);

  const header = createPeriodHeader({
    prevLabel: 'Semana anterior',
    nextLabel: 'Semana siguiente',
    pickerSummary: 'Elegir otra semana',
    picker: { kind: 'date', id: 'weekJump', label: 'Elegir una fecha', onChange: (value) => setDate(parseFlexibleDate(value)) },
    onPrev: () => setDate(parseFlexibleDate(shiftPeriod({ type: 'week', date: toISODate(referenceDate) }, -1).date)),
    onNext: () => setDate(parseFlexibleDate(shiftPeriod({ type: 'week', date: toISODate(referenceDate) }, 1).date)),
    onToday: () => setDate(new Date()),
  });
  const content = document.createElement('div');
  content.className = 'pv-content';
  root.append(header.element, content);
  // "+ Gasto"/"+ Ingreso" de la barra global registran con la fecha de la semana visible.
  setQuickAddContext({ root, defaultDate: () => periodEntryDate({ type: 'week', date: referenceDate }), onSaved: () => render() });

  function setDate(date) {
    referenceDate = date;
    State.setSettings({ selectedWeekDate: toISODate(referenceDate) });
    render();
  }

  function render() {
    const period = { type: 'week', date: referenceDate };
    const start = startOfWeek(referenceDate);
    const end = endOfWeek(referenceDate);
    const label = `Semana ${getISOWeekNumber(referenceDate)}`;
    header.update({
      label,
      caption: `${formatDateShort(start)} – ${formatDateShort(end)}`,
      isCurrent: isCurrentPeriod({ type: 'week', date: toISODate(referenceDate) }),
      pickerValue: toISODate(referenceDate),
    });

    const overview = periodOverview(period);
    const parts = [
      renderLeftToSpend(leftToSpend(period), 'esta semana'),
      renderPeriodSummary({
        label: `${label} (${formatDateShort(start)} – ${formatDateShort(end)})`,
        income: overview.income,
        expense: overview.expense,
        balance: overview.balance,
        deltas: {
          income: kpiDelta(overview.income, overview.previous.income, { label: 'vs semana anterior' }),
          expense: kpiDelta(overview.expense, overview.previous.expense, { invert: true, label: 'vs semana anterior' }),
          balance: kpiDelta(overview.balance, overview.previous.balance, { label: 'vs semana anterior' }),
        },
        extras: overview.mandado !== null ? [{ label: 'Mandado', value: formatMoney(overview.mandado) }] : [],
      }),
    ];

    const weeklyBudget = BudgetRepository.find('weekly');
    const aside = document.createElement('div');
    aside.className = 'pv-col';
    if (weeklyBudget) {
      aside.appendChild(renderBudgetMeter({ title: 'Presupuesto semanal', icon: 'target', progress: budgetProgress(weeklyBudget, period) }));
    }
    aside.append(
      renderIncomeUsage(overview.usedRatio, 'de esta semana'),
      renderCategoryShare({ title: 'En qué estás gastando', data: categoryShares(period), emptyText: 'Sin gastos esta semana.' }),
    );

    const main = document.createElement('div');
    main.className = 'pv-col';
    main.appendChild(renderMovements(period));

    const cols = document.createElement('div');
    cols.className = 'pv-cols';
    cols.append(main, aside);
    parts.push(cols);
    content.replaceChildren(...parts);
  }

  function renderMovements(period) {
    const card = document.createElement('section');
    card.className = 'card pv-card';
    const data = listMovements({ period: { type: 'week', date: toISODate(referenceDate) } });
    card.innerHTML = `<div class="pv-card__head"><h3 class="pv-card__title">Movimientos de la semana</h3><a class="overview-link" href="#/movimientos?week=${toISODate(referenceDate)}">Ver en Movimientos</a></div>`;
    if (data.summary.pendingCount) {
      const pending = document.createElement('p');
      pending.className = 'pv-card__meta';
      const count = data.summary.pendingCount;
      pending.textContent = `${count} ${count === 1 ? 'gasto pendiente' : 'gastos pendientes'} de pago hasta hoy`;
      card.appendChild(pending);
    }
    if (!data.days.length) {
      card.appendChild(renderEmptyState({
        iconMarkup: 'receipt',
        title: 'Sin movimientos esta semana',
        message: 'Registra un gasto o un ingreso para ver aquí tu semana.',
        actionLabel: 'Registrar gasto',
        onAction: () => openMovementForm({ type: 'expense', quick: true, defaultDate: periodEntryDate(period), onSaved: render }),
      }));
      return card;
    }
    const list = document.createElement('div');
    list.className = 'movements-list pv-rows';
    data.days.forEach((day) => {
      const heading = document.createElement('h4');
      heading.className = 'pv-day';
      heading.textContent = day.label;
      list.appendChild(heading);
      day.items.forEach((item) => {
        const sign = item.kind === 'income' ? '+' : '−';
        const row = document.createElement('div');
        row.className = 'movement-row';
        row.innerHTML = `
          <span class="movement-row__icon movement-row__icon--${item.kind}" aria-hidden="true">${iconMarkup(item.kind === 'income' ? 'trending-up' : 'trending-down', { size: 18 })}</span>
          <div class="movement-row__body">
            <div class="movement-row__title">${escapeHtml(item.row.description)}</div>
            <div class="movement-row__subtitle">${escapeHtml(item.categoryName)}${item.paid ? ' · Pagado' : item.upcoming ? ' · Próximo' : ''}</div>
          </div>
          <span class="movement-row__amount movement-row__amount--${item.kind}">${sign}${formatMoney(item.amount)}</span>`;
        list.appendChild(row);
      });
    });
    card.appendChild(list);
    return card;
  }

  render();
  // El selector de periodo sube a la barra global cuando hay espacio (header-controls.js).
  setHeaderControls(header.element, { root });
  return () => { clearQuickAddContext(root); clearHeaderControls(root); };
}
