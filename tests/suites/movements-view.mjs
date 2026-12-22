// Suite movements-view: services/movementsViewService.js (ocurrencias del periodo, filtros, días,
// resumen = financeService) y la pantalla Movimientos sobre DOM simulado (filtros, pagado,
// eliminar con deshacer, duplicar). Se ejecuta con varias TZ desde tests/run.sh.
import './minidom.mjs';
import State from './js/core/state.js';
import { totalIncome, totalExpenses, balance } from './js/services/financeService.js';
import {
  listMovements, shiftPeriod, periodLabel, dayLabel, isCurrentPeriod,
} from './js/services/movementsViewService.js';
let pass = 0; let fail = 0;
function eq(name, actual, expected) {
  const a = JSON.stringify(actual); const e = JSON.stringify(expected);
  if (a === e) pass += 1; else { fail += 1; print(`FAIL ${name} | got ${a} | exp ${e}`); }
}
const txt = (el) => (el ? el.textContent.replace(/\s+/g, ' ').trim() : null);
const d = (iso) => { const [y, m, dd] = iso.split('-').map(Number); return new Date(y, m - 1, dd, 12); };

function seed() {
  State.reset({
    incomeTypes: [{ id: 'it1', name: 'Sueldo', status: 'active' }],
    expenseCategories: [{ id: 'c1', name: 'Renta', icon: '🏠', status: 'active' }, { id: 'c2', name: 'Súper', icon: '🛒', status: 'active' }],
    incomes: [{ id: 'i1', description: 'Quincena', incomeTypeId: 'it1', amount: 1000, date: '2026-12-01', frequency: 'semimonthly', createdAt: '2026-01-01T00:00:00Z' }],
    expenses: [
      { id: 'e1', description: 'Renta depa', categoryId: 'c1', amount: 500, date: '2026-12-05', frequency: 'monthly', createdAt: '2026-01-01T00:00:00Z' },
      { id: 'e2', description: 'Mandado', categoryId: 'c2', amount: 123.45, date: '2026-12-15', frequency: 'once', notes: 'tienda de la esquina', createdAt: '2026-12-15T10:00:00Z' },
      { id: 'e3', description: 'Café', categoryId: 'c2', amount: 0.1, date: '2026-12-15', frequency: 'once', createdAt: '2026-12-15T11:00:00Z' },
      { id: 'e4', description: 'Noviembre', categoryId: 'c2', amount: 9, date: '2026-11-30', frequency: 'once' },
    ],
    expensePayments: [{ id: 'p1', expenseId: 'e1', occurrenceDate: '2026-12-05', paidDate: '2026-12-05' }],
    movementTemplates: [],
  });
}
seed();
const today = d('2026-12-17');
const period = { type: 'month', date: '2026-12-10' };

// ---- servicio ----
const all = listMovements({ period, today });
eq('resumen = financeService (ingresos)', all.summary.income, totalIncome(period));
eq('resumen = financeService (gastos)', all.summary.expense, totalExpenses(period));
eq('resumen = financeService (balance)', all.summary.balance, balance(period));
eq('días ordenados desc', all.days.map((x) => x.date), ['2026-12-31', '2026-12-15', '2026-12-05']);
eq('día 15: lo último registrado primero', all.days[1].items.map((i) => i.row.id), ['e3', 'e2', 'i1']);
eq('subtotal del día redondeado', [all.days[1].income, all.days[1].expense, all.days[1].net], [1000, 123.55, 876.45]);
eq('pagado por ocurrencia', all.days.find((x) => x.date === '2026-12-05').items[0].paid, true);
eq('futuro = programado', all.days[0].items[0].upcoming, true);
eq('pendientes (gastos pasados sin pagar)', all.summary.pendingCount, 2);
eq('icono y nombre de categoría por id', [all.days[2].items[0].categoryName, all.days[2].items[0].categoryIcon], ['Renta', '🏠']);
eq('filtro tipo', listMovements({ period, kind: 'income', today }).summary, { income: 2000, expense: 0, balance: 2000, count: 2, pendingCount: 0 });
eq('filtro categoría', listMovements({ period, categoryId: 'c2', today }).days.flatMap((x) => x.items.map((i) => i.row.id)), ['e3', 'e2']);
eq('búsqueda sin acentos en notas', listMovements({ period, search: 'ESQUINA', today }).days.flatMap((x) => x.items.map((i) => i.row.id)), ['e2']);
eq('búsqueda por categoría', listMovements({ period, search: 'super', today }).summary.count, 2);
eq('filtered flag', [all.filtered, listMovements({ period, search: 'x', today }).filtered], [false, true]);
eq('semana', listMovements({ period: { type: 'week', date: '2026-12-15' }, today }).days.map((x) => x.date), ['2026-12-15']);
eq('shiftPeriod mes', shiftPeriod({ type: 'month', date: '2026-12-10' }, 1), { type: 'month', date: '2027-01-01' });
eq('shiftPeriod semana', shiftPeriod({ type: 'week', date: '2026-12-15' }, -1), { type: 'week', date: '2026-12-08' });
eq('shiftPeriod año', shiftPeriod({ type: 'year', date: '2026-12-15' }, -1), { type: 'year', date: '2025-01-01' });
eq('etiquetas de periodo', [periodLabel(period), periodLabel({ type: 'week', date: '2026-12-15' }), periodLabel({ type: 'week', date: '2026-12-31' }), periodLabel({ type: 'year', date: '2026-02-01' })], ['Diciembre 2026', '14 – 20 dic 2026', '28 dic – 3 ene 2027', '2026']);
eq('etiquetas de día', [dayLabel('2026-12-17', today), dayLabel('2026-12-16', today), dayLabel('2026-12-18', today), dayLabel('2026-12-15', today), dayLabel('2025-12-15', today)], ['Hoy', 'Ayer', 'Mañana', 'mar 15 dic', 'lun 15 dic 2025']);
eq('periodo actual', [isCurrentPeriod(period, today), isCurrentPeriod({ type: 'month', date: '2026-11-01' }, today)], [true, false]);

