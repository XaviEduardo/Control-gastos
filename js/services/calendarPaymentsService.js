// Se clasifica cada ocurrencia por la fecha programada, independientemente de cuándo se pagó.
import State from '../core/state.js';
import { roundMoney } from '../core/currency.js';
import { startOfWeek, endOfWeek, toISODate } from '../core/dates.js';
import { getOccurrencesInRange } from './recurrenceService.js';

export function calendarPayments(monthStart, monthEnd, today = new Date()) {
  const gridStart = startOfWeek(monthStart);
  const gridEnd = endOfWeek(monthEnd);
  const todayKey = toISODate(today);
  const days = new Map();
  const group = () => ({ total: 0, count: 0, dates: [] });
  const groups = { overdue: group(), pending: group(), paid: group() };
  const payments = new Map(State.getCollection('expensePayments').map(p => [p.expenseId + '|' + p.occurrenceDate, p]));

  for (const collection of ['incomes', 'expenses']) {
    for (const item of State.getCollection(collection)) {
      for (const occurrence of getOccurrencesInRange(item, gridStart, gridEnd)) {
        const iso = toISODate(occurrence);
        if (!days.has(iso)) days.set(iso, {
          incomes: [], expenses: [], incomeTotal: 0, expenseTotal: 0, states: new Map(),
          counts: { overdue: 0, pending: 0, paid: 0 },
        });
        const day = days.get(iso);
        day[collection].push(item);
        const amount = Number(item.amount) || 0;
        if (collection === 'incomes') {
          day.incomeTotal = roundMoney(day.incomeTotal + amount);
          continue;
        }
        day.expenseTotal = roundMoney(day.expenseTotal + amount);
        const payment = payments.get(item.id + '|' + iso);
        const status = payment ? 'paid' : iso < todayKey ? 'overdue' : 'pending';
        day.states.set(item.id, { status, payment });
        day.counts[status] += 1;
        if (occurrence < monthStart || occurrence > monthEnd) continue;
        const bucket = groups[status];
        bucket.count += 1;
        bucket.total = roundMoney(bucket.total + amount);
        if (day.counts[status] === 1) bucket.dates.push(iso);
      }
    }
  }
  for (const bucket of Object.values(groups)) bucket.dates.sort();
  return { days, groups, gridStart, gridEnd };
}
