// Unidades de medida editables (colección `units` del documento). Única fuente de verdad de
// etiquetas, dimensión y factor a la unidad base; priceService y los formularios la consumen.
//
// Una unidad se referencia por su `code` inmutable (ver core/default-units.js): precios, listas,
// productos y variantes guardan ese code. Si la colección no tiene la unidad (documento sin
// migrar, pruebas), se cae a la semilla para no perder etiquetas ni comparaciones.

import State from '../core/state.js';
import { generateId } from '../core/id.js';
import { DEFAULT_UNITS, UNIT_DIMENSIONS } from '../core/default-units.js';

export { UNIT_DIMENSIONS };

const COLLECTION = 'units';
const USAGE_FIELDS = [
  ['prices', 'unit', 'precios'],
  ['groceryListItems', 'unit', 'productos en listas'],
  ['productVariants', 'purchaseUnit', 'variantes'],
  ['productVariants', 'presentationUnit', 'variantes'],
  ['groceryProducts', 'preferredUnit', 'productos'],
];

export function listUnits({ includeInactive = true } = {}) {
  const stored = State.getCollection(COLLECTION);
  const items = stored.length ? stored : DEFAULT_UNITS;
  return includeInactive ? items : items.filter((unit) => unit.status === 'active');
}

export function getUnit(code) {
  if (!code) return null;
  return State.getCollection(COLLECTION).find((unit) => unit.code === code)
    || DEFAULT_UNITS.find((unit) => unit.code === code)
    || null;
}

export function getUnitLabel(code) {
  return getUnit(code)?.label || code || '';
}

/** Opciones { value: code, label } para un <select>: solo activas, más `include` (la unidad que ya
 * tiene el registro que se edita) aunque esté inactiva o ya no exista. */
export function getUnitOptions({ include = [] } = {}) {
  const keep = new Set([include].flat().filter(Boolean));
  const options = listUnits({ includeInactive: true })
    .filter((unit) => unit.status === 'active' || keep.has(unit.code))
    .map((unit) => ({ value: unit.code, label: unit.label }));
  keep.forEach((code) => {
    if (!options.some((option) => option.value === code)) options.push({ value: code, label: code });
  });
  return options;
}

/** Resuelve texto libre (código, abreviatura o nombre; sin mayúsculas/acentos) a un `code`. */
export function resolveUnitCode(raw) {
  const fold = (value) => String(value || '').trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const t = fold(raw);
  if (!t) return null;
  return listUnits({ includeInactive: false })
    .find((u) => fold(u.code) === t || fold(u.label) === t || fold(u.name) === t)?.code || null;
}

/** Cuántos registros usan la unidad (por code), por tipo: [{ label, count }] solo con count > 0. */
export function unitUsage(code) {
  const totals = new Map();
  USAGE_FIELDS.forEach(([key, field, label]) => {
    const count = State.getCollection(key).filter((item) => item && item[field] === code).length;
    if (count) totals.set(label, (totals.get(label) || 0) + count);
  });
  return [...totals].map(([label, count]) => ({ label, count }));
}

export function unitUsageTotal(code) {
  return unitUsage(code).reduce((sum, entry) => sum + entry.count, 0);
}

function slugCode(text) {
  return String(text || '').trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

// La unidad base visible de una dimensión es la de factor 1 que ya exista (así `kg` sigue siendo
// la base de g, lb, costal...); si no hay, la propia unidad es la base.
function baseLabelFor(dimension, factor, label, selfId) {
  const base = listUnits().find((u) => u.id !== selfId && u.dimension === dimension && u.toBaseFactor === 1 && u.status === 'active');
  return factor === 1 && !base ? label : (base?.label || label);
}

function validate(input, existing) {
  const errors = {};
  const label = String(input.label ?? '').trim();
  const name = String(input.name ?? '').trim();
  const factor = Number(input.toBaseFactor);
  if (!label) errors.label = 'Escribe la abreviatura.';
  else if (label.length > 12) errors.label = 'Usa máximo 12 caracteres.';
  else if (listUnits().some((u) => u.id !== existing?.id && u.label.toLowerCase() === label.toLowerCase())) {
    errors.label = 'Ya existe una unidad con esa abreviatura.';
  }
  if (!UNIT_DIMENSIONS.some((d) => d.value === input.dimension)) errors.dimension = 'Elige el tipo de medida.';
  else if (existing && existing.dimension !== input.dimension && unitUsageTotal(existing.code) > 0) {
    errors.dimension = 'No se puede cambiar el tipo: la unidad ya se usa en tus datos.';
  }
  if (!Number.isFinite(factor) || factor <= 0 || factor >= 1e9) errors.toBaseFactor = 'El factor debe ser un número mayor que 0.';
  return { errors, values: { label, name, dimension: input.dimension, toBaseFactor: factor } };
}

function uniqueCode(label) {
  const base = slugCode(label) || 'unidad';
  let code = base;
  let n = 2;
  while (listUnits().some((u) => u.code === code)) { code = `${base}-${n}`; n += 1; }
  return code;
}

/** { ok, errors, unit }. El `code` se fija al crear y nunca cambia (lo referencian tus datos). */
export function createUnit(input) {
  const { errors, values } = validate(input, null);
  if (Object.keys(errors).length) return { ok: false, errors };
  // Colección vacía (documento sin unidades): primero se materializa la semilla editable.
  if (!State.getCollection(COLLECTION).length) State.setCollection(COLLECTION, DEFAULT_UNITS.map((u) => ({ ...u })));
  const unit = {
    id: generateId(),
    code: uniqueCode(values.label),
    name: values.name,
    label: values.label,
    dimension: values.dimension,
    toBaseFactor: values.toBaseFactor,
    baseLabel: baseLabelFor(values.dimension, values.toBaseFactor, values.label, null),
    status: 'active',
  };
  State.setCollection(COLLECTION, [...State.getCollection(COLLECTION), unit]);
  return { ok: true, unit };
}

export function updateUnit(id, input) {
  const stored = State.getCollection(COLLECTION);
  const existing = stored.find((u) => u.id === id);
  if (!existing) return { ok: false, errors: { label: 'La unidad ya no existe.' } };
  const { errors, values } = validate(input, existing);
  if (Object.keys(errors).length) return { ok: false, errors };
  const baseLabel = baseLabelFor(values.dimension, values.toBaseFactor, values.label, id);
  const updated = { ...existing, ...values, baseLabel };
  // Si la base de la dimensión cambió de etiqueta, las demás unidades de esa dimensión la siguen.
  const wasBase = existing.toBaseFactor === 1;
  const next = stored.map((u) => {
    if (u.id === id) return updated;
    if (wasBase && u.dimension === existing.dimension && u.baseLabel === existing.label) return { ...u, baseLabel: values.label };
    return u;
  });
  State.setCollection(COLLECTION, next);
  return { ok: true, unit: updated };
}

export function setUnitStatus(id, status) {
  State.setCollection(COLLECTION, State.getCollection(COLLECTION).map((u) => (u.id === id ? { ...u, status } : u)));
}

/** Solo se elimina una unidad sin uso; si se usa, se desactiva. */
export function deleteUnit(id) {
  const unit = State.getCollection(COLLECTION).find((u) => u.id === id);
  if (!unit) return { ok: false };
  if (unitUsageTotal(unit.code) > 0) return { ok: false, inUse: true };
  State.setCollection(COLLECTION, State.getCollection(COLLECTION).filter((u) => u.id !== id));
  return { ok: true };
}
