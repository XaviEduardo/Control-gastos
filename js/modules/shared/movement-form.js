// Formulario compartido para crear/editar un Income o Expense desde cualquier módulo
// (usado por el Calendario). Persiste a través de los MISMOS repositorios que usan las
// pantallas de Ingresos/Gastos — no crea ninguna estructura de datos nueva.

import { openModal } from '../../components/modal.js';
import { showToast } from '../../components/toast.js';
import { createCategoryRepository } from './category-repository.js';
import { toISODate, formatDateShort } from '../../core/dates.js';
import { formatMoney } from '../../core/currency.js';
import { isRequired, isPositiveNumber, isValidDate, validate, escapeHtml } from '../../core/validators.js';
import { FREQUENCY_OPTIONS, frequencyLabel, recurrenceSummary } from '../../services/recurrenceService.js';
import MovementTemplateRepository from './movement-template.repository.js';
import { templateToMovementPayload, topExpenseCategories, lastUsedCategoryId, frequentIncomes } from '../../services/movementTemplateService.js';
import { saveMovementWithHistory } from './amount-change-dialog.js';
import ExpenseRepository from '../expenses/expense.repository.js';
import IncomeRepository from '../income/income.repository.js';

const incomeTypeRepo = createCategoryRepository('incomeTypes');
const expenseCategoryRepo = createCategoryRepository('expenseCategories');

/** quick: captura con monto primero y opciones de fecha y repetición plegadas. Se usa por
 * defecto al crear un gasto. existing: registro a editar. defaultDate: fecha inicial ISO. */
