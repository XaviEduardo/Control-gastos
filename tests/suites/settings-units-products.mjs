// Suite settings-units-products: unidades editables (unitService + priceService), migración v8->v9,
// texto de sincronización y reglas "crear/importar producto no toca la lista".
import State from './js/core/state.js';
import { migrateV8ToV9 } from './migration.mjs';
import { DEFAULT_UNITS } from './js/core/default-units.js';
import { getUnit, getUnitLabel, getUnitOptions, resolveUnitCode, createUnit, updateUnit, setUnitStatus, deleteUnit, unitUsage } from './js/services/unitService.js';
import { normalizePrice, areComparable, getBaseQuantity } from './js/services/priceService.js';
import { describeSync } from './js/core/sync-summary.js';
import {
  createProductWithVariant, importProducts, setListItemQuantity, ensureOpenList, setProductStatus, setVariantStatus, clearListItems, pruneOrphanListItems,
} from './js/services/groceryListBuilderService.js';
import GroceryListItemRepository from './js/modules/grocery/grocery-list-item.repository.js';
let pass = 0, fail = 0;
function eq(n, a, e) { const A = JSON.stringify(a), E = JSON.stringify(e); if (A === E) pass++; else { fail++; print('FAIL', n, A, '!=', E); } }

// ---- migración v8 -> v9 ----
{
  const out = migrateV8ToV9({ version: 8, units: [] });
  eq('v9 siembra 6 unidades', out.units.map((u) => u.code), ['kg', 'g', 'l', 'ml', 'pza', 'paquete']);
  const input = { version: 8, units: [{ id: 'x', code: 'kg', label: 'KILO', dimension: 'mass', toBaseFactor: 1, baseLabel: 'kg', status: 'active' }], prices: [{ unit: 'ml' }, { unit: 'zz' }], productVariants: [{ purchaseUnit: 'g' }] };
  const snap = JSON.stringify(input);
  const o2 = migrateV8ToV9(input);
  eq('v9 conserva existentes y solo agrega las referenciadas', o2.units.map((u) => `${u.code}:${u.label}`), ['kg:KILO', 'g:g', 'ml:ml']);
  eq('v9 no muta', JSON.stringify(input), snap);
  eq('v9 sin colección previa', migrateV8ToV9({}).units.length, 6);
  eq('v9 idempotente', migrateV8ToV9(o2).units.map((u) => u.code), ['kg', 'g', 'ml']);
  eq('v9 ids de la siembra', DEFAULT_UNITS.map((u) => u.id)[0], 'unit|kg');
}

// ---- unidades editables ----
State.reset({ units: DEFAULT_UNITS.map((u) => ({ ...u })), prices: [{ id: 'pr1', unit: 'kg', price: 20, quantity: 1 }], groceryListItems: [], productVariants: [], groceryProducts: [] });
eq('etiqueta', [getUnitLabel('l'), getUnitLabel('zz'), getUnitLabel('')], ['L', 'zz', '']);
eq('resolver por abreviatura/nombre', [resolveUnitCode('L'), resolveUnitCode('Kilogramo'), resolveUnitCode('nada')], ['l', 'kg', null]);
{
  const r = createUnit({ label: 'lb', name: 'Libra', dimension: 'mass', toBaseFactor: '0.4536' });
  eq('crea unidad con code derivado y base kg', [r.ok, r.unit.code, r.unit.baseLabel, r.unit.status], [true, 'lb', 'kg', 'active']);
  eq('normaliza con la unidad nueva', Math.round(normalizePrice(9.072, 1, 'lb').pricePerBaseUnit * 100) / 100, 20);
  eq('lb comparable con kg y g', [areComparable('lb', 'kg'), areComparable('lb', 'g'), areComparable('lb', 'l')], [true, true, false]);
  eq('base quantity', getBaseQuantity(2, 'lb'), 0.9072);
  eq('abreviatura duplicada', createUnit({ label: 'LB', dimension: 'mass', toBaseFactor: 1 }).errors.label, 'Ya existe una unidad con esa abreviatura.');
  eq('factor inválido', [createUnit({ label: 'x1', dimension: 'mass', toBaseFactor: 0 }).ok, createUnit({ label: 'x2', dimension: 'raro', toBaseFactor: 1 }).ok, createUnit({ label: '', dimension: 'mass', toBaseFactor: 1 }).ok], [false, false, false]);
  const edited = updateUnit(r.unit.id, { label: 'libra', name: 'Libra', dimension: 'mass', toBaseFactor: 0.45 });
  eq('editar conserva code (referencias)', [edited.ok, edited.unit.code, getUnitLabel('lb'), Math.round(normalizePrice(9, 1, 'lb').pricePerBaseUnit * 100) / 100], [true, 'lb', 'libra', 20]);
  setUnitStatus(r.unit.id, 'inactive');
  eq('inactiva no sale en opciones pero sí si ya está asignada', [getUnitOptions().some((o) => o.value === 'lb'), getUnitOptions({ include: 'lb' }).some((o) => o.value === 'lb')], [false, true]);
  eq('inactiva sigue normalizando (historial intacto)', normalizePrice(9, 1, 'lb') !== null, true);
  eq('eliminar sin uso', [deleteUnit(r.unit.id).ok, getUnit('lb')], [true, null]);
}
{
  eq('en uso: no se elimina', [unitUsage('kg'), deleteUnit(State.getCollection('units').find((u) => u.code === 'kg').id).inUse], [[{ label: 'precios', count: 1 }], true]);
  const kg = State.getCollection('units').find((u) => u.code === 'kg');
  eq('en uso: no cambia de tipo', updateUnit(kg.id, { label: 'kg', dimension: 'volume', toBaseFactor: 1 }).errors.dimension !== undefined, true);
  State.reset({});
  eq('sin colección: cae a la semilla', [getUnitLabel('ml'), normalizePrice(10, 500, 'ml').pricePerBaseUnit, getUnit('pza').dimension], ['ml', 20, 'piece']);
}

