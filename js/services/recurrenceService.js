// Reglas de recurrencia de ingresos/gastos. Única fuente de verdad para determinar cuántas
// ocurrencias de un movimiento caen dentro de un rango de fechas (ver docs/architecture.md).
//
// Todas las ocurrencias se devuelven a las 00:00 HORA LOCAL de su día calendario. La aritmética
// es siempre por días de calendario (new Date(y, m, d + n)), nunca sumando milisegundos: con
// horario de verano un día puede durar 23 o 25 horas, y sumar 86400000 ms dejaría la ocurrencia
// a las 23:00 del día anterior (toISODate devolvería la fecha equivocada).

import { parseFlexibleDate, formatDateShort } from '../core/dates.js';

export const FREQUENCY_OPTIONS = [
  { value: 'once', label: 'Único' },
  { value: 'weekly', label: 'Semanal' },
  // 'biweekly' = cada 14 días exactos (lo que el dueño entiende por "quincenal"); se conserva tal
  // cual. 'semimonthly' es una opción adicional para pagos los días 15 y último de cada mes.
  { value: 'biweekly', label: 'Quincenal (cada 14 días)' },
  { value: 'semimonthly', label: 'Días 15 y último del mes' },
  { value: 'monthly', label: 'Mensual' },
  { value: 'yearly', label: 'Anual' },
  { value: 'custom', label: 'Personalizado (cada N días)' },
];

export function frequencyLabel(value) {
  return FREQUENCY_OPTIONS.find((f) => f.value === value)?.label || value;
}

/** true si el movimiento se repite (cualquier frecuencia distinta de 'once'). */
export function isRecurring(item) {
  return !!item?.frequency && item.frequency !== 'once';
}

/** Frase simple para el formulario: "Se registrará cada 14 días a partir del 5 dic". '' si es único
 * o si falta la fecha. */
export function recurrenceSummary({ frequency, intervalDays, date, endDate } = {}) {
  if (!frequency || frequency === 'once' || !date) return '';
  const every = {
    weekly: 'cada semana',
    biweekly: 'cada 14 días',
    semimonthly: 'los días 15 y último de cada mes',
    monthly: 'cada mes',
    yearly: 'cada año',
  }[frequency] || (Number(intervalDays) > 0 ? `cada ${Number(intervalDays)} días` : '');
  if (!every) return '';
  const end = endDate ? ` hasta el ${formatDateShort(endDate)}` : '';
  return `Se registrará ${every} a partir del ${formatDateShort(date)}${end}.`;
}

function localMidnight(date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

function addCalendarDays(date, days) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);
}

// Diferencia en días de calendario (independiente de DST: se mide en UTC sobre y/m/d locales).
function calendarDaysBetween(from, to) {
  const a = Date.UTC(from.getFullYear(), from.getMonth(), from.getDate());
  const b = Date.UTC(to.getFullYear(), to.getMonth(), to.getDate());
  return Math.round((b - a) / 86400000);
}

function addPeriodic(anchor, intervalDays, start, end, out) {
  if (anchor > end || intervalDays <= 0) return;
  let steps = 0;
  if (anchor < start) steps = Math.max(0, Math.floor(calendarDaysBetween(anchor, start) / intervalDays));
  let cursor = addCalendarDays(anchor, steps * intervalDays);
  while (cursor < start) {
    steps += 1;
    cursor = addCalendarDays(anchor, steps * intervalDays);
  }
  while (cursor <= end) {
    out.push(cursor);
    steps += 1;
    cursor = addCalendarDays(anchor, steps * intervalDays);
  }
}

function addMonthly(anchor, dueDay, start, end, out) {
  const day = Number(dueDay) || anchor.getDate();
  let cursor = new Date(start.getFullYear(), start.getMonth(), 1);
  const boundary = new Date(end.getFullYear(), end.getMonth(), 1);
  while (cursor <= boundary) {
    const lastDay = new Date(cursor.getFullYear(), cursor.getMonth() + 1, 0).getDate();
    const occurrence = new Date(cursor.getFullYear(), cursor.getMonth(), Math.min(day, lastDay));
    if (occurrence >= anchor && occurrence >= start && occurrence <= end) out.push(occurrence);
    cursor = new Date(cursor.getFullYear(), cursor.getMonth() + 1, 1);
  }
}

