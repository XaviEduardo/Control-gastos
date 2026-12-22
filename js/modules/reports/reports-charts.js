// Gráficas compartidas por Inicio y Reportes. El HTML adjunto permite consultar
// los mismos importes sin ratón, lector de canvas ni identificación por color.
import { totalIncome, totalExpenses, expensesByCategory, incomeByType, getPeriodRange, previousPeriod } from '../../services/financeService.js';
import { MONTH_NAMES, startOfWeek, formatDateShort } from '../../core/dates.js';
import { formatMoney, getCurrency } from '../../core/currency.js';
import { escapeHtml } from '../../core/validators.js';
import { getChartPalette, getChartOptions } from '../../core/chart-theme.js';
import { shareOfTotal, describeDistribution, describeSeries } from '../../services/chartSummaryService.js';

// Formas distintas por serie: la identificación no depende solo del color.
const POINT_STYLES = ['circle', 'rectRot', 'triangle', 'rect', 'star', 'crossRot', 'rectRounded', 'cross'];
const DASHES = [[], [7, 4], [2, 4], [10, 4, 2, 4]];

function chartCard(grid, title, note) {
  const card = document.createElement('section');
  card.className = 'card chart-card';
  card.innerHTML = `<h3 class="card-title">${escapeHtml(title)}</h3>
    <p class="overview-caption">${escapeHtml(note)}</p>`;
  grid.appendChild(card);
  return card;
}

function mountChart(card, charts, config, description = '') {
  // Chart.js mide el contenedor al crearse. Debe estar ya en el documento. El contenedor es
  // una imagen con descripción textual; los importes completos se ofrecen además en lista/tabla.
  const wrap = document.createElement('div');
  wrap.className = 'chart-wrapper';
  if (description) { wrap.setAttribute('role', 'img'); wrap.setAttribute('aria-label', description); }
  wrap.innerHTML = '<canvas aria-hidden="true"></canvas>';
  card.appendChild(wrap);
  config.options.font = { ...(config.options.font || {}), size: 12 };
  config.options.animation = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? false : { duration: 320 };
  charts.push(new Chart(wrap.querySelector('canvas').getContext('2d'), config));
}

function renderDistribution(grid, charts, title, entries, emptyText) {
  const rows = shareOfTotal(entries);
  const card = chartCard(grid, title, rows.length ? 'De mayor a menor' : emptyText);
  if (!rows.length) return;
  const palette = getChartPalette();
  const colors = rows.map((_, index) => palette[index % palette.length]);
  const options = getChartOptions({ legend: false });
  delete options.scales;
  options.cutout = '65%';
  options.plugins.tooltip.callbacks = {
    label: (ctx) => `${formatMoney(ctx.raw)} (${rows[ctx.dataIndex]?.percentLabel || ''})`,
  };
  const body = document.createElement('div');
  body.className = 'overview-distribution';
  card.appendChild(body);
  mountChart(body, charts, {
    type: 'doughnut', options,
    data: {
      labels: rows.map((row) => row.name),
      datasets: [{ data: rows.map((row) => row.total), backgroundColor: colors, borderWidth: 2 }],
    },
  }, describeDistribution(title, rows, formatMoney));
  const list = document.createElement('ol');
  list.className = 'breakdown-list';
  rows.forEach((row, index) => {
    const item = document.createElement('li');
    item.innerHTML = `<span>${escapeHtml(row.name)}</span><strong>${formatMoney(row.total)} · ${row.percentLabel}</strong>`;
    item.style.setProperty('--series-color', colors[index]);
    list.appendChild(item);
  });
  body.appendChild(list);
}

export function renderCategoryChart(grid, period, charts) {
  const entries = expensesByCategory(period).map(({ category, total }) => ({ name: category.name, total }));
  renderDistribution(grid, charts, 'Gastos por categoría', entries, 'Sin gastos en este periodo.');
}

export function renderIncomeChart(grid, period, charts) {
  const entries = incomeByType(period).map(({ type, total }) => ({ name: type.name, total }));
  renderDistribution(grid, charts, 'Ingresos por fuente', entries, 'Sin ingresos en este periodo.');
}