// ---- texto de sincronización ----
eq('sync ok', describeSync({ state: 'synced', pendingChanges: 0 }, { lastUpdatedText: '17 dic' }), { text: 'Sincronizado 17 dic', tone: 'ok' });
eq('sync pendiente', describeSync({ state: 'idle', pendingChanges: 3 }).tone, 'pending');
eq('sync offline con cambios', describeSync({ state: 'offline', pendingChanges: 1 }), { text: 'Sin conexión · 1 cambio sin subir', tone: 'pending' });
eq('sync offline sin cambios = sin falso aviso', describeSync({ state: 'offline', pendingChanges: 0 }).tone, 'ok');
eq('sync error', describeSync({ state: 'error', pendingChanges: 2 }), { text: '2 cambios sin subir · se reintentará', tone: 'problem' });
eq('sync guardando', describeSync({ state: 'syncing', pendingChanges: 4 }).text, 'Guardando 4 cambios…');

// ---- crear/importar productos no toca la lista ----
State.reset({
  groceryCategories: [{ id: 'c1', name: 'Lácteos', status: 'active' }],
  groceryProducts: [], productVariants: [], groceryLists: [], groceryListItems: [], prices: [], units: DEFAULT_UNITS.map((u) => ({ ...u })),
  expenseCategories: [], expenses: [],
});
{
  const created = createProductWithVariant({ name: 'Leche', categoryId: 'c1', unit: 'l', defaultPrice: 28 });
  importProducts([{ name: 'Queso', categoryId: 'c1', unit: 'kg' }, { name: 'Crema', categoryId: 'c1', unit: 'pza' }]);
  eq('crear/importar: no hay listas ni items', [State.getCollection('groceryLists').length, State.getCollection('groceryListItems').length, State.getCollection('groceryProducts').length], [0, 0, 3]);
  eq('ensureOpenList create:false no crea lista', [ensureOpenList({ create: false }), State.getCollection('groceryLists').length], [null, 0]);
  const list = ensureOpenList({});
  eq('agregar es explícito', [setListItemQuantity(list.id, created.variant.id, 2).quantity, GroceryListItemRepository.forList(list.id).length], [2, 1]);
  const queso = State.getCollection('productVariants').find((v) => v.purchaseUnit === 'kg');
  setListItemQuantity(list.id, queso.id, 1);
  // editar producto/variante tampoco agrega nada
  State.setCollection('groceryProducts', State.getCollection('groceryProducts').map((p) => (p.name === 'Crema' ? { ...p, notes: 'x' } : p)));
  eq('editar no agrega', GroceryListItemRepository.forList(list.id).length, 2);
  // listas cerradas conservan su historial al desactivar
  State.setCollection('groceryLists', [...State.getCollection('groceryLists'), { id: 'Lc', name: 'Vieja', status: 'closed' }]);
  GroceryListItemRepository.create({ groceryListId: 'Lc', productId: created.product.id, productVariantId: created.variant.id, categoryId: 'c1', quantity: 1, unit: 'l' });
  eq('desactivar producto quita sus items de listas abiertas', [setProductStatus(created.product.id, 'inactive'), GroceryListItemRepository.forList(list.id).length, GroceryListItemRepository.forList('Lc').length], [1, 1, 1]);
  eq('activar no agrega', [setProductStatus(created.product.id, 'active'), GroceryListItemRepository.forList(list.id).length], [0, 1]);
  eq('desactivar presentación quita su item', [setVariantStatus(queso.id, 'inactive'), GroceryListItemRepository.forList(list.id).length], [1, 0]);
  setListItemQuantity(list.id, created.variant.id, 1);
  eq('vaciar lista', [clearListItems(list.id), GroceryListItemRepository.forList(list.id).length, State.getCollection('groceryLists').some((l) => l.id === list.id)], [1, 0, true]);
  GroceryListItemRepository.create({ groceryListId: list.id, productId: 'fantasma', categoryId: 'c1', quantity: 1, unit: 'pza' });
  GroceryListItemRepository.create({ groceryListId: 'sin-lista', productId: created.product.id, categoryId: 'c1', quantity: 1, unit: 'pza' });
  eq('sin huérfanos: se limpian items sin producto o sin lista', [pruneOrphanListItems(), State.getCollection('groceryListItems').filter((i) => i.groceryListId !== 'Lc').length], [2, 0]);
}
print(`RESULT pass=${pass} fail=${fail}`);
