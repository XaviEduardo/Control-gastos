// Vista mensual: periodo + resumen con variaciones + presupuestos + gastos del mes (marcar
// pagado) + desglose por categoría + principales gastos. Sin cálculos aquí: todo sale de
// services/periodViewService.js, financeService y budgetService. Funciona para cualquier año.

import State from '../../core/state.js';
import ExpensePaymentRepository from '../expenses/expense-payment.repository.js';
import { createPeriodHeader } from '../../components/period-header.js';
import { renderPeriodSummary, renderCategoryShare } from '../../components/period-summary.js';
import { renderBudgetMeter } from '../../components/budget-meter.js';
import { renderEmptyState } from '../../components/empty-state.js';
import { iconMarkup } from '../../components/icons.js';
import { showToast } from '../../components/toast.js';
import { openMovementForm } from '../shared/movement-form.js';
import { renderLeftToSpend, renderQuickActions } from '../../components/period-quick.js';
import { formatMoney, kpiDelta } from '../../core/currency.js';
import { MONTH_NAMES, toISODate, formatDateShort } from '../../core/dates.js';
import { budgetProgress } from '../../services/budgetService.js';
import { leftToSpend } from '../../services/budgetPlanService.js';
import { periodOverview, categoryShares, expenseOccurrences, topExpenses } from '../../services/periodViewService.js';
import BudgetRepository from '../budget/budget.repository.js';
import { escapeHtml } from '../../core/validators.js';

