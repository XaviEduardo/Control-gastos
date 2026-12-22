// Servicio del catálogo/armado de listas de mandado (T6/T7). Puro: sin DOM. Precio sugerido,
// parseo de alta masiva, alta de Product + primera ProductVariant, armado de la lista desde el
// catálogo ("Armar mandado") y flujo "En la tienda" (progreso, comprar, terminar → gasto).

import State from '../core/state.js';
import { parseFlexibleDate } from '../core/dates.js';
import ProductRepository from '../modules/grocery/product.repository.js';
import ProductVariantRepository from '../modules/grocery/product-variant.repository.js';
import GroceryListRepository from '../modules/grocery/grocery-list.repository.js';
import GroceryListItemRepository from '../modules/grocery/grocery-list-item.repository.js';
import ExpenseRepository from '../modules/expenses/expense.repository.js';
import { createCategoryRepository } from '../modules/shared/category-repository.js';
import { resolveUnitCode } from './unitService.js';
import { formatVariantSuffix } from '../modules/grocery/variant-format.js';
import { frequentProductIds, listTotals, itemsForList, itemEffectiveSubtotal } from './groceryService.js';
import { getMandadoCategoryId } from './financeService.js';
import { syncPurchaseObservation } from './purchaseObservationService.js';
import { toISODate } from '../core/dates.js';
import { roundMoney } from '../core/currency.js';

const categoryRepo = createCategoryRepository('groceryCategories');

function positive(value) {
  const n = Number(value);
  return value !== null && value !== undefined && value !== '' && Number.isFinite(n) && n > 0 ? n : null;
}

function time(value) {
  const t = value ? parseFlexibleDate(value)?.getTime?.() : NaN;
  return Number.isFinite(t) ? t : 0;
}

/** Precio sugerido de una variante, en orden: precio habitual -> último precio real pagado en
 * una lista -> última observación de precios -> null. Nunca devuelve 0. */
export function suggestedPrice(variantId) {
  if (!variantId) return null;
  const variant = ProductVariantRepository.getById(variantId);
  const habitual = positive(variant?.defaultPrice ?? null);
  if (habitual) return habitual;

  const lists = new Map(State.getCollection('groceryLists').map((l) => [l.id, l]));
  let best = null;
  State.getCollection('groceryListItems').forEach((item, index) => {
    if (item.productVariantId !== variantId || !positive(item.actualPrice)) return;
    const list = lists.get(item.groceryListId);
    const key = [time(list?.startDate || list?.createdAt), index];
    if (!best || key[0] > best.key[0] || (key[0] === best.key[0] && key[1] > best.key[1])) {
      best = { key, price: Number(item.actualPrice) };
    }
  });
  if (best) return best.price;

  let latest = null;
  State.getCollection('prices').forEach((p, index) => {
    if (p.productVariantId !== variantId || !positive(p.price)) return;
    const key = [time(p.date), index];
    if (!latest || key[0] > latest.key[0] || (key[0] === latest.key[0] && key[1] > latest.key[1])) {
      latest = { key, price: Number(p.price) };
    }
  });
  return latest ? latest.price : null;
}

const norm = (s) => String(s || '').trim().toLowerCase().replace(/\s+/g, ' ');

function resolveUnit(raw) {
  return resolveUnitCode(raw);
}

function splitLine(line) {
  const sep = line.includes('\t') ? '\t' : (line.includes(';') ? ';' : ',');
  return line.split(sep).map((c) => c.trim());
}

/** Línea = `nombre[, unidad[, precio[, categoría]]]` (separador `,` `;` o tab).
 * Nunca crea categorías: si la categoría no coincide, usa defaultCategoryId. */