// Quincena de nómina: día 15 y último día de cada mes (28/29/30/31 según el mes).
function addSemimonthly(anchor, start, end, out) {
  let cursor = new Date(start.getFullYear(), start.getMonth(), 1);
  const boundary = new Date(end.getFullYear(), end.getMonth(), 1);
  while (cursor <= boundary) {
    const year = cursor.getFullYear();
    const month = cursor.getMonth();
    [new Date(year, month, 15), new Date(year, month + 1, 0)].forEach((occurrence) => {
      if (occurrence >= anchor && occurrence >= start && occurrence <= end) out.push(occurrence);
    });
    cursor = new Date(year, month + 1, 1);
  }
}

function addYearly(anchor, start, end, out) {
  for (let year = start.getFullYear(); year <= end.getFullYear(); year += 1) {
    const lastDay = new Date(year, anchor.getMonth() + 1, 0).getDate();
    const occurrence = new Date(year, anchor.getMonth(), Math.min(anchor.getDate(), lastDay));
    if (occurrence >= anchor && occurrence >= start && occurrence <= end) out.push(occurrence);
  }
}

/** Devuelve las fechas concretas (00:00 local) en que `item` (con .date, .frequency y
 * .endDate opcional 'YYYY-MM-DD', inclusive) ocurre dentro de [start, end]. */
export function getOccurrencesInRange(item, start, end) {
  const occurrences = [];
  const parsed = parseFlexibleDate(item.date);
  if (Number.isNaN(parsed.getTime())) return occurrences;
  const anchor = localMidnight(parsed);

  let effectiveEnd = end;
  if (item.endDate) {
    const until = parseFlexibleDate(item.endDate);
    if (!Number.isNaN(until.getTime())) {
      // Inclusive: cualquier ocurrencia del propio día endDate cuenta.
      const endOfUntil = new Date(until.getFullYear(), until.getMonth(), until.getDate(), 23, 59, 59, 999);
      if (endOfUntil < effectiveEnd) effectiveEnd = endOfUntil;
    }
  }
  if (anchor > effectiveEnd) return occurrences;

  switch (item.frequency) {
    case 'weekly':
      addPeriodic(anchor, 7, start, effectiveEnd, occurrences);
      break;
    case 'biweekly':
      addPeriodic(anchor, 14, start, effectiveEnd, occurrences);
      break;
    case 'semimonthly':
      addSemimonthly(anchor, start, effectiveEnd, occurrences);
      break;
    case 'monthly':
      addMonthly(anchor, item.dueDay, start, effectiveEnd, occurrences);
      break;
    case 'yearly':
      addYearly(anchor, start, effectiveEnd, occurrences);
      break;
    case 'custom': {
      const intervalDays = Number(item.customRule?.intervalDays);
      if (intervalDays > 0) addPeriodic(anchor, intervalDays, start, effectiveEnd, occurrences);
      else if (anchor >= start && anchor <= effectiveEnd) occurrences.push(anchor);
      break;
    }
    default:
      if (anchor >= start && anchor <= effectiveEnd) occurrences.push(anchor);
  }

  return occurrences;
}

/** Primera ocurrencia de `item` en o después de `fromDate` (Date), o null si ya no hay más
 * (p. ej. la serie terminó). Busca a lo sumo `horizonDays` hacia adelante. */
export function nextOccurrenceOnOrAfter(item, fromDate, horizonDays = 800) {
  const start = localMidnight(fromDate);
  const end = addCalendarDays(start, horizonDays);
  end.setHours(23, 59, 59, 999);
  return getOccurrencesInRange(item, start, end)[0] || null;
}
