// Suite movement-series: cambios de monto en series recurrentes, pagos, repositorios income/expense.
import State from './js/core/state.js';
import { toISODate, startOfMonth, endOfMonth } from './js/core/dates.js';
import { changeAmountFrom, isRecurringAmountChange } from './js/services/movementSeriesService.js';
import ExpenseRepository from './js/modules/expenses/expense.repository.js';
import IncomeRepository from './js/modules/income/income.repository.js';
import ExpensePaymentRepository from './js/modules/expenses/expense-payment.repository.js';
import { getOccurrencesInRange } from './js/services/recurrenceService.js';
let pass = 0; let fail = 0;
function eq(name, actual, expected) {
  const a = JSON.stringify(actual); const e = JSON.stringify(expected);
  if (a === e) { pass += 1; } else { fail += 1; print(`FAIL ${name} | got ${a} | exp ${e}`); }
}
const d = (iso) => { const [y, m, dd] = iso.split("-").map(Number); return new Date(y, m - 1, dd); };
const endD = (iso) => { const x = d(iso); x.setHours(23, 59, 59, 999); return x; };
const occ = (item, a, b) => getOccurrencesInRange(item, d(a), endD(b)).map(toISODate);
const allMidnight = (item, a, b) => getOccurrencesInRange(item, d(a), endD(b)).every((x) => x.getHours() === 0 && x.getMinutes() === 0);

