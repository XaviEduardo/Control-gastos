// Suite period-views: periodViewService + extensiones de budgetService, flujo de cierre de sesión
// (core/sign-out.js) y las pantallas Semana, Mes y Presupuesto sobre DOM simulado.
import './minidom.mjs';
import State from './js/core/state.js';
import { totalIncome, totalExpenses, balance } from './js/services/financeService.js';
import { periodEntryDate, paymentSummary, periodOverview, categoryShares, expenseOccurrences, topExpenses } from './js/services/periodViewService.js';
import { budgetProgress, budgetStatus, countBudgetStatuses, sortByUsage, budgetTotals } from './js/services/budgetService.js';
import { signOutPrompt, runSignOut } from './js/core/sign-out.js';
import { iconMarkup } from './js/components/icons.js';
let pass = 0; let fail = 0;
function eq(name, actual, expected) {
  const a = JSON.stringify(actual); const e = JSON.stringify(expected);
  if (a === e) pass += 1; else { fail += 1; print(`FAIL ${name} | got ${a} | exp ${e}`); }
}
const txt = (el) => (el ? el.textContent.replace(/\s+/g, ' ').trim() : null);

State.reset({
  incomeTypes: [{ id: 'it1', name: 'Sueldo', status: 'active' }],
  expenseCategories: [{ id: 'c1', name: 'Renta', icon: '🏠', status: 'active' }, { id: 'c2', name: 'Súper', icon: '🛒', status: 'active' }],
  incomes: [{ id: 'i1', description: 'Quincena', incomeTypeId: 'it1', amount: 1000, date: '2026-12-01', frequency: 'semimonthly', createdAt: '2026-01-01T00:00:00Z' }],
  expenses: [
    { id: 'e1', description: 'Renta depa', categoryId: 'c1', amount: 500, date: '2026-12-05', frequency: 'monthly', createdAt: '2026-01-01T00:00:00Z' },
    { id: 'e2', description: 'Mandado', categoryId: 'c2', amount: 123.45, date: '2026-12-15', frequency: 'once', createdAt: '2026-12-15T10:00:00Z' },
    { id: 'e3', description: 'Café', categoryId: 'c2', amount: 0.1, date: '2026-12-15', frequency: 'once', createdAt: '2026-12-15T11:00:00Z' },
    { id: 'e4', description: 'Noviembre', categoryId: 'c2', amount: 9, date: '2026-11-30', frequency: 'once' },
  ],
  expensePayments: [{ id: 'p1', expenseId: 'e1', occurrenceDate: '2026-12-05', paidDate: '2026-12-05' }],
  budgets: [
    { id: 'b1', scope: 'monthly', categoryId: null, amount: 700 },
    { id: 'b2', scope: 'category', categoryId: 'c1', amount: 450 },
    { id: 'b3', scope: 'category', categoryId: 'c2', amount: 1000 },
  ],
  movementTemplates: [],
  settings: { selectedWeekDate: '2026-12-16', selectedYear: 2026, selectedMonth: 11 },
});
const month = { type: 'month', date: new Date(2026, 11, 1) };

// ---- periodViewService ----
eq('alta en mes seleccionado', periodEntryDate(month, new Date(2027,0,1)), '2026-12-01');
eq('alta en mes actual', periodEntryDate(month, new Date(2026,11,25)), '2026-12-25');
eq('pago por ocurrencia', paymentSummary(expenseOccurrences(month)).paidCount, 1);
eq('pendientes sin restar otra vez los ya pagados',paymentSummary(expenseOccurrences(month)).remaining,123.55);
const ov = periodOverview(month);
eq('overview = financeService', [ov.income, ov.expense, ov.balance], [totalIncome(month), totalExpenses(month), balance(month)]);
eq('usedRatio', Math.round(ov.usedRatio * 10000), Math.round((ov.expense / ov.income) * 10000));
eq('promedio semanal (31 días)', Math.round(ov.weeklyAverage * 100), Math.round((ov.expense / (31 / 7)) * 100));
eq('periodo anterior', [ov.previous.income, ov.previous.expense], [0, 9]);
eq('sin ingresos: usedRatio null', periodOverview({ type: 'month', date: new Date(2020, 0, 1) }).usedRatio, null);
const shares = categoryShares(month);
eq('shares ordenadas', shares.rows.map((r) => r.id), ['c1', 'c2']);
eq('shares suman 1', Math.round(shares.rows.reduce((s, r) => s + r.share, 0) * 1e6), 1e6);
eq('shares total', shares.total, 623.55);
eq('ocurrencias por fecha', expenseOccurrences(month).map((o) => `${o.expense.id}@${o.occurrenceDate}`), ['e1@2026-12-05', 'e2@2026-12-15', 'e3@2026-12-15']);
eq('categoría en ocurrencia', expenseOccurrences(month)[0].categoryName, 'Renta');
eq('top gastos', topExpenses(month, 2).map((t) => t.expense.id), ['e1', 'e2']);

