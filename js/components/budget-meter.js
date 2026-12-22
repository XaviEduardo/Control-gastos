// Medidor de presupuesto con estado semántico (dentro / cerca del límite / excedido). El estado
// siempre lleva texto e icono, no solo color. `progress` viene de budgetService.budgetProgress y
// el estado de budgetService.budgetStatus: aquí solo se presenta.

import { iconMarkup } from './icons.js';
import { formatMoney, formatPercent } from '../core/currency.js';
import { budgetStatus } from '../services/budgetService.js';
import { escapeHtml } from '../core/validators.js';

const STATUS_ICON = { ok: 'check', warning: 'alert-triangle', over: 'alert-triangle' };

export function renderBudgetMeter({ title, icon = 'target', progress, actions, tag = 'article' }) {
  const status = budgetStatus(progress);
  const finite = Number.isFinite(progress.percentUsed);
  const pct = finite ? Math.round(progress.percentUsed * 100) : 100;
  const pctText = finite ? formatPercent(progress.percentUsed) : '100%+';
  const remainingText = progress.remaining < 0
    ? `Excedido por ${formatMoney(Math.abs(progress.remaining))}`
    : `Quedan ${formatMoney(progress.remaining)}`;

  const card = document.createElement(tag);
  card.className = `pv-meter pv-meter--${status.tone}`;
  card.innerHTML = `
    <div class="pv-meter__head">
      <span class="pv-meter__icon" aria-hidden="true">${iconMarkup(icon, { size: 18 })}</span>
      <h3 class="pv-meter__title">${escapeHtml(title)}</h3>
      <span class="pv-badge pv-badge--${status.tone}">${iconMarkup(STATUS_ICON[status.tone], { size: 14 })}${status.label}</span>
    </div>
    <div class="pv-meter__values">
      <strong class="pv-meter__spent">${formatMoney(progress.spent)}</strong>
      <span class="pv-meter__limit">de ${formatMoney(progress.amount)} · ${pctText}</span>
    </div>
    <div class="progress-bar" role="progressbar" aria-label="${escapeHtml(title)}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.min(pct, 100)}" aria-valuetext="${escapeHtml(`${pctText} usado. ${status.label}. ${remainingText}`)}">
      <div class="progress-bar__fill${status.tone === 'over' ? ' progress-bar__fill--over' : status.tone === 'warning' ? ' progress-bar__fill--warning' : ''}" style="width:${Math.min(pct, 100)}%"></div>
    </div>
    <p class="pv-meter__remaining">${remainingText}</p>`;
  if (actions) {
    actions.classList.add('pv-meter__actions');
    card.appendChild(actions);
  }
  return card;
}

/** Tarjeta de un presupuesto aún sin configurar, con su acción. */
export function renderBudgetPlaceholder({ title, icon = 'target', message, actions }) {
  const card = document.createElement('article');
  card.className = 'pv-meter pv-meter--empty';
  card.innerHTML = `
    <div class="pv-meter__head">
      <span class="pv-meter__icon" aria-hidden="true">${iconMarkup(icon, { size: 18 })}</span>
      <h3 class="pv-meter__title">${escapeHtml(title)}</h3>
    </div>
    <p class="text-secondary">${escapeHtml(message)}</p>`;
  if (actions) {
    actions.classList.add('pv-meter__actions');
    card.appendChild(actions);
  }
  return card;
}