export function parseBulkProducts(text, { defaultCategoryId = null, defaultUnit = 'pza' } = {}) {
  const result = { toCreate: [], duplicates: [], errors: [] };
  const categories = categoryRepo.list({ includeInactive: false });
  const seen = new Set();

  String(text || '').split(/\r?\n/).forEach((rawLine, i) => {
    const line = i + 1;
    if (!rawLine.trim()) return;
    const [name = '', unitRaw = '', priceRaw = '', categoryRaw = ''] = splitLine(rawLine);
    if (!name) { result.errors.push({ line, reason: 'Falta el nombre.' }); return; }

    let unit = defaultUnit;
    if (unitRaw) {
      unit = resolveUnit(unitRaw);
      if (!unit) { result.errors.push({ line, reason: `Unidad no válida: "${unitRaw}".` }); return; }
    }

    let price = null;
    if (priceRaw) {
      const n = Number(priceRaw.replace(/[$\s]/g, ''));
      if (!Number.isFinite(n) || n < 0) { result.errors.push({ line, reason: `Precio no válido: "${priceRaw}".` }); return; }
      price = n > 0 ? n : null;
    }

    const categoryId = (categoryRaw && categories.find((c) => norm(c.name) === norm(categoryRaw))?.id) || defaultCategoryId;
    const key = norm(name);
    if (seen.has(key) || ProductRepository.findByName(name)) {
      result.duplicates.push({ line, name });
      return;
    }
    seen.add(key);
    result.toCreate.push({ name, categoryId, unit, price });
  });
  return result;
}

/** Alta de Product + su primera ProductVariant. Lanza Error con mensaje en español si no es válido. */
export function createProductWithVariant(data) {
  return importProducts([{
    name: data.name,
    categoryId: data.categoryId,
    unit: data.unit,
    price: data.defaultPrice,
    brand: data.brand,
    barcode: data.barcode,
    presentationAmount: data.presentationAmount,
    presentationUnit: data.presentationUnit,
    preferredBranchId: data.preferredBranchId,
    notes: data.notes,
  }])[0];
}

/** Crea N productos con su variante: 1 setCollection por colección. Devuelve [{product, variant}]. */
export function importProducts(toCreate) {
  const seen = new Set();
  toCreate.forEach((item) => {
    const name = (item.name || '').trim();
    if (!name) throw new Error('El nombre es obligatorio.');
    if (!item.categoryId) throw new Error('Selecciona una categoría.');
    const key = norm(name);
    if (seen.has(key) || ProductRepository.findByName(name)) throw new Error(`Ya existe un producto llamado "${name}".`);
    seen.add(key);
  });
  const products = ProductRepository.createMany(toCreate.map((item) => ({
    name: item.name,
    categoryId: item.categoryId,
    preferredUnit: item.unit || 'pza',
    notes: item.notes,
  })));
  const variants = ProductVariantRepository.createMany(toCreate.map((item, i) => ({
    productId: products[i].id,
    brand: item.brand,
    barcode: item.barcode,
    presentationAmount: item.presentationAmount,
    presentationUnit: item.presentationUnit,
    purchaseUnit: item.unit || 'pza',
    preferredBranchId: item.preferredBranchId,
    defaultPrice: item.price,
  })));
  return products.map((product, i) => ({ product, variant: variants[i] }));
}

/** Importación desde archivo: entradas { name, categoryId? | categoryName?, unit?, price? }.
 * Las categorías nuevas (por nombre, sin importar mayúsculas/acentos) se crean SOLO aquí, ya
 * validado todo lo demás. Reutiliza una categoría existente si el nombre coincide. Solo crea
 * productos/variantes: nunca toca la lista de mandado. Devuelve [{product, variant}]. */
export function importProductsWithCategories(entries) {
  const key = (s) => normalizeSearch(s);
  const all = categoryRepo.list();
  const seen = new Set();
  entries.forEach((e) => {
    const name = (e.name || '').trim();
    if (!name) throw new Error('El nombre es obligatorio.');
    if (!e.categoryId && !(e.categoryName || '').trim()) throw new Error(`Asigna una categoría a "${name}".`);
    if (e.categoryId && !all.some((c) => c.id === e.categoryId)) throw new Error(`La categoría de "${name}" ya no existe.`);
    const k = key(name);
    if (seen.has(k) || ProductRepository.list().some((p) => key(p.name) === k)) throw new Error(`Ya existe un producto llamado "${name}".`);
    seen.add(k);
  });
  const byName = new Map(categoryRepo.list({ includeInactive: false }).map((c) => [key(c.name), c.id]));
  const resolved = entries.map((e) => {
    if (e.categoryId) return e.categoryId;
    const k = key(e.categoryName);
    if (!byName.has(k)) byName.set(k, categoryRepo.create({ name: e.categoryName.trim() }).id);
    return byName.get(k);
  });
  return importProducts(entries.map((e, i) => ({ name: e.name, categoryId: resolved[i], unit: e.unit, price: e.price })));
}

