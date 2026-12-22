// Inicio combina el mes seleccionado con la semana, la lista y los pagos de hoy.
import State from '../../core/state.js';
import { renderStatCard } from '../../components/stat-card.js';
import { renderMonthYearNav } from '../../components/month-year-nav.js';
import { setHeaderControls } from '../../components/header-controls.js';
import { iconMarkup } from '../../components/icons.js';
import { renderProgressCard } from '../../components/progress-card.js';
import { formatMoney, kpiDelta } from '../../core/currency.js';
import { MONTH_NAMES, formatDateShort, toISODate } from '../../core/dates.js';
import { escapeHtml } from '../../core/validators.js';
import {
  totalIncome, totalExpenses, balance, mandadoTotal, previousPeriod, getPeriodRange,
} from '../../services/financeService.js';
import { monthOutlook } from '../../services/budgetPlanService.js';
import { budgetProgress } from '../../services/budgetService.js';
import { ensureOpenList, shoppingProgress } from '../../services/groceryListBuilderService.js';
import { upcomingUnpaidExpenses, DEFAULT_REMINDERS_DAYS_AHEAD } from '../../services/remindersService.js';
import { getOccurrencesInRange, frequencyLabel } from '../../services/recurrenceService.js';
import BudgetRepository from '../budget/budget.repository.js';
import { openMovementForm } from '../shared/movement-form.js';
import { renderTrendChart, renderCategoryChart, renderWeeklyChart, renderIncomeChart } from '../reports/reports-charts.js';

const UPCOMING_WINDOW_DAYS = 14;
const UPCOMING_LIMIT = 5;

function renderBalance(period, hasMovements, onSaved) {
  const prev = previousPeriod(period);
  const net = balance(period);
  const income = totalIncome(period);
  const expenses = totalExpenses(period);
  const card = renderStatCard('Saldo del mes', formatMoney(net), {
    hero: true, icon: 'wallet', delta: hasMovements ? kpiDelta(net, balance(prev), { label: 'vs mes anterior' }) : null,
  });
  card.classList.add('overview-balance');
  if (!hasMovements) {
    const start = document.createElement('div');
    start.className = 'overview-start';
    start.innerHTML = '<p>Registra tu primer movimiento para ver tus gráficas.</p>';
    for (const type of ['income', 'expense']) {
      const button = document.createElement('button');
      button.className = 'btn';
      button.type = 'button';
      button.textContent = type === 'income' ? '+ Ingreso' : '+ Gasto';
      button.addEventListener('click', () => openMovementForm({ type, quick: true, onSaved }));
      start.appendChild(button);
    }
    card.appendChild(start);
    return card;
  }
  const breakdown = document.createElement('div');
  breakdown.className = 'overview-balance__amounts';
  breakdown.append(
    renderStatCard('Ingresos', formatMoney(income), {
      icon: 'trending-up', delta: kpiDelta(income, totalIncome(prev), { label: 'vs mes anterior' }),
    }),
    renderStatCard('Gastos', formatMoney(expenses), {
      icon: 'trending-down', delta: kpiDelta(expenses, totalExpenses(prev), { invert: true, label: 'vs mes anterior' }),
    }),
  );
  card.appendChild(breakdown);
  const outlook = monthOutlook(period);
  if (outlook) {
    const action = document.createElement('a');
    action.className = 'overview-advice';
    action.href = '#/presupuesto';
    const message = outlook.margin === null ? 'Define tu límite mensual'
      : outlook.margin < 0 ? `Superas el límite por ${formatMoney(-outlook.margin)}`
      : outlook.atLimit < 0 ? 'Tu límite de gastos supera tus ingresos'
      : outlook.daily !== null ? `Margen del presupuesto · ${formatMoney(outlook.daily)} al día`
      : 'Alcanzaste tu límite mensual';
    action.innerHTML = `<span>${escapeHtml(message)}</span>${iconMarkup('chevron-right', { size: 18 })}`;
    card.appendChild(action);
  }
  return card;
}

function renderWeek() {
  const week = { type: 'week', date: new Date() };
  const budget = BudgetRepository.find('weekly');
  const [start, end] = getPeriodRange(week);
  const link = document.createElement('a');
  link.className = 'overview-link';
  link.href = '#/presupuesto';
  link.innerHTML = `${budget ? 'Presupuesto' : 'Definir límite'} ${iconMarkup('chevron-right', { size: 16 })}`;
  const title = 'Gasto de esta semana';
  const card = budget
    ? renderProgressCard(title, budgetProgress(budget, week), { amountFirst: true })
    : renderStatCard(title, formatMoney(totalExpenses(week)));
  card.classList.add('overview-week');
  const footer = document.createElement('div');
  footer.className = 'overview-row';
  footer.textContent = `${formatDateShort(start).slice(0, 5)} – ${formatDateShort(end).slice(0, 5)}`;
  footer.appendChild(link);
  card.appendChild(footer);
  return card;
}

