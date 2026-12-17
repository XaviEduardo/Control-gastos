// Formulario compartido para crear/editar un Income o Expense desde cualquier módulo
// (usado por el Calendario). Persiste a través de los MISMOS repositorios que usan las
// pantallas de Ingresos/Gastos — no crea ninguna estructura de datos nueva.

import { openModal } from '../../components/modal.js';
import { showToast } from '../../components/toast.js';
import { createCategoryRepository } from './category-repository.js';
import { toISODate, formatDateShort } from '../../core/dates.js';
import { isRequired, isPositiveNumber, isValidDate, validate, escapeHtml } from '../../core/validators.js';
import { FREQUENCY_OPTIONS } from '../../services/recurrenceService.js';
import MovementTemplateRepository from './movement-template.repository.js';
import { templateToMovementPayload } from '../../services/movementTemplateService.js';
import { saveMovementWithHistory } from './amount-change-dialog.js';

const incomeTypeRepo = createCategoryRepository('incomeTypes');
const expenseCategoryRepo = createCategoryRepository('expenseCategories');

/** type: 'income'|'expense'. existing: registro a editar (opcional). defaultDate: "YYYY-MM-DD"
 * para prellenar la fecha al crear. onSaved: callback tras guardar exitosamente. */
export function openMovementForm({ type, existing, defaultDate, onSaved }) {
  const isIncome = type === 'income';
  const categoryRepo = isIncome ? incomeTypeRepo : expenseCategoryRepo;
  const categories = categoryRepo.list({ includeInactive: false });

  if (!categories.length) {
    showToast(`Primero agrega ${isIncome ? 'un tipo de ingreso' : 'una categoría de gasto'} desde ${isIncome ? 'Ingresos' : 'Gastos'}.`, { type: 'error' });
    return;
  }

  const formId = `movement-form-${Date.now()}`;
  const form = document.createElement('form');
  form.id = formId;
  form.className = 'form-grid';
  form.innerHTML = `
    ${existing ? '' : `
    <div data-template-picker>
      <label for="${formId}-template">Usar plantilla (opcional)</label>
      <select id="${formId}-template" name="templateId">
        <option value="">Captura manual</option>
      </select>
    </div>
    `}
    <div>
      <label for="${formId}-description">Concepto</label>
      <input type="text" id="${formId}-description" name="description" required value="${escapeHtml(existing?.description || '')}">
    </div>
    <div class="form-row">
      <div>
        <label for="${formId}-amount">Cantidad</label>
        <input type="number" inputmode="decimal" id="${formId}-amount" name="amount" min="0" step="0.01" required value="${existing?.amount ?? ''}">
      </div>
      <div>
        <label for="${formId}-date">Fecha</label>
        <input type="date" id="${formId}-date" name="date" required value="${existing?.date ? existing.date.slice(0, 10) : (defaultDate || toISODate(new Date()))}">
      </div>
    </div>
    <div>
      <label for="${formId}-category">${isIncome ? 'Tipo' : 'Categoría'}</label>
      <select id="${formId}-category" name="categoryRef"></select>
    </div>
    <div>
      <label for="${formId}-frequency">Recurrencia</label>
      <select id="${formId}-frequency" name="frequency"></select>
    </div>
    <div data-custom-rule class="${existing?.frequency === 'custom' ? '' : 'hidden'}">
      <label for="${formId}-interval">Repetir cada (días)</label>
      <input type="number" inputmode="numeric" id="${formId}-interval" name="intervalDays" min="1" value="${existing?.customRule?.intervalDays || 30}">
    </div>
    <div data-end-date class="${!existing?.frequency || existing.frequency === 'once' ? 'hidden' : ''}">
      <label for="${formId}-endDate">Termina el (opcional)</label>
      <input type="date" id="${formId}-endDate" name="endDate" value="${escapeHtml(existing?.endDate || '')}">
    </div>
    <p class="form-error hidden"></p>
  `;

  const categorySelect = form.querySelector(`#${formId}-category`);
  const existingCategoryId = isIncome ? existing?.incomeTypeId : existing?.categoryId;
  // Si se edita un movimiento cuya categoría/tipo fue desactivado después, debe seguir
  // apareciendo como opción (si no, el <select> cae en la primera y reasigna el movimiento).
  if (existingCategoryId && !categories.some((c) => c.id === existingCategoryId)) {
    const currentCategory = categoryRepo.list().find((c) => c.id === existingCategoryId);
    if (currentCategory) categories.push(currentCategory);
  }
  categorySelect.innerHTML = categories.map((c) => `<option value="${c.id}">${escapeHtml(c.name)}</option>`).join('');
  if (existingCategoryId) categorySelect.value = existingCategoryId;

  const freqSelect = form.querySelector(`#${formId}-frequency`);
  freqSelect.innerHTML = FREQUENCY_OPTIONS.map((f) => `<option value="${f.value}">${f.label}</option>`).join('');
  freqSelect.value = existing?.frequency || 'once';
  const customRuleField = form.querySelector('[data-custom-rule]');
  const endDateField = form.querySelector('[data-end-date]');
  const syncFrequencyFields = () => {
    customRuleField.classList.toggle('hidden', freqSelect.value !== 'custom');
    endDateField.classList.toggle('hidden', freqSelect.value === 'once');
  };
  freqSelect.addEventListener('change', syncFrequencyFields);

  let appliedTemplatePayload = null;
  if (!existing) {
    const templateSelect = form.querySelector(`#${formId}-template`);
    const templates = MovementTemplateRepository.list({ type });
    if (templates.length) {
      templateSelect.innerHTML += templates.map((template) => `<option value="${template.id}">${escapeHtml(template.name)}</option>`).join('');
      templateSelect.addEventListener('change', () => {
        const template = MovementTemplateRepository.getById(templateSelect.value);
        appliedTemplatePayload = template ? templateToMovementPayload(template, {
          currentAmount: form.querySelector(`#${formId}-amount`).value,
        }) : null;
        if (!appliedTemplatePayload) return;
        form.querySelector(`#${formId}-description`).value = appliedTemplatePayload.description || '';
        form.querySelector(`#${formId}-amount`).value = appliedTemplatePayload.amount ?? '';
        form.querySelector(`#${formId}-date`).value = appliedTemplatePayload.date;
        categorySelect.value = isIncome ? appliedTemplatePayload.incomeTypeId : appliedTemplatePayload.categoryId;
        freqSelect.value = appliedTemplatePayload.frequency || 'once';
        form.querySelector(`#${formId}-interval`).value = appliedTemplatePayload.intervalDays || 30;
        syncFrequencyFields();
      });
    } else {
      form.querySelector('[data-template-picker]')?.classList.add('hidden');
    }
  }

  const footer = document.createElement('div');
  const cancelBtn = document.createElement('button');
  cancelBtn.type = 'button';
  cancelBtn.className = 'btn btn--ghost';
  cancelBtn.textContent = 'Cancelar';
  const saveBtn = document.createElement('button');
  saveBtn.type = 'submit';
  saveBtn.className = 'btn btn--primary';
  saveBtn.setAttribute('form', formId);
  saveBtn.textContent = existing ? 'Guardar cambios' : `Agregar ${isIncome ? 'ingreso' : 'gasto'}`;
  footer.append(cancelBtn, saveBtn);

  const openFormModal = () => openModal({
    title: existing ? `Editar ${isIncome ? 'ingreso' : 'gasto'}` : `Agregar ${isIncome ? 'ingreso' : 'gasto'}`,
    content: form,
    footer,
  });
  let modal = openFormModal();
  cancelBtn.addEventListener('click', () => modal.close());

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const data = new FormData(form);
    const categoryId = data.get('categoryRef');

    const payload = {
      description: data.get('description'),
      amount: data.get('amount'),
      date: data.get('date'),
      frequency: data.get('frequency'),
      intervalDays: data.get('intervalDays'),
      endDate: data.get('frequency') === 'once' ? '' : (data.get('endDate') || ''),
      notes: appliedTemplatePayload?.notes ?? existing?.notes ?? '',
    };

    if (isIncome) {
      payload.incomeTypeId = categoryId;
    } else {
      payload.categoryId = categoryId;
      // Este formulario simplificado no edita dueDay/paymentMethod: se preservan los
      // valores existentes para no perder información al editar desde el calendario.
      payload.dueDay = appliedTemplatePayload?.dueDay ?? existing?.dueDay ?? '';
      payload.paymentMethod = appliedTemplatePayload?.paymentMethod ?? existing?.paymentMethod ?? '';
    }

    const { valid, errors } = validate([
      { valid: isRequired(payload.description), message: 'El concepto es obligatorio.' },
      { valid: isPositiveNumber(payload.amount), message: 'La cantidad debe ser mayor a 0.' },
      { valid: isValidDate(payload.date), message: 'La fecha no es válida.' },
      { valid: isRequired(categoryId), message: `Selecciona ${isIncome ? 'un tipo' : 'una categoría'}.` },
      { valid: !payload.endDate || (isValidDate(payload.endDate) && payload.endDate >= payload.date), message: 'La fecha de término debe ser igual o posterior a la fecha.' },
    ]);

    const errorEl = form.querySelector('.form-error');
    if (!valid) {
      errorEl.textContent = errors.join(' ');
      errorEl.classList.remove('hidden');
      return;
    }
    errorEl.classList.add('hidden');

    const result = await saveMovementWithHistory({ kind: type, existing, payload });
    if (result.status === 'cancelled') {
      modal = openFormModal();
      return;
    }

    modal.close();
    if (result.status === 'split') showToast(`Nuevo monto aplicado desde el ${formatDateShort(result.startDate)}; el historial se conserva`);
    else showToast(existing ? `${isIncome ? 'Ingreso' : 'Gasto'} actualizado` : `${isIncome ? 'Ingreso' : 'Gasto'} agregado`);
    onSaved?.();
  });
}
