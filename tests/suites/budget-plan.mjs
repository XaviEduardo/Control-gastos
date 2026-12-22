// Suite budget-plan: budgetPlanService (sugerencias, % del ingreso, restante, mandado vs presupuesto),
// BudgetRepository.applyCategoryAmounts, recurrenceSummary, frequentIncomes y el editor masivo.
import './minidom.mjs';
import State from './js/core/state.js';
import {
  spendingChanges, simulatePurchase, monthOutlook, roundSuggestion, planIncome, suggestFromHistory, splitByPercent, percentTotal, planTotals,
  budgetEditorRows, remainingMessage, leftToSpend, groceryBudgetCheck,
} from './js/services/budgetPlanService.js';
import { recurrenceSummary } from './js/services/recurrenceService.js';
import { frequentIncomes } from './js/services/movementTemplateService.js';
import BudgetRepository from './js/modules/budget/budget.repository.js';
let pass = 0; let fail = 0;
function eq(name, actual, expected) {
  const a = JSON.stringify(actual); const e = JSON.stringify(expected);
  if (a === e) pass += 1; else { fail += 1; print(`FAIL ${name} | got ${a} | exp ${e}`); }
}
const txt = (el) => (el ? el.textContent.replace(/\s+/g, ' ').trim() : null);

State.reset({
  incomeTypes: [{ id: 'it1', name: 'Sueldo', status: 'active' }],
  expenseCategories: [
    { id: 'c1', name: 'Renta', icon: 'R', status: 'active' },
    { id: 'c2', name: 'Súper', icon: 'S', status: 'active' },
    { id: 'c3', name: 'Ocio', icon: 'O', status: 'active' },
  ],
  incomes: [{ id: 'i1', description: 'Nómina', incomeTypeId: 'it1', amount: 10000, date: '2026-11-01', frequency: 'once' }],
  expenses: [
    { id: 'e1', description: 'a', categoryId: 'c2', amount: 1000, date: '2026-09-10', frequency: 'once' },
    { id: 'e2', description: 'b', categoryId: 'c2', amount: 1300, date: '2026-10-10', frequency: 'once' },
    { id: 'e3', description: 'c', categoryId: 'c2', amount: 1612, date: '2026-11-10', frequency: 'once' },
    { id: 'e4', description: 'd', categoryId: 'c3', amount: 300, date: '2026-11-12', frequency: 'once' },
    { id: 'e5', description: 'e', categoryId: 'c2', amount: 200, date: '2026-12-02', frequency: 'once' },
  ],
  budgets: [{ id: 'b1', scope: 'category', categoryId: 'c1', amount: 5000 }, { id: 'b2', scope: 'monthly', categoryId: null, amount: 3000 }],
  movementTemplates: [], expensePayments: [],
  settings: { selectedYear: 2026, selectedMonth: 11, mandadoCategoryId: 'c2' },
});
const dec = { type: 'month', date: new Date(2026, 11, 1) };

const nov = { type: 'month', date: new Date(2026, 10, 1) };
eq('proyección sin duplicar presupuestos', monthOutlook(nov, new Date(2026, 10, 28)),
  { balance: 8088, atLimit: 7000, margin: 1088, daily: 362.66 });
eq('no proyecta meses cerrados', monthOutlook(nov, dec.date), null);
eq('no usa ingresos pasados como saldo', monthOutlook(dec, new Date(2026, 11, 31)),
  { balance: null, atLimit: null, margin: 2800, daily: 2800 });
