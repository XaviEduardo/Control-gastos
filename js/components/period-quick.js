// Pieza rápida de Semana y Mes: "cuánto me queda por gastar" en grande. Recibe datos ya
// calculados (budgetPlanService.leftToSpend). El alta rápida vive en la barra global (quick-add.js).

import { iconMarkup } from './icons.js';
import { escapeHtml } from '../core/validators.js';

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
