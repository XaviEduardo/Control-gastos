import { toISODate } from '../core/dates.js';

export const WEEKDAY_OPTIONS = [
  { value: 1, label: 'Lunes' },
  { value: 2, label: 'Martes' },
  { value: 3, label: 'Miercoles' },
  { value: 4, label: 'Jueves' },
  { value: 5, label: 'Viernes' },
  { value: 6, label: 'Sabado' },
  { value: 0, label: 'Domingo' },
];

export function weekdayLabel(value) {
  const weekday = Number(value);
  return WEEKDAY_OPTIONS.find((option) => option.value === weekday)?.label || '';
}

function nextWeekdayDate(weekday, from = new Date()) {
  const target = Number(weekday);
  const date = new Date(from);
  date.setHours(0, 0, 0, 0);
  const daysAhead = (target - date.getDay() + 7) % 7;
  date.setDate(date.getDate() + daysAhead);
  return date;
}

function nextMonthlyDate(dueDay, from = new Date()) {
  const day = Number(dueDay);
  const today = new Date(from);
  today.setHours(0, 0, 0, 0);
  const year = today.getFullYear();
  const month = today.getMonth();
  const currentMonthLastDay = new Date(year, month + 1, 0).getDate();
  let candidate = new Date(year, month, Math.min(day, currentMonthLastDay));
  if (candidate < today) {
    const nextMonthLastDay = new Date(year, month + 2, 0).getDate();
    candidate = new Date(year, month + 1, Math.min(day, nextMonthLastDay));
  }
  return candidate;
}

export function suggestedDateForTemplate(template, from = new Date()) {
  if (template?.weekday !== null && template?.weekday !== undefined && template.weekday !== '') {
    return toISODate(nextWeekdayDate(template.weekday, from));
  }
  if (template?.frequency === 'monthly' && template?.dueDay) {
    return toISODate(nextMonthlyDate(template.dueDay, from));
  }
  return toISODate(from);
}

export function templateToMovementPayload(template, { currentAmount = '' } = {}) {
  const payload = {
    description: template.description,
    amount: template.amount !== null && template.amount !== undefined ? template.amount : currentAmount,
    date: suggestedDateForTemplate(template),
    frequency: template.frequency || 'once',
    intervalDays: template.intervalDays || 30,
    notes: template.notes || '',
  };

  if (template.type === 'income') {
    payload.incomeTypeId = template.incomeTypeId;
  } else {
    payload.categoryId = template.categoryId;
    payload.dueDay = template.dueDay || '';
    payload.paymentMethod = template.paymentMethod || '';
  }

  return payload;
}

function usageTime(expense) {
  const stamp = Date.parse(expense.createdAt || expense.date || '');
  return Number.isNaN(stamp) ? 0 : stamp;
}

/** Captura rápida: categorías activas ordenadas por uso (más gastos primero; empate -> uso más
 * reciente; luego orden original). Sin historial devuelve las primeras `limit` en su orden. */
export function topExpenseCategories(expenses = [], categories = [], limit = 6) {
  const stats = new Map(categories.map((category, index) => [category.id, { category, index, count: 0, last: 0 }]));
  expenses.forEach((expense) => {
    const entry = stats.get(expense.categoryId);
    if (!entry) return;
    entry.count += 1;
    entry.last = Math.max(entry.last, usageTime(expense));
  });
  return [...stats.values()]
    .sort((a, b) => (b.count - a.count) || (b.last - a.last) || (a.index - b.index))
    .slice(0, limit)
    .map((entry) => entry.category);
}

/** Id de la categoría del gasto más reciente (por createdAt/fecha; el último del arreglo gana
 * empates) que siga existiendo entre `categories`; '' si no hay. */
export function lastUsedCategoryId(expenses = [], categories = []) {
  const valid = new Set(categories.map((category) => category.id));
  let best = null;
  let bestTime = -1;
  expenses.forEach((expense) => {
    if (!valid.has(expense.categoryId)) return;
    const time = usageTime(expense);
    if (time >= bestTime) { best = expense; bestTime = time; }
  });
  return best ? best.categoryId : '';
}

/** Ingresos frecuentes para captura rápida: agrupa por concepto+tipo+monto (sin distinguir
 * mayúsculas), ordena por veces usado y luego por más reciente, y devuelve hasta `limit`
 * { description, incomeTypeId, amount, frequency, intervalDays } (usa el registro más reciente
 * de cada grupo). Ignora ingresos sin monto o sin tipo. */
export function frequentIncomes(incomes = [], limit = 3) {
  const groups = new Map();
  incomes.forEach((income) => {
    const amount = Number(income.amount);
    if (!(amount > 0) || !income.incomeTypeId) return;
    const key = `${String(income.description || '').trim().toLowerCase()}|${income.incomeTypeId}|${amount}`;
    const time = usageTime(income);
    const entry = groups.get(key);
    if (!entry) groups.set(key, { income, count: 1, last: time });
    else {
      entry.count += 1;
      if (time >= entry.last) { entry.income = income; entry.last = time; }
    }
  });
  return [...groups.values()]
    .sort((a, b) => (b.count - a.count) || (b.last - a.last))
    .slice(0, limit)
    .map(({ income }) => ({
      description: income.description,
      incomeTypeId: income.incomeTypeId,
      amount: Number(income.amount),
      frequency: income.frequency || 'once',
      intervalDays: income.customRule?.intervalDays || 30,
    }));
}
