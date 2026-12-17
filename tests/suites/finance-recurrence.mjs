// Suite finance-recurrence: recurrencias (DST, semimonthly, endDate), roundMoney, totales, mandado, groceryService.
// Se ejecuta con varias TZ desde tests/run.sh.
import State from './js/core/state.js';
import { getOccurrencesInRange, FREQUENCY_OPTIONS, frequencyLabel } from './js/services/recurrenceService.js';
import { toISODate, startOfMonth, endOfMonth } from './js/core/dates.js';
import { roundMoney } from './js/core/currency.js';
import { totalExpenses, totalIncome, mandadoTotal, balance, expensesByCategory } from './js/services/financeService.js';
import { listTotals } from './js/services/groceryService.js';
let pass = 0; let fail = 0;
function eq(name, actual, expected) {
  const a = JSON.stringify(actual); const e = JSON.stringify(expected);
  if (a === e) { pass += 1; } else { fail += 1; print(`FAIL ${name} | got ${a} | exp ${e}`); }
}
const d = (iso) => { const [y, m, dd] = iso.split("-").map(Number); return new Date(y, m - 1, dd); };
const endD = (iso) => { const x = d(iso); x.setHours(23, 59, 59, 999); return x; };
const occ = (item, a, b) => getOccurrencesInRange(item, d(a), endD(b)).map(toISODate);
const allMidnight = (item, a, b) => getOccurrencesInRange(item, d(a), endD(b)).every((x) => x.getHours() === 0 && x.getMinutes() === 0);

print(`TZ offset Mar1=${new Date(2026, 2, 1).getTimezoneOffset()} Mar15=${new Date(2026, 2, 15).getTimezoneOffset()} Nov15=${new Date(2026, 10, 15).getTimezoneOffset()}`);

// ---- DST (marzo 2026: EE.UU. cambia el 8 de marzo) ----
eq('weekly cruza DST marzo', occ({ date: '2026-02-26', frequency: 'weekly' }, '2026-03-01', '2026-03-31'), ['2026-03-05', '2026-03-12', '2026-03-19', '2026-03-26']);
eq('weekly a medianoche local', allMidnight({ date: '2026-02-26', frequency: 'weekly' }, '2026-03-01', '2026-03-31'), true);
eq('custom 3 días cruza DST', occ({ date: '2026-03-02', frequency: 'custom', customRule: { intervalDays: 3 } }, '2026-03-06', '2026-03-16'), ['2026-03-08', '2026-03-11', '2026-03-14']);
eq('weekly anclado hace 1 año (cruza 2 DST)', occ({ date: '2025-03-03', frequency: 'weekly' }, '2026-03-01', '2026-03-20'), ['2026-03-02', '2026-03-09', '2026-03-16']);
eq('biweekly cruza DST noviembre', occ({ date: '2026-10-20', frequency: 'biweekly' }, '2026-10-01', '2026-11-30'), ['2026-10-20', '2026-11-03', '2026-11-17']);
eq('biweekly sigue siendo cada 14 días', FREQUENCY_OPTIONS.find((f) => f.value === 'biweekly').label, 'Quincenal (cada 14 días)');
eq('semimonthly label', frequencyLabel('semimonthly'), 'Días 15 y último del mes');

// ---- semimonthly ----
eq('semimonthly feb 2026', occ({ date: '2026-01-01', frequency: 'semimonthly' }, '2026-02-01', '2026-02-28'), ['2026-02-15', '2026-02-28']);
eq('semimonthly feb 2028 bisiesto', occ({ date: '2026-01-01', frequency: 'semimonthly' }, '2028-02-01', '2028-02-29'), ['2028-02-15', '2028-02-29']);
eq('semimonthly abril (30)', occ({ date: '2026-01-01', frequency: 'semimonthly' }, '2026-04-01', '2026-04-30'), ['2026-04-15', '2026-04-30']);
eq('semimonthly marzo (31)', occ({ date: '2026-01-01', frequency: 'semimonthly' }, '2026-03-01', '2026-03-31'), ['2026-03-15', '2026-03-31']);
eq('semimonthly respeta anchor', occ({ date: '2026-03-20', frequency: 'semimonthly' }, '2026-03-01', '2026-04-30'), ['2026-03-31', '2026-04-15', '2026-04-30']);
eq('semimonthly rango parcial', occ({ date: '2026-01-01', frequency: 'semimonthly' }, '2026-03-16', '2026-04-20'), ['2026-03-31', '2026-04-15']);

// ---- monthly dueDay 31 ----
eq('monthly dueDay 31', occ({ date: '2026-01-31', frequency: 'monthly', dueDay: 31 }, '2026-01-01', '2026-04-30'), ['2026-01-31', '2026-02-28', '2026-03-31', '2026-04-30']);
eq('monthly sin dueDay ancla 31', occ({ date: '2026-01-31', frequency: 'monthly' }, '2026-02-01', '2026-03-31'), ['2026-02-28', '2026-03-31']);