export function openMovementForm({ type, existing, repeatFrom, defaultDate, onSaved, quick }) {
  const source = existing || repeatFrom;
  const isIncome = type === 'income';
  const isQuick = !existing && (quick ?? true);
  const categoryRepo = isIncome ? incomeTypeRepo : expenseCategoryRepo;
  const categories = categoryRepo.list({ includeInactive: false });
  const existingCategoryId = isIncome ? source?.incomeTypeId : source?.categoryId;
  // Conserva la categoría de un movimiento si fue desactivada después de registrarlo.
  if (existing && existingCategoryId && !categories.some((category) => category.id === existingCategoryId)) {
    const currentCategory = categoryRepo.list().find((category) => category.id === existingCategoryId);
    if (currentCategory) categories.push(currentCategory);
  }

  if (!categories.length) {
    showToast(`Primero agrega ${isIncome ? 'un tipo de ingreso' : 'una categoría de gasto'} desde ${isIncome ? 'Ingresos' : 'Gastos'}.`, { type: 'error' });
    return;
  }

  const formId = `movement-form-${Date.now()}`;
  const form = document.createElement('form');
  form.id = formId;
  form.className = isQuick ? 'form-grid movement-form--quick' : 'form-grid';
  const today = toISODate(new Date());
  const templates = existing ? [] : MovementTemplateRepository.list({ type });
  const templateHtml = templates.length ? `
    <div>
      <label for="${formId}-template">Plantilla (opcional)</label>
      <select id="${formId}-template" name="templateId">
        <option value="">Captura manual</option>
        ${templates.map((template) => `<option value="${escapeHtml(template.id)}">${escapeHtml(template.name)}</option>`).join('')}
      </select>
    </div>` : '';
  const defaultConcept = isIncome ? 'Se usará el tipo de ingreso' : 'Se usará la categoría';
  const descriptionHtml = `
    <div>
      <label for="${formId}-description">Concepto${isQuick ? ' (opcional)' : ''}</label>
      <input type="text" id="${formId}-description" name="description" ${isQuick ? `placeholder="${defaultConcept}"` : 'required'} value="${escapeHtml(source?.description || '')}">
    </div>`;
  const amountHtml = `
      <div>
        <label for="${formId}-amount">Monto</label>
        <input type="number" inputmode="decimal" id="${formId}-amount" name="amount" min="0.01" step="0.01" required ${isQuick ? 'placeholder="0.00"' : ''} value="${escapeHtml(source?.amount ?? '')}">
      </div>`;
  const dateHtml = `
      <div>
        <label for="${formId}-date">Fecha</label>
        <input type="date" id="${formId}-date" name="date" required value="${escapeHtml(existing?.date ? existing.date.slice(0, 10) : (defaultDate || today))}">
      </div>`;
  const categoryHtml = `
    <div>
      <label for="${formId}-category">${isIncome ? 'Tipo de ingreso' : 'Categoría'}</label>
      <select id="${formId}-category" name="categoryRef" required></select>
      ${isQuick && !isIncome ? '<div class="chip-row" role="group" aria-label="Categorías frecuentes" data-category-chips></div>' : ''}
    </div>`;
  const recurrenceHtml = `
    <div>
      <label for="${formId}-frequency">Repetición</label>
      <select id="${formId}-frequency" name="frequency"></select>
    </div>
    <div data-custom-rule class="${existing?.frequency === 'custom' ? '' : 'hidden'}">
      <label for="${formId}-interval">Repetir cada (días)</label>
      <input type="number" inputmode="numeric" id="${formId}-interval" name="intervalDays" min="1" value="${escapeHtml(existing?.customRule?.intervalDays || 30)}">
    </div>
    <div data-end-date class="${!existing?.frequency || existing.frequency === 'once' ? 'hidden' : ''}">
      <label for="${formId}-endDate">Termina el (opcional)</label>
      <input type="date" id="${formId}-endDate" name="endDate" value="${escapeHtml(existing?.endDate || '')}">
    </div>`;
  const typeSwitchHtml = `
    <div class="chip-row movement-form__type" role="group" aria-label="Tipo de movimiento">
      <button type="button" class="chip" data-switch-type="expense" aria-pressed="${!isIncome}">Gasto</button>
      <button type="button" class="chip" data-switch-type="income" aria-pressed="${isIncome}">Ingreso</button>
    </div>`;
  const incomeChipsHtml = isIncome ? '<div class="chip-row" role="group" aria-label="Ingresos frecuentes" data-income-chips></div>' : '';
  if (isQuick) {
    form.innerHTML = `
    ${typeSwitchHtml}
    ${incomeChipsHtml}
    ${amountHtml}
    ${categoryHtml}
    ${descriptionHtml}
    <details data-more-options>
      <summary><span>Fecha y repetición</span><span class="movement-form__summary" data-options-summary></span></summary>
      <div class="form-grid">
        <div class="movement-form__schedule">${dateHtml}${recurrenceHtml}</div>
        <p class="movement-form__hint" data-recurrence-hint aria-live="polite"></p>
      </div>
    </details>
    ${templateHtml ? `<details><summary>Usar plantilla</summary><div class="form-grid">${templateHtml}</div></details>` : ''}
    <p class="form-error hidden" role="alert"></p>
  `;
  } else {
    form.innerHTML = `
    ${templateHtml}
    ${descriptionHtml}
    <div class="form-row">${amountHtml}${dateHtml}</div>
    ${categoryHtml}
    ${recurrenceHtml}
    <p class="movement-form__hint" data-recurrence-hint aria-live="polite"></p>
    <p class="form-error hidden" role="alert"></p>
  `;
  }

  const categorySelect = form.querySelector(`#${formId}-category`);
  categorySelect.innerHTML = categories.map((c) => `<option value="${escapeHtml(c.id)}">${escapeHtml(c.name)}</option>`).join('');
  if (existingCategoryId) categorySelect.value = existingCategoryId;

  const chipRow = form.querySelector('[data-category-chips]');
  if (chipRow) {
    const expenses = ExpenseRepository.list();
    const lastUsed = lastUsedCategoryId(expenses, categories);
    if (lastUsed && !existingCategoryId) categorySelect.value = lastUsed;
    const syncChips = () => {
      chipRow.querySelectorAll('button').forEach((chip) => {
        const active = chip.dataset.categoryId === categorySelect.value;
        chip.classList.toggle('chip--active', active);
        chip.setAttribute('aria-pressed', String(active));
      });
    };
    topExpenseCategories(expenses, categories, 6).forEach((category) => {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'chip';
      chip.dataset.categoryId = category.id;
      chip.textContent = category.name;
      chip.addEventListener('click', () => {
        categorySelect.value = category.id;
        syncChips();
      });
      chipRow.appendChild(chip);
    });
    chipRow.hidden = !chipRow.childElementCount;
    categorySelect.addEventListener('change', syncChips);
    form.addEventListener('categorysync', syncChips);
    syncChips();
  }

  const amountInput = form.querySelector(`#${formId}-amount`);
  const dateInput = form.querySelector(`#${formId}-date`);
  const moreOptions = form.querySelector('[data-more-options]');
  if (isQuick) {
    amountInput.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter') return;
      event.preventDefault();
      if (typeof form.requestSubmit === 'function') form.requestSubmit();
      else form.dispatchEvent(new Event('submit', { cancelable: true }));
    });
    form.addEventListener('invalid', (event) => {
      if (moreOptions.contains(event.target)) moreOptions.open = true;
    }, true);
  }

  const freqSelect = form.querySelector(`#${formId}-frequency`);
  freqSelect.innerHTML = FREQUENCY_OPTIONS.map((f) => `<option value="${f.value}">${f.label}</option>`).join('');
  freqSelect.value = existing?.frequency || 'once';
  const customRuleField = form.querySelector('[data-custom-rule]');
  const endDateField = form.querySelector('[data-end-date]');
  const intervalInput = form.querySelector(`#${formId}-interval`);
  const endDateInput = form.querySelector(`#${formId}-endDate`);
  const optionsSummary = form.querySelector('[data-options-summary]');
  const syncOptionsSummary = () => {
    if (!optionsSummary) return;
    const formattedDate = isValidDate(dateInput.value) ? formatDateShort(dateInput.value) : 'Sin fecha';
    const date = dateInput.value === today ? 'Hoy' : formattedDate;
    const recurrence = freqSelect.value === 'once' ? 'Sin repetición' : frequencyLabel(freqSelect.value);
    optionsSummary.textContent = `${date} · ${recurrence}`;
  };
  const recurrenceHint = form.querySelector('[data-recurrence-hint]');
  const syncRecurrenceHint = () => {
    if (!recurrenceHint) return;
    recurrenceHint.textContent = recurrenceSummary({
      frequency: freqSelect.value, intervalDays: intervalInput.value, date: dateInput.value, endDate: endDateInput.value,
    });
  };
  const syncFrequencyFields = () => {
    const isCustom = freqSelect.value === 'custom';
    const isRecurring = freqSelect.value !== 'once';
    customRuleField.classList.toggle('hidden', !isCustom);
    endDateField.classList.toggle('hidden', !isRecurring);
    intervalInput.disabled = !isCustom;
    endDateInput.disabled = !isRecurring;
    syncOptionsSummary();
    syncRecurrenceHint();
  };
  freqSelect.addEventListener('change', syncFrequencyFields);
  [dateInput, intervalInput, endDateInput].forEach((input) => input.addEventListener('input', syncRecurrenceHint));
  dateInput.addEventListener('input', syncOptionsSummary);
  syncFrequencyFields();

  const incomeChipRow = form.querySelector('[data-income-chips]');
  if (incomeChipRow) {
    frequentIncomes(IncomeRepository.list(), 3)
      .filter((item) => categories.some((c) => c.id === item.incomeTypeId))
      .forEach((item) => {
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = 'chip';
        chip.textContent = `${item.description || 'Ingreso'} · ${formatMoney(item.amount)}`;
        chip.setAttribute('aria-label', `Repetir ingreso ${item.description || ''} de ${formatMoney(item.amount)}`);
        chip.addEventListener('click', () => {
          form.querySelector(`#${formId}-description`).value = item.description || '';
          amountInput.value = item.amount;
          categorySelect.value = item.incomeTypeId;
          freqSelect.value = item.frequency;
          intervalInput.value = item.intervalDays;
          syncFrequencyFields();
          if (moreOptions && item.frequency !== 'once') moreOptions.open = true;
          amountInput.focus();
        });
        incomeChipRow.appendChild(chip);
      });
    incomeChipRow.hidden = !incomeChipRow.childElementCount;
  }

  form.querySelectorAll('[data-switch-type]').forEach((btn) => btn.addEventListener('click', () => {
    if (btn.dataset.switchType === type) return;
    modal.close();
    openMovementForm({ type: btn.dataset.switchType, defaultDate, onSaved, quick: true });
  }));

  let appliedTemplatePayload = null;
  const templateSelect = form.querySelector(`#${formId}-template`);
  templateSelect?.addEventListener('change', () => {
    const template = MovementTemplateRepository.getById(templateSelect.value);
    appliedTemplatePayload = template ? templateToMovementPayload(template, { currentAmount: amountInput.value }) : null;
    if (!appliedTemplatePayload) return;
    form.querySelector(`#${formId}-description`).value = appliedTemplatePayload.description || '';
    amountInput.value = appliedTemplatePayload.amount ?? '';
    dateInput.value = appliedTemplatePayload.date;
    categorySelect.value = isIncome ? appliedTemplatePayload.incomeTypeId : appliedTemplatePayload.categoryId;
    freqSelect.value = appliedTemplatePayload.frequency || 'once';
    intervalInput.value = appliedTemplatePayload.intervalDays || 30;
    syncFrequencyFields();
    form.dispatchEvent(new Event('categorysync'));
    if (moreOptions && freqSelect.value !== 'once') moreOptions.open = true;
  });

  const footer = document.createElement('div');
  footer.className = 'movement-form__actions';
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

  const openFormModal = () => {
    const opened = openModal({
      title: existing ? `Editar ${isIncome ? 'ingreso' : 'gasto'}` : `Agregar ${isIncome ? 'ingreso' : 'gasto'}`,
      content: form,
      footer,
    });
    if (isQuick) amountInput.focus();
    return opened;
  };
  let modal = openFormModal();
  cancelBtn.addEventListener('click', () => modal.close());

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const data = new FormData(form);
    const categoryId = data.get('categoryRef');

    const categoryName = categories.find((c) => c.id === categoryId)?.name || '';
    const payload = {
      description: isQuick && !String(data.get('description') || '').trim() ? categoryName : data.get('description'),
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
      payload.paymentMethod = appliedTemplatePayload?.paymentMethod ?? source?.paymentMethod ?? '';
    }

    const { valid, errors } = validate([
      { valid: isRequired(payload.description), message: 'El concepto es obligatorio.' },
      { valid: isPositiveNumber(payload.amount), message: 'El monto debe ser mayor a 0.' },
      { valid: isValidDate(payload.date), message: 'La fecha no es válida.' },
      { valid: isRequired(categoryId), message: `Selecciona ${isIncome ? 'un tipo' : 'una categoría'}.` },
      { valid: !payload.endDate || (isValidDate(payload.endDate) && payload.endDate >= payload.date), message: 'La fecha de término debe ser igual o posterior a la fecha del movimiento.' },
    ]);

    const errorEl = form.querySelector('.form-error');
    if (!valid) {
      errorEl.textContent = errors.join(' ');
      errorEl.classList.remove('hidden');
      if (moreOptions && (!isValidDate(payload.date) || payload.endDate)) moreOptions.open = true;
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
    else if (isIncome && !existing) {
      showToast('Ingreso agregado', { action: { label: 'Ajustar presupuesto', onClick: () => { window.location.hash = '#/presupuesto'; } } });
    } else showToast(existing ? `${isIncome ? 'Ingreso' : 'Gasto'} actualizado` : `${isIncome ? 'Ingreso' : 'Gasto'} agregado`);
    onSaved?.(payload.date);
  });
}
