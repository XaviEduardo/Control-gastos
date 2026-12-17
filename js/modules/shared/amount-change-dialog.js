// Pregunta desde cuándo aplica un cambio de monto en un movimiento recurrente (Ingresos, Gastos y
// el formulario compartido del Calendario). Solo UI: la partición de la serie vive en
// services/movementSeriesService.js.

import { openModal } from '../../components/modal.js';
import { toISODate } from '../../core/dates.js';
import { isValidDate } from '../../core/validators.js';
import IncomeRepository from '../income/income.repository.js';
import ExpenseRepository from '../expenses/expense.repository.js';
import { changeAmountFrom, isRecurringAmountChange } from '../../services/movementSeriesService.js';

/** Resuelve con { mode: 'from', effectiveDate } | { mode: 'all' } | null (cancelado).
 * `maxDate` (fecha de término del movimiento, opcional) solo valida la fecha elegida. */
export function askAmountChangeScope({ maxDate } = {}) {
  return new Promise((resolve) => {
    let resolved = false;
    const finish = (value) => {
      if (resolved) return;
      resolved = true;
      resolve(value);
    };

    const fieldId = `amount-change-${Date.now()}`;
    const content = document.createElement('div');
    content.className = 'form-grid';
    content.innerHTML = `
      <p>Este movimiento se repite. ¿Cómo quieres aplicar el nuevo monto?</p>
      <label style="display:flex;align-items:center;gap:8px;color:var(--color-text);font-size:var(--font-size-md);">
        <input type="radio" name="${fieldId}-mode" value="from" checked style="width:auto;accent-color:var(--color-primary);">
        <span>Aplicar desde una fecha (conserva el historial)</span>
      </label>
      <div data-from-date>
        <label for="${fieldId}-date">A partir del</label>
        <input type="date" id="${fieldId}-date" value="${toISODate(new Date())}">
      </div>
      <label style="display:flex;align-items:center;gap:8px;color:var(--color-text);font-size:var(--font-size-md);">
        <input type="radio" name="${fieldId}-mode" value="all" style="width:auto;accent-color:var(--color-primary);">
        <span>Corregir todo el historial (fue un error de captura)</span>
      </label>
      <p class="form-error hidden"></p>
    `;

    const dateField = content.querySelector('[data-from-date]');
    const dateInput = content.querySelector(`#${fieldId}-date`);
    const errorEl = content.querySelector('.form-error');
    content.querySelectorAll(`input[name="${fieldId}-mode"]`).forEach((radio) => {
      radio.addEventListener('change', () => {
        dateField.classList.toggle('hidden', radio.value !== 'from' || !radio.checked);
      });
    });

    const footer = document.createElement('div');
    footer.className = 'confirm-actions';
    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'btn btn--ghost';
    cancelBtn.textContent = 'Volver';
    const confirmBtn = document.createElement('button');
    confirmBtn.type = 'button';
    confirmBtn.className = 'btn btn--primary';
    confirmBtn.textContent = 'Guardar';
    footer.append(cancelBtn, confirmBtn);

    const modal = openModal({
      title: 'Cambio de monto',
      content,
      footer,
      variant: 'compact',
      onClose: () => finish(null),
    });

    cancelBtn.addEventListener('click', () => modal.close());
    confirmBtn.addEventListener('click', () => {
      const mode = content.querySelector(`input[name="${fieldId}-mode"]:checked`)?.value || 'from';
      if (mode === 'all') {
        finish({ mode: 'all' });
        modal.close();
        return;
      }
      const effectiveDate = dateInput.value;
      let message = '';
      if (!isValidDate(effectiveDate)) message = 'Elige una fecha válida.';
      else if (maxDate && effectiveDate > maxDate) message = 'La fecha debe ser anterior o igual a la fecha de término.';
      if (message) {
        errorEl.textContent = message;
        errorEl.classList.remove('hidden');
        return;
      }
      finish({ mode: 'from', effectiveDate });
      modal.close();
    });
  });
}

/** Guarda un Income/Expense desde un formulario. Si es la edición del monto de un movimiento
 * recurrente, pregunta antes cómo aplicarlo (ver askAmountChangeScope). Ojo: el diálogo
 * reemplaza al modal del formulario (solo hay un modal a la vez); con 'cancelled' el llamador
 * debe volver a mostrar su formulario.
 * Devuelve { status: 'created'|'updated'|'split'|'cancelled', startDate? }. */
export async function saveMovementWithHistory({ kind, existing, payload }) {
  const repository = kind === 'income' ? IncomeRepository : ExpenseRepository;
  if (!existing) {
    repository.create(payload);
    return { status: 'created' };
  }
  if (!isRecurringAmountChange(existing, payload)) {
    repository.update(existing.id, payload);
    return { status: 'updated' };
  }
  const choice = await askAmountChangeScope({ maxDate: payload.endDate || undefined });
  if (!choice) return { status: 'cancelled' };
  if (choice.mode === 'all') {
    repository.update(existing.id, payload);
    return { status: 'updated' };
  }
  const { created } = changeAmountFrom({ kind, id: existing.id, newFields: payload, effectiveDate: choice.effectiveDate });
  return created ? { status: 'split', startDate: created.date } : { status: 'updated' };
}
