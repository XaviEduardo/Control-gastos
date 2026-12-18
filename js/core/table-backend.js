// Backend de TABLAS relacionales de Supabase (ver supabase/schema-tables.sql y table-mapping.js).
// Sin estado propio: StorageService decide cuándo llamar (outbox, reintentos, caché local).
// Todo corre con la sesión del propio usuario bajo RLS; nunca se usa service_role.
//
// Concurrencia: por fila "la última escritura gana" con el `updated_at` del SERVIDOR (trigger
// set_updated_at). El borrado es suave (`deleted_at`) para que otros dispositivos lo sincronicen.
// Subidas: `upsert` idempotente en lotes de hasta 500 filas respetando el orden de dependencias
// (padres primero); los borrados van en orden inverso. Un reintento nunca duplica filas.

import { supabase } from './supabaseClient.js';
import {
  COLLECTIONS, SETTINGS, toRow, fromRow, buildContext, canonicalJson, rowCents, dbId, derivedUuid,
} from './table-mapping.js';

export const PAGE_SIZE = 1000;
export const UPSERT_BATCH = 500;
const DELETE_BATCH = 100;
const EXTRA_TABLES = ['storage_meta', 'units', 'payment_methods'];

// ---------- Errores ----------

export function isMissingRelation(error) {
  if (!error) return false;
  if (['42P01', 'PGRST205', 'PGRST204'].includes(error.code)) return true;
  if (Number(error.status) === 404) return true;
  return /does not exist|could not find the table|relation .* not found/i.test(error.message || '');
}

function remoteError(error, status) {
  const wrapped = Object.assign(new Error(error?.message || 'Error de Supabase'), error);
  if (status !== undefined && wrapped.status === undefined) wrapped.status = status;
  if (isMissingRelation(wrapped)) wrapped.isMissingRelation = true;
  return wrapped;
}

async function run(query) {
  const { data, error, status } = await query;
  if (error) throw remoteError(error, status);
  return data;
}

// Sin sesión válida supabase-js mandaría la petición como `anon` (RLS devolvería 0 filas y se
// confundiría con "no hay datos"). Se verifica antes de cada operación.
export async function ensureSession(userId) {
  const { data, error } = await supabase.auth.getSession();
  if (error) throw error;
  const session = data?.session;
  if (!session || session.user?.id !== userId) {
    throw Object.assign(new Error('La sesión terminó o pertenece a otro usuario.'), { isAuthError: true });
  }
}

