// Piezas rápidas de Semana y Mes: "cuánto me queda por gastar" en grande y botones para registrar
// ingreso/gasto sin salir de la pantalla. Reciben datos ya calculados (budgetPlanService.leftToSpend).

import { periodEntryDate } from '../services/periodViewService.js';
import { iconMarkup } from './icons.js';
import { escapeHtml } from '../core/validators.js';
import { openMovementForm } from '../modules/shared/movement-form.js';

/** `left` = leftToSpend(period) o null (sin límite definido para el periodo). */
export function renderLeftToSpend(left, periodWord) {
  const card = document.createElement('section');
  if (!left) {
    card.className = 'pv-left';
    card.innerHTML = `
      <p class="pv-left__text">¿Cuánto puedes gastar ${escapeHtml(periodWord)}?</p>
      <p class="pv-left__sub">Define un límite y aquí verás cuánto te queda.</p>
      <a class="btn btn--secondary" href="#/presupuesto">${iconMarkup('target', { size: 16 })}Definir presupuesto</a>`;
    return card;
  }
  card.className = `pv-left${left.tone === 'over' ? ' pv-left--over' : left.tone === 'warning' ? ' pv-left--warning' : ''}`;
  card.setAttribute('aria-live', 'polite');
  card.innerHTML = `
    <p class="pv-left__text">${escapeHtml(left.text)}</p>
    <p class="pv-left__sub"><a class="overview-link" href="#/presupuesto">Ajustar presupuesto</a></p>`;
  return card;
}

/** Botones "Ingreso" / "Gasto": abren el formulario rápido y llaman `onSaved` al guardar. */
export function renderQuickActions(onSaved, period) {
  const row = document.createElement('div');
  row.className = 'pv-quick';
  [['income', 'Registrar ingreso', 'btn--secondary'], ['expense', 'Registrar gasto', 'btn--primary']].forEach(([type, label, cls]) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `btn ${cls}`;
    btn.dataset.addMovement = type;
    btn.innerHTML = `${iconMarkup('plus', { size: 16 })}${label}`;
    btn.addEventListener('click', () => openMovementForm({ type, quick: true, defaultDate: period ? periodEntryDate(period) : undefined, onSaved }));
    row.appendChild(btn);
  });
  return row;
}