// ---- budgetService ----
const mk = (amount, spent) => ({ amount, spent, remaining: amount - spent, percentUsed: amount > 0 ? spent / amount : (spent > 0 ? Infinity : 0) });
eq('estado ok', budgetStatus(mk(100, 50)).tone, 'ok');
eq('estado warning (80%)', budgetStatus(mk(100, 80)).tone, 'warning');
eq('estado exacto 100% no excedido', budgetStatus(mk(100, 100)).tone, 'warning');
eq('estado over', budgetStatus(mk(100, 101)), { tone: 'over', label: 'Excedido' });
eq('estado límite 0 con gasto', budgetStatus(mk(0, 5)).tone, 'over');
eq('conteo', countBudgetStatuses([mk(100, 10), mk(100, 90), mk(100, 200), mk(0, 1)]), { ok: 1, warning: 1, over: 2 });
eq('orden por uso', sortByUsage([{ progress: mk(100, 10), n: 'a' }, { progress: mk(0, 1), n: 'b' }, { progress: mk(100, 90), n: 'c' }]).map((e) => e.n), ['b', 'c', 'a']);
eq('totales', budgetTotals([mk(100, 10), mk(50, 20)]), { amount: 150, spent: 30 });
eq('progreso existente intacto', budgetProgress({ scope: 'monthly', amount: 700 }, month).spent, totalExpenses(month));

// ---- cierre de sesión ----
eq('aviso sin pendientes', signOutPrompt(0).danger, false);
eq('aviso con pendientes', [signOutPrompt(3).danger, signOutPrompt(3).message.includes('3 cambios sin subir')], [true, true]);
eq('singular', signOutPrompt(1).message.includes('1 cambio sin subir'), true);
{
  const calls = [];
  const deps = (over = {}) => ({
    pending: () => 2,
    confirm: async (p) => { calls.push(['confirm', p.message.includes('2 cambios')]); return true; },
    flush: async () => { calls.push(['flush']); },
    signOut: async () => { calls.push(['signOut']); },
    reload: () => { calls.push(['reload']); },
    ...over,
  });
  eq('flujo completo', [await runSignOut(deps()), calls.map((c) => c[0])], ['signed-out', ['confirm', 'flush', 'signOut', 'reload']]);
  eq('confirmación advierte pendientes', calls[0][1], true);
  calls.length = 0;
  eq('cancelar no hace nada', [await runSignOut(deps({ confirm: async () => false })), calls.length], ['cancelled', 0]);
  const failed = await runSignOut(deps({ signOut: async () => { throw new Error('x'); } }));
  eq('error no recarga', [failed.status, calls.some((c) => c[0] === 'reload')], ['error', false]);
}
eq('icono log-out', iconMarkup('log-out').includes('<polyline'), true);

// ---- Semana ----
const { renderWeeklyModule } = await import('./js/modules/weekly/weekly.module.js');
{
  const host = document.createElement('div'); document.body.appendChild(host);
  renderWeeklyModule(host);
  const root = host.firstElementChild;
  eq('semana: título y periodo', [Boolean(txt(root.querySelector('[data-period-label]'))), txt(root.querySelector('[data-period-caption]')).includes('–')], [true, true]);
  eq('semana: región aria-live', root.querySelector('[role="status"]').getAttribute('aria-live'), 'polite');
  eq('semana: resumen', root.querySelectorAll('.movements-summary__item').length, 3);
  eq('semana: ids conservados', Boolean(root.querySelector('#weekJump')), true);
  eq('semana: movimientos (15 dic)', root.querySelectorAll('.movement-row').length, 3); // Quincena, Mandado, Café
  eq('semana: gasto por categoría', root.querySelectorAll('.pv-share__item').length, 1);
  eq('semana: sin presupuesto semanal -> invitación', Boolean(root.querySelector('.pv-left a[href="#/presupuesto"]')), true);
  const before = txt(root.querySelector('[data-period-label]'));
  root.querySelector('[data-period-next]').click();
  eq('semana: siguiente cambia y persiste', [txt(root.querySelector('[data-period-label]')) !== before, State.getSettings().selectedWeekDate], [true, '2026-12-23']);
  eq('semana vacía: estado con acción', [Boolean(root.querySelector('.empty-state')), txt(root.querySelector('.empty-state .btn'))], [true, 'Registrar gasto']);
}