const insight = spendingChanges(nov);
eq('categoría principal y participación', [insight.leading.category.id, insight.leading.percentLabel], ['c2', '84%']);
eq('diferencias por categoría y nuevas', insight.changes.map(row => [row.category.id, row.difference]), [['c2', 312], ['c3', 300]]);
eq('incluye gastos que dejaron de aparecer', spendingChanges(dec).changes.map(row => row.difference), [-1412, -300]);
eq('sin base de comparación no inventa variaciones', spendingChanges({ type: 'month', date: new Date(2026, 8, 1) }).changes, []);
eq('sin gastos no hay principal', spendingChanges({ type: 'year', date: new Date(2025, 0, 1) }), null);
const snapshot = JSON.stringify(State.getState());
const outlook = monthOutlook(nov, new Date(2026, 10, 28));
const limits = [
  { budget: { scope: 'category', categoryId: 'c2' }, progress: { remaining: 80 } },
  { budget: { scope: 'grocery' }, progress: { remaining: 90 } },
  { budget: { scope: 'weekly' }, progress: { remaining: 15 } },
];
eq('simulación aplica una vez al saldo y compara cada límite mensual por separado', simulatePurchase(outlook, '90.00', limits, 'c2'),
  { balance: 7998, limits: [{ label: 'Límite mensual', remaining: 998 }, { label: 'Límite de la categoría', remaining: -10 }, { label: 'Límite de mandado', remaining: 0 }] });
eq('simulación ignora categorías ajenas', simulatePurchase(outlook, 1100.01, limits, 'c1'),
  { balance: 6987.99, limits: [{ label: 'Límite mensual', remaining: -12.01 }] });
eq('simulación sin saldo ni límites', simulatePurchase({ balance: null, margin: null }, 100, [], ''), { balance: null, limits: [] });
eq('simulación rechaza montos inválidos', [-1, 0, '', 'x', Infinity, 0.001].every(value => !simulatePurchase(outlook, value, [], '')), true);
eq('simulación no registra compras', JSON.stringify(State.getState()), snapshot);
eq('redondeo a 10', [roundSuggestion(1304), roundSuggestion(4), roundSuggestion(5), roundSuggestion(-3), roundSuggestion('x')], [1300, 0, 10, 0, 0]);
// Dic sin ingresos -> usa el mes anterior (nov = 10000)
eq('ingreso de planeación: mes anterior', planIncome(dec), { amount: 10000, source: 'previous' });
eq('ingreso de planeación: propio', planIncome({ type: 'month', date: new Date(2026, 10, 1) }), { amount: 10000, source: 'month' });
eq('ingreso de planeación: ninguno', planIncome({ type: 'month', date: new Date(2020, 5, 1) }), { amount: 0, source: 'none' });
// Súper: sep 1000, oct 1300, nov 1612 -> 3912/3 = 1304 -> 1300; Ocio solo nov 300 -> /3 = 100
eq('sugerencia por promedio 3 meses', suggestFromHistory(['c1', 'c2', 'c3'], dec, 3), { amounts: { c1: 0, c2: 1300, c3: 100 }, monthsUsed: 3 });
eq('sugerencia sin historial', suggestFromHistory(['c2'], { type: 'month', date: new Date(2020, 0, 1) }, 3), { amounts: { c2: 0 }, monthsUsed: 0 });
eq('sugerencia: mes vacío no baja el promedio', suggestFromHistory(['c2'], { type: 'month', date: new Date(2026, 11, 1) }, 5).monthsUsed, 3);
eq('reparto por %', splitByPercent(10000, { c1: 50, c2: 30, c3: 20 }), { c1: 5000, c2: 3000, c3: 2000 });
eq('reparto ignora vacíos/negativos y sin ingreso', [splitByPercent(1000, { a: '', b: -5, c: 12.5 }), splitByPercent(0, { a: 50 })], [{ a: 0, b: 0, c: 125 }, { a: 0 }]);
eq('suma de porcentajes', percentTotal({ a: 50, b: '30', c: '', d: -4 }), 80);
eq('totales del plan', planTotals(10000, { a: 6000, b: '3000.50', c: '' }), { assigned: 9000.5, remaining: 999.5, ratio: 0.90005, over: false });
eq('plan excedido', planTotals(1000, { a: 800, b: 300 }).over, true);
eq('plan sin ingreso', planTotals(0, { a: 100 }), { assigned: 100, remaining: -100, ratio: null, over: false });
eq('filas del editor', budgetEditorRows(State.getCollection('expenseCategories'), dec).map((r) => [r.id, r.amount, r.spent]), [['c1', 5000, 0], ['c2', '', 200], ['c3', '', 0]]);