// ===================== T7: Armar mandado + En la tienda =====================

// EAN-8, UPC-A, EAN-13 y GTIN-14. Un escáner puede devolver UPC-A con un cero inicial.
export const barcodeDigits = value => String(value || '').replace(/[\s-]+/g, '');
export const isBarcode = value => /^(?:\d{8}|\d{12,14})$/.test(value);
export const barcodeKey = value => barcodeDigits(value).padStart(14, '0');

/** Normaliza para búsqueda: minúsculas, sin acentos, espacios colapsados. */
export function normalizeSearch(value) {
  return String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim().replace(/\s+/g, ' ');
}

/** Paso del stepper según la unidad de compra: fraccionable (kg/l) 0.5, resto 1. */
export function quantityStep(unit) {
  return unit === 'kg' || unit === 'l' ? 0.5 : 1;
}

const OTHER_GROUP_ID = '__other__';

function buildEntry(product, variant, itemByVariant, frequent) {
  const suffix = formatVariantSuffix(variant);
  const item = itemByVariant.get(variant.id) || null;
  return {
    variantId: variant.id,
    productId: product.id,
    categoryId: product.categoryId,
    name: product.name,
    detail: suffix,
    label: suffix ? `${product.name} · ${suffix}` : product.name,
    unit: variant.purchaseUnit || 'pza',
    suggestedPrice: suggestedPrice(variant.id),
    inListQty: item ? Number(item.quantity) || 0 : 0,
    itemId: item ? item.id : null,
    frequent: frequent.has(product.id),
  };
}

function itemsByVariant(listId) {
  const map = new Map();
  if (!listId) return map;
  GroceryListItemRepository.forList(listId).forEach((item) => {
    if (item.productVariantId && !map.has(item.productVariantId)) map.set(item.productVariantId, item);
  });
  return map;
}

/**
 * Catálogo para "Armar mandado": variantes ACTIVAS de productos ACTIVOS (los productos sin
 * variante se omiten), agrupadas por categoría en el orden de groceryCategories activas (las de
 * categoría inactiva/inexistente van al final en "Otros"). `categoryId`: 'all' | 'frequent' | id.
 * Devuelve [{ categoryId, name, entries: [...] }] (solo grupos con entradas).
 */
export function catalogEntries({ search = '', categoryId = 'all', listId = null } = {}) {
  const code = barcodeDigits(search);
  const term = isBarcode(code) ? code : normalizeSearch(search);
  const frequent = frequentProductIds();
  const byVariant = itemsByVariant(listId);
  const products = new Map(ProductRepository.list({ includeInactive: false }).map((p) => [p.id, p]));
  const categories = categoryRepo.list({ includeInactive: false });
  const groups = new Map(categories.map((c) => [c.id, { categoryId: c.id, name: c.name, entries: [] }]));
  const other = { categoryId: OTHER_GROUP_ID, name: 'Otros', entries: [] };

  ProductVariantRepository.list({ includeInactive: false }).forEach((variant) => {
    const product = products.get(variant.productId);
    if (!product) return;
    if (categoryId === 'frequent' && !frequent.has(product.id)) return;
    if (categoryId && categoryId !== 'all' && categoryId !== 'frequent' && product.categoryId !== categoryId) return;
    if (term) {
      const haystack = normalizeSearch(`${product.name} ${formatVariantSuffix(variant)} ${variant.barcode || ''}`);
      if (!haystack.includes(term) && !(variant.barcode && isBarcode(code) &&
          barcodeKey(variant.barcode) === barcodeKey(code))) return;
    }
    (groups.get(product.categoryId) || other).entries.push(buildEntry(product, variant, byVariant, frequent));
  });

  const ordered = [...groups.values(), other].filter((g) => g.entries.length);
  ordered.forEach((g) => g.entries.sort((a, b) => a.label.localeCompare(b.label, 'es')));
  return ordered;
}