// ---- movementSeriesService ----
function seriesScenario(kind) {
  State.reset({
    settings: {},
    expenseCategories: [{ id: 'c1', name: 'Renta', status: 'active' }],
    incomeTypes: [{ id: 't1', name: 'Sueldo', status: 'active' }],
    expenses: [], incomes: [], expensePayments: [],
  });
  const repo = kind === 'income' ? IncomeRepository : ExpenseRepository;
  const base = { description: 'Serie', amount: 1000, date: '2026-01-05', frequency: 'weekly', notes: 'n', ...(kind === 'income' ? { incomeTypeId: 't1' } : { categoryId: 'c1', paymentMethod: 'tarjeta' }) };
  const original = repo.create(base);
  return { repo, base, original };
}
const total = (kind, from, to) => {
  const items = State.getCollection(kind === 'income' ? 'incomes' : 'expenses');
  return items.reduce((s, it) => s + getOccurrencesInRange(it, d(from), endD(to)).length * it.amount, 0);
};
{
  const { repo, base, original } = seriesScenario('expense');
  ExpensePaymentRepository.markPaid(original.id, '2026-01-12', '2026-01-12');
  const janBefore = total('expense', '2026-01-01', '2026-01-31');
  const febBefore = total('expense', '2026-02-01', '2026-02-28');
  eq('isRecurringAmountChange', [isRecurringAmountChange(original, { ...base, amount: 1200 }), isRecurringAmountChange(original, { ...base, amount: 1000 })], [true, false]);
  // Cambio efectivo un miércoles: la serie de lunes sigue en lunes.
  const res = changeAmountFrom({ kind: 'expense', id: original.id, newFields: { ...base, amount: 1200 }, effectiveDate: '2026-02-04' });
  eq('original cerrado el día anterior a la 1a ocurrencia nueva', res.original.endDate, '2026-02-08');
  eq('nuevo arranca en la siguiente ocurrencia (lunes)', res.created.date, '2026-02-09');
  eq('nuevo conserva categoría/frecuencia/método', [res.created.categoryId, res.created.frequency, res.created.paymentMethod, res.created.amount], ['c1', 'weekly', 'tarjeta', 1200]);
  eq('original conserva monto', res.original.amount, 1000);
  eq('enero intacto', total('expense', '2026-01-01', '2026-01-31'), janBefore);
  eq('febrero: 1-8 viejo, 9+ nuevo', total('expense', '2026-02-01', '2026-02-28'), 1000 * 1 + 1200 * 3);
  eq('febrero antes del cambio era', febBefore, 4000);
  const allOcc = State.getCollection('expenses').flatMap((e) => getOccurrencesInRange(e, d('2026-01-01'), endD('2026-03-31')).map(toISODate));
  eq('sin ocurrencias duplicadas', allOcc.length, new Set(allOcc).size);
  eq('pagos siguen apuntando al original', ExpensePaymentRepository.isPaid(original.id, '2026-01-12'), true);
  eq('2 registros', State.getCollection('expenses').length, 2);
}
{
  const { base, original } = seriesScenario('expense');
  const res = changeAmountFrom({ kind: 'expense', id: original.id, newFields: { ...base, amount: 900 }, effectiveDate: '2026-01-05' });
  eq('effectiveDate <= date: actualiza original', [res.created, res.original.amount, res.original.endDate, State.getCollection('expenses').length], [null, 900, undefined, 1]);
}
{
  const { base, original } = seriesScenario('income');
  const res = changeAmountFrom({ kind: 'income', id: original.id, newFields: { ...base, amount: 1500, frequency: 'semimonthly' }, effectiveDate: '2026-03-01' });
  eq('ingreso con cambio de frecuencia arranca en effectiveDate', [res.original.endDate, res.created.date, res.created.incomeTypeId], ['2026-02-28', '2026-03-01', 't1']);
  eq('ingreso marzo = 2 quincenas nuevas', total('income', '2026-03-01', '2026-03-31'), 3000);
}
{
  State.reset({ settings: {}, expenseCategories: [{ id: 'c1', name: 'R', status: 'active' }], expenses: [], expensePayments: [] });
  const o = ExpenseRepository.create({ description: 'Renta', amount: 5000, date: '2026-01-31', frequency: 'monthly', categoryId: 'c1' });
  const res = changeAmountFrom({ kind: 'expense', id: o.id, newFields: { description: 'Renta', amount: 5500, date: '2026-01-31', frequency: 'monthly', categoryId: 'c1' }, effectiveDate: '2026-02-10' });
  eq('mensual día 31 -> nuevo arranca 28-feb y conserva día 31', [res.original.endDate, res.created.date, res.created.dueDay], ['2026-02-27', '2026-02-28', 31]);
  eq('mensual: marzo 31 con monto nuevo', occ(res.created, '2026-03-01', '2026-03-31'), ['2026-03-31']);
  const custom = ExpenseRepository.create({ description: 'C', amount: 10, date: '2026-01-01', frequency: 'custom', intervalDays: 10, categoryId: 'c1' });
  const r2 = changeAmountFrom({ kind: 'expense', id: custom.id, newFields: { description: 'C', amount: 20, date: '2026-01-01', frequency: 'custom', intervalDays: 10, categoryId: 'c1' }, effectiveDate: '2026-01-15' });
  eq('custom: intervalo conservado en original y nuevo', [r2.original.customRule.intervalDays, r2.created.customRule.intervalDays, r2.created.date], [10, 10, '2026-01-21']);
}

