// Normalización de precios por unidad base. Única fuente de verdad para comparar precios
// entre presentaciones distintas sin mezclar dimensiones incompatibles (kg/g vs L/ml vs
// piezas vs paquetes). Usado por el historial de precios y, más adelante, el comparador.

import { formatMoney, roundMoney } from '../core/currency.js';
import { parseFlexibleDate, toISODate } from '../core/dates.js';
import VariantRepository from '../modules/grocery/product-variant.repository.js';
import { getUnit } from './unitService.js';

// Cada unidad (colección editable `units`, ver unitService) pertenece a una "dimensión": solo
// unidades de la misma dimensión son comparables entre sí. `toBaseFactor` convierte la cantidad a
// la unidad base de su dimensión (ej. g -> kg = 0.001). Las unidades se identifican por `code`.
export function getUnitDimension(unit) {
  return getUnit(unit)?.dimension || null;
}

export function areComparable(unitA, unitB) {
  const dimA = getUnitDimension(unitA);
  return Boolean(dimA) && dimA === getUnitDimension(unitB);
}

/** { pricePerBaseUnit, baseUnit, dimension } o null si la unidad es desconocida o la
 * cantidad no es válida. */
export function normalizePrice(price, quantity, unit) {
  const info = getUnit(unit);
  const qty = Number(quantity) || 0;
  const amount = Number(price) || 0;
  if (!info || qty <= 0) return null;
  const baseQuantity = qty * info.toBaseFactor;
  if (baseQuantity <= 0) return null;
  return { pricePerBaseUnit: amount / baseQuantity, baseUnit: info.baseLabel, dimension: info.dimension };
}

export function formatNormalizedPrice(normalized) {
  if (!normalized) return null;
  return `${formatMoney(normalized.pricePerBaseUnit)}/${normalized.baseUnit}`;
}

/** Convierte una cantidad expresada en `unit` a la unidad base de su dimensión
 * (ej. 500 g -> 0.5 kg). Devuelve null si la unidad no se reconoce. */
export function getBaseQuantity(quantity, unit) {
  const info = getUnit(unit);
  if (!info) return null;
  return (Number(quantity) || 0) * info.toBaseFactor;
}

// V2-7 (Comparador V2, ver docs/v2-roadmap.md): "frescura" de un precio — puramente derivada
// de `date` en el momento de mostrarlo, NUNCA almacenada (ver docs/v2-analysis.md §20). Nunca
// oculta un precio viejo, solo comunica su antigüedad. `tone` es la clasificación interna (útil
// para color/badge); `label` es el texto exacto a mostrar — coincide con el ejemplo del brief
// ("hace 2 días"/"hace 15 días" usan la misma redacción, solo cambia el tono visual).
export function priceFreshness(dateStr) {
  // Ambas fechas se normalizan a medianoche local antes de restar — comparar "ahora" (con
  // hora) contra la medianoche de `dateStr` daría un número de días fraccional que redondea
  // mal según la hora del día (ej. "hoy" a las 23:00 podría redondear a 1 día en vez de 0).
  // parseFlexibleDate (no `new Date(string)` directo): ver docs/decisions.md.
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const target = parseFlexibleDate(dateStr);
  target.setHours(0, 0, 0, 0);
  const days = Math.max(0, Math.round((today.getTime() - target.getTime()) / 86400000));
  if (days === 0) return { days, tone: 'today', label: 'Hoy' };
  if (days <= 7) return { days, tone: 'recent', label: `Hace ${days} día${days === 1 ? '' : 's'}` };
  if (days <= 30) return { days, tone: 'aging', label: `Hace ${days} días` };
  return { days, tone: 'old', label: 'Precio antiguo' };
}

// La fecha de compra manda. En un mismo día gana la última captura y, en registros
// heredados sin hora, el último elemento de la colección.
export function newestPrices(rows) {
  return [...rows].reverse().sort((a, b) =>
    String(b.date).localeCompare(String(a.date)) ||
    String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
}

export function comparablePrice(row) {
  const value = normalizePrice(row.price, row.quantity, row.unit);
  return value && Number.isFinite(value.pricePerBaseUnit) && value.pricePerBaseUnit > 0 ? value : null;
}

// Recibe el historial ordenado del más reciente al más antiguo. La gráfica y las
// estadísticas comparten observaciones y unidad. Nunca se suma una pieza con un kilo.
export function priceSeries(rows) {
  const groups = new Map();
  for (const row of rows) {
    const value = comparablePrice(row);
    if (!value) continue;
    if (!groups.has(value.dimension)) groups.set(value.dimension, {
      dimension: value.dimension, unit: value.baseUnit, points: [], latest: new Map(),
    });
    const group = groups.get(value.dimension);
    const branch = row.branchId || row.storeId;
    const point = { row, branch, amount: value.pricePerBaseUnit };
    group.points.push(point);
    if (!group.latest.has(branch)) group.latest.set(branch, point);
  }
  return Array.from(groups.values(), group => {
    const current = group.points[0];
    let min = current.amount;
    let max = min;
    let total = 0;
    for (const { amount } of group.points) {
      min = Math.min(amount, min);
      max = Math.max(amount, max);
      total += amount;
    }
    const previous = current.branch && current.row.productVariantId && group.points.find(p =>
      p !== current && p.branch === current.branch && p.row.productVariantId === current.row.productVariantId);
    const change = previous ? current.amount / previous.amount - 1 : null;
    return { ...group, current, previous, min, max, average: total / group.points.length, change };
  });
}

// Solo se recomienda una alternativa reciente para la misma presentación.
// Una captura posterior de otra marca en la misma sucursal no la sustituye.
export function priceOpportunity(group, activeBranches) {
  const { current, points } = group;
  const today = toISODate(new Date());
  const eligible = p => activeBranches.has(p.branch) && p.row.date <= today &&
    priceFreshness(p.row.date).days <= 30;
  if (!current.row.productVariantId || !eligible(current)) return null;
  const seen = new Set([current.branch]);
  let best = current;
  for (const p of points) {
    if (seen.has(p.branch) || p.row.productVariantId !== current.row.productVariantId || !eligible(p)) continue;
    seen.add(p.branch);
    if (p.amount < best.amount) best = p;
  }
  const savings = roundMoney(current.amount - best.amount);
  return savings > 0 ? { best, savings } : null;
}

// Un precio antiguo sin presentación solo puede atribuirse si el producto tiene
// una única variante, incluidas las inactivas.
export function matchesPresentation(row, variantId) {
  if (!variantId || row.productVariantId === variantId) return true;
  if (row.productVariantId) return false;
  const variants = VariantRepository.forProduct(row.productId);
  return variants.length === 1 && variants[0].id === variantId;
}