// Una sugerencia por producto, sin escribir en la lista. Se exige una compra efectiva
// de la misma presentación en dos listas distintas entre las cinco últimas terminadas.
export function repeatSuggestions(listId) {
  const recent = GroceryListRepository.list().filter(list => list.status === 'closed')
    .sort((a, b) => (b.startDate || '').localeCompare(a.startDate || '')).slice(0, 5);
  if (recent.length < 2) return [];
  const present = new Set(itemsForList(listId).map(item => item.productId));
  const variants = new Map(ProductVariantRepository.list({ includeInactive: false }).map(v => [v.id, v]));
  const products = new Set(ProductRepository.list({ includeInactive: false }).map(p => p.id));
  const purchases = new Map();
  for (const list of recent) {
    for (const item of itemsForList(list.id)) {
      const variant = variants.get(item.productVariantId);
      if (!item.purchased || !variant || variant.productId !== item.productId ||
          present.has(item.productId) || !products.has(item.productId)) continue;
      if (!purchases.has(variant.id)) {
        const quantity = item.unit === variant.purchaseUnit ? positive(item.quantity) : null;
        purchases.set(variant.id, { variant, quantity: quantity || 1, lists: new Set() });
      }
      purchases.get(variant.id).lists.add(list.id);
    }
  }
  const picks = [];
  for (const { variant, quantity, lists } of [...purchases.values()].sort((a, b) => b.lists.size - a.lists.size)) {
    if (lists.size < 2 || present.has(variant.productId)) continue;
    present.add(variant.productId);
    picks.push({ variantId: variant.id, quantity, times: lists.size });
    if (picks.length === 5) break;
  }
  return picks;
}

/** Una sola entrada del catálogo (para refrescar solo la fila afectada). null si no aplica. */
export function catalogEntry(variantId, listId) {
  const variant = ProductVariantRepository.getById(variantId);
  const product = variant ? ProductRepository.getById(variant.productId) : null;
  if (!variant || !product) return null;
  return buildEntry(product, variant, itemsByVariant(listId), frequentProductIds());
}

/** true si hay al menos una variante activa de un producto activo (catálogo usable). */
export function hasCatalog() {
  const active = new Set(ProductRepository.list({ includeInactive: false }).map((p) => p.id));
  return ProductVariantRepository.list({ includeInactive: false }).some((v) => active.has(v.productId));
}

const MONTHS_SHORT = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];

function sortByRecent(a, b) {
  return (b.startDate || '').localeCompare(a.startDate || '') || (b.createdAt || '').localeCompare(a.createdAt || '');
}

/**
 * Lista abierta donde se arma el mandado: `preferId` si existe y está abierta; si no, la abierta
 * más reciente; si no hay ninguna, crea "Mandado <d MMM>" con fecha de hoy (con `create: false`
 * devuelve null en vez de crear — para no generar listas vacías solo por abrir la pantalla).
 */
export function ensureOpenList({ preferId = null, today = new Date(), create = true } = {}) {
  const preferred = preferId ? GroceryListRepository.getById(preferId) : null;
  if (preferred && preferred.status === 'open') return preferred;
  const open = GroceryListRepository.list().filter((l) => l.status === 'open').sort(sortByRecent);
  if (open.length) return open[0];
  if (!create) return null;
  return GroceryListRepository.create({
    name: `Mandado ${today.getDate()} ${MONTHS_SHORT[today.getMonth()]}`,
    startDate: toISODate(today),
  });
}

/**
 * Fija la cantidad de una variante en una lista (auto-save). qty<=0 quita el item; si no existe
 * lo crea con la unidad de compra, precio sugerido y categoría del producto; si existe, actualiza
 * la cantidad. Nunca deja la misma variante dos veces en una lista. Devuelve el item o null.
 */
export function setListItemQuantity(listId, variantId, qty) {
  const list = GroceryListRepository.getById(listId);
  const variant = ProductVariantRepository.getById(variantId);
  if (!list || !variant) return null;
  const existing = GroceryListItemRepository.forList(listId).filter((i) => i.productVariantId === variantId);
  const quantity = Number(qty);

  if (!(quantity > 0)) {
    existing.forEach((item) => GroceryListItemRepository.remove(item.id));
    return null;
  }
  if (existing.length) {
    const [keep, ...dups] = existing;
    dups.forEach((item) => GroceryListItemRepository.remove(item.id));
    if (Number(keep.quantity) === quantity) return keep;
    const updated = GroceryListItemRepository.update(keep.id, { quantity });
    syncPurchaseObservation(updated, list);
    return updated;
  }
  const product = ProductRepository.getById(variant.productId);
  if (!product) return null;
  return GroceryListItemRepository.create({
    groceryListId: listId,
    productId: product.id,
    productVariantId: variant.id,
    categoryId: product.categoryId,
    quantity,
    unit: variant.purchaseUnit || 'pza',
    estimatedPrice: suggestedPrice(variant.id) ?? '',
  });
}

