// Planeación rápida de presupuesto: sugerencias, reparto por porcentaje, totales del plan y
// mensajes de "cuánto me queda". Todo es lógica pura sobre financeService/budgetService: la UI
// solo pinta lo que devuelven estas funciones. No guarda nada (los presupuestos viven en
// BudgetRepository.applyCategoryAmounts; aquí solo se calculan montos propuestos).

import State from '../core/state.js';
import { totalIncome, totalExpenses, categoryExpenseTotal, getMandadoCategoryId, previousPeriod, expensesByCategory } from './financeService.js';
import { shareOfTotal } from './chartSummaryService.js';
import { budgetProgress } from './budgetService.js';
import { roundMoney, formatMoney } from '../core/currency.js';

// Acceso mínimo a la colección 'budgets' (mismo formato que budget.repository.js): un registro
// por scope (y por categoría cuando scope='category').
const findBudget = (scope, categoryId = null) => State.getCollection('budgets')
  .find((b) => b.scope === scope && (scope !== 'category' || b.categoryId === categoryId));

/** Redondea hacia el múltiplo de `step` más cercano (10 por defecto). Negativos/NaN -> 0. */
export function roundSuggestion(value, step = 10) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.round(n / step) * step;
}

function shiftMonth(date, delta) {
  return new Date(date.getFullYear(), date.getMonth() + delta, 1);
}

/** Ingreso con el que se planea un mes: el del mes mismo; si aún no hay ingresos, el del mes
 * anterior (para poder presupuestar antes de que llegue la nómina). */
export function planIncome(period) {
  const own = totalIncome(period);
  if (own > 0) return { amount: own, source: 'month' };
  const previous = totalIncome({ type: 'month', date: shiftMonth(period.date, -1) });
  return previous > 0 ? { amount: previous, source: 'previous' } : { amount: 0, source: 'none' };
}

/** Promedio mensual de gasto por categoría en los `months` meses anteriores al periodo.
 * Se divide entre los meses que SÍ tuvieron gastos (un mes vacío no baja el promedio).
 * Devuelve { amounts: { [categoryId]: monto redondeado }, monthsUsed }. */
export function suggestFromHistory(categoryIds, period, months = 3) {
  const used = [];
  for (let i = 1; i <= months; i += 1) {
    const month = { type: 'month', date: shiftMonth(period.date, -i) };
    if (totalExpenses(month) > 0) used.push(month);
  }
  const amounts = {};
  categoryIds.forEach((id) => {
    const sum = used.reduce((acc, month) => acc + categoryExpenseTotal(id, month), 0);
    amounts[id] = used.length ? roundSuggestion(sum / used.length) : 0;
  });
  return { amounts, monthsUsed: used.length };
}

/** Reparte `income` según porcentajes { [categoryId]: % }. Ignora vacíos/negativos. */
export function splitByPercent(income, percents) {
  const base = Number(income) || 0;
  const amounts = {};
  Object.keys(percents).forEach((id) => {
    const pct = Number(percents[id]);
    amounts[id] = pct > 0 && base > 0 ? roundMoney(base * pct / 100) : 0;
  });
  return amounts;
}

/** Suma de porcentajes válidos (para avisar si pasa de 100). */
export function percentTotal(percents) {
  return roundMoney(Object.values(percents).reduce((sum, pct) => sum + (Number(pct) > 0 ? Number(pct) : 0), 0));
}

/** Totales del plan: { assigned, remaining, ratio (0..n o null sin ingreso), over }.
 * `amounts` = { [categoryId]: monto } (valores vacíos cuentan 0). */
export function planTotals(income, amounts) {
  const base = Number(income) || 0;
  const assigned = roundMoney(Object.values(amounts).reduce((sum, v) => sum + (Number(v) > 0 ? Number(v) : 0), 0));
  const remaining = roundMoney(base - assigned);
  return { assigned, remaining, ratio: base > 0 ? assigned / base : null, over: base > 0 && remaining < 0 };
}

/** Filas del editor masivo: una por categoría activa con su monto actual ('' si no tiene
 * presupuesto), lo gastado en el periodo y la sugerencia. */
export function budgetEditorRows(categories, period) {
  return categories.map((category) => {
    const budget = findBudget('category', category.id);
    return {
      id: category.id,
      name: category.name,
      icon: category.icon || '',
      amount: budget ? budget.amount : '',
      spent: categoryExpenseTotal(category.id, period),
    };
  });
}