// Mensajes de "cuánto me queda"
eq('quedan', remainingMessage({ remaining: 250, percentUsed: 0.5 }, 'esta semana').text, 'Te quedan $250.00 esta semana');
eq('te pasaste', remainingMessage({ remaining: -40, percentUsed: 1.1 }, 'este mes'), { tone: 'over', text: 'Te pasaste $40.00 este mes' });
eq('leftToSpend mes', [leftToSpend(dec).tone, leftToSpend(dec).text], ['ok', 'Te quedan $2,800.00 para este mes']);
eq('leftToSpend sin límite semanal', leftToSpend({ type: 'week', date: new Date(2026, 11, 16) }), null);

// Mandado vs presupuesto de mandado
eq('mandado sin presupuesto', groceryBudgetCheck(500, dec), null);
BudgetRepository.upsert('grocery', 1000);
const ok = groceryBudgetCheck(500, dec);
eq('mandado cabe', [ok.over, ok.remaining, ok.after], [false, 800, 300]);
const bad = groceryBudgetCheck(900, dec);
eq('mandado excede', [bad.over, bad.after, bad.text], [true, -100, 'Esta lista excede tu presupuesto de mandado por $100.00']);
State.setSettings({ mandadoCategoryId: null });
eq('mandado sin categoría configurada', groceryBudgetCheck(10, dec), null);
State.setSettings({ mandadoCategoryId: 'c2' });

// Guardado en bloque
const before = State.getCollection('budgets').length;
eq('bloque: cambios', BudgetRepository.applyCategoryAmounts({ c1: '', c2: 1300, c3: 0, zz: -4, c4: 'x' }), 3);
const cat = (id) => State.getCollection('budgets').find((b) => b.scope === 'category' && b.categoryId === id);
eq('bloque: quita, crea y deja en 0', [cat('c1'), cat('c2').amount, cat('c3').amount, cat('zz')], [undefined, 1300, 0, undefined]);
eq('bloque: sin cambios no reescribe', BudgetRepository.applyCategoryAmounts({ c2: 1300 }), 0);
eq('bloque: no duplica registros', State.getCollection('budgets').filter((b) => b.categoryId === 'c2').length, 1);
eq('bloque: conserva otros scopes', State.getCollection('budgets').filter((b) => b.scope !== 'category').length, 2);
void before;

// Frases de recurrencia e ingresos frecuentes
eq('frase quincenal', recurrenceSummary({ frequency: 'biweekly', date: '2026-12-05' }).startsWith('Se registrará cada 14 días a partir del'), true);
eq('frase personalizada', recurrenceSummary({ frequency: 'custom', intervalDays: 10, date: '2026-12-05' }).includes('cada 10 días'), true);
eq('frase única/sin fecha', [recurrenceSummary({ frequency: 'once', date: '2026-12-05' }), recurrenceSummary({ frequency: 'monthly' })], ['', '']);
eq('frase con fin', recurrenceSummary({ frequency: 'monthly', date: '2026-12-05', endDate: '2027-06-05' }).includes('hasta el'), true);
const freq = frequentIncomes([
  { description: 'Nómina', incomeTypeId: 'it1', amount: 500, frequency: 'biweekly', createdAt: '2026-01-01T00:00:00Z' },
  { description: ' nómina ', incomeTypeId: 'it1', amount: 500, frequency: 'biweekly', createdAt: '2026-02-01T00:00:00Z' },
  { description: 'Venta', incomeTypeId: 'it1', amount: 80, frequency: 'once', createdAt: '2026-03-01T00:00:00Z' },
  { description: 'Sin tipo', incomeTypeId: '', amount: 5 },
  { description: 'Cero', incomeTypeId: 'it1', amount: 0 },
], 3);
eq('ingresos frecuentes', freq.map((f) => [f.description.trim(), f.amount, f.frequency]), [['nómina', 500, 'biweekly'], ['Venta', 80, 'once']]);