function renderShopping() {
  const list = ensureOpenList({ preferId: State.getSettings().selectedGroceryListId, create: false });
  const { total, pending, estimatedTotal, unpriced } = shoppingProgress(list);
  const link = document.createElement('a');
  link.className = 'card overview-shopping';
  link.href = total ? '#/mandado/lista' : '#/mandado/armar';
  const status = pending === 1 ? '1 producto pendiente' : `${pending} productos pendientes`;
  const label = total ? pending ? status : 'Terminar compra' : 'Agregar productos';
  const detail = total
    ? [list.name, unpriced ? `${unpriced} sin precio` : estimatedTotal > 0 ? `Total estimado ${formatMoney(estimatedTotal)}` : ''].filter(Boolean).join(' · ')
    : 'Elige productos para tu lista';
  link.innerHTML = `
    <span class="kpi-card__icon">${iconMarkup('cart')}</span>
    <span><span class="overview-caption">Mandado</span>
      <strong>${label}</strong><span class="overview-caption">${escapeHtml(detail)}</span></span>
    ${iconMarkup('chevron-right', { size: 18 })}`;
  // Si la última lista consultada estaba cerrada, abrir la lista que se muestra aquí.
  if (total) link.addEventListener('click', () => {
    if (State.getSettings().selectedGroceryListId !== list.id) State.setSettings({ selectedGroceryListId: list.id });
  });
  return link;
}

function paymentRow({ expense, occurrenceDate }) {
  const date = formatDateShort(occurrenceDate);
  const today = occurrenceDate === toISODate(new Date());
  const row = document.createElement('li');
  row.className = 'overview-payment';
  row.innerHTML = `
    <time datetime="${escapeHtml(occurrenceDate)}" class="${today ? 'is-today' : ''}">${today ? 'Hoy' : date.slice(0, 5)}</time>
    <span>${escapeHtml(expense.description)}</span>
    <strong>${formatMoney(expense.amount)}</strong>`;
  return row;
}

function renderPayments() {
  const days = State.getSettings().remindersDaysAhead || DEFAULT_REMINDERS_DAYS_AHEAD;
  const rows = upcomingUnpaidExpenses(days);
  const card = document.createElement('section');
  card.className = 'card overview-payments';
  card.innerHTML = `
    <div class="overview-row">
      <h2 class="card-title">Próximos pagos</h2>
      <a class="overview-link" href="#/calendario">Calendario ${iconMarkup('chevron-right', { size: 16 })}</a>
    </div>
    <p class="overview-caption">${rows.length ? 'Sin marcar como pagados' : 'Sin pagos pendientes'} · Próximos ${escapeHtml(days)} días</p>`;
  if (rows.length) {
    const list = document.createElement('ul');
    list.append(...rows.slice(0, 3).map(paymentRow));
    card.appendChild(list);
    if (rows.length > 3) {
      const more = document.createElement('details');
      more.innerHTML = `<summary>${rows.length === 4 ? 'Otro pago' : `Otros ${rows.length - 3} pagos`}</summary><ul></ul>`;
      more.querySelector('ul').append(...rows.slice(3).map(paymentRow));
      card.appendChild(more);
    }
  }
  card.appendChild(renderUpcomingMovements());
  return card;
}

