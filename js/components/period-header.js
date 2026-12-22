// Selector de periodo para Semana y Mes en una sola fila: ‹ [Semana 52 · 21/12 – 27/12 ▾] › Hoy.
// La etiqueta es un botón que despliega el selector de fecha/mes. El título de la pantalla lo
// pone la barra global (#pageTitle), así que aquí no hay título propio. Se crea una vez y se
// actualiza con update(): el foco no se pierde al navegar y el cambio de periodo se anuncia a
// lectores de pantalla (región aria-live). Solo presenta: el periodo lo calcula quien lo usa.

import { iconMarkup } from './icons.js';
import { generateId } from '../core/id.js';
import { MONTH_NAMES } from '../core/dates.js';
import { escapeHtml } from '../core/validators.js';
import { DISMISS_EVENT } from './header-controls.js';

/**
 * @param {object} opts { prevLabel, nextLabel, pickerSummary (texto accesible del botón que abre
 *   el selector), picker: {kind:'date', id?, label, onChange(dateStr)} | {kind:'month', onChange(month, year)},
 *   onPrev, onNext, onToday }
 * @returns {{ element: HTMLElement, update(state) }} update({ label, caption, isCurrent, pickerValue })
 *   pickerValue: dateStr (kind 'date') o { month, year } (kind 'month').
 */
export function createPeriodHeader({
  prevLabel, nextLabel, pickerSummary, picker, onPrev, onNext, onToday,
}) {
  const uid = generateId();
  const element = document.createElement('section');
  element.className = 'pv-head';
  element.setAttribute('aria-label', 'Periodo');
  element.innerHTML = `
    <div class="pv-period">
      <button type="button" class="btn btn--icon btn--ghost" data-period-prev title="${escapeHtml(prevLabel)}" aria-label="${escapeHtml(prevLabel)}">${iconMarkup('chevron-left', { size: 18 })}</button>
      <button type="button" class="pv-period__label" data-period-toggle aria-expanded="false" aria-controls="pv-picker-${uid}">
        <span class="pv-period__status" role="status" aria-live="polite" aria-atomic="true">
          <strong data-period-label></strong>
          <span class="pv-period__caption" data-period-caption></span>
        </span>
        <span class="visually-hidden">. ${escapeHtml(pickerSummary)}</span>
        <span class="pv-period__chevron" aria-hidden="true">${iconMarkup('chevron-down', { size: 16 })}</span>
      </button>
      <button type="button" class="btn btn--icon btn--ghost" data-period-next title="${escapeHtml(nextLabel)}" aria-label="${escapeHtml(nextLabel)}">${iconMarkup('chevron-right', { size: 18 })}</button>
      <button type="button" class="btn btn--secondary pv-period__today" data-period-today hidden>Hoy</button>
    </div>
    <div class="pv-period__picker period-nav__jump" id="pv-picker-${uid}" data-picker hidden></div>
  `;
  const $ = (selector) => element.querySelector(selector);
  $('[data-period-prev]').addEventListener('click', () => onPrev());
  $('[data-period-next]').addEventListener('click', () => onNext());
  $('[data-period-today]').addEventListener('click', () => onToday());

  const pickerHost = $('[data-picker]');
  const toggle = $('[data-period-toggle]');
  function setPickerOpen(open, { restoreFocus = false } = {}) {
    pickerHost.hidden = !open;
    toggle.setAttribute('aria-expanded', String(open));
    if (open) pickerHost.querySelector('input, select')?.focus({ preventScroll: true });
    else if (restoreFocus) toggle.focus({ preventScroll: true });
  }
  setPickerOpen(false);
  toggle.addEventListener('click', () => setPickerOpen(pickerHost.hidden));
  // En la barra global el selector es un desplegable: se cierra con clic fuera o al moverse.
  element.addEventListener(DISMISS_EVENT, () => setPickerOpen(false));
  pickerHost.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') setPickerOpen(false, { restoreFocus: true });
  });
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
