// Encabezado de periodo para Semana y Mes: título, periodo actual (región aria-live), navegación
// anterior/siguiente, "Hoy" y selector de fecha/mes. Se crea una vez y se actualiza con
// update(): así el foco no se pierde al navegar y el cambio de periodo se anuncia a lectores
// de pantalla. Solo presenta: las fechas y el cálculo del periodo llegan de quien lo usa.

import { iconMarkup } from './icons.js';
import { generateId } from '../core/id.js';
import { MONTH_NAMES } from '../core/dates.js';
import { escapeHtml } from '../core/validators.js';

/**
 * @param {object} opts { eyebrow, title, prevLabel, nextLabel, todayLabel, pickerSummary,
 *   picker: {kind:'date', id?, label, onChange(dateStr)} | {kind:'month', onChange(month, year)},
 *   onPrev, onNext, onToday }
 * @returns {{ element: HTMLElement, update(state) }} update({ label, caption, isCurrent, pickerValue })
 *   pickerValue: dateStr (kind 'date') o { month, year } (kind 'month').
 */
export function createPeriodHeader({
  eyebrow = 'Finanzas', title, prevLabel, nextLabel, pickerSummary, picker, onPrev, onNext, onToday,
}) {
  const uid = generateId();
  const element = document.createElement('section');
  element.className = 'pv-head';
  element.innerHTML = `
    <div class="pv-head__titles">
      <div class="dashboard-header__eyebrow">${escapeHtml(eyebrow)}</div>
      <h2 class="dashboard-header__title">${escapeHtml(title)}</h2>
    </div>
    <div class="pv-period card">
      <div class="pv-period__nav">
        <button type="button" class="btn btn--icon btn--ghost" data-period-prev title="${escapeHtml(prevLabel)}" aria-label="${escapeHtml(prevLabel)}">${iconMarkup('chevron-left', { size: 18 })}</button>
        <div class="pv-period__label" role="status" aria-live="polite" aria-atomic="true">
          <strong data-period-label></strong>
          <span class="pv-period__caption" data-period-caption></span>
        </div>
        <button type="button" class="btn btn--icon btn--ghost" data-period-next title="${escapeHtml(nextLabel)}" aria-label="${escapeHtml(nextLabel)}">${iconMarkup('chevron-right', { size: 18 })}</button>
        <button type="button" class="btn btn--secondary pv-period__today" data-period-today hidden>Hoy</button>
      </div>
      <details class="period-picker">
        <summary>${escapeHtml(pickerSummary)}</summary>
        <div class="period-nav__jump" data-picker></div>
      </details>
    </div>
  `;
  const $ = (selector) => element.querySelector(selector);
  $('[data-period-prev]').addEventListener('click', () => onPrev());
  $('[data-period-next]').addEventListener('click', () => onNext());
  $('[data-period-today]').addEventListener('click', () => onToday());

  const pickerHost = $('[data-picker]');
  let dateInput = null;
  let monthSelect = null;
  let yearInput = null;
  if (picker.kind === 'date') {
    pickerHost.innerHTML = `<label for="${picker.id || `pv-date-${uid}`}">${escapeHtml(picker.label)}</label><input type="date" id="${picker.id || `pv-date-${uid}`}">`;
    dateInput = pickerHost.querySelector('input');
    dateInput.addEventListener('change', () => { if (dateInput.value) picker.onChange(dateInput.value); });
  } else {
    pickerHost.innerHTML = `
      <label for="pv-month-${uid}">Mes</label>
      <select id="pv-month-${uid}">${MONTH_NAMES.map((name, i) => `<option value="${i}">${name}</option>`).join('')}</select>
      <label for="pv-year-${uid}">Año</label>
      <input type="number" inputmode="numeric" id="pv-year-${uid}" step="1">`;
    monthSelect = pickerHost.querySelector('select');
    yearInput = pickerHost.querySelector('input');
    const emit = () => {
      const year = Number(yearInput.value);
      if (Number.isInteger(year)) picker.onChange(Number(monthSelect.value), year);
    };
    monthSelect.addEventListener('change', emit);
    yearInput.addEventListener('change', emit);
  }

  function update({ label, caption = '', isCurrent = false, pickerValue }) {
    $('[data-period-label]').textContent = label;
    $('[data-period-caption]').textContent = caption;
    $('[data-period-today]').hidden = isCurrent;
    if (dateInput && pickerValue) dateInput.value = pickerValue;
    if (monthSelect && pickerValue) {
      monthSelect.value = String(pickerValue.month);
      yearInput.value = String(pickerValue.year);
    }
  }

  return { element, update };
}
