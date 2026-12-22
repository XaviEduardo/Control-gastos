// Única fuente de verdad para el comparador de precios (Nivel 1: producto individual;
// Nivel 2: mandado completo). Nunca inventa precios: si una tienda no tiene un precio
// registrado y compatible para un producto, ese producto se excluye explícitamente para
// esa tienda (ver docs/decisions.md).

import State from '../core/state.js';
import { itemsForList } from './groceryService.js';
import { matchesPresentation, comparablePrice, newestPrices, getUnitDimension, getBaseQuantity } from './priceService.js';
import StoreChainRepository from '../modules/stores/store-chain.repository.js';
import { roundMoney } from '../core/currency.js';

// V2-2: "tienda" pasa a ser StoreBranch (`storeBranches`, no la `stores` congelada desde la
// migración — ver docs/v2-migration-plan.md). El id de una branch migrada es el MISMO id que
// tenía su Store original, así que esto no cambia ningún resultado existente; además hace que
// una sucursal nueva (creada después de esta fase, sin Store legacy) sí sea comparable, que es
// justo lo que pide "asegurar que el comparador actual sigue resolviendo correctamente".
function activeStores() {
  return State.getCollection('storeBranches').filter((s) => s.status === 'active');
}

// Una captura en piezas no debe desplazar el último precio por kilogramo.
function priceIndex(productId) {
  const byProduct = new Map();
  const prices = State.getCollection('prices');
  for (const row of newestPrices(productId ? prices.filter(p => p.productId === productId) : prices)) {
    const normalized = comparablePrice(row);
    if (!normalized) continue;
    if (!byProduct.has(row.productId)) byProduct.set(row.productId, new Map());
    const branches = byProduct.get(row.productId);
    const id = row.branchId || row.storeId;
    if (!branches.has(id)) branches.set(id, []);
    branches.get(id).push({ priceEntry: row, normalized });
  }
  return byProduct;
}

// V2-7 (Comparador V2, ver docs/v2-roadmap.md): agregación por StoreChain a partir de los
// MISMOS `entries` ya calculados/ordenados por compareProductAcrossStores — no recalcula
// nada, solo agrupa. "Mejor cadena" ≠ "mejor sucursal": una cadena puede tener varias
// sucursales con precio; se representa por su sucursal más barata (branchCount indica cuántas
// aportaron precio), que es información distinta de "la sucursal más barata en general" salvo
// que ambas coincidan.
function aggregateByChain(sortedEntries) {
  const byChain = new Map();
  sortedEntries.forEach((entry) => {
    const chainId = entry.store.chainId;
    if (!byChain.has(chainId)) byChain.set(chainId, []);
    byChain.get(chainId).push(entry);
  });

  const chains = [...byChain.entries()].map(([chainId, chainEntries]) => {
    // sortedEntries ya viene ordenado asc por pricePerBaseUnit, así que el primero de cada
    // grupo ya es su mejor entrada — no se re-ordena.
    const bestEntry = chainEntries[0];
    return {
      chainId,
      chainName: StoreChainRepository.getById(chainId)?.name || 'Cadena eliminada',
      branchCount: chainEntries.length,
      bestEntry,
    };
  }).sort((a, b) => a.bestEntry.normalized.pricePerBaseUnit - b.bestEntry.normalized.pricePerBaseUnit);

  return chains.map((c, i) => ({ ...c, isBestChain: i === 0 }));
}

/** NIVEL 1 — Compara el precio más reciente de un producto entre todas las tiendas activas
 * que tengan un precio registrado. Agrupa por dimensión de unidad: nunca mezcla, por
 * ejemplo, un precio por litro con uno por pieza. */
export function compareProductAcrossStores(productId, variantId = null) {
  const branches = priceIndex(productId).get(productId);
  const entries = [];
  for (const store of activeStores()) {
    const seen = new Set();
    for (const entry of branches?.get(store.id) || []) {
      if (seen.has(entry.normalized.dimension) || !matchesPresentation(entry.priceEntry, variantId)) continue;
      entries.push({ store, ...entry });
      seen.add(entry.normalized.dimension);
    }
  }

  const groups = new Map();
  entries.forEach((entry) => {
    const dim = entry.normalized.dimension;
    if (!groups.has(dim)) groups.set(dim, []);
    groups.get(dim).push(entry);
  });

  return [...groups.entries()].map(([dimension, group]) => {
    const sorted = [...group].sort((a, b) => a.normalized.pricePerBaseUnit - b.normalized.pricePerBaseUnit);
    const best = sorted[0];
    const resolvedEntries = sorted.map((entry) => ({
      store: entry.store,
      priceEntry: entry.priceEntry,
      normalized: entry.normalized,
      isBest: entry === best,
      differenceVsBest: entry.normalized.pricePerBaseUnit - best.normalized.pricePerBaseUnit,
    }));
    return {
      dimension,
      baseUnit: best.normalized.baseUnit,
      entries: resolvedEntries,
      // V2-7: aditivo — comparison.module.js (u otro consumidor) puede seguir leyendo
      // `entries` exactamente igual que antes; `chains` es información nueva, no un
      // reemplazo.
      chains: aggregateByChain(resolvedEntries),
    };
  });
}

