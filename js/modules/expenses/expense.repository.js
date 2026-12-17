import State from '../../core/state.js';
import { generateId } from '../../core/id.js';
import ExpensePaymentRepository from './expense-payment.repository.js';

const COLLECTION = 'expenses';

function list() {
  return State.getCollection(COLLECTION);
}

function getById(id) {
  return list().find((item) => item.id === id);
}

function buildFields(data) {
  return {
    description: data.description.trim(),
    categoryId: data.categoryId,
    amount: Number(data.amount),
    date: data.date,
    frequency: data.frequency || 'once',
    customRule: data.frequency === 'custom' ? { intervalDays: Number(data.intervalDays) || 30 } : undefined,
    dueDay: data.dueDay ? Number(data.dueDay) : undefined,
    // Último día (inclusive) de una serie recurrente; sin sentido para 'once'.
    endDate: data.endDate && (data.frequency || 'once') !== 'once' ? data.endDate : undefined,
    paymentMethod: (data.paymentMethod || '').trim(),
    notes: (data.notes || '').trim(),
  };
}

function create(data) {
  const now = new Date().toISOString();
  const expense = { id: generateId(), ...buildFields(data), createdAt: now, updatedAt: now };
  State.setCollection(COLLECTION, [...list(), expense]);
  return expense;
}

function update(id, data) {
  const now = new Date().toISOString();
  const items = list().map((item) => (item.id === id
    ? { ...item, ...buildFields(data), updatedAt: now }
    : item));
  State.setCollection(COLLECTION, items);
  return getById(id);
}

function remove(id) {
  State.setCollection(COLLECTION, list().filter((item) => item.id !== id));
  // Evita registros de pago huérfanos (ver expense-payment.repository.js) — centralizado aquí
  // en vez de en cada pantalla que elimina un gasto (Calendario/Gastos/Movimientos), para que
  // ningún llamador futuro pueda olvidarlo.
  ExpensePaymentRepository.removeByExpenseId(id);
}

function duplicate(id) {
  const original = getById(id);
  if (!original) return null;
  const now = new Date().toISOString();
  const copy = { ...original, id: generateId(), description: `${original.description} (copia)`, createdAt: now, updatedAt: now };
  State.setCollection(COLLECTION, [...list(), copy]);
  return copy;
}

// Deshacer una eliminación: vuelve a insertar el gasto (mismo id, así siguen valiendo sus
// referencias, p. ej. linkedExpenseId de una lista de mandado) y sus pagos registrados.
function restore(snapshot, payments = []) {
  if (!snapshot?.id) return null;
  if (!getById(snapshot.id)) State.setCollection(COLLECTION, [...list(), { ...snapshot }]);
  ExpensePaymentRepository.restoreMany(payments.filter((p) => p.expenseId === snapshot.id));
  return getById(snapshot.id);
}

export default { list, getById, create, update, remove, duplicate, restore };
