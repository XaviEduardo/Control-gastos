// Configuración > Mandado > Unidades de medida: alta, edición, activación y baja de las unidades que
// usan precios, listas y el comparador. Toda la lógica (validación, factor, uso) vive en
// services/unitService.js; aquí solo se pinta y se llama.

import {
  UNIT_DIMENSIONS, listUnits, createUnit, updateUnit, setUnitStatus, deleteUnit, unitUsage, unitUsageTotal,
} from '../../services/unitService.js';
import { openModal } from '../../components/modal.js';
import { confirmDialog } from '../../components/confirm-dialog.js';
import { createActionMenu, ensureActionMenuOutsideClick } from '../../components/action-menu.js';
import { showToast } from '../../components/toast.js';
import { iconMarkup } from '../../components/icons.js';
import { escapeHtml } from '../../core/validators.js';

const dimensionLabel = (value) => UNIT_DIMENSIONS.find((d) => d.value === value)?.label || value;

function describe(unit) {
  const factor = unit.toBaseFactor === 1 ? `Es la unidad base (${unit.baseLabel})` : `1 ${unit.label} = ${unit.toBaseFactor} ${unit.baseLabel}`;
  const usage = unitUsageTotal(unit.code);
  return `${dimensionLabel(unit.dimension)} · ${factor}${usage ? ` · en uso (${usage})` : ''}`;
}

export function renderUnitsSection({ onChange } = {}) {
  ensureActionMenuOutsideClick();
  const section = document.createElement('div');
  section.className = 'settings-section mb-md';
  section.innerHTML = '<div class="settings-section__title">Unidades de medida</div>';
  const list = document.createElement('div');
  list.className = 'settings-list';

  listUnits().forEach((unit) => {
    const row = document.createElement('div');
    row.className = 'settings-row';
    const inactive = unit.status !== 'active';
    row.innerHTML = `
      <span class="kpi-card__icon">${iconMarkup('scale', { size: 18 })}</span>
      <span class="settings-row__body">
        <span class="settings-row__title${inactive ? ' text-muted' : ''}">${escapeHtml(unit.label)}${unit.name ? ` · ${escapeHtml(unit.name)}` : ''}${inactive ? ' (inactiva)' : ''}</span>
        <span class="settings-row__subtitle">${escapeHtml(describe(unit))}</span>
      </span>
    `;
    row.appendChild(createActionMenu(`Más acciones para ${unit.label}`, [
      { label: 'Editar', onClick: () => openUnitForm({ existing: unit, onChange }) },
      {
        label: inactive ? 'Activar' : 'Desactivar',
        onClick: () => { setUnitStatus(unit.id, inactive ? 'active' : 'inactive'); onChange?.(); },
      },
      { label: 'Eliminar', onClick: () => removeUnit(unit, onChange) },
    ]));
    list.appendChild(row);
  });

  const add = document.createElement('div');
  add.className = 'settings-row';
  add.innerHTML = `
    <span class="kpi-card__icon">${iconMarkup('plus', { size: 18 })}</span>
    <span class="settings-row__body">
      <span class="settings-row__title">Nueva unidad</span>
      <span class="settings-row__subtitle">Ej. libra, caja o costal, con su equivalencia para comparar precios.</span>
    </span>
  `;
  const addBtn = document.createElement('button');
  addBtn.type = 'button';
  addBtn.className = 'btn btn--primary';
  addBtn.textContent = 'Agregar';
  addBtn.addEventListener('click', () => openUnitForm({ onChange }));
  add.appendChild(addBtn);
  list.appendChild(add);

  section.appendChild(list);
  return section;
}

async function removeUnit(unit, onChange) {
  const usage = unitUsage(unit.code);
  if (usage.length) {
    await confirmDialog({
      title: 'La unidad está en uso',
      message: `"${escapeHtml(unit.label)}" se usa en ${usage.map((u) => `${u.count} ${u.label}`).join(', ')}. No se puede eliminar; puedes desactivarla para que ya no aparezca al capturar.`,
      confirmText: 'Entendido',
      cancelText: 'Cerrar',
    });
    return;
  }
  const confirmed = await confirmDialog({
    title: 'Eliminar unidad',
    message: `¿Eliminar "${escapeHtml(unit.label)}"? No la usa ningún dato.`,
    confirmText: 'Eliminar',
    danger: true,
  });
  if (!confirmed) return;
  if (deleteUnit(unit.id).ok) {
    showToast('Unidad eliminada');
    onChange?.();
  }
}

function openUnitForm({ existing, onChange } = {}) {
  const formId = `unit-form-${Date.now()}`;
  const form = document.createElement('form');
  form.id = formId;
  form.noValidate = true;
  const dimensionLocked = existing && unitUsageTotal(existing.code) > 0;
  form.innerHTML = `
    <div class="form-row">
      <div>
        <label for="${formId}-label">Abreviatura</label>
        <input type="text" id="${formId}-label" name="label" maxlength="12" required placeholder="lb" value="${escapeHtml(existing?.label || '')}">
      </div>
      <div>
        <label for="${formId}-name">Nombre (opcional)</label>
        <input type="text" id="${formId}-name" name="name" maxlength="40" placeholder="Libra" value="${escapeHtml(existing?.name || '')}">
      </div>
    </div>
    <div class="form-row">
      <div>
        <label for="${formId}-dimension">Tipo de medida</label>
        <select id="${formId}-dimension" name="dimension"${dimensionLocked ? ' disabled' : ''}>
          ${UNIT_DIMENSIONS.map((d) => `<option value="${d.value}"${existing?.dimension === d.value ? ' selected' : ''}>${escapeHtml(d.label)}</option>`).join('')}
        </select>
      </div>
      <div>
        <label for="${formId}-factor">Equivale a (unidad base)</label>
        <input type="number" inputmode="decimal" id="${formId}-factor" name="toBaseFactor" min="0" step="any" required value="${existing?.toBaseFactor ?? 1}" aria-describedby="${formId}-hint">
      </div>
    </div>
    <p class="text-muted text-xs" id="${formId}-hint">La unidad base es kg para peso y L para volumen. Ej.: una libra = 0.4536 kg; un gramo = 0.001 kg. Con factor 1 sirve como base.</p>
    <p class="form-error hidden" role="alert"></p>
  `;

  const footer = document.createElement('div');
  const cancelBtn = document.createElement('button');
  cancelBtn.type = 'button';
  cancelBtn.className = 'btn btn--ghost';
  cancelBtn.textContent = 'Cancelar';
  const saveBtn = document.createElement('button');
  saveBtn.type = 'submit';
  saveBtn.className = 'btn btn--primary';
  saveBtn.setAttribute('form', formId);
  saveBtn.textContent = existing ? 'Guardar cambios' : 'Agregar unidad';
  footer.append(cancelBtn, saveBtn);

  const modal = openModal({ title: existing ? 'Editar unidad' : 'Nueva unidad', content: form, footer });
  cancelBtn.addEventListener('click', () => modal.close());

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const data = new FormData(form);
    const input = {
      label: data.get('label'),
      name: data.get('name'),
      dimension: dimensionLocked ? existing.dimension : data.get('dimension'),
      toBaseFactor: data.get('toBaseFactor'),
    };
    const result = existing ? updateUnit(existing.id, input) : createUnit(input);
    const errorEl = form.querySelector('.form-error');
    if (!result.ok) {
      errorEl.textContent = Object.values(result.errors).join(' ');
      errorEl.classList.remove('hidden');
      return;
    }
    modal.close();
    showToast(existing ? 'Unidad actualizada' : 'Unidad agregada');
    onChange?.();
  });
}
