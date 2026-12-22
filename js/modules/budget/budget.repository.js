// Budget: monto objetivo permanente por rubro (no atado a un mes/semana específico —
// ver docs/decisions.md). upsert() garantiza como máximo un registro por scope (y por
// categoryId cuando scope='category'), evitando presupuestos duplicados para el mismo rubro.

import State from '../../core/state.js';
import { generateId } from '../../core/id.js';

const COLLECTION = 'budgets';

function list() {
  return State.getCollection(COLLECTION);
}

function find(scope, categoryId = null) {
  return list().find((b) => b.scope === scope && (scope !== 'category' || b.categoryId === categoryId));
}

function upsert(scope, amount, categoryId = null) {
  const now = new Date().toISOString();
  const normalizedAmount = Number(amount) || 0;
  const existing = find(scope, categoryId);

  if (existing) {
    const items = list().map((b) => (b.id === existing.id ? { ...b, amount: normalizedAmount, updatedAt: now } : b));
    State.setCollection(COLLECTION, items);
    return find(scope, categoryId);
  }

  const budget = {
    id: generateId(),
    scope,
    categoryId: scope === 'category' ? categoryId : null,
    amount: normalizedAmount,
    createdAt: now,
    updatedAt: now,
  };
  State.setCollection(COLLECTION, [...list(), budget]);
  return budget;
}

function remove(id) {
  State.setCollection(COLLECTION, list().filter((b) => b.id !== id));
}

/** Guarda en bloque { [categoryId]: monto } como presupuestos permanentes por categoría en UNA
 * sola escritura. Monto vacío/null quita el presupuesto; 0 lo deja en 0; inválidos se ignoran.
 * Devuelve cuántos presupuestos cambió. */
function applyCategoryAmounts(changes) {
  const now = new Date().toISOString();
  let items = list();
  let changed = 0;
  Object.keys(changes).forEach((categoryId) => {
    const raw = changes[categoryId];
    const existing = items.find((b) => b.scope === 'category' && b.categoryId === categoryId);
    if (raw === '' || raw === null || raw === undefined) {
      if (existing) { items = items.filter((b) => b.id !== existing.id); changed += 1; }
      return;
    }
    const value = Number(raw);
    if (!Number.isFinite(value) || value < 0 || (existing && existing.amount === value)) return;
    items = existing
      ? items.map((b) => (b.id === existing.id ? { ...b, amount: value, updatedAt: now } : b))
      : [...items, { id: generateId(), scope: 'category', categoryId, amount: value, createdAt: now, updatedAt: now }];
    changed += 1;
  });
  if (changed) State.setCollection(COLLECTION, items);
  return changed;
}

export default { list, find, upsert, remove, applyCategoryAmounts };