/**
 * "Repetir último mandado": copia a `listId` los items de la última lista CERRADA (cantidades,
 * precio estimado, notas; sin comprado ni precio real) con UN solo createMany. Omite variantes
 * (o productos legacy sin variante) que ya estén en la lista destino.
 */
export function repeatLastList(listId) {
  const source = GroceryListRepository.list()
    .filter((l) => l.status === 'closed' && l.id !== listId)
    .sort(sortByRecent)[0];
  if (!source) return { source: null, added: 0, skipped: 0 };
  const target = GroceryListItemRepository.forList(listId);
  const keyOf = (i) => (i.productVariantId ? `v:${i.productVariantId}` : `p:${i.productId}`);
  const seen = new Set(target.map(keyOf));
  const toCreate = [];
  let skipped = 0;
  GroceryListItemRepository.forList(source.id).forEach((item) => {
    const key = keyOf(item);
    if (seen.has(key)) { skipped += 1; return; }
    seen.add(key);
    toCreate.push({
      groceryListId: listId,
      productId: item.productId,
      productVariantId: item.productVariantId,
      categoryId: item.categoryId,
      quantity: item.quantity,
      unit: item.unit,
      estimatedPrice: item.estimatedPrice ?? (item.productVariantId ? suggestedPrice(item.productVariantId) : null),
      notes: item.notes,
    });
  });
  GroceryListItemRepository.createMany(toCreate);
  return { source, added: toCreate.length, skipped };
}

/** Actualiza un item y sincroniza su PriceObservation automática (comprado/precio/cantidad/
 * sucursal). Único punto para mutar items desde "En la tienda". */
export function updateListItem(itemId, patch) {
  const current = GroceryListItemRepository.getById(itemId);
  if (!current) return { item: null, synced: false };
  const item = GroceryListItemRepository.update(itemId, patch);
  const list = GroceryListRepository.getById(item.groceryListId);
  const synced = syncPurchaseObservation(item, list);
  return { item, synced };
}

/** Quita un item y devuelve una copia para poder deshacer con restoreListItem(). */
export function removeListItem(itemId) {
  const item = GroceryListItemRepository.getById(itemId);
  if (!item) return null;
  GroceryListItemRepository.remove(itemId);
  return { ...item };
}

export function restoreListItem(snapshot) {
  return GroceryListItemRepository.restore(snapshot);
}

// Regla: crear, importar o editar un producto NUNCA toca las listas; agregar a la lista es siempre
// una acción explícita (setListItemQuantity / repeatLastList). Al desactivar un producto o una
// presentación solo se limpian sus items de listas ABIERTAS (las cerradas conservan su historial).
function removeFromOpenLists(match) {
  const openIds = new Set(GroceryListRepository.list().filter((l) => l.status === 'open').map((l) => l.id));
  return GroceryListItemRepository.removeMany(
    State.getCollection('groceryListItems').filter((item) => openIds.has(item.groceryListId) && match(item)).map((item) => item.id),
  );
}

/** Activa/desactiva un producto. Al desactivarlo se quitan sus items de las listas abiertas;
 * devuelve cuántos se quitaron. */
export function setProductStatus(productId, status) {
  ProductRepository.setStatus(productId, status);
  if (status === 'active') return 0;
  const variantIds = new Set(ProductVariantRepository.forProduct(productId).map((v) => v.id));
  return removeFromOpenLists((item) => item.productId === productId || variantIds.has(item.productVariantId));
}

/** Activa/desactiva una presentación; al desactivarla se quitan sus items de las listas abiertas. */
export function setVariantStatus(variantId, status) {
  ProductVariantRepository.setStatus(variantId, status);
  if (status === 'active') return 0;
  return removeFromOpenLists((item) => item.productVariantId === variantId);
}

/** "Vaciar lista": quita todos los items de una lista (acción explícita con confirmación en la UI). */
export function clearListItems(listId) {
  return GroceryListItemRepository.removeMany(itemsForList(listId).map((item) => item.id));
}

