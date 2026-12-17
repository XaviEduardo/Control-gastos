// Vista "Movimientos": ocurrencias de ingresos y gastos dentro de un periodo, con filtros
// (tipo, categoría, búsqueda), agrupadas por día con subtotales y un resumen del periodo.
// La pantalla (js/modules/movements/movements.module.js) solo pinta lo que devuelve este
// servicio. Reutiliza recurrenceService (ocurrencias) y financeService (rango del periodo), así
// que sin filtros el resumen coincide con totalIncome/totalExpenses/balance.

import State from '../core/state.js';
import { getOccurrencesInRange } from './recurrenceService.js';
import { getPeriodRange } from './financeService.js';
import { roundMoney } from '../core/currency.js';
import { toISODate, parseFlexibleDate, startOfWeek, MONTH_NAMES } from '../core/dates.js';

export const PERIOD_TYPES = [
  { id: 'week', label: 'Semana' },
  { id: 'month', label: 'Mes' },
  { id: 'year', label: 'Año' },
];

const MONTH_SHORT = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
const WEEKDAY_SHORT = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'];

function normalize(value) {
  return String(value ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
}

/** Periodo desplazado `delta` semanas/meses/años (mismo tipo). */
export function shiftPeriod(period, delta) {
  const date = period?.date ? parseFlexibleDate(period.date) : new Date();
  const type = period?.type || 'month';
  if (type === 'week') {
    const d = new Date(date.getFullYear(), date.getMonth(), date.getDate() + delta * 7);
    return { type, date: toISODate(d) };
  }
  if (type === 'year') return { type, date: toISODate(new Date(date.getFullYear() + delta, 0, 1)) };
  return { type: 'month', date: toISODate(new Date(date.getFullYear(), date.getMonth() + delta, 1)) };
}

/** ¿El periodo contiene la fecha `today`? */
export function isCurrentPeriod(period, today = new Date()) {
  const [start, end] = getPeriodRange(period);
  return today >= start && today <= end;
}

/** Etiqueta legible: "Diciembre 2026", "14 – 20 dic 2026", "2026". */
export function periodLabel(period) {
  const date = period?.date ? parseFlexibleDate(period.date) : new Date();
  if (period?.type === 'year') return String(date.getFullYear());
  if (period?.type === 'week') {
    const start = startOfWeek(date);
    const end = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 6);
    const startText = start.getMonth() === end.getMonth()
      ? String(start.getDate())
      : `${start.getDate()} ${MONTH_SHORT[start.getMonth()]}`;
    return `${startText} – ${end.getDate()} ${MONTH_SHORT[end.getMonth()]} ${end.getFullYear()}`;
  }
  return `${MONTH_NAMES[date.getMonth()]} ${date.getFullYear()}`;
}

/** Encabezado de un día: "Hoy", "Ayer", "Mañana" o "mié 17 dic". */
export function dayLabel(isoDate, today = new Date()) {
  const date = parseFlexibleDate(isoDate);
  const base = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const diff = Math.round((new Date(date.getFullYear(), date.getMonth(), date.getDate()) - base) / 86400000);
  if (diff === 0) return 'Hoy';
  if (diff === -1) return 'Ayer';
  if (diff === 1) return 'Mañana';
  const year = date.getFullYear() !== today.getFullYear() ? ` ${date.getFullYear()}` : '';
  return `${WEEKDAY_SHORT[date.getDay()]} ${date.getDate()} ${MONTH_SHORT[date.getMonth()]}${year}`;
}

function categoryMaps() {
  const map = new Map();
  State.getCollection('expenseCategories').forEach((c) => map.set(`expense:${c.id}`, c));
  State.getCollection('incomeTypes').forEach((c) => map.set(`income:${c.id}`, c));
  return map;
}

/**
 * Ocurrencias filtradas del periodo.
 * @param {object} opts { period:{type,date}, kind:'all'|'income'|'expense', categoryId:'all'|id,
 *   search:string, today:Date }
 * @returns {{ days: Array<{date, label, items, income, expense, net}>, summary: {income, expense,
 *   balance, count, pendingCount}, filtered: boolean, hasAny: boolean }}
 */
export function listMovements({ period, kind = 'all', categoryId = 'all', search = '', today = new Date() } = {}) {
  const [start, end] = getPeriodRange(period);
  const term = normalize(search);
  const categories = categoryMaps();
  const payments = new Set(State.getCollection('expensePayments').map((p) => `${p.expenseId}|${p.occurrenceDate}`));
  const todayIso = toISODate(today);
  const sources = [];
  if (kind !== 'expense') State.getCollection('incomes').forEach((row) => sources.push({ kind: 'income', row }));
  if (kind !== 'income') State.getCollection('expenses').forEach((row) => sources.push({ kind: 'expense', row }));

  const items = [];
  sources.forEach(({ kind: itemKind, row }) => {
    const rowCategoryId = itemKind === 'income' ? row.incomeTypeId : row.categoryId;
    if (categoryId !== 'all' && rowCategoryId !== categoryId) return;
    const category = categories.get(`${itemKind}:${rowCategoryId}`) || null;
    if (term) {
      const haystack = normalize([row.description, row.notes, category?.name].filter(Boolean).join(' '));
      if (!haystack.includes(term)) return;
    }
    const amount = roundMoney(Number(row.amount) || 0);
    const recurrent = Boolean(row.frequency && row.frequency !== 'once');
    getOccurrencesInRange(row, start, end).forEach((occurrence) => {
      const date = toISODate(occurrence);
      items.push({
        key: `${itemKind}:${row.id}:${date}`,
        kind: itemKind,
        row,
        date,
        amount,
        recurrent,
        categoryId: rowCategoryId || null,
        categoryName: category?.name || (itemKind === 'income' ? 'Sin tipo' : 'Sin categoría'),
        categoryIcon: category?.icon || '',
        paid: itemKind === 'expense' && payments.has(`${row.id}|${date}`),
        upcoming: date > todayIso,
      });
    });
  });

  // Día más reciente primero; dentro del día, lo último registrado primero.
  items.sort((a, b) => (b.date.localeCompare(a.date)
    || String(b.row.createdAt || '').localeCompare(String(a.row.createdAt || ''))
    || String(a.row.description || '').localeCompare(String(b.row.description || ''))));

  const byDay = new Map();
  items.forEach((item) => {
    if (!byDay.has(item.date)) byDay.set(item.date, []);
    byDay.get(item.date).push(item);
  });
  const days = [...byDay.entries()].map(([date, dayItems]) => {
    const income = roundMoney(dayItems.filter((i) => i.kind === 'income').reduce((s, i) => s + i.amount, 0));
    const expense = roundMoney(dayItems.filter((i) => i.kind === 'expense').reduce((s, i) => s + i.amount, 0));
    return { date, label: dayLabel(date, today), items: dayItems, income, expense, net: roundMoney(income - expense) };
  });

  const income = roundMoney(days.reduce((s, d) => s + d.income, 0));
  const expense = roundMoney(days.reduce((s, d) => s + d.expense, 0));
  return {
    days,
    summary: {
      income,
      expense,
      balance: roundMoney(income - expense),
      count: items.length,
      pendingCount: items.filter((i) => i.kind === 'expense' && !i.paid && !i.upcoming).length,
    },
    filtered: kind !== 'all' || categoryId !== 'all' || Boolean(term),
    hasAny: State.getCollection('incomes').length > 0 || State.getCollection('expenses').length > 0,
  };
}
