// Cambios de monto en movimientos recurrentes SIN reescribir el historial. Un Income/Expense
// recurrente es un solo registro cuyas ocurrencias se calculan al vuelo (recurrenceService); si
// se editara su `amount` directamente, todos los meses pasados cambiarían también. Aquí la serie
// se parte en dos: la original se cierra (`endDate`) y una copia nueva continúa con el monto
// nuevo. Los repositorios solo hacen CRUD; esta decisión vive aquí.

import IncomeRepository from '../modules/income/income.repository.js';
import ExpenseRepository from '../modules/expenses/expense.repository.js';
import ExpensePaymentRepository from '../modules/expenses/expense-payment.repository.js';
import { isRecurring, nextOccurrenceOnOrAfter } from './recurrenceService.js';
import { parseISODate, toISODate } from '../core/dates.js';

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function repositoryFor(kind) {
  if (kind === 'income') return IncomeRepository;
  if (kind === 'expense') return ExpenseRepository;
  throw new Error(`movementSeriesService: tipo desconocido "${kind}"`);
}

/** Registro guardado -> forma de datos que esperan create/update de los repositorios (que
 * reconstruyen todos los campos: p. ej. `customRule` se vuelve a armar desde `intervalDays`). */
function toRepositoryData(item) {
  return {
    ...item,
    date: item.date ? String(item.date).slice(0, 10) : item.date,
    intervalDays: item.customRule?.intervalDays,
    dueDay: item.dueDay ?? '',
    endDate: item.endDate || '',
  };
}

function sameSchedule(original, fields) {
  const frequency = fields.frequency || 'once';
  if (frequency !== (original.frequency || 'once')) return false;
  if (frequency === 'custom' && Number(fields.intervalDays || 0) !== Number(original.customRule?.intervalDays || 0)) return false;
  // Sin `dueDay` en los campos (formularios que no lo editan) se conserva el del original.
  const dueDay = fields.dueDay === undefined ? original.dueDay : fields.dueDay;
  return Number(dueDay || 0) === Number(original.dueDay || 0);
}

/** true si guardar `newFields` sobre `original` es un cambio de monto en un movimiento
 * recurrente (la UI debe preguntar desde cuándo aplica). */
export function isRecurringAmountChange(original, newFields) {
  if (!original || !isRecurring(original)) return false;
  return Number(newFields?.amount) !== Number(original.amount);
}

/** Aplica `newFields` (mismos campos que acepta el repositorio) a partir de `effectiveDate`
 * ('YYYY-MM-DD') conservando el historial:
 * - Si effectiveDate <= date del original (o el original ya terminó antes), se actualiza el
 *   original tal cual (no hay historial que conservar).
 * - Si no, el original se cierra con endDate = día anterior a la primera ocurrencia nueva y se
 *   crea una copia con los campos nuevos. Si la programación (frecuencia/intervalo/día) no
 *   cambió, la copia arranca en la primera ocurrencia de la serie original en o después de
 *   effectiveDate, para no desfasar el día (ej. semanal de lunes sigue siendo de lunes); si
 *   cambió, arranca exactamente en effectiveDate.
 * La fecha de término (newFields.endDate, si no la del original) se respeta: si la serie nueva
 * empezaría después de ella, solo se cierra el original (no se crea copia); si cabe, la copia la
 * hereda. Los ExpensePayments de ocurrencias >= inicio de la copia pasan a la copia.
 * Devuelve { original, created } (created = null si no se creó serie nueva). */
export function changeAmountFrom({ kind, id, newFields, effectiveDate }) {
  const repository = repositoryFor(kind);
  const original = repository.getById(id);
  if (!original) throw new Error('movementSeriesService: el movimiento ya no existe.');
  if (!ISO_DATE.test(effectiveDate || '')) throw new Error('movementSeriesService: fecha de inicio no válida.');

  const originalDate = String(original.date).slice(0, 10);
  const endedBefore = original.endDate && effectiveDate > original.endDate;
  if (!isRecurring(original) || effectiveDate <= originalDate || endedBefore) {
    return { original: repository.update(id, newFields), created: null };
  }

  let startDate = effectiveDate;
  if (sameSchedule(original, newFields)) {
    // Sin la fecha de término: si la siguiente ocurrencia cae después de ella, se detecta abajo.
    const next = nextOccurrenceOnOrAfter({ ...original, endDate: undefined }, parseISODate(effectiveDate));
    if (next) startDate = toISODate(next);
  }

  const dayBefore = parseISODate(startDate);
  dayBefore.setDate(dayBefore.getDate() - 1);
  let closeDate = toISODate(dayBefore);
  const targetEnd = newFields.endDate || original.endDate || '';
  if (targetEnd && startDate > targetEnd) {
    // La serie nueva no tendría ocurrencias: solo se cierra el original (sin alargarlo).
    if (targetEnd < closeDate) closeDate = targetEnd;
    return { original: repository.update(id, { ...toRepositoryData(original), endDate: closeDate }), created: null };
  }
  const closed = repository.update(id, { ...toRepositoryData(original), endDate: closeDate });

  const base = toRepositoryData(original);
  const extra = {};
  // Movimiento mensual (ingreso o gasto) sin día fijo anclado al 29-31: la nueva serie podría
  // arrancar en un mes corto (ej. 28 de febrero) y quedarse en ese día. Se fija dueDay al día
  // original para conservarlo.
  const originalDay = parseISODate(originalDate).getDate();
  if (newFields.frequency === 'monthly' && !(newFields.dueDay ?? original.dueDay) && originalDay > 28) {
    extra.dueDay = originalDay;
  }
  const created = repository.create({
    ...base,
    ...newFields,
    ...extra,
    date: startDate,
    endDate: targetEnd,
  });
  if (kind === 'expense') ExpensePaymentRepository.reassignFrom(id, created.id, startDate);

  return { original: closed, created };
}
