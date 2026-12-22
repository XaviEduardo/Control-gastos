import './minidom.mjs';
import State from './js/core/state.js';
import { calendarPayments } from './js/services/calendarPaymentsService.js';
import { renderCalendarModule } from './js/modules/calendar/calendar.module.js';
import { getQuickAddContext } from './js/components/quick-add.js';
let pass = 0; let fail = 0;
function eq(name, actual, expected) {
  if (JSON.stringify(actual) === JSON.stringify(expected)) pass++;
  else { fail++; print('FAIL', name, JSON.stringify(actual), JSON.stringify(expected)); }
}

const expense = (id, date, amount, frequency = 'once') => ({
  id, date, amount, frequency, description: id, categoryId: 'c1',
});
State.reset({
  settings: { selectedYear: 2026, selectedMonth: 11 },
  expenseCategories: [{ id: 'c1', name: 'Casa', status: 'active' }],
  expenses: [
    expense('Renta', '2026-11-30', 100, 'weekly'),
    expense('Agua', '2026-12-14', 20.25),
    expense('Luz', '2026-12-14', 30.55),
    expense('Gas', '2026-12-15', 40),
    expense('Enero', '2027-01-01', 120),
  ],
  expensePayments: [{ id: 'p1', expenseId: 'Renta', occurrenceDate: '2026-12-14', paidDate: '2026-12-12' }],
  incomes: [{ id: 'n', date: '2026-12-14', description: 'Ingreso', amount: 700, frequency: 'once' }],
});
const { groups, days } = calendarPayments(new Date(2026, 11, 1), new Date(2026, 11, 31), new Date(2026, 11, 15));
eq('vencidos agrupados sin contar noviembre', groups.overdue, { total: 150.8, count: 3, dates: ['2026-12-07', '2026-12-14'] });
eq('hoy aún no vence y enero queda fuera', groups.pending, { total: 240, count: 3, dates: ['2026-12-15', '2026-12-21', '2026-12-28'] });
eq('pago asociado solo a su fecha', groups.paid, { total: 100, count: 1, dates: ['2026-12-14'] });
const day = days.get('2026-12-14');
eq('estados mixtos', day.counts, { overdue: 2, pending: 0, paid: 1 });
eq('montos de un día', [day.incomeTotal, day.expenseTotal], [700, 150.8]);
eq('fechas contiguas conservan estado', days.get('2027-01-01').counts.pending, 1);

const host = document.createElement('div');
document.body.appendChild(host);
const cleanup = renderCalendarModule(host);
host.querySelector('.calendar-payment[data-status="paid"]').click();
eq('ir al pago y capturar en esa fecha', getQuickAddContext().defaultDate(), '2026-12-14');
eq('pago visible', host.querySelector('[data-payment-id="Renta"]').checked, true);
const toggle = host.querySelector('[data-payment-id="Renta"]');
toggle.checked = false;
toggle.dispatchEvent(new Event('change'));
eq('pago desmarcado', State.getCollection('expensePayments').length, 0);
document.querySelector('.toast__action').click();
eq('deshacer restaura fecha real', State.getCollection('expensePayments')[0].paidDate, '2026-12-12');
host.querySelector('.calendar-day--outside').click();
eq('al seleccionar un día de otro mes se actualiza la vista', State.getSettings().selectedMonth, 10);
cleanup();
eq('limpieza de captura', getQuickAddContext(), null);
print(`RESULT pass=${pass} fail=${fail}`);