/** Items sin lista o sin producto (datos viejos): los quita. Devuelve cuántos. */
export function pruneOrphanListItems() {
  const listIds = new Set(GroceryListRepository.list().map((l) => l.id));
  const productIds = new Set(ProductRepository.list().map((p) => p.id));
  return GroceryListItemRepository.removeMany(State.getCollection('groceryListItems')
    .filter((item) => !listIds.has(item.groceryListId) || !productIds.has(item.productId)).map((item) => item.id));
}

export function shoppingEstimate(items) {
  let total = 0;
  let missing = 0;
  for (const item of items) {
    if (!positive(item.actualPrice) && !positive(item.estimatedPrice)) {
      missing += 1;
      continue;
    }
    total += itemEffectiveSubtotal(positive(item.actualPrice) ? item : { ...item, actualPrice: null });
  }
  return { total: roundMoney(total), missing };
}

/** Progreso de compra de una lista (reutiliza listTotals/itemEffectiveSubtotal). `estimatedTotal`
 * es el total proyectado: precio real donde ya se capturó, si no el estimado. */
export function shoppingProgress(list) {
  if (!list) return { pending: 0, purchased: 0, total: 0, estimatedTotal: 0, unpriced: 0, realTotal: 0, cartTotal: 0, cartUnpriced: 0, cartMissingPrices: 0, budget: null };
  const totals = listTotals(list);
  const items = itemsForList(list.id);
  const cart = items.filter(item => item.purchased);
  const estimate = shoppingEstimate(items);
  const basket = shoppingEstimate(cart);
  return {
    pending: totals.itemCount - totals.purchasedCount,
    purchased: totals.purchasedCount,
    total: totals.itemCount,
    estimatedTotal: estimate.total,
    unpriced: estimate.missing,
    realTotal: totals.real,
    cartTotal: basket.total,
    cartUnpriced: basket.missing,
    cartMissingPrices: cart.filter(item => !positive(item.actualPrice)).length,
    budget: totals.budget,
  };
}

/**
 * Termina el mandado: cierra la lista y registra UN gasto (categoría `settings.mandadoCategoryId`)
 * por el total real. Sin categoría configurada → { needsCategory: true } sin cerrar. Si la lista
 * ya tiene gasto vinculado existente, no crea otro. Sin `amount` explícito y sin total real (> 0),
 * o con algún producto comprado sin precio real (total parcial) → { needsAmount: true,
 * suggestedAmount, partial, missingPrices } sin cerrar, para que la UI pida el total pagado.
 */
export function finishShopping(listId, { amount = null } = {}) {
  const list = GroceryListRepository.getById(listId);
  if (!list) return { ok: false, notFound: true };
  const linked = list.linkedExpenseId ? ExpenseRepository.getById(list.linkedExpenseId) : null;
  if (linked) {
    if (list.status !== 'closed') GroceryListRepository.update(listId, { status: 'closed' });
    return { ok: true, closed: true, expense: linked, created: false };
  }
  const categoryId = getMandadoCategoryId();
  if (!categoryId) return { ok: false, needsCategory: true };

  const explicit = Number(amount);
  const hasExplicit = amount !== null && amount !== '' && Number.isFinite(explicit) && explicit > 0;
  // Un precio anotado antes de marcar el producto no forma parte del ticket.
  const cart = shoppingProgress(list);
  const missingPrices = cart.cartMissingPrices;
  const total = hasExplicit ? roundMoney(explicit) : cart.cartTotal;
  if (!hasExplicit && (!(total > 0) || missingPrices > 0)) {
    return {
      ok: false,
      needsAmount: true,
      suggestedAmount: cart.cartUnpriced ? 0 : cart.cartTotal,
      partial: cart.purchased > missingPrices && missingPrices > 0,
      missingPrices,
    };
  }

  const expense = ExpenseRepository.create({
    description: list.name,
    categoryId,
    amount: total,
    date: list.startDate || toISODate(new Date()),
    frequency: 'once',
    notes: `Generado desde la lista de mandado "${list.name}".`,
  });
  GroceryListRepository.update(listId, { status: 'closed', linkedExpenseId: expense.id });
  return { ok: true, closed: true, expense, created: true };
}