/** "Te quedan $X para esta semana" / "Te pasaste $X ...". `progress` de budgetProgress. */
export function remainingMessage(progress, periodWord) {
  if (!progress) return '';
  if (progress.remaining < 0) return { tone: 'over', text: `Te pasaste ${formatMoney(Math.abs(progress.remaining))} ${periodWord}` };
  return { tone: progress.percentUsed >= 0.8 ? 'warning' : 'ok', text: `Te quedan ${formatMoney(progress.remaining)} ${periodWord}` };
}

/** Mensaje de "cuánto me queda" para un periodo (usa el límite semanal o mensual). null si no hay. */
export function leftToSpend(period) {
  const budget = findBudget(period.type === 'week' ? 'weekly' : 'monthly');
  if (!budget) return null;
  const progress = budgetProgress(budget, period);
  return { progress, ...remainingMessage(progress, period.type === 'week' ? 'para esta semana' : 'para este mes') };
}

/** Compara el total estimado de una lista de mandado con lo que queda del presupuesto de
 * mandado del mes. null si no hay presupuesto de mandado o categoría de mandado configurada. */
export function groceryBudgetCheck(estimatedTotal, period) {
  const budget = findBudget('grocery');
  if (!budget || getMandadoCategoryId() === null) return null;
  const progress = budgetProgress(budget, period);
  const estimate = Number(estimatedTotal) || 0;
  const after = roundMoney(progress.remaining - estimate);
  const over = after < 0;
  return {
    budget: progress.amount,
    remaining: progress.remaining,
    after,
    over,
    text: over
      ? `Esta lista excede tu presupuesto de mandado por ${formatMoney(Math.abs(after))}`
      : `Te quedan ${formatMoney(progress.remaining)} de mandado este mes; esta lista (~${formatMoney(estimate)}) cabe`,
  };
}

// El mes completo ya incluye las repeticiones programadas. Solo se descuenta el margen
// aún sin usar del límite general, nunca se suman otra vez los límites por categoría.
export function monthOutlook(period, today = new Date()) {
  const date = period.date;
  const start = new Date(date.getFullYear(), date.getMonth(), 1);
  const end = new Date(date.getFullYear(), date.getMonth() + 1, 0);
  const day = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  if (day > end) return null;
  const income = totalIncome(period);
  const expenses = totalExpenses(period);
  const limit = findBudget('monthly');
  if (!income && !expenses && !limit) return null;
  const margin = limit ? roundMoney(Number(limit.amount) - expenses) : null;
  const days = end.getDate() - (day < start ? 0 : day.getDate() - 1);
  const daily = margin > 0 ? Math.floor(Math.round(margin * 100) / days) / 100 : null;
  const balance = income ? roundMoney(income - expenses) : null;
  const atLimit = income && margin > 0 ? roundMoney(balance - margin) : null;
  return { balance, atLimit, margin, daily };
}

// Compara por id, incluidas categorías que solo tuvieron gasto en el periodo anterior.
export function spendingChanges(period) {
  const current = expensesByCategory(period);
  const previous = expensesByCategory(previousPeriod(period));
  const leading = shareOfTotal(current)[0];
  if (!leading) return null;
  const records = new Map(previous.filter(row => row.total > 0).map(({ category, total }) =>
    [category.id, { category, previous: total, total: 0 }]));
  const hasHistory = records.size > 0;
  for (const { category, total } of current) {
    if (total > 0) records.set(category.id, { category, total, previous: records.get(category.id)?.previous || 0 });
  }
  const changes = [...records.values()]
    .map(row => ({ ...row, difference: roundMoney(row.total - row.previous) }))
    .filter(row => row.difference !== 0)
    .sort((a, b) => Math.abs(b.difference) - Math.abs(a.difference));
  return { leading, hasHistory, changes: hasHistory ? changes : [] };
}

// El mismo gasto afecta a varios límites en paralelo. Solo se resta una vez del saldo.
export function simulatePurchase(outlook, amount, entries, categoryId) {
  const value = Number(amount);
  if (!Number.isFinite(value) || value <= 0 || roundMoney(value) !== value) return null;
  const limits = [];
  if (outlook.margin !== null) limits.push({ label: 'Límite mensual', remaining: roundMoney(outlook.margin - value) });
  if (categoryId) {
    for (const { budget, progress } of entries) {
      const category = budget.scope === 'category' && budget.categoryId === categoryId;
      const grocery = budget.scope === 'grocery' && categoryId === getMandadoCategoryId();
      if (category || grocery) limits.push({
        label: grocery ? 'Límite de mandado' : 'Límite de la categoría',
        remaining: roundMoney(progress.remaining - value),
      });
    }
  }
  return { balance: outlook.balance === null ? null : roundMoney(outlook.balance - value), limits };
}