function chunk(list, size) {
  const out = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

// ---------- storage_meta ----------

/** Fila de storage_meta del usuario, o null si no existe. Lanza (isMissingRelation) si no hay tabla. */
export async function readMeta(userId) {
  await ensureSession(userId);
  const data = await run(supabase.from('storage_meta').select('*').eq('user_id', userId).maybeSingle());
  return data || null;
}

export async function writeMeta(userId, partial) {
  await ensureSession(userId);
  await run(supabase.from('storage_meta').upsert({ user_id: userId, ...partial }, { onConflict: 'user_id' }));
}

/** Verifica que todas las tablas existan. { ok, missing: [nombres] }. */
export async function checkTables(userId) {
  await ensureSession(userId);
  const names = [...COLLECTIONS.map((d) => d.table), SETTINGS.table, ...EXTRA_TABLES];
  const missing = [];
  for (const table of names) {
    const { error, status } = await supabase.from(table).select('user_id').eq('user_id', userId).limit(1);
    if (error) {
      const wrapped = remoteError(error, status);
      if (!wrapped.isMissingRelation) throw wrapped;
      missing.push(table);
    }
  }
  return { ok: missing.length === 0, missing };
}

// ---------- Lectura ----------

async function fetchAllRows(table, userId) {
  const rows = [];
  for (let from = 0; ; from += PAGE_SIZE) {
    const data = await run(supabase.from(table).select('*').eq('user_id', userId)
      .is('deleted_at', null).order('id').range(from, from + PAGE_SIZE - 1));
    const page = Array.isArray(data) ? data : [];
    rows.push(...page);
    if (page.length < PAGE_SIZE) break;
  }
  return rows;
}

function toIso(value) {
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

/** Ensambla el documento {version, lastUpdated, settings, ...colecciones} a partir de las filas. */
export function assembleDocument(rowsByKey, settingsRow, metaRow) {
  const doc = { version: metaRow?.doc_version ?? null, lastUpdated: null };
  let latest = null;
  const note = (row) => { const iso = toIso(row?.updated_at); if (iso && (!latest || iso > latest)) latest = iso; };
  COLLECTIONS.forEach((d) => {
    const rows = [...(rowsByKey[d.key] || [])].sort((a, b) => (Number(a.position) || 0) - (Number(b.position) || 0)
      || String(a.created_at || '').localeCompare(String(b.created_at || '')) || String(a.id).localeCompare(String(b.id)));
    rows.forEach(note);
    doc[d.key] = rows.map((row) => fromRow(d.key, row));
  });
  if (settingsRow) { note(settingsRow); doc.settings = fromRow('settings', settingsRow); }
  doc.lastUpdated = latest;
  return doc;
}

/** Lee todas las tablas del usuario (paginando de 1000 en 1000, sin filas borradas). */
export async function loadAll(userId) {
  await ensureSession(userId);
  const [lists, settingsRows, metaRow] = await Promise.all([
    Promise.all(COLLECTIONS.map((d) => fetchAllRows(d.table, userId))),
    fetchAllRows(SETTINGS.table, userId),
    supabase.from('storage_meta').select('*').eq('user_id', userId).maybeSingle()
      .then(({ data, error }) => (error ? null : data)),
  ]);
  const rows = {};
  COLLECTIONS.forEach((d, i) => { rows[d.key] = lists[i]; });
  const settingsRow = settingsRows[0] || null;
  const empty = !settingsRow && lists.every((list) => list.length === 0);
  return { doc: assembleDocument(rows, settingsRow, metaRow), empty, rows, settingsRow };
}

// ---------- Diferencias ----------

/** Foto compacta del documento: por colección id → texto canónico (comparación estable). */
export function makeSnapshot(doc) {
  const snap = { __snapshot: true, items: {}, settings: canonicalJson(doc?.settings || {}) };
  COLLECTIONS.forEach((d) => { snap.items[d.key] = new Map(); });
  advanceSnapshot(snap, doc || {});
  return snap;
}

/** Calcula los cambios de `doc` respecto a `snap` y deja `snap` al día. `only` limita las claves.
 * Devuelve { items: { colección: { id: 'u'|'d' } }, settings: boolean } (solo lo que cambió). */
export function advanceSnapshot(snap, doc, only = null) {
  const changes = { items: {}, settings: false };
  const wanted = (key) => !only || only.includes(key);
  COLLECTIONS.forEach((d) => {
    if (!wanted(d.key)) return;
    const previous = snap.items[d.key] || new Map();
    const next = new Map();
    const ops = {};
    (Array.isArray(doc[d.key]) ? doc[d.key] : []).forEach((item) => {
      if (!item || typeof item !== 'object' || item.id === undefined || item.id === null || item.id === '') return;
      const canon = canonicalJson(item);
      const id = String(item.id);
      next.set(id, canon);
      if (previous.get(id) !== canon) ops[id] = 'u';
    });
    previous.forEach((_, id) => { if (!next.has(id)) ops[id] = 'd'; });
    snap.items[d.key] = next;
    if (Object.keys(ops).length) changes.items[d.key] = ops;
  });
  if (wanted('settings')) {
    const canon = canonicalJson(doc.settings || {});
    if (canon !== snap.settings) changes.settings = true;
    snap.settings = canon;
  }
  return changes;
}

export function diffDocs(prevDoc, nextDoc) {
  return advanceSnapshot(makeSnapshot(prevDoc), nextDoc);
}

export function emptyChanges() {
  return { items: {}, settings: false };
}

export function countChanges(changes) {
  let total = changes?.settings ? 1 : 0;
  Object.values(changes?.items || {}).forEach((ops) => { total += Object.keys(ops).length; });
  return total;
}

/** Suma `from` dentro de `into` (la última operación por id gana). */
export function mergeChanges(into, from) {
  Object.entries(from?.items || {}).forEach(([key, ops]) => {
    into.items[key] = { ...(into.items[key] || {}), ...ops };
  });
  if (from?.settings) into.settings = true;
  return into;
}

// ---------- Escritura ----------

async function upsertRows(table, rows, onConflict) {
  for (const batch of chunk(rows, UPSERT_BATCH)) {
    await run(supabase.from(table).upsert(batch, { onConflict }));
  }
}

/** Sube los cambios indicados leyendo los valores vigentes de `doc`. Lanza ante cualquier error
 * (quien llama conserva el outbox y reintenta). */
export async function pushChanges(userId, changes, doc) {
  await ensureSession(userId);
  const ctx = buildContext(doc);
  const present = {};
  let upserted = 0;
  let deleted = 0;
  for (const d of COLLECTIONS) {
    const ops = changes?.items?.[d.key];
    if (!ops) continue;
    const byId = new Map();
    (Array.isArray(doc[d.key]) ? doc[d.key] : []).forEach((item, index) => {
      if (item && item.id !== undefined && item.id !== null) byId.set(String(item.id), { item, index });
    });
    present[d.key] = byId;
    const rows = Object.keys(ops).map((id) => {
      const hit = byId.get(id);
      return hit ? toRow(d.key, hit.item, userId, { ctx, index: hit.index }) : null;
    }).filter(Boolean);
    await upsertRows(d.table, rows, 'id');
    upserted += rows.length;
  }
  if (changes?.settings) {
    await upsertRows(SETTINGS.table, [toRow('settings', doc.settings || {}, userId, { ctx })], 'user_id');
    upserted += 1;
  }
  const stamp = new Date().toISOString();
  for (const d of [...COLLECTIONS].reverse()) {
    const ops = changes?.items?.[d.key];
    if (!ops) continue;
    const byId = present[d.key];
    const gone = Object.keys(ops).filter((id) => !byId.has(id));
    for (const batch of chunk(gone.map((id) => dbId(id, userId)), DELETE_BATCH)) {
      await run(supabase.from(d.table).update({ deleted_at: stamp }).eq('user_id', userId).in('id', batch));
    }
    deleted += gone.length;
  }
  return { upserted, deleted };
}

/** pushDiff(prevSnapshot, nextDoc): calcula lo nuevo/modificado/eliminado por id y lo sube.
 * `prevSnapshot` puede ser una foto (makeSnapshot) o un documento. Devuelve { changes, snapshot, ... }. */
export async function pushDiff(userId, prevSnapshot, nextDoc) {
  const snapshot = prevSnapshot && prevSnapshot.__snapshot ? prevSnapshot : makeSnapshot(prevSnapshot);
  const changes = advanceSnapshot(snapshot, nextDoc);
  const result = await pushChanges(userId, changes, nextDoc);
  return { changes, snapshot, ...result };
}

/** Borra DEFINITIVAMENTE todas las filas del documento del usuario (hijos primero). Conserva
 * storage_meta, units y payment_methods. */
export async function deleteAllRows(userId) {
  await ensureSession(userId);
  await run(supabase.from(SETTINGS.table).delete().eq('user_id', userId));
  for (const d of [...COLLECTIONS].reverse()) {
    await run(supabase.from(d.table).delete().eq('user_id', userId));
  }
}

// ---------- Catálogos (units / payment_methods): se siembran en la migración ----------
// Fuente actual: js/modules/grocery/units.js y UNIT_INFO de priceService.js (su edición en la
// UI llega en la Fase 2; hoy solo se copian los valores vigentes).
const UNIT_SEED = [
  { code: 'kg', label: 'kg', dimension: 'mass', to_base_factor: 1, base_label: 'kg' },
  { code: 'g', label: 'g', dimension: 'mass', to_base_factor: 0.001, base_label: 'kg' },
  { code: 'l', label: 'L', dimension: 'volume', to_base_factor: 1, base_label: 'L' },
  { code: 'ml', label: 'ml', dimension: 'volume', to_base_factor: 0.001, base_label: 'L' },
  { code: 'pza', label: 'pza', dimension: 'piece', to_base_factor: 1, base_label: 'pza' },
  { code: 'paquete', label: 'paquete', dimension: 'pack', to_base_factor: 1, base_label: 'paquete' },
];

/** Métodos de pago distintos (sin distinguir mayúsculas) usados en gastos y plantillas. */
export function distinctPaymentMethods(doc) {
  const seen = new Map();
  [...(doc?.expenses || []), ...(doc?.movementTemplates || [])].forEach((item) => {
    const value = typeof item?.paymentMethod === 'string' ? item.paymentMethod.trim() : '';
    if (value && !seen.has(value.toLowerCase())) seen.set(value.toLowerCase(), value);
  });
  return [...seen.values()];
}

/** Siembra idempotente (ids deterministas): reintentar no duplica. */
export async function seedCatalogs(userId, doc) {
  await ensureSession(userId);
  const units = UNIT_SEED.map((u) => ({
    id: derivedUuid(`${userId}|unit|${u.code}`), user_id: userId, ...u, status: 'active', extra: {}, deleted_at: null,
  }));
  const methods = distinctPaymentMethods(doc).map((nameValue) => ({
    id: derivedUuid(`${userId}|pm|${nameValue.toLowerCase()}`), user_id: userId, name: nameValue, status: 'active', extra: {}, deleted_at: null,
  }));
  await upsertRows('units', units, 'id');
  await upsertRows('payment_methods', methods, 'id');
  return { units: units.length, paymentMethods: methods.length };
}

// ---------- Resúmenes y verificación ----------

/** Conteo por colección y suma de montos (en centavos) esperados para un documento. */
export function summarizeDocument(doc, userId) {
  const ctx = buildContext(doc);
  const counts = {};
  const cents = {};
  COLLECTIONS.forEach((d) => {
    const rows = (Array.isArray(doc[d.key]) ? doc[d.key] : [])
      .map((item, index) => toRow(d.key, item, userId, { ctx, index })).filter(Boolean);
    counts[d.key] = rows.length;
    if (d.sums.length) cents[d.key] = rows.reduce((total, row) => total + rowCents(d.key, row), 0);
  });
  return { counts, cents };
}

/** Lo mismo, calculado sobre las filas leídas del servidor (loadAll().rows). */
export function summarizeRows(rowsByKey) {
  const counts = {};
  const cents = {};
  COLLECTIONS.forEach((d) => {
    const rows = rowsByKey[d.key] || [];
    counts[d.key] = rows.length;
    if (d.sums.length) cents[d.key] = rows.reduce((total, row) => total + rowCents(d.key, row), 0);
  });
  return { counts, cents };
}

/** Compara dos documentos por colección y por id (el orden del arreglo no cuenta, ni
 * `version`/`lastUpdated`). Devuelve una lista de diferencias legibles (vacía = iguales). */
export function compareDocuments(expected, actual) {
  const problems = [];
  if (canonicalJson(expected?.settings || {}) !== canonicalJson(actual?.settings || {})) {
    problems.push('Los ajustes (settings) no coinciden.');
  }
  COLLECTIONS.forEach((d) => {
    const a = new Map((expected?.[d.key] || []).map((item) => [item?.id, canonicalJson(item)]));
    const b = new Map((actual?.[d.key] || []).map((item) => [item?.id, canonicalJson(item)]));
    const missing = [...a.keys()].filter((id) => !b.has(id)).length;
    const extra = [...b.keys()].filter((id) => !a.has(id)).length;
    const changed = [...a.keys()].filter((id) => b.has(id) && b.get(id) !== a.get(id)).length;
    if (missing || extra || changed) {
      problems.push(`${d.key}: faltan ${missing}, sobran ${extra}, distintos ${changed}.`);
    }
  });
  return problems;
}
