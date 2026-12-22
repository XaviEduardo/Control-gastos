// Datos derivados para las pantallas Semana y Mes (resumen del periodo, desglose por categoría,
// gastos del periodo). Solo compone financeService + recurrenceService: no hay fórmulas nuevas de
// dinero, solo lo que antes calculaban los módulos (porcentaje de ingreso usado, promedio semanal,
// participación por categoría, ranking de gastos) para que la UI únicamente pinte.

import State from '../core/state.js';
import { getOccurrencesInRange } from './recurrenceService.js';
import {
  totalIncome, totalExpenses, balance, expensesByCategory, previousPeriod, getPeriodRange, mandadoTotal,
} from './financeService.js';
import { roundMoney } from '../core/currency.js';
import { toISODate } from '../core/dates.js';

/**
 * Resumen del periodo y del anterior (para las variaciones).
 * `usedRatio`: gasto / ingreso (null si no hay ingresos). `weeklyAverage`: gasto promedio por
 * semana (gasto / (días del periodo / 7)); coincide con el cálculo previo de la pantalla Mes.
 */
export function periodOverview(period) {
  const income = totalIncome(period);
  const expense = totalExpenses(period);
  const prev = previousPeriod(period);
  const prevIncome = totalIncome(prev);
  const prevExpense = totalExpenses(prev);
  const [start, end] = getPeriodRange(period);
  // Días de calendario del periodo (por componentes UTC: inmune a cambios de horario).
  const days = Math.round((Date.UTC(end.getFullYear(), end.getMonth(), end.getDate())
    - Date.UTC(start.getFullYear(), start.getMonth(), start.getDate())) / 86400000) + 1;
  return {
    income,
    expense,
    balance: balance(period),
    mandado: mandadoTotal(period),
    usedRatio: income > 0 ? expense / income : null,
    weeklyAverage: expense / (days / 7),
    previous: { income: prevIncome, expense: prevExpense, balance: roundMoney(prevIncome - prevExpense) },
  };
}

/** Gasto por categoría con su participación (0..1) sobre el total del periodo, de mayor a menor. */
export function categoryShares(period) {
  const rows = expensesByCategory(period)
    .filter((entry) => entry.total > 0)
    .sort((a, b) => b.total - a.total);
  const total = roundMoney(rows.reduce((sum, entry) => sum + entry.total, 0));
  return {
    total,
    rows: rows.map((entry) => ({
      id: entry.category.id,
      name: entry.category.name,
      total: entry.total,
      share: total > 0 ? entry.total / total : 0,
    })),
  };
}

/** Cada ocurrencia de gasto del periodo (un gasto recurrente genera una fila por fecha), por fecha. */
export function expenseOccurrences(period) {
  const [start, end] = getPeriodRange(period);
  const categories = State.getCollection('expenseCategories');
  const rows = [];
  State.getCollection('expenses').forEach((expense) => {
    const categoryName = categories.find((c) => c.id === expense.categoryId)?.name || 'Sin categoría';
    getOccurrencesInRange(expense, start, end).forEach((occurrence) => {
      rows.push({ expense, categoryName, occurrenceDate: toISODate(occurrence) });
    });
  });
  return rows.sort((a, b) => a.occurrenceDate.localeCompare(b.occurrenceDate));
}

/** Gastos que más pesan en el periodo (agrupa las ocurrencias de un mismo gasto). */
export function topExpenses(period, limit = 5) {
  const [start, end] = getPeriodRange(period);
  const categories = State.getCollection('expenseCategories');
  return State.getCollection('expenses')
    .map((expense) => {
      const occurrences = getOccurrencesInRange(expense, start, end).length;
      return {
        expense,
        occurrences,
        categoryName: categories.find((c) => c.id === expense.categoryId)?.name || 'Sin categoría',
        effective: occurrences * (Number(expense.amount) || 0),
      };
    })
    .filter((entry) => entry.occurrences > 0)
    .sort((a, b) => b.effective - a.effective)
    .slice(0, limit);
}

// Las altas rápidas pertenecen al periodo que se está consultando.
export function periodEntryDate(period, today = new Date()) {
  const [start, end] = getPeriodRange(period);
  const iso = toISODate(today);
  return iso >= toISODate(start) && iso <= toISODate(end) ? iso : toISODate(period.date);
}

export function paymentSummary(rows) {
  const paid = new Set(State.getCollection('expensePayments').map(p => p.expenseId + '|' + p.occurrenceDate));
  const entries = rows.map(row => ({ ...row, paid: paid.has(row.expense.id + '|' + row.occurrenceDate) }));
  const pending = entries.filter(row => !row.paid);
  return {
    entries,
    paidCount: rows.length - pending.length,
    remaining: roundMoney(pending.reduce((sum, row) => sum + Number(row.expense.amount), 0)),
  };
}