// ---- pantalla ----
const { renderMovementsModule } = await import('./js/modules/movements/movements.module.js');
const host = document.createElement('div'); document.body.appendChild(host);
const cleanup = renderMovementsModule(host);
const root = host.firstElementChild;
const ids = () => root.querySelectorAll('.movements-row').map((r) => r.dataset.key.split(':')[1]);
eq('periodo actual etiquetado', Boolean(txt(root.querySelector('[data-period-label]'))), true);
const quickAdd = await import('./js/components/quick-add.js');
eq('alta rápida solo en la barra global', [root.querySelectorAll('[data-add-movement]').length, quickAdd.getQuickAddContext()?.root === root], [0, true]);
// Navega a diciembre 2026 de forma determinista.
const nowMonth = new Date();
const monthsBack = (nowMonth.getFullYear() - 2026) * 12 + (nowMonth.getMonth() - 11);
for (let i = 0; i < monthsBack; i += 1) root.querySelector('[data-period-step="-1"]').click();
for (let i = 0; i < -monthsBack; i += 1) root.querySelector('[data-period-step="1"]').click();
eq('etiqueta diciembre', txt(root.querySelector('[data-period-label]')), 'Diciembre 2026');
eq('resumen pintado', txt(root.querySelector('.movements-summary__value--income')), `+${'$2,000.00'}`);
eq('días pintados', root.querySelectorAll('.movements-day').map((s) => s.dataset.day), ['2026-12-31', '2026-12-15', '2026-12-05']);
eq('gasto con signo y color', txt(root.querySelector('.movement-row__amount--expense')).startsWith('−'), true);
eq('emoji de categoría', root.querySelectorAll('.movement-row__icon--emoji').length > 0, true);
eq('etiqueta Pagado', root.querySelectorAll('.movements-tag--paid').length, 1);
// búsqueda en vivo sin repintar la barra de filtros
const search = root.querySelector('[data-search]');
const toolbar = root.querySelector('.movements-toolbar');
search.value = 'mandado'; search.dispatchEvent({ type: 'input' });
eq('búsqueda filtra', ids(), ['e2']);
eq('filtros visibles con resultados', txt(root.querySelector('[data-clear-filters]')), 'Quitar filtros');
eq('resumen indica filtro', txt(root.querySelector('.movements-summary__item--balance .movements-summary__label')), 'Balance filtrado');
eq('búsqueda conserva la barra', root.querySelector('.movements-toolbar') === toolbar, true);
search.value = 'zzz'; search.dispatchEvent({ type: 'input' });
eq('vacío con filtros', txt(root.querySelector('.empty-state__title')), 'Sin resultados con estos filtros');
root.querySelector('.empty-state .btn').click();
eq('quitar filtros', ids().length, 5);
// chip de tipo + categoría dependiente
root.querySelectorAll('[data-filter]').find((c) => c.dataset.filter === 'income').click();
eq('chip ingresos', ids(), ['i1', 'i1']);
eq('categorías solo de ingreso', root.querySelector('[data-category]').querySelectorAll('option').map((o) => o.value), ['all', 'it1']);
root.querySelectorAll('[data-filter]').find((c) => c.dataset.filter === 'all').click();
// marcar pagado vía menú ⋮ y deshacer
const rowE2 = () => root.querySelectorAll('.movements-row').find((r) => r.dataset.key === 'expense:e2:2026-12-15');
const menuItem = (row, label) => row.querySelectorAll('.action-menu__item').find((b) => txt(b) === label);
menuItem(rowE2(), 'Marcar como pagado').click();
eq('pagado guardado', State.getCollection('expensePayments').some((p) => p.expenseId === 'e2' && p.occurrenceDate === '2026-12-15'), true);
eq('fila marcada pagada', rowE2().classList.contains('movements-row--paid'), true);
document.querySelectorAll('.toast__action').at(-1).click();
eq('deshacer pagado', State.getCollection('expensePayments').some((p) => p.expenseId === 'e2'), false);
// Pago directo de una ocurrencia y deshacer sin perder los datos del pago original.
const paymentToggle = () => root.querySelectorAll('[data-payment]').find((e) => e.dataset.payment === 'expense:e1:2026-12-05');
eq('solo gastos muestran control de pago', root.querySelectorAll('[data-payment]').length, 3);
eq('control refleja pago', paymentToggle().checked, true);
paymentToggle().click();
eq('pendiente directo conserva enfoque', [paymentToggle().checked, document.activeElement === paymentToggle()], [false, true]);
document.querySelectorAll('.toast__action').at(-1).click();
eq('deshacer restaura identidad y fecha de pago', State.getCollection('expensePayments').map(p => [p.id, p.paidDate]), [['p1','2026-12-05']]);
// eliminar (único) con deshacer, sin confirmación
State.setCollection('expensePayments', [...State.getCollection('expensePayments'), { id: 'p2', expenseId: 'e2', occurrenceDate: '2026-12-15', paidDate: '2026-12-16' }]);
menuItem(rowE2(), 'Eliminar').click();
eq('eliminado', State.getCollection('expenses').some((e) => e.id === 'e2'), false);
eq('sin modal de confirmación', document.querySelector('.modal-overlay'), null);
eq('pagos eliminados', State.getCollection('expensePayments').some((p) => p.expenseId === 'e2'), false);
const undo = document.querySelectorAll('.toast__action').at(-1);
eq('toast deshacer', txt(undo), 'Deshacer');
undo.click();
eq('restaurado con mismo id', State.getCollection('expenses').find((e) => e.id === 'e2')?.amount, 123.45);
eq('pagos restaurados', State.getCollection('expensePayments').some((p) => p.id === 'p2'), true);
eq('fila restaurada', Boolean(rowE2()), true);
// serie recurrente: pide confirmación
const rowE1 = root.querySelectorAll('.movements-row').find((r) => r.dataset.key === 'expense:e1:2026-12-05');
eq('menú dice Eliminar serie', Boolean(menuItem(rowE1, 'Eliminar serie…')), true);
menuItem(rowE1, 'Eliminar serie…').click();
eq('confirmación para series', Boolean(document.querySelector('.modal-overlay')), true);
// duplicar
const before = State.getCollection('expenses').length;
menuItem(root.querySelectorAll('.movements-row').find((r) => r.dataset.key === 'expense:e3:2026-12-15'), 'Duplicar').click();
eq('duplicado', State.getCollection('expenses').length, before + 1);
eq('acción editar copia', txt(document.querySelectorAll('.toast__action').at(-1)), 'Editar copia');
// escape de datos del usuario
State.setCollection('expenses', [...State.getCollection('expenses'), { id: 'x', description: '<img src=x>', categoryId: 'c2', amount: 1, date: '2026-12-15', frequency: 'once' }]);
const search2 = root.querySelector('[data-search]'); search2.value = 'img'; search2.dispatchEvent({ type: 'input' });
eq('descripción escapada', txt(root.querySelector('.movement-row__title')), '&lt;img src=x&gt;');
cleanup();
eq('cleanup libera el contexto de alta', quickAdd.getQuickAddContext(), null);
for (const [query, label] of [['week=2026-12-16', '14 – 20 dic 2026'], ['month=2026-11-01', 'Noviembre 2026']]) {
  location.hash = '#/movimientos?' + query;
  const linkedHost = document.createElement('div');
  document.body.appendChild(linkedHost);
  const dispose = renderMovementsModule(linkedHost);
  eq('enlace sin arrastrar búsqueda ' + query, [txt(linkedHost.querySelector('[data-period-label]')), linkedHost.querySelector('[data-search]').value], [label, '']);
  dispose();
}
print(`RESULT pass=${pass} fail=${fail}`);