// ---- endDate inclusive ----
eq('endDate inclusive (weekly)', occ({ date: '2026-03-02', frequency: 'weekly', endDate: '2026-03-16' }, '2026-03-01', '2026-03-31'), ['2026-03-02', '2026-03-09', '2026-03-16']);
eq('endDate excluye posteriores (monthly)', occ({ date: '2026-01-10', frequency: 'monthly', endDate: '2026-03-09' }, '2026-01-01', '2026-06-30'), ['2026-01-10', '2026-02-10']);
eq('endDate antes del rango', occ({ date: '2026-01-10', frequency: 'monthly', endDate: '2026-02-01' }, '2026-03-01', '2026-03-31'), []);
eq('endDate semimonthly', occ({ date: '2026-01-01', frequency: 'semimonthly', endDate: '2026-03-15' }, '2026-03-01', '2026-03-31'), ['2026-03-15']);

// ---- once ----
eq('once dentro', occ({ date: '2026-03-08', frequency: 'once' }, '2026-03-01', '2026-03-31'), ['2026-03-08']);
eq('once fuera', occ({ date: '2026-04-08', frequency: 'once' }, '2026-03-01', '2026-03-31'), []);
eq('once límite fin de rango', occ({ date: '2026-03-31', frequency: 'once' }, '2026-03-01', '2026-03-31'), ['2026-03-31']);
eq('yearly', occ({ date: '2024-02-29', frequency: 'yearly' }, '2026-01-01', '2026-12-31'), ['2026-02-28']);

// ---- roundMoney ----
eq('roundMoney 0.1+0.2', roundMoney(0.1 + 0.2), 0.3);
eq('roundMoney 1.005', roundMoney(1.005), 1.01);
eq('roundMoney -1.005', roundMoney(-1.005), -1.01);
eq('roundMoney -0.004 -> 0 (sin -0)', Object.is(roundMoney(-0.004), 0), true);
eq('roundMoney 10.005 / 1234.565', [roundMoney(10.005), roundMoney(1234.565)], [10.01, 1234.57]);
eq('roundMoney NaN', roundMoney('x'), 0);
let badHalf = [];
for (let c = 0; c < 100000; c += 1) { const v = (c + 0.5) / 100; const r = roundMoney(Number(v.toFixed(3))); if (Math.round(r * 100) !== c + 1) badHalf.push(v); }
eq('roundMoney x.xx5 en [0,1000) redondea hacia arriba', badHalf.slice(0, 5), []);

// ---- mandadoTotal por id + totales con centavos ----
State.reset({
  settings: { mandadoCategoryId: 'cat-m' },
  expenseCategories: [{ id: 'cat-m', name: 'Súper', status: 'active' }, { id: 'cat-x', name: 'Mandado', status: 'active' }],
  incomeTypes: [{ id: 't1', name: 'Sueldo', status: 'active' }],
  expenses: [
    { id: 'e1', categoryId: 'cat-m', amount: 0.1, date: '2026-03-02', frequency: 'once' },
    { id: 'e2', categoryId: 'cat-m', amount: 0.2, date: '2026-03-03', frequency: 'once' },
    { id: 'e3', categoryId: 'cat-x', amount: 100, date: '2026-03-03', frequency: 'once' },
  ],
  incomes: [{ id: 'i1', incomeTypeId: 't1', amount: 100.3, date: '2026-03-01', frequency: 'once' }],
  expensePayments: [],
});
const march = { type: 'month', date: '2026-03-10' };
eq('mandadoTotal usa id (no el nombre "Mandado")', mandadoTotal(march), 0.3);
eq('totalExpenses redondeado', totalExpenses(march), 100.3);
eq('balance redondeado', balance(march), 0);
eq('expensesByCategory redondeado', expensesByCategory(march).map((e) => e.total), [0.3, 100]);
State.setSettings({ mandadoCategoryId: null });
eq('mandadoTotal sin id -> null', mandadoTotal(march), null);
State.setSettings({ mandadoCategoryId: 'no-existe' });
eq('mandadoTotal id inexistente -> null', mandadoTotal(march), null);

// ---- groceryService ----
State.reset({ groceryListItems: [
  { groceryListId: 'L', quantity: 3, estimatedPrice: 0.1, actualPrice: 0.1 },
  { groceryListId: 'L', quantity: 1, estimatedPrice: 0.2, actualPrice: 0.2 },
] });
eq('listTotals redondeado', (({ estimated, real, difference }) => ({ estimated, real, difference }))(listTotals({ id: 'L', budget: 1 })), { estimated: 0.5, real: 0.5, difference: 0.5 });

print(`RESULT pass=${pass} fail=${fail}`);
