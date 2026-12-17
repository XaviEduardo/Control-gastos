import State from '../../core/state.js';
import { generateId } from '../../core/id.js';

const COLLECTION = 'groceryProducts';

function list({ includeInactive = true } = {}) {
  const items = State.getCollection(COLLECTION);
  return includeInactive ? items : items.filter((p) => p.status === 'active');
}

function getById(id) {
  return list().find((p) => p.id === id);
}

function findByName(name, { includeInactive = true } = {}) {
  const normalized = (name || '').trim().toLowerCase();
  if (!normalized) return undefined;
  return list({ includeInactive }).find((p) => p.name.trim().toLowerCase() === normalized);
}

function build(data) {
  return {
    id: generateId(),
    name: data.name.trim(),
    categoryId: data.categoryId,
    preferredUnit: data.preferredUnit || 'pza',
    notes: (data.notes || '').trim(),
    status: 'active',
  };
}

function create(data) {
  const product = build(data);
  State.setCollection(COLLECTION, [...list(), product]);
  return product;
}

// Alta en lote: UN solo setCollection (un solo auto-save/sync) sin importar cuántos sean.
function createMany(items) {
  const created = items.map(build);
  if (created.length) State.setCollection(COLLECTION, [...list(), ...created]);
  return created;
}

function update(id, patch) {
  const items = list().map((p) => (p.id === id ? { ...p, ...patch } : p));
  State.setCollection(COLLECTION, items);
  return getById(id);
}

function setStatus(id, status) {
  return update(id, { status });
}

export default { list, getById, findByName, create, createMany, update, setStatus };
