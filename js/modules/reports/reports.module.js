import State from '../../core/state.js';
import { totalIncome, totalExpenses, mandadoTotal, previousPeriod, balance, getPeriodRange } from '../../services/financeService.js';
import { renderEmptyState } from '../../components/empty-state.js';
import { escapeHtml } from '../../core/validators.js';
import { renderStatCard } from '../../components/stat-card.js';
import { renderMonthYearNav } from '../../components/month-year-nav.js';
import { setHeaderControls, getHeaderControls } from '../../components/header-controls.js';
import { formatMoney, kpiDelta } from '../../core/currency.js';
import { spendingChanges } from '../../services/budgetPlanService.js';
import { toISODate, parseFlexibleDate, formatDateShort } from '../../core/dates.js';
import { renderCategoryChart, renderIncomeChart, renderTrendChart } from './reports-charts.js';
import {
  renderTopProducts, renderPriceEvolutionSection, renderCheapestStores, renderSavingsSection,
} from './reports-grocery-insights.js';

const PERIOD_LABELS = { week: 'Semana', month: 'Mes', year: 'Año' };

export function renderReportsModule(container) {
  const settings = State.getSettings();
  const now = new Date();
  let periodType = settings.reportsPeriodType || 'month';
  let year = settings.reportsYear ?? now.getFullYear();
  let month = settings.reportsMonth ?? now.getMonth();
  let weekReferenceDate = settings.reportsWeekDate ? parseFlexibleDate(settings.reportsWeekDate) : now;
  const priceEvolutionState = { selectedPriceProductId: null };
  let charts = [];

  const root = document.createElement('div');
  root.className = 'module-view overview overview-reports';
  container.appendChild(root);

  const live = document.createElement('div');
  live.className = 'visually-hidden';
  live.setAttribute('role', 'status');
  live.setAttribute('aria-live', 'polite');

  function destroyCharts() {
    charts.forEach((chart) => chart.destroy());
    charts = [];
  }

  function persist() {
    State.setSettings({
      reportsPeriodType: periodType,
      reportsYear: year,
      reportsMonth: month,
      reportsWeekDate: toISODate(weekReferenceDate),
    });
  }

  function currentPeriod() {
    if (periodType === 'week') return { type: 'week', date: weekReferenceDate };
    if (periodType === 'year') return { type: 'year', date: new Date(year, 0, 1) };
    return { type: 'month', date: new Date(year, month, 1) };
  }

  function render() {
    destroyCharts();
    root.replaceChildren();
    const period = currentPeriod();
    const [start, end] = getPeriodRange(period);
    const heading = document.createElement('div');
    heading.className = 'reports-head';
    heading.innerHTML = `<h2 class="reports-head__title">${PERIOD_LABELS[period.type]}</h2>
      <p class="reports-head__range">Del ${escapeHtml(formatDateShort(start))} al ${escapeHtml(formatDateShort(end))}</p>`;
    const controls = renderPeriodSelector();
    root.append(live, heading, controls);
    // Tipo de periodo + mes/semana/año suben a la barra global cuando hay espacio (header-controls.js).
    setHeaderControls(controls, { root });
    // La región aria-live persiste entre renders para que el lector anuncie el nuevo periodo.
    live.textContent = '';
    setTimeout(() => { live.textContent = `Reporte de ${PERIOD_LABELS[period.type].toLowerCase()}, del ${formatDateShort(start)} al ${formatDateShort(end)}`; }, 50);

    if (State.getCollection('incomes').length || State.getCollection('expenses').length) {
      root.appendChild(renderSummary(period));
      const changes = spendingChanges(period);
      if (changes) root.appendChild(renderSpendingChanges(period, changes));
      root.appendChild(sectionTitle('Gráficas', 'Ingresos y gastos del periodo y de los anteriores.'));
      const grid = document.createElement('div');
      grid.className = 'charts-grid';
      root.appendChild(grid);
      renderTrendChart(grid, period, charts);
      renderCategoryChart(grid, period, charts);
      renderIncomeChart(grid, period, charts);
    } else {
      root.appendChild(renderEmptyState({
        iconMarkup: 'bar-chart',
        title: 'Aún no hay movimientos',
        message: 'Registra un ingreso o gasto para comparar periodos.',
        action: { label: 'Ir a Movimientos', href: '#/movimientos' },
      }));
    }

    root.appendChild(sectionTitle('Mandado', 'Productos y ahorro de las listas de este periodo.'));
    const grocery = document.createElement('div');
    grocery.className = 'overview-insights';
    grocery.append(renderTopProducts(period), renderSavingsSection(period));
    root.appendChild(grocery);
    root.appendChild(sectionTitle('Precios y tiendas', 'Todo tu historial, sin el filtro de fechas.'));
    renderPriceEvolutionSection(root, priceEvolutionState, charts, () => {
      render();
      root.querySelector('#reportsPriceProduct')?.focus({ preventScroll: true });
    });
    root.appendChild(renderCheapestStores());
  }

  function renderSpendingChanges(period, { leading, hasHistory, changes }) {
    const card = document.createElement('section');
    card.className = 'card reports-changes';
    const [from, to] = getPeriodRange(previousPeriod(period));
    const comparison = `${formatDateShort(from)} – ${formatDateShort(to)}`;
    card.innerHTML = `
      <div>
        <h3>Mayor gasto por categoría</h3>
        <p class="reports-changes__lead">${escapeHtml(leading.category.name)} · ${formatMoney(leading.total)}</p>
        <p class="overview-caption">${escapeHtml(leading.percentLabel)} de los gastos del periodo, incluidos los programados.</p>
      </div>
      <div class="reports-changes__detail">
        <h3>Cambios por categoría</h3>
        <p class="overview-caption">Comparación con ${escapeHtml(comparison)}</p>
      </div>`;
    const detail = card.querySelector('.reports-changes__detail');
    if (!changes.length) {
      const note = document.createElement('p');
      note.textContent = hasHistory ? 'Los importes por categoría se mantuvieron iguales.' : 'El periodo anterior no tiene gastos para comparar.';
      detail.appendChild(note);
      return card;
    }
    function renderRows(rows) {
      const list = document.createElement('ul');
      list.innerHTML = rows.map(({ category, previous, total, difference }) => `
        <li>
          <span>${escapeHtml(category.name)}
            <small>De ${formatMoney(previous)} a ${formatMoney(total)}</small>
          </span>
          <strong>${formatMoney(Math.abs(difference))} ${difference > 0 ? 'más' : 'menos'}</strong>
        </li>`).join('');
      return list;
    }
    detail.appendChild(renderRows(changes.slice(0, 3)));
    if (changes.length > 3) {
      const more = document.createElement('details');
      more.innerHTML = `<summary>Otros cambios (${changes.length - 3})</summary>`;
      more.appendChild(renderRows(changes.slice(3)));
      detail.appendChild(more);
    }
    return card;
  }

  function sectionTitle(title, caption) {
    const wrap = document.createElement('div');
    wrap.className = 'reports-section';
    wrap.innerHTML = `<h2 class="section-title">${escapeHtml(title)}</h2><p class="overview-caption">${escapeHtml(caption)}</p>`;
    return wrap;
  }

  // ---------- Selector de periodo (Semana / Mes / Año) ----------

  function renderPeriodSelector() {
    const card = document.createElement('div');
    card.className = 'card overview-filters';

    const toggle = document.createElement('div');
    toggle.className = 'filter-switch overview-filters__toggle';
    toggle.setAttribute('role', 'group');
    toggle.setAttribute('aria-label', 'Periodo del reporte');
    Object.entries(PERIOD_LABELS).forEach(([type, label]) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'filter-switch__button';
      btn.textContent = label;
      btn.setAttribute('aria-pressed', String(periodType === type));
      btn.addEventListener('click', () => {
        if (periodType === type) return;
        periodType = type;
        persist();
        render();
        getHeaderControls()?.querySelector('.overview-filters__toggle [aria-pressed="true"]')?.focus({ preventScroll: true });
      });
      toggle.appendChild(btn);
    });
    card.appendChild(toggle);

    if (periodType === 'month') {
      card.appendChild(renderMonthYearNav({
        month, year, onChange: (m, y) => { month = m; year = y; persist(); render(); },
      }));
    } else if (periodType === 'week') {
      const wrap = document.createElement('div');
      wrap.className = 'flex items-center gap-sm';
      wrap.innerHTML = `<label for="reportsWeekInput" style="margin:0;">Fecha de la semana</label><input type="date" id="reportsWeekInput" value="${toISODate(weekReferenceDate)}">`;
      wrap.querySelector('input').addEventListener('change', (e) => {
        if (e.target.value) { weekReferenceDate = parseFlexibleDate(e.target.value); persist(); render(); }
      });
      card.appendChild(wrap);
    } else {
      const wrap = document.createElement('div');
      wrap.className = 'flex items-center gap-sm';
      wrap.innerHTML = `<label for="reportsYearInput" style="margin:0;">Año</label><input type="number" inputmode="numeric" id="reportsYearInput" step="1">`;
      wrap.querySelector('input').value = year;
      wrap.querySelector('input').addEventListener('change', (e) => {
        const parsed = Number(e.target.value);
        if (e.target.value && Number.isInteger(parsed)) { year = parsed; persist(); render(); }
        else e.target.value = year;
      });
      card.appendChild(wrap);
    }

    return card;
  }

  // ---------- Resumen (ingresos, gastos, balance, mandado) ----------

  function renderSummary(period) {
    const income = totalIncome(period);
    const expense = totalExpenses(period);
    const mandado = mandadoTotal(period);
    const prev = previousPeriod(period);
    const net = balance(period);
    const deltaLabel = `vs ${PERIOD_LABELS[period.type].toLowerCase()} anterior`;

    const grid = document.createElement('div');
    grid.className = 'stats-grid';
    grid.setAttribute('role', 'group');
    grid.setAttribute('aria-label', 'Resumen del periodo');
    grid.appendChild(renderStatCard('Ingresos', formatMoney(income), {
      icon: 'trending-up', iconTone: 'success', delta: kpiDelta(income, totalIncome(prev), { label: deltaLabel }),
    }));
    grid.appendChild(renderStatCard('Gastos', formatMoney(expense), {
      icon: 'trending-down', iconTone: 'danger', delta: kpiDelta(expense, totalExpenses(prev), { invert: true, label: deltaLabel }),
    }));
    grid.appendChild(renderStatCard('Saldo', formatMoney(net), {
      icon: 'bank', hero: true,
      delta: kpiDelta(net, balance(prev), { label: deltaLabel }),
    }));
    if (mandado !== null) grid.appendChild(renderStatCard('Mandado', formatMoney(mandado), { icon: 'cart' }));
    return grid;
  }

  render();

  return () => destroyCharts();
}