// Editor masivo: autoguardado, totales y Enter
const { renderBudgetModule } = await import('./js/modules/budget/budget.module.js');
{
  const host = document.createElement('div'); document.body.appendChild(host);
  renderBudgetModule(host);
  const root = host.firstElementChild;
  root.querySelector('[data-budget-mode="plan"]').click();
  const inputs = root.querySelectorAll('.pv-plan input[data-category-id]');
  eq('editor: una fila por categoría activa', inputs.length, 3);
  eq('editor: ingreso del mes anterior visible', txt(root.querySelector('.pv-plan__figures')).includes('Ingreso del mes (del mes anterior)'), true);
  eq('editor: totales accesibles', root.querySelector('.pv-plan__totals').getAttribute('aria-live'), 'polite');
  const c3 = inputs.find((i) => i.dataset.categoryId === 'c3');
  c3.value = '450';
  c3.dispatchEvent({ type: 'change', bubbles: true });
  eq('editor: autoguarda al salir del campo', State.getCollection('budgets').find((b) => b.categoryId === 'c3').amount, 450);
  eq('editor: total presupuestado', txt(root.querySelector('.pv-plan__figures')).includes('$1,750.00'), true);
  c3.value = '';
  c3.dispatchEvent({ type: 'change', bubbles: true });
  eq('editor: vacío quita el presupuesto', State.getCollection('budgets').some((b) => b.categoryId === 'c3'), false);
  eq('editor: inputmode decimal', inputs.every((i) => i.getAttribute('inputmode') === 'decimal'), true);
  eq('editor: acciones rápidas', root.querySelectorAll('.pv-plan__tools .btn').length, 3);
}
{
  const host = document.createElement('div'); document.body.appendChild(host);
  // Mes futuro para comprobar el simulador independientemente de la fecha de ejecución.
  State.setSettings({ selectedYear: new Date().getFullYear() + 1 });
  renderBudgetModule(host);
  const root = host.firstElementChild;
  const input = root.querySelector('.pv-simulator input');
  input.value = '3010';
  input.dispatchEvent({ type: 'input' });
  eq('simulación avisa del exceso al teclear', txt(root.querySelector('.pv-simulator__alert')), 'Excedido por $10.00');
  State.setSettings({ selectedYear: 2026 });
}
// Formulario rápido de ingreso: monto primero, chips de frecuentes, cambio de tipo y frase de repetición
{
  State.setCollection('incomes', [
    { id: 'i1', description: 'Quincena', incomeTypeId: 'it1', amount: 5000, date: '2026-11-01', frequency: 'biweekly', createdAt: '2026-11-01T00:00:00Z' },
  ]);
  const { openMovementForm } = await import('./js/modules/shared/movement-form.js');
  let saved = 0;
  openMovementForm({ type: 'income', onSaved: () => saved++ });
  const overlays = document.querySelectorAll('.modal-overlay');
  const form = overlays[overlays.length - 1].querySelector('form');
  eq('ingreso: formulario rápido por defecto', form.className.includes('movement-form--quick'), true);
  eq('ingreso: monto es el primer campo', form.querySelectorAll('input,select')[0].getAttribute('name'), 'amount');
  const chips = form.querySelectorAll('[data-income-chips] button');
  eq('ingreso: chip de ingreso frecuente', [chips.length, txt(chips[0])], [1, 'Quincena · $5,000.00']);
  chips[0].click();
  eq('ingreso: chip llena monto, tipo y repetición', [form.querySelector('[name="amount"]').value, form.querySelector('[name="frequency"]').value], [5000, 'biweekly']);
  eq('ingreso: frase de repetición', txt(form.querySelector('[data-recurrence-hint]')).startsWith('Se registrará cada 14 días a partir del'), true);
  eq('ingreso: selector Gasto/Ingreso', form.querySelectorAll('[data-switch-type]').map((b) => b.getAttribute('aria-pressed')), ['false', 'true']);
}
print(`RESULT pass=${pass} fail=${fail}`);
