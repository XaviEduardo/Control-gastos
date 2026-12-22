// Piezas de presentación compartidas por Semana y Mes: resumen del periodo (ingresos, gastos,
// balance), medidor de "% de ingreso usado" y desglose de gasto por categoría. Reciben datos ya
// calculados por services/periodViewService.js; aquí solo se pintan.

import { iconMarkup } from './icons.js';
import { formatMoney, formatPercent } from '../core/currency.js';
import { escapeHtml } from '../core/validators.js';

function deltaMarkup(delta) {
  if (!delta) return '';
  const colorKey = delta.tone === 'positive' ? 'up' : delta.tone === 'negative' ? 'down' : delta.direction;
  const cls = colorKey === 'up' ? ' pv-delta--good' : colorKey === 'down' ? ' pv-delta--bad' : '';
  const arrow = delta.direction === 'up' ? 'arrow-up-right' : delta.direction === 'down' ? 'arrow-down-right' : '';
  return `<span class="pv-delta${cls}">${arrow ? iconMarkup(arrow, { size: 13 }) : ''}${escapeHtml(delta.text)}</span>`;
}

/** Resumen del periodo. `deltas` (opcional): { income, expense, balance } de kpiDelta().
 * `extras` (opcional): [{ label, value }] para métricas secundarias (mandado, promedio…). */
export function renderPeriodSummary({ label, income, expense, balance, deltas = {}, extras = [] }) {
  const wrap = document.createElement('section');
  wrap.className = 'pv-summary';
  wrap.setAttribute('aria-label', `Resumen de ${label}`);
  const negative = balance < 0;
  wrap.innerHTML = `
    <div class="movements-summary">
      <div class="movements-summary__item">
        <span class="movements-summary__label">${iconMarkup('trending-up', { size: 14 })}Ingresos</span>
        <strong class="movements-summary__value movements-summary__value--income">${formatMoney(income)}</strong>
        ${deltaMarkup(deltas.income)}
      </div>
      <div class="movements-summary__item">
        <span class="movements-summary__label">${iconMarkup('trending-down', { size: 14 })}Gastos</span>
        <strong class="movements-summary__value movements-summary__value--expense">${formatMoney(expense)}</strong>
        ${deltaMarkup(deltas.expense)}
      </div>
      <div class="movements-summary__item movements-summary__item--balance">
        <span class="movements-summary__label">${iconMarkup('bank', { size: 14 })}Balance${negative ? ' · en déficit' : ''}</span>
        <strong class="movements-summary__value${negative ? ' movements-summary__value--negative' : ''}">${formatMoney(balance)}</strong>
        ${deltaMarkup(deltas.balance)}
      </div>
      ${extras.length ? `<div class="pv-extras">${extras.map((e) => `<span class="pv-extras__item"><span class="pv-extras__label">${escapeHtml(e.label)}</span> <strong>${escapeHtml(e.value)}</strong></span>`).join('')}</div>` : ''}
    </div>`;
  return wrap;
}

/** "% de ingreso utilizado": barra + texto (nunca solo color). `ratio` null = sin ingresos. */
export function renderIncomeUsage(ratio, periodWord) {
  const card = document.createElement('section');
  card.className = 'card pv-card';
  if (ratio === null) {
    card.innerHTML = `<h3 class="pv-card__title">Ingreso utilizado</h3><p class="text-muted">Sin ingresos registrados ${escapeHtml(periodWord)}.</p>`;
    return card;
  }
  const pct = Math.round(ratio * 100);
  const over = pct > 100;
  card.innerHTML = `
    <h3 class="pv-card__title">Ingreso utilizado</h3>
    <div class="pv-usage__row"><strong class="pv-usage__value">${formatPercent(ratio)}</strong><span class="text-secondary">de tus ingresos ${escapeHtml(periodWord)}</span></div>
    <div class="progress-bar" role="progressbar" aria-label="Ingreso utilizado" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.min(pct, 100)}" aria-valuetext="${pct}% de tus ingresos">
      <div class="progress-bar__fill${over ? ' progress-bar__fill--over' : ''}" style="width:${Math.min(pct, 100)}%"></div>
    </div>
    ${over ? `<p class="pv-note pv-note--over">${iconMarkup('alert-triangle', { size: 16 })}El gasto superó el ingreso ${escapeHtml(periodWord)}.</p>` : ''}`;
  return card;
}

/** Desglose por categoría (de categoryShares()): nombre, monto, % y barra. */
export function renderCategoryShare({ title, data, emptyText, action }) {
  const card = document.createElement('section');
  card.className = 'card pv-card';
  const heading = document.createElement('h3');
  heading.className = 'pv-card__title';
  heading.textContent = title;
  card.appendChild(heading);
  if (!data.rows.length) {
    const p = document.createElement('p');
    p.className = 'text-muted';
    p.textContent = emptyText;
    card.appendChild(p);
    if (action) card.appendChild(action);
    return card;
  }
  const list = document.createElement('ul');
  list.className = 'pv-share';
  list.setAttribute('aria-label', title);
  list.innerHTML = data.rows.map((row) => `
    <li class="pv-share__item">
      <div class="pv-share__top"><span class="pv-share__name">${escapeHtml(row.name)}</span><span class="pv-share__amount">${formatMoney(row.total)}</span><span class="pv-share__pct">${formatPercent(row.share)}</span></div>
      <div class="progress-bar pv-share__bar" aria-hidden="true"><div class="progress-bar__fill" style="width:${Math.max(2, Math.round(row.share * 100))}%"></div></div>
    </li>`).join('');
  card.appendChild(list);
  const foot = document.createElement('p');
  foot.className = 'pv-share__total text-secondary';
  foot.textContent = `Total: ${formatMoney(data.total)}`;
  card.appendChild(foot);
  const link = document.createElement('a');
  link.className = 'overview-link pv-share__link';
  link.href = '#/presupuesto';
  link.textContent = 'Ajustar presupuesto por categoría';
  card.appendChild(link);
  return card;
}