// ---- Selector de periodo compacto + alta rápida global (quick-add) ----
const quickAdd = await import('./js/components/quick-add.js');
{
  const host = document.createElement('div'); document.body.appendChild(host);
  const cleanup = renderWeeklyModule(host);
  const root = host.firstElementChild;
  eq('semana: sin botones de alta propios ni título duplicado', [root.querySelectorAll('[data-add-movement]').length, root.querySelectorAll('.dashboard-header__title, .pv-head__titles').length, root.querySelectorAll('details').length], [0, 0, 0]);
  const toggle = root.querySelector('[data-period-toggle]');
  const pickerHost = root.querySelector('[data-picker]');
  eq('periodo: selector cerrado', [pickerHost.hidden, toggle.getAttribute('aria-expanded')], [true, 'false']);
  toggle.click();
  eq('periodo: la etiqueta abre el selector', [pickerHost.hidden, toggle.getAttribute('aria-expanded'), toggle.getAttribute('aria-controls') === pickerHost.id], [false, 'true', true]);
  toggle.click();
  eq('periodo: segundo clic lo cierra', pickerHost.hidden, true);

  eq('quick-add: contexto de Semana', quickAdd.getQuickAddContext()?.root === root, true);
  const weekDate = State.getSettings().selectedWeekDate;
  quickAdd.openQuickAdd('expense');
  const overlay = [...document.querySelectorAll('.modal-overlay')].pop();
  eq('quick-add: hereda la fecha de la semana visible', overlay.querySelector('[name="date"]').value, periodEntryDate({ type: 'week', date: new Date(`${weekDate}T12:00:00`) }));
  overlay.querySelector('.modal-close').click();
  cleanup();
  eq('quick-add: limpieza al salir de la vista', quickAdd.getQuickAddContext(), null);

  const cleanup2 = renderWeeklyModule(host);
  const stale = host.children[host.children.length - 1];
  quickAdd.clearQuickAddContext(document.createElement('div'));
  eq('quick-add: otra vista no borra el contexto ajeno', quickAdd.getQuickAddContext()?.root === stale, true);
  host.remove();
  quickAdd.pruneQuickAddContext();
  eq('quick-add: route:change descarta la vista desmontada', quickAdd.getQuickAddContext(), null);
  cleanup2();
  let fallback = null;
  quickAdd.openQuickAdd('income', (type) => { fallback = type; });
  const incomeOverlay = [...document.querySelectorAll('.modal-overlay')].pop();
  eq('quick-add: sin contexto usa hoy', incomeOverlay.querySelector('[name="date"]').value, periodEntryDate({ type: 'week', date: new Date() }));
  incomeOverlay.querySelector('.modal-close').click();
  eq('quick-add: fallback no se llama sin guardar', fallback, null);
}

// ---- Mes ----
const { renderMonthlyModule } = await import('./js/modules/monthly/monthly.module.js');
{
  const host = document.createElement('div'); document.body.appendChild(host);
  renderMonthlyModule(host);
  const root = host.firstElementChild;
  eq('mes: etiqueta', txt(root.querySelector('[data-period-label]')), 'Diciembre 2026');
  eq('mes: checklist', [root.querySelectorAll('.pv-check').length, txt(root.querySelector('.pv-card__meta'))], [3, '1 de 3 pagados']);
  eq('mes: presupuesto mensual', txt(root.querySelector('.pv-meter .pv-badge')), 'Cerca del límite');
  const box = root.querySelectorAll('.pv-check input')[1];
  box.click();
  eq('mes: marcar pagado', [txt(root.querySelector('.pv-card__meta')), State.getCollection('expensePayments').length], ['2 de 3 pagados', 2]);
  eq('mes: foco conservado', document.activeElement && document.activeElement.dataset.key, 'e2|2026-12-15');
  root.querySelector('[data-payment-filter="pending"]').click();
  eq('mes: solo pendientes', root.querySelectorAll('.pv-check').length, 1);
  root.querySelector('[data-payment-filter="paid"]').click();
  eq('mes: solo pagados', root.querySelectorAll('.pv-check').length, 2);
  root.querySelector('[data-period-prev]').click();
  eq('mes: anterior', [txt(root.querySelector('[data-period-label]')), State.getSettings().selectedMonth], ['Noviembre 2026', 10]);
}

// ---- Presupuesto ----
const { renderBudgetModule } = await import('./js/modules/budget/budget.module.js');
{
  const host = document.createElement('div'); document.body.appendChild(host);
  renderBudgetModule(host);
  const root = host.firstElementChild;
  eq('presupuesto: título', txt(root.querySelector('.dashboard-header__title')), 'Presupuesto');
  const badges = root.querySelectorAll('.pv-overview .pv-badge').map(txt);
  eq('presupuesto: resumen con texto', badges.length, 3);
  eq('presupuesto: placeholders sin configurar', root.querySelectorAll('.pv-meter--empty').length, 2);
  eq('presupuesto: barras con rol', root.querySelectorAll('[role="progressbar"]').every((b) => b.getAttribute('aria-valuenow') !== null), true);
  eq('seguimiento muestra límites y categorías',root.querySelectorAll('.pv-meter').length,5);
  root.querySelector('[data-budget-mode="plan"]').click();
  eq('presupuesto: categorías', root.querySelectorAll('.pv-budgets').length >= 1 && root.querySelectorAll('.pv-plan__row').length === 2, true);
}

print(`RESULT pass=${pass} fail=${fail}`);