// La agenda incluye también los ingresos y los gastos que ya se marcaron como pagados.
function renderUpcomingMovements() {
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  const end = new Date(start);
  end.setDate(end.getDate() + UPCOMING_WINDOW_DAYS);
  const entries = [];
  for (const collection of ['incomes', 'expenses']) {
    const isIncome = collection === 'incomes';
    const categories = State.getCollection(isIncome ? 'incomeTypes' : 'expenseCategories');
    State.getCollection(collection).forEach((item) => {
      getOccurrencesInRange(item, start, end).forEach((date) => {
        const categoryId = isIncome ? item.incomeTypeId : item.categoryId;
        const category = categories.find((c) => c.id === categoryId)?.name || 'Sin categoría';
        entries.push({ item, date, isIncome, category });
      });
    });
  }
  const details = document.createElement('details');
  details.innerHTML = `<summary>Próximos movimientos · ${UPCOMING_WINDOW_DAYS} días</summary>`;
  if (!entries.length) {
    details.insertAdjacentHTML('beforeend', '<p class="overview-caption">Sin movimientos programados.</p>');
  }
  entries.sort((a, b) => a.date - b.date).slice(0, UPCOMING_LIMIT).forEach(({ item, date, isIncome, category }) => {
    const row = document.createElement('div');
    row.className = 'movement-row';
    row.innerHTML = `
      <div class="movement-row__body">
        <div class="movement-row__title">${escapeHtml(item.description)}</div>
        <div class="movement-row__subtitle">${escapeHtml(category)} · ${formatDateShort(date)}${item.frequency !== 'once' ? ` · ${escapeHtml(frequencyLabel(item.frequency))}` : ''}</div>
      </div>
      <span class="movement-row__amount${isIncome ? ' movement-row__amount--income' : ''}">${isIncome ? '+' : '−'}${formatMoney(item.amount)}</span>`;
    details.appendChild(row);
  });
  return details;
}

function renderBudgets(period) {
  const budgets = document.createElement('div');
  budgets.className = 'overview-stack';
  const monthly = BudgetRepository.find('monthly');
  const grocery = BudgetRepository.find('grocery');
  const mandado = mandadoTotal(period);
  if (monthly) budgets.appendChild(renderProgressCard('Presupuesto mensual', budgetProgress(monthly, period), { icon: 'target' }));
  if (mandado !== null) {
    budgets.appendChild(grocery
      ? renderProgressCard('Mandado del mes', budgetProgress(grocery, period), { icon: 'cart', amountFirst: true })
      : renderStatCard('Mandado del mes', formatMoney(mandado), { icon: 'cart' }));
  } else if (grocery) {
    budgets.insertAdjacentHTML('beforeend', '<a class="card overview-link" href="#/configuracion">Elige la categoría de mandado para ver tu avance</a>');
  }
  return budgets;
}

export function renderDashboardModule(container) {
  const settings = State.getSettings();
  const now = new Date();
  let year = settings.selectedYear ?? now.getFullYear();
  let month = settings.selectedMonth ?? now.getMonth();
  const charts = [];
  const root = document.createElement('div');
  root.className = 'module-view overview overview-home';
  container.appendChild(root);

  function destroyCharts() {
    charts.forEach((chart) => chart.destroy());
    charts.length = 0;
  }

  function render() {
    destroyCharts();
    root.replaceChildren();
    const period = { type: 'month', date: new Date(year, month, 1) };
    const hasMovements = State.getCollection('incomes').length > 0 || State.getCollection('expenses').length > 0;
    const header = document.createElement('div');
    header.className = 'overview-header';
    header.innerHTML = '<h2 class="section-title">Resumen mensual</h2>';
    const monthNav = renderMonthYearNav({
      month, year, onChange: (m, y) => {
        month = m;
        year = y;
        State.setSettings({ selectedMonth: month, selectedYear: year });
        render();
      },
    });
    header.appendChild(monthNav);
    const main = document.createElement('div');
    main.className = 'overview-pair';
    const current = document.createElement('div');
    current.className = 'overview-stack';
    current.append(renderWeek(), renderShopping());
    main.append(renderBalance(period, hasMovements, render), current);
    const upcoming = document.createElement('div');
    upcoming.className = 'overview-pair';
    if (hasMovements) upcoming.appendChild(renderPayments());
    const budgets = renderBudgets(period);
    if (budgets.childElementCount) upcoming.appendChild(budgets);
    root.append(header, main);
    // El mes del resumen sube a la barra global cuando hay espacio (header-controls.js).
    setHeaderControls(monthNav, { root });
    if (upcoming.childElementCount) root.appendChild(upcoming);
    if (!hasMovements) return;
    const heading = document.createElement('div');
    heading.className = 'overview-row';
    heading.innerHTML = `<h2 class="section-title">${MONTH_NAMES[month]} ${escapeHtml(year)}</h2>
      <a class="overview-link" href="#/reportes">Ver reportes ${iconMarkup('chevron-right', { size: 16 })}</a>`;
    const grid = document.createElement('div');
    grid.className = 'charts-grid';
    root.append(heading, grid);
    renderTrendChart(grid, period, charts, 'bar');
    renderWeeklyChart(grid, period, charts);
    renderCategoryChart(grid, period, charts);
    renderIncomeChart(grid, period, charts);
  }

  render();
  return destroyCharts;
}
