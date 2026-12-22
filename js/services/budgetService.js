// Progreso de presupuesto: SIEMPRE se calcula contra gastos reales existentes (financeService),
// nunca contra un número inventado ni una copia de los movimientos.

import { roundMoney } from '../core/currency.js';
import { totalExpenses, mandadoTotal, categoryExpenseTotal } from './financeService.js';

export function spentForBudget(budget, period) {
  switch (budget.scope) {
    case 'monthly':
    case 'weekly':
      return totalExpenses(period);
    case 'grocery':
      return mandadoTotal(period) || 0;
    case 'category':
      return categoryExpenseTotal(budget.categoryId, period);
    default:
      return 0;
  }
}

/** { amount, spent, remaining, percentUsed }. percentUsed es Infinity si el presupuesto
 * es $0 y hubo gasto (excedido sin base para calcular un porcentaje real); 0 si el
 * presupuesto es $0 y no hubo gasto (categoría/periodo sin movimientos). */
export function budgetProgress(budget, period) {
  const amount = Number(budget.amount) || 0;
  const spent = spentForBudget(budget, period);
  const remaining = roundMoney(amount - spent);
  const percentUsed = amount > 0 ? spent / amount : (spent > 0 ? Infinity : 0);
  return { amount, spent, remaining, percentUsed };
}

// Umbral de "cerca del límite" (antes vivía en components/progress-card.js).
export const BUDGET_WARNING_THRESHOLD = 0.8;

/** Estado semántico de un progreso ya calculado: { tone:'ok'|'warning'|'over', label }.
 * El texto acompaña siempre al color (no se comunica solo con color). */
export function budgetStatus(progress) {
  if (progress.remaining < 0) return { tone: 'over', label: 'Excedido' };
  if (Number.isFinite(progress.percentUsed) && progress.percentUsed >= BUDGET_WARNING_THRESHOLD) {
    return { tone: 'warning', label: 'Cerca del límite' };
  }
  return { tone: 'ok', label: 'Dentro del límite' };
}

/** Cuenta cuántos progresos están en cada estado: { ok, warning, over }. */
export function countBudgetStatuses(progressList) {
  return progressList.reduce((acc, progress) => {
    acc[budgetStatus(progress).tone] += 1;
    return acc;
  }, { ok: 0, warning: 0, over: 0 });
}

/** Ordena entradas { progress } de más a menos usado (los excedidos primero). */
export function sortByUsage(entries) {
  const key = (entry) => (Number.isFinite(entry.progress.percentUsed) ? entry.progress.percentUsed : Number.MAX_VALUE);
  return [...entries].sort((a, b) => key(b) - key(a));
}

/** Suma presupuestado y gastado de varios progresos: { amount, spent }. */
export function budgetTotals(progressList) {
  return progressList.reduce((acc, progress) => ({
    amount: roundMoney(acc.amount + progress.amount),
    spent: roundMoney(acc.spent + progress.spent),
  }), { amount: 0, spent: 0 });
}
