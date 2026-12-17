// "Marcar gasto como pagado" (ver docs/decisions.md): un `Expense` recurrente es UN solo
// registro (nunca se duplica por ocurrencia — regla ya establecida en todo el proyecto), así
// que el estado "pagado" no puede vivir en el propio `Expense`. Cada `ExpensePayment` referencia
// `expenseId` + `occurrenceDate` (string 'YYYY-MM-DD', la fecha concreta de esa ocurrencia —
// para un gasto único, es simplemente su `date`); la presencia de un registro significa
// "pagado", su ausencia "pendiente". `paidDate` es cuándo se pagó de verdad, que puede diferir
// de `occurrenceDate` (fecha esperada).

import State from '../../core/state.js';
import { generateId } from '../../core/id.js';

const COLLECTION = 'expensePayments';

function all() {
  return State.getCollection(COLLECTION);
}

function find(expenseId, occurrenceDate) {
  return all().find((p) => p.expenseId === expenseId && p.occurrenceDate === occurrenceDate);
}

function isPaid(expenseId, occurrenceDate) {
  return !!find(expenseId, occurrenceDate);
}

// Upsert: si ya existe un pago para esta ocurrencia, solo actualiza paidDate (nunca duplica).
function markPaid(expenseId, occurrenceDate, paidDate) {
  const existing = find(expenseId, occurrenceDate);
  if (existing) {
    const items = all().map((p) => (p.id === existing.id ? { ...p, paidDate } : p));
    State.setCollection(COLLECTION, items);
    return find(expenseId, occurrenceDate);
  }
  const payment = {
    id: generateId(),
    expenseId,
    occurrenceDate,
    paidDate,
    createdAt: new Date().toISOString(),
  };
  State.setCollection(COLLECTION, [...all(), payment]);
  return payment;
}

function markUnpaid(expenseId, occurrenceDate) {
  State.setCollection(COLLECTION, all().filter((p) => !(p.expenseId === expenseId && p.occurrenceDate === occurrenceDate)));
}

// Limpieza al eliminar un Expense por completo (ver expense.module.js/movement-form.js) — si no,
// quedarían registros de pago huérfanos apuntando a un expenseId que ya no existe.
function removeByExpenseId(expenseId) {
  State.setCollection(COLLECTION, all().filter((p) => p.expenseId !== expenseId));
}

// Al partir una serie (movementSeriesService): los pagos de ocurrencias en o después de
// `fromDate` ('YYYY-MM-DD') pasan del gasto original al nuevo.
function reassignFrom(fromExpenseId, toExpenseId, fromDate) {
  let moved = 0;
  const items = all().map((p) => {
    if (p.expenseId !== fromExpenseId || String(p.occurrenceDate) < fromDate) return p;
    moved += 1;
    return { ...p, expenseId: toExpenseId };
  });
  if (moved) State.setCollection(COLLECTION, items);
  return moved;
}

// Deshacer: re-inserta pagos eliminados (los que ya existan para esa ocurrencia se omiten).
function restoreMany(payments = []) {
  const missing = payments.filter((p) => p?.expenseId && !find(p.expenseId, p.occurrenceDate));
  if (missing.length) State.setCollection(COLLECTION, [...all(), ...missing.map((p) => ({ ...p }))]);
  return missing.length;
}

function forExpense(expenseId) {
  return all().filter((p) => p.expenseId === expenseId);
}

export default { all, find, isPaid, markPaid, markUnpaid, removeByExpenseId, reassignFrom, restoreMany, forExpense };