function renderValues(labels, datasets, unit) {
  const details = document.createElement('details');
  details.className = 'overview-values';
  details.innerHTML = '<summary>Ver datos de la gráfica</summary>';
  const list = document.createElement('ul');
  list.className = 'breakdown-list';
  labels.forEach((label, i) => {
    datasets.forEach((series) => {
      if (series.data[i] == null) return;
      const entry = document.createElement('li');
      entry.innerHTML = `<span>${escapeHtml(label)} · ${escapeHtml(series.label)}</span>
        <strong>${formatMoney(series.data[i])}${unit ? `/${escapeHtml(unit)}` : ''}</strong>`;
      list.appendChild(entry);
    });
  });
  details.appendChild(list);
  return details;
}

export function renderSeries(card, charts, { labels, datasets, type = 'line', unit = '', title = 'Gráfica' }) {
  const options = getChartOptions({ yBeginAtZero: true, legend: datasets.length > 1 });
  options.interaction = { intersect: false, mode: 'index' };
  options.plugins.legend.labels.pointStyleWidth = 12;
  options.plugins.legend.labels.boxHeight = 8;
  options.plugins.tooltip.callbacks = {
    label: ({ dataset, raw }) => `${dataset.label}: ${formatMoney(raw)}${unit ? `/${unit}` : ''}`,
  };
  options.scales.x.grid.display = false;
  options.scales.x.ticks.maxRotation = 0;
  options.scales.x.ticks.maxTicksLimit = 7;
  const axis = new Intl.NumberFormat('es-MX', {
    style: 'currency', currency: getCurrency(), notation: 'compact', minimumFractionDigits: 0, maximumFractionDigits: 2,
  });
  options.scales.y.ticks.callback = (value) => axis.format(value);
  options.scales.y.ticks.maxTicksLimit = 5;
  const styled = datasets.map((set, i) => ({
    pointStyle: POINT_STYLES[i % POINT_STYLES.length],
    borderDash: type === 'line' ? DASHES[i % DASHES.length] : undefined,
    ...set,
  }));
  const unitText = unit ? ` por ${unit}` : '';
  const describe = (value) => `${formatMoney(value)}${unitText}`;
  mountChart(card, charts, { type, options, data: { labels, datasets: styled } },
    describeSeries(title, labels, datasets, describe));
  card.appendChild(renderValues(labels, datasets, unit));
}

function series(label, data, color) {
  return {
    label, data, borderColor: color, backgroundColor: color,
    maxBarThickness: 24, borderRadius: 4, borderWidth: 2, pointRadius: 3, pointHoverRadius: 5,
  };
}

function periodLabel(period) {
  if (period.type === 'week') return formatDateShort(startOfWeek(period.date));
  if (period.type === 'year') return String(period.date.getFullYear());
  return `${MONTH_NAMES[period.date.getMonth()].slice(0, 3)} ${String(period.date.getFullYear()).slice(-2)}`;
}

export function renderTrendChart(grid, period, charts, type = 'line') {
  const periods = [period];
  const count = period.type === 'year' ? 5 : 6;
  while (periods.length < count) periods.unshift(previousPeriod(periods[0]));
  const palette = getChartPalette();
  const datasets = [
    series('Ingresos', periods.map(totalIncome), palette[1]),
    series('Gastos', periods.map(totalExpenses), palette[3]),
  ];
  const labels = periods.map(periodLabel);
  const hasData = datasets.some((dataset) => dataset.data.some((amount) => amount !== 0));
  const note = period.type === 'week' ? 'Inicio de semana · ' : '';
  const card = chartCard(grid, 'Ingresos y gastos', hasData
    ? `${note}${labels[0]} – ${labels[labels.length - 1]}` : 'Sin movimientos en estos periodos.');
  if (hasData) renderSeries(card, charts, { type, labels, datasets, title: 'Ingresos y gastos' });
}

export function renderWeeklyChart(grid, period, charts) {
  const [start, end] = getPeriodRange(period);
  const labels = [];
  const amounts = [];
  for (const date = startOfWeek(start); date <= end; date.setDate(date.getDate() + 7)) {
    labels.push(formatDateShort(date).slice(0, 5));
    amounts.push(totalExpenses({ type: 'week', date }));
  }
  const hasData = amounts.some((amount) => amount !== 0);
  const card = chartCard(grid, 'Gastos por semana', hasData
    ? 'Semanas completas de lunes a domingo · Fecha de inicio' : 'Sin gastos en estas semanas.');
  if (hasData) renderSeries(card, charts, { labels, datasets: [series('Gastos', amounts, getChartPalette()[3])], title: 'Gastos por semana' });
}