export function renderMonthlyModule(container) {
  const settings = State.getSettings();
  const now = new Date();
  let year = settings.selectedYear ?? now.getFullYear();
  let month = settings.selectedMonth ?? now.getMonth();

  const root = document.createElement('div');
  root.className = 'module-view pv';
  container.appendChild(root);

  function setMonth(m, y) {
    let nm = m;
    let ny = y;
    if (nm < 0) { nm = 11; ny -= 1; } else if (nm > 11) { nm = 0; ny += 1; }
    month = nm;
    year = ny;
    State.setSettings({ selectedYear: year, selectedMonth: month });
    render();
  }

  const header = createPeriodHeader({
    title: 'Resumen mensual',
    prevLabel: 'Mes anterior',
    nextLabel: 'Mes siguiente',
    pickerSummary: 'Elegir otro mes o año',
    picker: { kind: 'month', onChange: setMonth },
    onPrev: () => setMonth(month - 1, year),
    onNext: () => setMonth(month + 1, year),
    onToday: () => { const d = new Date(); setMonth(d.getMonth(), d.getFullYear()); },
  });
  const content = document.createElement('div');
  content.className = 'pv-content';
  root.append(header.element, content);

  function render(focusKey) {
    const period = { type: 'month', date: new Date(year, month, 1) };
    const label = `${MONTH_NAMES[month]} ${year}`;
    const today = new Date();
    header.update({
      label,
      isCurrent: today.getMonth() === month && today.getFullYear() === year,
      pickerValue: { month, year },
    });

    const overview = periodOverview(period);
    const summary = renderPeriodSummary({
      label,
      income: overview.income,
      expense: overview.expense,
      balance: overview.balance,
      deltas: {
        income: kpiDelta(overview.income, overview.previous.income, { label: 'vs mes anterior' }),
        expense: kpiDelta(overview.expense, overview.previous.expense, { invert: true, label: 'vs mes anterior' }),
        balance: kpiDelta(overview.balance, overview.previous.balance, { label: 'vs mes anterior' }),
      },
      extras: [
        ...(overview.mandado !== null ? [{ label: 'Mandado', value: formatMoney(overview.mandado) }] : []),
        { label: 'Promedio semanal de gasto', value: formatMoney(overview.weeklyAverage) },
      ],
    });

    const budgets = document.createElement('div');
    budgets.className = 'pv-budgets';
    const monthlyBudget = BudgetRepository.find('monthly');
    const groceryBudget = BudgetRepository.find('grocery');
    if (monthlyBudget) budgets.appendChild(renderBudgetMeter({ title: 'Presupuesto mensual', icon: 'target', progress: budgetProgress(monthlyBudget, period) }));
    if (groceryBudget) budgets.appendChild(renderBudgetMeter({ title: 'Mandado', icon: 'cart', progress: budgetProgress(groceryBudget, period) }));

    const main = document.createElement('div');
    main.className = 'pv-col';
    main.appendChild(renderExpenseChecklist(period));
    const aside = document.createElement('div');
    aside.className = 'pv-col';
    aside.append(
      renderCategoryShare({ title: 'Gastos por categoría', data: categoryShares(period), emptyText: 'Sin gastos este mes.' }),
      renderTopExpenses(period),
    );
    const cols = document.createElement('div');
    cols.className = 'pv-cols';
    cols.append(main, aside);

    content.replaceChildren(...[renderQuickActions(() => render()), renderLeftToSpend(leftToSpend(period), 'este mes'), summary, budgets.firstElementChild ? budgets : null, cols].filter(Boolean));
    if (focusKey) content.querySelector(`[data-key="${focusKey}"]`)?.focus({ preventScroll: true });
  }

  // "Marcar pagado": checklist de CADA ocurrencia de gasto del mes (no un ranking por monto).
  function renderExpenseChecklist(period) {
    const card = document.createElement('section');
    card.className = 'card pv-card';
    const rows = expenseOccurrences(period);
    const paidCount = rows.filter((r) => ExpensePaymentRepository.isPaid(r.expense.id, r.occurrenceDate)).length;

    const head = document.createElement('div');
    head.className = 'pv-card__head';
    head.innerHTML = `<h3 class="pv-card__title">Gastos del mes</h3>${rows.length ? `<span class="pv-card__meta">${paidCount} de ${rows.length} pagados</span>` : ''}`;
    card.appendChild(head);

    if (!rows.length) {
      card.appendChild(renderEmptyState({
        iconMarkup: 'receipt',
        title: 'Sin gastos este mes',
        message: 'Registra un gasto para llevar el control de lo que falta pagar.',
        actionLabel: 'Registrar gasto',
        onAction: () => openMovementForm({ type: 'expense', quick: true, onSaved: () => render() }),
      }));
      return card;
    }
    {
      const bar = document.createElement('div');
      bar.className = 'progress-bar pv-card__bar';
      bar.setAttribute('role', 'progressbar');
      bar.setAttribute('aria-label', 'Gastos pagados');
      bar.setAttribute('aria-valuemin', '0');
      bar.setAttribute('aria-valuemax', String(rows.length));
      bar.setAttribute('aria-valuenow', String(paidCount));
      bar.setAttribute('aria-valuetext', `${paidCount} de ${rows.length} pagados`);
      bar.innerHTML = `<div class="progress-bar__fill" style="width:${Math.round((paidCount / rows.length) * 100)}%"></div>`;
      card.appendChild(bar);
    }

    const list = document.createElement('ul');
    list.className = 'pv-checklist';
    rows.forEach((row) => list.appendChild(renderChecklistRow(row)));
    card.appendChild(list);
    return card;
  }

  function renderChecklistRow({ expense, categoryName, occurrenceDate }) {
    const payment = ExpensePaymentRepository.find(expense.id, occurrenceDate);
    const isPaid = !!payment;
    const key = `${expense.id}|${occurrenceDate}`;

    const item = document.createElement('li');
    item.className = `pv-check${isPaid ? ' pv-check--paid' : ''}`;

    const labelEl = document.createElement('label');
    labelEl.className = 'pv-check__box';
    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.checked = isPaid;
    checkbox.dataset.key = key;
    checkbox.setAttribute('aria-label', `Marcar "${expense.description}" (${formatDateShort(occurrenceDate)}) como pagado`);
    checkbox.addEventListener('change', () => {
      if (checkbox.checked) {
        ExpensePaymentRepository.markPaid(expense.id, occurrenceDate, toISODate(new Date()));
        showToast('Gasto marcado como pagado');
      } else {
        ExpensePaymentRepository.markUnpaid(expense.id, occurrenceDate);
      }
      render(key);
    });
    labelEl.appendChild(checkbox);

    const body = document.createElement('div');
    body.className = 'pv-check__body';
    body.innerHTML = `
      <div class="pv-check__title">${escapeHtml(expense.description)}</div>
      <div class="pv-check__sub">${escapeHtml(categoryName)} · ${escapeHtml(formatDateShort(occurrenceDate))}${isPaid ? `<span class="movements-tag movements-tag--paid">${iconMarkup('check', { size: 12 })}Pagado el ${escapeHtml(formatDateShort(payment.paidDate))}</span>` : ''}</div>`;

    const amount = document.createElement('span');
    amount.className = 'pv-check__amount';
    amount.textContent = `−${formatMoney(expense.amount)}`;

    item.append(labelEl, body, amount);
    return item;
  }

  function renderTopExpenses(period) {
    const card = document.createElement('section');
    card.className = 'card pv-card';
    const entries = topExpenses(period);
    card.innerHTML = '<h3 class="pv-card__title">Principales gastos</h3>';
    if (!entries.length) {
      card.insertAdjacentHTML('beforeend', '<p class="text-muted">Sin gastos este mes.</p>');
      return card;
    }
    const list = document.createElement('ol');
    list.className = 'pv-top';
    list.innerHTML = entries.map(({ expense, occurrences, categoryName, effective }) => `
      <li class="pv-top__item">
        <span class="pv-top__text"><span class="pv-top__name">${escapeHtml(expense.description)}</span><span class="pv-top__sub">${escapeHtml(categoryName)}${occurrences > 1 ? ` · ${occurrences} ocurrencias` : ''}</span></span>
        <span class="pv-top__amount">${formatMoney(effective)}</span>
      </li>`).join('');
    card.appendChild(list);
    return card;
  }

  render();
}
