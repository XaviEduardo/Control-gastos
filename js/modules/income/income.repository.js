import State from '../../core/state.js';
import { generateId } from '../../core/id.js';

const COLLECTION = 'incomes';

function list() {
  return State.getCollection(COLLECTION);
}

function getById(id) {
  return list().find((item) => item.id === id);
}

// `dueDay` (opcional, 1-31): día fijo de un ingreso mensual (recurrenceService.addMonthly). Lo
// fija movementSeriesService al partir una serie anclada al 29-31. Los formularios de ingreso no
// lo editan: si no viene en `data`, se conserva el existente mientras la fecha no cambie.
function resolveDueDay(data, existing) {
  if (data.dueDay !== undefined) return data.dueDay ? Number(data.dueDay) : undefined;
  if (existing?.dueDay && String(existing.date).slice(0, 10) === String(data.date).slice(0, 10)) return existing.dueDay;
  return undefined;
}

function buildFields(data, existing = null) {
  return {
    description: data.description.trim(),
    incomeTypeId: data.incomeTypeId,
    amount: Number(data.amount),
    date: data.date,
    frequency: data.frequency || 'once',
    customRule: data.frequency === 'custom' ? { intervalDays: Number(data.intervalDays) || 30 } : undefined,
    dueDay: resolveDueDay(data, existing),
    // Último día (inclusive) de una serie recurrente; sin sentido para 'once'.
    endDate: data.endDate && (data.frequency || 'once') !== 'once' ? data.endDate : undefined,
    notes: (data.notes || '').trim(),
  };
}

function create(data) {
  const now = new Date().toISOString();
  const income = { id: generateId(), ...buildFields(data), createdAt: now, updatedAt: now };
  State.setCollection(COLLECTION, [...list(), income]);
  return income;
}

function update(id, data) {
  const now = new Date().toISOString();
  const items = list().map((item) => (item.id === id
    ? { ...item, ...buildFields(data, item), updatedAt: now }
    : item));
  State.setCollection(COLLECTION, items);
  return getById(id);
}

function remove(id) {
  State.setCollection(COLLECTION, list().filter((item) => item.id !== id));
}

function duplicate(id) {
  const original = getById(id);
  if (!original) return null;
  const now = new Date().toISOString();
  const copy = { ...original, id: generateId(), description: `${original.description} (copia)`, createdAt: now, updatedAt: now };
  State.setCollection(COLLECTION, [...list(), copy]);
  return copy;
}

// Deshacer una eliminación: vuelve a insertar el registro tal cual (mismo id). No duplica.
function restore(snapshot) {
  if (!snapshot?.id || getById(snapshot.id)) return getById(snapshot?.id) || null;
  State.setCollection(COLLECTION, [...list(), { ...snapshot }]);
  return getById(snapshot.id);
}

export default { list, getById, create, update, remove, duplicate, restore };