// M3: ingreso mensual del 31 conserva el día tras un cambio de monto (dueDay en ingresos)
{
  State.reset({ settings: {}, incomeTypes: [{ id: 't1', name: 'Sueldo', status: 'active' }], incomes: [] });
  const o = IncomeRepository.create({ description: 'Sueldo', amount: 100, date: '2026-01-31', frequency: 'monthly', incomeTypeId: 't1' });
  const res = changeAmountFrom({ kind: 'income', id: o.id, newFields: { description: 'Sueldo', amount: 120, date: '2026-01-31', frequency: 'monthly', incomeTypeId: 't1', endDate: '' }, effectiveDate: '2026-02-10' });
  eq('ingreso 31: nuevo arranca 28-feb con dueDay 31', [res.original.endDate, res.created.date, res.created.dueDay], ['2026-02-27', '2026-02-28', 31]);
  eq('ingreso 31: ocurrencias 28-feb, 31-mar, 30-abr', occ(res.created, '2026-02-01', '2026-04-30'), ['2026-02-28', '2026-03-31', '2026-04-30']);
  // editar después desde el formulario (sin dueDay en el payload) lo conserva si la fecha no cambia
  const upd = IncomeRepository.update(res.created.id, { description: 'Sueldo', amount: 130, date: '2026-02-28', frequency: 'monthly', incomeTypeId: 't1' });
  eq('ingreso: dueDay se conserva al editar', [upd.dueDay, occ(upd, '2026-03-01', '2026-03-31')], [31, ['2026-03-31']]);
  const moved = IncomeRepository.update(res.created.id, { description: 'Sueldo', amount: 130, date: '2026-03-15', frequency: 'monthly', incomeTypeId: 't1' });
  eq('ingreso: cambiar la fecha suelta dueDay', moved.dueDay, undefined);
}
// M2: changeAmountFrom respeta la fecha de término
{
  State.reset({ settings: {}, expenseCategories: [{ id: 'c1', name: 'R', status: 'active' }], expenses: [], expensePayments: [] });
  const fields = { description: 'S', amount: 100, date: '2026-01-05', frequency: 'weekly', categoryId: 'c1', endDate: '2026-03-02' };
  const o = ExpenseRepository.create(fields);
  const res = changeAmountFrom({ kind: 'expense', id: o.id, newFields: { ...fields, amount: 150 }, effectiveDate: '2026-02-04' });
  eq('endDate: la nueva serie hereda la fecha de término', [res.original.endDate, res.created.date, res.created.endDate], ['2026-02-08', '2026-02-09', '2026-03-02']);
  eq('endDate: sin ocurrencias después del término', occ(res.created, '2026-02-01', '2026-04-30'), ['2026-02-09', '2026-02-16', '2026-02-23', '2026-03-02']);
  const o2 = ExpenseRepository.create({ ...fields, endDate: '2026-02-03' });
  const r2 = changeAmountFrom({ kind: 'expense', id: o2.id, newFields: { ...fields, amount: 150, endDate: '2026-02-03' }, effectiveDate: '2026-02-03' });
  eq('endDate: nueva serie empezaría después del término -> solo cierra', [r2.created, r2.original.endDate, r2.original.amount], [null, '2026-02-03', 100]);
  const o3 = ExpenseRepository.create({ ...fields, endDate: '' });
  const r3 = changeAmountFrom({ kind: 'expense', id: o3.id, newFields: { ...fields, amount: 150, endDate: '2026-02-06' }, effectiveDate: '2026-02-04' });
  eq('endDate nuevo antes del inicio nuevo -> solo cierra en esa fecha', [r3.created, r3.original.endDate, State.getCollection('expenses').length], [null, '2026-02-06', 4]);
  const o4 = ExpenseRepository.create({ ...fields, endDate: '' });
  const r4 = changeAmountFrom({ kind: 'expense', id: o4.id, newFields: { ...fields, amount: 150, endDate: '2026-02-20' }, effectiveDate: '2026-02-04' });
  eq('endDate nuevo sobrescribe', r4.created.endDate, '2026-02-20');
}
// B3: pagos adelantados pasan a la serie nueva
{
  State.reset({ settings: {}, expenseCategories: [{ id: 'c1', name: 'R', status: 'active' }], expenses: [], expensePayments: [] });
  const o = ExpenseRepository.create({ description: 'S', amount: 100, date: '2026-01-05', frequency: 'weekly', categoryId: 'c1' });
  ExpensePaymentRepository.markPaid(o.id, '2026-02-02', '2026-02-02');
  ExpensePaymentRepository.markPaid(o.id, '2026-02-16', '2026-02-01');
  const res = changeAmountFrom({ kind: 'expense', id: o.id, newFields: { description: 'S', amount: 150, date: '2026-01-05', frequency: 'weekly', categoryId: 'c1' }, effectiveDate: '2026-02-04' });
  eq('pagos: anterior se queda en el original', ExpensePaymentRepository.isPaid(o.id, '2026-02-02'), true);
  eq('pagos: adelantado pasa a la serie nueva', [ExpensePaymentRepository.isPaid(res.created.id, '2026-02-16'), ExpensePaymentRepository.isPaid(o.id, '2026-02-16')], [true, false]);
}

print(`RESULT pass=${pass} fail=${fail}`);