/** Costo de UN item de una lista si se comprara en la sucursal `storeId` (StoreBranch, ver
 * V2-2), usando el precio más reciente registrado ahí. null si no hay precio, o si la
 * presentación registrada no es de la misma dimensión que la unidad que necesita el item (no
 * se puede inferir). */
function costForItemAtStore(item, storeId, index) {
  const dimension = getUnitDimension(item.unit);
  const match = index.get(item.productId)?.get(storeId)?.find(entry =>
    entry.normalized.dimension === dimension && matchesPresentation(entry.priceEntry, item.productVariantId));
  if (!match) return null;
  const { priceEntry, normalized } = match;
  // La lista también multiplica el precio unitario por la cantidad antes de redondear.
  // Redondear el precio por gramo o mililitro cambiaría el subtotal al aplicar la sugerencia.
  const pricePerItemUnit = normalized.pricePerBaseUnit * getBaseQuantity(1, item.unit);
  const subtotal = pricePerItemUnit * Number(item.quantity);
  if (!Number.isFinite(subtotal) || subtotal <= 0) return null;
  return { cost: roundMoney(subtotal), pricePerItemUnit, priceEntry, normalized };
}

/** NIVEL 2 — La lista completa sigue siendo el valor predeterminado para reportes.
 * Filtrar antes de cotizar mantiene cobertura, faltantes y ahorro sobre la misma selección. */
export function compareListAcrossStores(listId, { scope = 'all' } = {}) {
  const listItems = itemsForList(listId);
  const pending = listItems.filter(item => !item.purchased);
  const items = scope === 'pending' ? pending : listItems;
  const stores = activeStores();
  const index = priceIndex();

  const perItem = items.map((item) => ({
    item,
    options: stores
      .map((store) => {
        const result = costForItemAtStore(item, store.id, index);
        return result ? { store, ...result } : null;
      })
      .filter(Boolean),
  }));

  const comparableItems = perItem.filter((entry) => entry.options.length > 0);
  const unavailableItems = perItem.filter((entry) => entry.options.length === 0).map((entry) => entry.item);

  const storeTotals = stores
    .map((store) => {
      let total = 0;
      let covered = 0;
      comparableItems.forEach(({ options }) => {
        const match = options.find((o) => o.store.id === store.id);
        if (match) { total = roundMoney(total + match.cost); covered += 1; }
      });
      return { store, total, covered, missing: comparableItems.length - covered };
    })
    .filter((entry) => entry.covered > 0)
    .sort((a, b) => (b.covered - a.covered) || (a.total - b.total));

  const bestSingleStore = storeTotals[0] || null;
  const bestSingleStoreFullCoverage = (bestSingleStore && bestSingleStore.covered === comparableItems.length)
    ? bestSingleStore
    : null;

  // En empate, preferir la sucursal que ya ofrece más mínimos. Si una sola tiene
  // todos los mejores precios, el plan nunca sugiere una segunda parada innecesaria.
  const wins = new Map();
  const candidates = comparableItems.map(({ item, options }) => {
    const minimum = Math.min(...options.map(o => o.cost));
    const tied = options.filter(o => o.cost === minimum);
    tied.forEach(({ store }) => wins.set(store.id, (wins.get(store.id) || 0) + 1));
    return { item, tied };
  });
  const optimized = candidates.map(({ item, tied }) => {
    const best = tied.sort((a, b) => wins.get(b.store.id) - wins.get(a.store.id))[0];
    return { item, ...best };
  });
  const optimizedTotal = roundMoney(optimized.reduce((sum, entry) => sum + entry.cost, 0));

  const basket = new Map();
  for (const entry of optimized) {
    const { store, cost } = entry;
    if (!basket.has(store.id)) basket.set(store.id, { store, count: 0, total: 0, entries: [] });
    const subtotal = basket.get(store.id);
    subtotal.entries.push(entry);
    subtotal.count += 1;
    subtotal.total = roundMoney(subtotal.total + cost);
  }

  const potentialSavings = bestSingleStoreFullCoverage
    ? roundMoney(bestSingleStoreFullCoverage.total - optimizedTotal)
    : null;

  return {
    listItemCount: listItems.length,
    pendingCount: pending.length,
    comparableCount: comparableItems.length,
    totalItemCount: items.length,
    unavailableItems,
    storeTotals,
    bestSingleStore,
    bestSingleStoreFullCoverage,
    optimized,
    optimizedTotal,
    optimizedByStore: [...basket.values()],
    potentialSavings,
  };
}
