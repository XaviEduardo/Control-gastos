// Única abstracción de persistencia. Ningún otro módulo debe llamar a localStorage directamente
// (ver docs/decisions.md). Sustituir esta implementación permite migrar a IndexedDB/API sin
// tocar el resto de la aplicación.
//
// Fase 1 Supabase (ver docs/decisions.md): la nube guarda el documento compartido entre
// dispositivos y localStorage es la caché local que permite seguir trabajando sin conexión
// (ej. dentro del súper). Las escrituras actualizan la caché local de forma síncrona y programan
// una sincronización a Supabase en segundo plano; la UI nunca espera a la red.
//
// Tanda 3 — sincronización segura (sin cambios de esquema SQL):
// - Versión optimista: por usuario se guarda `baseUpdatedAt` (el `updated_at` EXACTO que devolvió
//   el servidor en la última lectura/escritura exitosa) y `dirty` (hay cambios locales sin subir)
//   en `control-gastos:meta:<userId>`. Ambos sobreviven a recargas.
// - Escritura condicional: `update ... where updated_at = baseUpdatedAt`. Si no actualiza ninguna
//   fila, otro dispositivo/pestaña escribió después: es un CONFLICTO, nunca se sobrescribe a
//   ciegas. La copia local se conserva en `control-gastos:conflict:<userId>:<timestamp>` y el
//   usuario decide (js/components/sync-conflict-dialog.js).
// - load() ya no pisa cambios offline (dirty) con la nube ni sube la caché cuando la lectura
//   remota falla.
// - Subidas con debounce (coalesce): N cambios rápidos = 1 subida del documento más reciente.
//
// Modo TABLAS (Fase 1 "de documento JSON a tablas", ver supabase/schema-tables.sql): si
// `storage_meta.storage_mode = 'tables'`, la nube son tablas relacionales por usuario (RLS) y no
// la fila JSON de `app_data`. Todo lo demás se conserva: el documento en memoria, State, la caché
// local, las migraciones v1→v8, los eventos de sync. Diferencias solo en el transporte:
// - Cada escritura calcula (por id, contra una foto del último estado) qué filas cambiaron y las
//   anota en un OUTBOX persistido por usuario (`control-gastos:outbox:<userId>`); se suben con
//   upsert idempotente por lotes y sobreviven a recargas/falta de red. No hay conflictos de
//   documento: por fila gana la última escritura (updated_at del servidor).
// - load() empuja el outbox ANTES de leer las tablas. Sin tablas o sin fila en storage_meta el
//   modo es JSON y todo el código de arriba se comporta exactamente como antes.

import { generateId } from './id.js';
import { emit } from './events.js';
import { supabase } from './supabaseClient.js';
import * as TableBackend from './table-backend.js';
import { defaultUnits } from './default-units.js';

const STORAGE_KEY = 'control-gastos:data';
const LEGACY_STORAGE_KEY = STORAGE_KEY;
const META_KEY_PREFIX = 'control-gastos:meta';
const MODE_KEY_PREFIX = 'control-gastos:mode';
const OUTBOX_KEY_PREFIX = 'control-gastos:outbox';
const CONFLICT_KEY_PREFIX = 'control-gastos:conflict';
const CURRENT_VERSION = 9;
const UPLOAD_DEBOUNCE_MS = 1500;
let currentUserId = null;
let syncStatus = {
  state: 'idle',
  pending: 0,
  lastSyncedAt: null,
  lastError: null,
};

const COLLECTION_KEYS = [
  'incomes', 'incomeTypes',
  'expenses', 'expenseCategories', 'expensePayments',
  'movementTemplates',
  'groceryCategories', 'groceryProducts', 'productVariants',
  'stores', 'storeChains', 'storeBranches', 'prices',
  'groceryLists', 'groceryListItems',
  'budgets',
  'units',
];

function emptyDocument() {
  const doc = {
    version: CURRENT_VERSION,
    lastUpdated: null,
    settings: {
      currency: 'MXN',
      selectedWeek: null,
      selectedMonth: null,
      selectedYear: null,
      sidebarCollapsed: false,
    },
  };
  COLLECTION_KEYS.forEach((key) => { doc[key] = []; });
  return doc;
}

function scopedStorageKey(userId = currentUserId) {
  return userId ? `${STORAGE_KEY}:${userId}` : `${STORAGE_KEY}:anonymous`;
}

function metaStorageKey(userId = currentUserId) {
  return `${META_KEY_PREFIX}:${userId || 'anonymous'}`;
}

function modeStorageKey(userId = currentUserId) {
  return `${MODE_KEY_PREFIX}:${userId || 'anonymous'}`;
}

function outboxStorageKey(userId = currentUserId) {
  return `${OUTBOX_KEY_PREFIX}:${userId || 'anonymous'}`;
}

function conflictKeyPrefix(userId = currentUserId) {
  return `${CONFLICT_KEY_PREFIX}:${userId || 'anonymous'}:`;
}

// ---------- Caché local ----------

// Aviso (una vez por racha de fallos) cuando localStorage rechaza una escritura — típicamente
// porque está lleno. Nunca falla en silencio: app.js lo muestra como toast.
let localWriteFailing = false;
function reportLocalWrite(ok, error) {
  if (ok) { localWriteFailing = false; return; }
  if (localWriteFailing) return;
  localWriteFailing = true;
  emit('storage:local-error', error);
}

function readLocalCache() {
  try {
    const raw = localStorage.getItem(scopedStorageKey());
    return raw ? JSON.parse(raw) : null;
  } catch (error) {
    console.error('StorageService: no se pudo leer la caché local', error);
    return null;
  }
}

function writeLocalJson(json) {
  try {
    localStorage.setItem(scopedStorageKey(), json);
    reportLocalWrite(true);
    return true;
  } catch (error) {
    console.error('StorageService: no se pudo escribir la caché local', error);
    reportLocalWrite(false, error);
    return false;
  }
}

function writeLocalCache(document) {
  knownCacheStamp = document?.lastUpdated ?? null;
  return writeLocalJson(JSON.stringify(document));
}

// `lastUpdated` del documento que ESTA pestaña escribió/leyó por última vez en la caché
// (undefined = todavía no se conoce). Permite detectar que otra pestaña escribió después.
let knownCacheStamp;

function removeLocalCache() {
  try {
    localStorage.removeItem(scopedStorageKey());
    return true;
  } catch (error) {
    console.error('StorageService: no se pudo eliminar la caché local', error);
    return false;
  }
}

// La primera versión con Supabase usaba una clave global. Se conserva solo como migración
// puntual de instalaciones existentes; después de asignarla al primer usuario autenticado se
// elimina para que nunca vuelva a servir como fallback compartido entre cuentas.
function migrateLegacyLocalCache(userId) {
  try {
    const legacy = userId && localStorage.getItem(LEGACY_STORAGE_KEY);
    if (!legacy || localStorage.getItem(scopedStorageKey(userId))) return;
    localStorage.setItem(scopedStorageKey(userId), legacy);
    localStorage.removeItem(LEGACY_STORAGE_KEY);
  } catch (error) {
    console.error('StorageService: no se pudo migrar la caché local heredada', error);
  }
}

// ---------- Metadatos de sincronización (persistidos por usuario) ----------
// baseUpdatedAt: `updated_at` del servidor (string tal cual) de la última lectura/escritura OK.
// dirty: hay cambios locales que todavía no llegaron a la nube.
// forceNext: la próxima subida sobrescribe sin control de versión (solo tras importar respaldo,
//   que el usuario ya confirmó explícitamente).
// attempts: `updated_at` de escrituras enviadas cuya respuesta no se confirmó; si la respuesta se
//   perdió (red cortada justo después de que el servidor aplicó el cambio), permite reconocer
//   esa escritura como propia en vez de reportar un falso conflicto. Se vacía en cada éxito.
// conflictKey: clave de la copia de conflicto vigente (se reutiliza mientras el conflicto siga).
// seedOnly: el documento local es el seed creado SIN poder consultar la nube; nunca debe ganarle
//   a datos remotos reales.
function defaultMeta() {
  return {
    baseUpdatedAt: null,
    dirty: false,
    forceNext: false,
    attempts: [],
    conflictKey: null,
    seedOnly: false,
  };
}

let meta = defaultMeta();

function readMeta() {
  try {
    const raw = localStorage.getItem(metaStorageKey());
    const parsed = raw ? JSON.parse(raw) : null;
    return { ...defaultMeta(), ...(parsed && typeof parsed === 'object' ? parsed : {}) };
  } catch (error) {
    console.error('StorageService: no se pudieron leer los metadatos de sincronización', error);
    return defaultMeta();
  }
}

function persistMeta(partial) {
  meta = { ...meta, ...partial };
  // Pestaña desactualizada: los metadatos guardados son de otra pestaña; no se pisan.
  if (stale) return true;
  try {
    localStorage.setItem(metaStorageKey(), JSON.stringify(meta));
    return true;
  } catch (error) {
    console.error('StorageService: no se pudieron guardar los metadatos de sincronización', error);
    reportLocalWrite(false, error);
    return false;
  }
}

// ---------- Modo de almacenamiento y outbox (modo tablas) ----------
// Modo conocido por este dispositivo ('json' por defecto): permite arrancar sin red en el mismo
// modo que la última vez. Se actualiza solo con una lectura exitosa de storage_meta.
let storageMode = 'json';
// Foto del último estado visto (id → texto canónico por colección) para calcular filas cambiadas.
let snapshot = null;
// Cambios pendientes de subir: { items: { colección: { id: marca } }, settings: marca|false }.
let outbox = TableBackend.emptyChanges();
let outboxSeq = 0;
let tablesPending = false;
let needsVersionWrite = false;
let lastRemoteCheckAt = 0;
const REMOTE_CHECK_MIN_MS = 15000;

function readCachedMode() {
  try {
    return localStorage.getItem(modeStorageKey()) === 'tables' ? 'tables' : 'json';
  } catch {
    return 'json';
  }
}

function writeCachedMode(mode) {
  try {
    localStorage.setItem(modeStorageKey(), mode);
  } catch (error) {
    console.error('StorageService: no se pudo guardar el modo de almacenamiento', error);
  }
}

function readOutbox() {
  try {
    const parsed = JSON.parse(localStorage.getItem(outboxStorageKey()) || 'null');
    if (parsed && typeof parsed === 'object' && parsed.items && typeof parsed.items === 'object') {
      return { items: parsed.items, settings: parsed.settings || false };
    }
  } catch (error) {
    console.error('StorageService: no se pudo leer el outbox', error);
  }
  return TableBackend.emptyChanges();
}

function persistOutbox() {
  // Pestaña desactualizada: el outbox guardado es de otra pestaña; no se pisa.
  if (stale) return true;
  try {
    if (TableBackend.countChanges(outbox) === 0) localStorage.removeItem(outboxStorageKey());
    else localStorage.setItem(outboxStorageKey(), JSON.stringify(outbox));
    return true;
  } catch (error) {
    console.error('StorageService: no se pudo guardar el outbox', error);
    reportLocalWrite(false, error);
    return false;
  }
}

function resetOutbox(userId = currentUserId) {
  outbox = TableBackend.emptyChanges();
  try {
    localStorage.removeItem(outboxStorageKey(userId));
  } catch (error) {
    console.error('StorageService: no se pudo eliminar el outbox', error);
  }
}

function addToOutbox(changes) {
  outboxSeq = Math.max(outboxSeq + 1, Date.now());
  Object.entries(changes.items || {}).forEach(([key, ops]) => {
    outbox.items[key] = outbox.items[key] || {};
    Object.keys(ops).forEach((id) => { outbox.items[key][id] = outboxSeq; });
  });
  if (changes.settings) outbox.settings = outboxSeq;
}

function removeSentFromOutbox(sent) {
  Object.entries(sent.items || {}).forEach(([key, ops]) => {
    Object.entries(ops).forEach(([id, mark]) => {
      if (outbox.items[key] && outbox.items[key][id] === mark) delete outbox.items[key][id];
    });
    if (outbox.items[key] && Object.keys(outbox.items[key]).length === 0) delete outbox.items[key];
  });
  if (sent.settings && outbox.settings === sent.settings) outbox.settings = false;
}

function removeMetaAndConflictCopies(userId) {
  try {
    localStorage.removeItem(metaStorageKey(userId));
    const prefix = conflictKeyPrefix(userId);
    const keys = [];
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i);
      if (key && key.startsWith(prefix)) keys.push(key);
    }
    keys.forEach((key) => localStorage.removeItem(key));
  } catch (error) {
    console.error('StorageService: no se pudieron eliminar los metadatos de sincronización', error);
  }
}

// Conserva solo las `keep` copias de conflicto más recientes del usuario (la clave termina en
// el timestamp de creación). `keepKey` nunca se borra.
const MAX_CONFLICT_COPIES = 2;
function pruneConflictCopies(keepKey, userId = currentUserId, keep = MAX_CONFLICT_COPIES) {
  try {
    const prefix = conflictKeyPrefix(userId);
    const keys = [];
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i);
      if (key && key.startsWith(prefix)) keys.push(key);
    }
    const stamp = (key) => Number(key.slice(prefix.length)) || 0;
    keys.sort((a, b) => stamp(b) - stamp(a));
    const kept = new Set(keepKey ? [keepKey] : []);
    keys.forEach((key) => { if (kept.size < keep) kept.add(key); });
    keys.forEach((key) => { if (!kept.has(key)) localStorage.removeItem(key); });
  } catch (error) {
    console.error('StorageService: no se pudieron depurar las copias de conflicto', error);
  }
}

function saveConflictCopy(key, source, document, updatedAt) {
  if (!key || !document) return false;
  try {
    const isNew = localStorage.getItem(key) === null;
    localStorage.setItem(key, JSON.stringify({
      source, savedAt: new Date().toISOString(), updatedAt: updatedAt || null, doc: document,
    }));
    if (isNew) pruneConflictCopies(key);
    return true;
  } catch (error) {
    console.error('StorageService: no se pudo guardar la copia de conflicto', error);
    reportLocalWrite(false, error);
    return false;
  }
}

// ---------- Utilidades ----------

// `updated_at` es timestamptz (precisión de microsegundos) y PostgREST lo devuelve con otro
// formato que el ISO enviado (ej. "...00.123456+00:00" vs "...00.123456Z", y recorta ceros
// finales). Se normaliza a segundos-epoch + microsegundos para compararlo sin perder precisión.
function instantKey(value) {
  if (!value || typeof value !== 'string') return null;
  const match = value.trim().replace(' ', 'T')
    .match(/^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d+))?(Z|[+-]\d{2}(?::?\d{2})?)?$/i);
  if (!match) {
    const ms = Date.parse(value);
    return Number.isFinite(ms) ? `${Math.floor(ms / 1000)}.${String(ms % 1000).padStart(3, '0')}000` : null;
  }
  let offset = match[3] || 'Z';
  if (/^[+-]\d{2}$/.test(offset)) offset += ':00';
  else if (/^[+-]\d{4}$/.test(offset)) offset = `${offset.slice(0, 3)}:${offset.slice(3)}`;
  const seconds = Date.parse(`${match[1]}${offset.toUpperCase()}`);
  if (!Number.isFinite(seconds)) return null;
  const micro = (match[2] || '').slice(0, 6).padEnd(6, '0');
  return `${seconds / 1000}.${micro}`;
}

function sameInstant(a, b) {
  const ka = instantKey(a);
  return ka !== null && ka === instantKey(b);
}

function isOwnAttempt(updatedAt) {
  return Array.isArray(meta.attempts) && meta.attempts.some((attempt) => sameInstant(attempt, updatedAt));
}

// Comparación estructural independiente del orden de claves (jsonb de Postgres no conserva el
// orden de claves del JSON original). Solo se usa para descartar falsos conflictos.
function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).filter((key) => value[key] !== undefined).sort()
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(',')}}`;
  }
  return JSON.stringify(value === undefined ? null : value);
}

function sameDocument(a, b) {
  if (!a || !b) return false;
  try {
    return canonicalJson(a) === canonicalJson(b);
  } catch {
    return false;
  }
}

// Nuevo `updated_at` para una escritura: monotónico respecto a la base y con microsegundos
// aleatorios, para que la escritura propia sea reconocible (meta.attempts) aunque otro
// dispositivo escriba en el mismo milisegundo.
function nextUpdatedAt(previous) {
  const now = Date.now();
  const prev = previous ? Date.parse(previous) : NaN;
  const ms = Number.isFinite(prev) && prev >= now ? prev + 1 : now;
  const micro = String(Math.floor(Math.random() * 1000)).padStart(3, '0');
  return new Date(ms).toISOString().replace('Z', `${micro}Z`);
}

// ---------- Errores ----------

function syncError(message, flags) {
  return Object.assign(new Error(message), flags);
}

function remoteError(error, status) {
  const wrapped = Object.assign(new Error(error?.message || 'Error de Supabase'), error);
  if (status !== undefined && wrapped.status === undefined) wrapped.status = status;
  return wrapped;
}

function isAuthError(error) {
  if (!error) return false;
  if (error.isAuthError || error.name === 'AuthSessionMissingError') return true;
  if (error.name === 'AuthRetryableFetchError') return false;
  const status = Number(error.status);
  if (status === 401 || status === 403) return true;
  if (['PGRST301', 'PGRST302', '42501'].includes(error.code)) return true;
  return /jwt|refresh token|not authenticated|session/i.test(error.message || '');
}

function isNetworkError(error) {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return true;
  if (!error) return false;
  if (error.name === 'AuthRetryableFetchError' || Number(error.status) === 0) return true;
  return /failed to fetch|networkerror|network request failed|load failed|fetch/i.test(error.message || '');
}

// ---------- Estado de sincronización ----------
// Estados: 'idle' | 'syncing' | 'synced' | 'offline' (red) | 'error' (servidor) |
// 'auth' (sesión terminada) | 'conflict' (otra copia más nueva en la nube).

let conflict = null;
let authLost = false;
// Tras elegir "usar la nube" o restablecer datos, la app está a punto de recargarse con un estado
// en memoria ya obsoleto: cualquier escritura en ese intervalo se ignora (ni local ni nube).
let frozen = false;
// Otra pestaña del mismo navegador escribió la caché/meta de este usuario: el documento en
// memoria de ESTA pestaña está desactualizado. Deja de escribir caché/meta y de subir (pisaría
// los cambios de la otra pestaña sin conflicto); los cambios hechos aquí se guardan en una copia
// de conflicto y la UI pide recargar (aviso no descartable).
let stale = false;
let staleCopyKey = null;
let lastNotifiedError = null;

function setSyncStatus(partial) {
  syncStatus = { ...syncStatus, ...partial };
  emit('sync:status', { ...syncStatus });
}

function markSyncError(error) {
  if (isAuthError(error)) {
    stopUploads();
    authLost = true;
    setSyncStatus({ state: 'auth', pending: 0, lastError: error });
    if (lastNotifiedError !== 'auth') emit('sync:auth', error);
    lastNotifiedError = 'auth';
    return;
  }
  const state = isNetworkError(error) ? 'offline' : 'error';
  setSyncStatus({ state, lastError: error });
  // Un aviso por racha de fallos (no un toast por cada reintento).
  if (lastNotifiedError !== state) emit('sync:error', error);
  lastNotifiedError = state;
}

// ---------- Acceso remoto ----------

// Sin sesión válida, supabase-js mandaría la petición como `anon`: RLS devolvería 0 filas y eso
// se confundiría con "no hay datos" o con un conflicto. Por eso se verifica antes de cada uso.
async function ensureSession(userId) {
  const { data, error } = await supabase.auth.getSession();
  if (error) throw error;
  const session = data?.session;
  if (!session || session.user?.id !== userId) {
    throw syncError('La sesión terminó o pertenece a otro usuario.', { isAuthError: true });
  }
}

async function readRemote(userId = currentUserId) {
  if (!userId) return null;
  await ensureSession(userId);
  const { data, error, status } = await supabase
    .from('app_data')
    .select('doc, updated_at')
    .eq('user_id', userId)
    .maybeSingle();
  if (error) throw remoteError(error, status);
  return data ? { doc: data.doc, updatedAt: data.updated_at } : null;
}

async function readRemoteUpdatedAt(userId = currentUserId) {
  if (!userId) return null;
  await ensureSession(userId);
  const { data, error, status } = await supabase
    .from('app_data')
    .select('updated_at')
    .eq('user_id', userId)
    .maybeSingle();
  if (error) throw remoteError(error, status);
  return data ? data.updated_at : null;
}

async function deleteRemoteNow(userId) {
  if (!userId) return;
  await ensureSession(userId);
  const { error, status } = await supabase.from('app_data').delete().eq('user_id', userId);
  if (error) throw remoteError(error, status);
}

/** Escritura condicional. Devuelve el `updated_at` del servidor o lanza `isConflict`. */
async function writeRemoteNow(document, userId) {
  await ensureSession(userId);
  const force = meta.forceNext;
  const base = meta.baseUpdatedAt;
  const updatedAt = nextUpdatedAt(base);
  const attempts = Array.isArray(meta.attempts) ? meta.attempts : [];
  persistMeta({ attempts: [...attempts, updatedAt].slice(-10) });

  const table = supabase.from('app_data');
  let request;
  if (force) {
    request = table.upsert({ user_id: userId, doc: document, updated_at: updatedAt });
  } else if (base) {
    request = table
      .update({ doc: document, updated_at: updatedAt })
      .eq('user_id', userId)
      .eq('updated_at', base);
  } else {
    request = table.insert({ user_id: userId, doc: document, updated_at: updatedAt });
  }
  const { data, error, status } = await request.select('updated_at');
  if (error) {
    // Insert sobre una fila que ya existe = alguien guardó primero (conflicto, no error).
    if (!force && !base && (error.code === '23505' || Number(status) === 409)) {
      throw syncError('Ya existen datos en la nube.', { isConflict: true });
    }
    throw remoteError(error, status);
  }
  const row = Array.isArray(data) ? data[0] : data;
  if (!row) throw syncError('Los datos de la nube cambiaron desde la última lectura.', { isConflict: true });
  return row.updated_at;
}

// ---------- Conflictos ----------

function enterConflict(remote) {
  stopUploads();
  const key = meta.conflictKey || `${conflictKeyPrefix()}${Date.now()}`;
  const copySaved = saveConflictCopy(key, 'dispositivo', doc, doc?.lastUpdated);
  persistMeta({ dirty: true, conflictKey: key });
  conflict = {
    remoteDoc: remote?.doc ?? null,
    remoteUpdatedAt: remote?.updatedAt ?? null,
    copyKey: key,
    copySaved,
  };
  setSyncStatus({ state: 'conflict', pending: 0, lastError: null });
  emit('sync:conflict', StorageService.getConflict());
}

// ---------- Cola de subida (serial + debounce) ----------
// Las escrituras a Supabase se encadenan en orden de llegada (no se disparan en paralelo). Sin
// esto, dos subidas seguidas podían viajar concurrentes y la más vieja terminar sobrescribiendo
// a la más nueva — bug real detectado por el usuario ("a veces no se guardan los datos que voy
// generando"). Cada subida manda el documento COMPLETO más reciente en el momento de encolarse,
// así que la última en encolarse es la última en aplicarse. Además, cada subida usa como versión
// base el `updated_at` que devolvió la anterior (por eso deben ser seriales).
let remoteWriteQueue = Promise.resolve();
let pendingRemoteOperations = 0;
let debounceTimer = null;
let pendingJson = null; // documento más reciente todavía no encolado

function canUpload() {
  return Boolean(currentUserId) && !conflict && !authLost && !frozen && !stale;
}

function saveStaleCopy(document) {
  if (!document) return;
  staleCopyKey = staleCopyKey || `${conflictKeyPrefix()}${Date.now()}`;
  saveConflictCopy(staleCopyKey, 'pestaña', document, document.lastUpdated);
}

function markStale() {
  if (stale || frozen) return;
  const hadLocalChanges = pendingCount() > 0 || Boolean(meta.dirty);
  stopUploads();
  stale = true;
  if (hadLocalChanges) saveStaleCopy(doc);
  setSyncStatus({ state: 'stale', pending: 0, lastError: null });
  emit('sync:stale', { source: 'tab' });
}

// Defensa en profundidad (por si el evento `storage` no llegó): la caché guardada es MÁS NUEVA
// que la última que esta pestaña leyó/escribió y la meta guardada tiene cambios sin subir → otra
// pestaña escribió cambios que solo viven aquí; sobrescribirlos los perdería sin conflicto.
function cacheChangedElsewhere() {
  if (knownCacheStamp === undefined) return false;
  try {
    const stored = readLocalCache();
    const storedStamp = stored?.lastUpdated;
    if (!storedStamp || storedStamp === knownCacheStamp) return false;
    if (knownCacheStamp && storedStamp < knownCacheStamp) return false;
    const storedMeta = JSON.parse(localStorage.getItem(metaStorageKey()) || 'null');
    return Boolean(storedMeta?.dirty);
  } catch {
    return false;
  }
}

function pendingCount() {
  return pendingRemoteOperations + (debounceTimer || pendingJson !== null || tablesPending ? 1 : 0);
}

function stopUploads() {
  if (debounceTimer) clearTimeout(debounceTimer);
  debounceTimer = null;
  pendingJson = null;
  tablesPending = false;
}

function settleQueue(error) {
  if (stale) { setSyncStatus({ state: 'stale', pending: 0 }); return; }
  if (conflict) { setSyncStatus({ state: 'conflict', pending: 0 }); return; }
  if (authLost) { setSyncStatus({ state: 'auth', pending: 0 }); return; }
  if (error) {
    setSyncStatus({ pending: pendingCount() });
    markSyncError(error);
    return;
  }
  if (pendingCount() === 0) {
    persistMeta({ dirty: storageMode === 'tables' && TableBackend.countChanges(outbox) > 0 });
    lastNotifiedError = null;
    setSyncStatus({ state: 'synced', pending: 0, lastSyncedAt: new Date().toISOString(), lastError: null });
  } else {
    setSyncStatus({ state: 'syncing', pending: pendingCount() });
  }
}

function enqueueRemote(operation) {
  pendingRemoteOperations += 1;
  setSyncStatus({ state: 'syncing', pending: pendingCount(), lastError: null });

  const run = remoteWriteQueue.then(operation);
  // Nunca dejar la cadena "rota" por un rechazo: la siguiente operación debe poder intentarlo.
  remoteWriteQueue = run.catch(() => {});

  return run.then((result) => {
    pendingRemoteOperations -= 1;
    settleQueue(null);
    return result;
  }, (error) => {
    pendingRemoteOperations -= 1;
    console.error('StorageService: no se pudo sincronizar con Supabase', error);
    settleQueue(error);
    throw error;
  });
}

async function uploadJson(json, userId, retried = false) {
  // La situación pudo cambiar mientras esta subida esperaba turno (conflicto, sesión, usuario).
  if (userId !== currentUserId || !canUpload()) return 'skipped';
  const document = JSON.parse(json);
  try {
    const updatedAt = await writeRemoteNow(document, userId);
    persistMeta({ baseUpdatedAt: updatedAt, forceNext: false, seedOnly: false, attempts: [] });
    return 'uploaded';
  } catch (error) {
    if (!error.isConflict) throw error;
    const remote = await readRemote(userId);
    // Nuestra escritura anterior SÍ llegó pero se perdió la respuesta: no es conflicto.
    if (remote && !retried && isOwnAttempt(remote.updatedAt)) {
      persistMeta({ baseUpdatedAt: remote.updatedAt });
      return uploadJson(json, userId, true);
    }
    if (remote && sameDocument(remote.doc, document)) {
      persistMeta({ baseUpdatedAt: remote.updatedAt, forceNext: false, seedOnly: false, attempts: [] });
      return 'uploaded';
    }
    enterConflict(remote);
    return 'conflict';
  }
}

/** Modo tablas: sube el outbox (filas nuevas/modificadas/eliminadas) leyendo los valores de
 * `source` (por defecto el documento en memoria). Solo quita del outbox lo enviado y no vuelto a
 * modificar durante la subida. Un error deja el outbox intacto (se reintenta). */
async function uploadTables(userId, source = doc) {
  if (userId !== currentUserId || !canUpload() || !source) return 'skipped';
  const sent = JSON.parse(JSON.stringify(outbox));
  if (TableBackend.countChanges(sent) === 0 && !needsVersionWrite) return 'empty';
  if (TableBackend.countChanges(sent) > 0) {
    try {
      await TableBackend.pushChanges(userId, sent, source);
    } catch (error) {
      // Autorreparación: una fila hija (p. ej. un producto) apunta a un padre (categoría) que la nube
      // ya no tiene aunque la caché local lo da por subido (restablecer, borrado manual en Supabase,
      // otro dispositivo). Se sube el documento completo en orden de dependencias (idempotente)
      // y la cola deja de atascarse.
      if (error?.code !== '23503' && !/violates foreign key/i.test(error?.message || '')) throw error;
      const everything = TableBackend.advanceSnapshot(TableBackend.makeSnapshot({}), source);
      await TableBackend.pushChanges(userId, everything, source);
      removeSentFromOutbox(everything);
    }
  }
  if (needsVersionWrite) {
    await TableBackend.writeMeta(userId, { storage_mode: 'tables', doc_version: CURRENT_VERSION });
    needsVersionWrite = false;
  }
  removeSentFromOutbox(sent);
  persistOutbox();
  return 'uploaded';
}

/** Encola YA el documento pendiente (si hay) y devuelve una promesa que nunca rechaza. */
function flushPending() {
  if (debounceTimer) { clearTimeout(debounceTimer); debounceTimer = null; }
  if (storageMode === 'tables') {
    if (!tablesPending || !canUpload()) return remoteWriteQueue;
    tablesPending = false;
    const tablesUser = currentUserId;
    return enqueueRemote(() => uploadTables(tablesUser)).catch(() => {});
  }
  if (pendingJson === null || !canUpload()) return remoteWriteQueue;
  const json = pendingJson;
  const userId = currentUserId;
  pendingJson = null;
  return enqueueRemote(() => uploadJson(json, userId)).catch(() => {});
}

function scheduleUpload() {
  if (!canUpload()) return;
  if (debounceTimer) clearTimeout(debounceTimer);
  debounceTimer = setTimeout(() => {
    debounceTimer = null;
    flushPending();
  }, UPLOAD_DEBOUNCE_MS);
  setSyncStatus({ state: 'syncing', pending: pendingCount(), lastError: null });
}

function deleteRemote() {
  const userId = currentUserId;
  return enqueueRemote(() => (storageMode === 'tables' ? TableBackend.deleteAllRows(userId) : deleteRemoteNow(userId)));
}

// Firma síncrona preservada (State.setCollection/setSettings, init(), clear() no esperan una
// promesa): la caché local y la bandera `dirty` se escriben de inmediato; la nube se sincroniza
// en segundo plano tras UPLOAD_DEBOUNCE_MS de inactividad. El JSON se serializa UNA vez y esa
// instantánea es la que se sube, así un reset que reasigna `doc` no altera una subida pendiente.
function writeRaw(document, only = null) {
  if (frozen) return true;
  if (!stale && cacheChangedElsewhere()) markStale();
  if (stale) {
    saveStaleCopy(document);
    return true;
  }
  let json;
  try {
    json = JSON.stringify(document);
  } catch (error) {
    console.error('StorageService: no se pudo serializar el documento', error);
    return false;
  }
  knownCacheStamp = document?.lastUpdated ?? null;
  const ok = writeLocalJson(json);
  if (storageMode === 'tables') {
    // Filas cambiadas por id contra la foto del último estado → outbox persistido → subida.
    snapshot = snapshot || TableBackend.makeSnapshot({});
    addToOutbox(TableBackend.advanceSnapshot(snapshot, document, only));
    persistOutbox();
    const hasChanges = TableBackend.countChanges(outbox) > 0;
    persistMeta({ dirty: hasChanges, seedOnly: false });
    if (canUpload() && (hasChanges || needsVersionWrite)) {
      tablesPending = true;
      scheduleUpload();
    } else {
      setSyncStatus({});
    }
    return ok;
  }
  persistMeta({ dirty: true, seedOnly: false });
  if (canUpload()) {
    pendingJson = json;
    scheduleUpload();
  } else {
    // Conflicto o sesión terminada: solo local. Se re-emite el estado para refrescar la UI.
    setSyncStatus({});
  }
  return ok;
}

// ---------- Reintentos y avisos (ciclo de vida de la página) ----------

function retryUpload() {
  if (!doc || !meta.dirty || !canUpload() || pendingRemoteOperations > 0) return;
  if (storageMode === 'tables') tablesPending = true;
  else if (pendingJson === null) pendingJson = JSON.stringify(doc);
  flushPending();
}

// Modo tablas: ¿otro dispositivo cambió filas? Lee las tablas y compara con el documento en
// memoria; solo avisa (la UI pide recargar), nunca reemplaza el estado en caliente.
async function checkRemoteChangesTables(force = false) {
  if (!currentUserId || !doc || meta.dirty || !canUpload() || pendingCount() > 0) return;
  const now = Date.now();
  if (!force && now - lastRemoteCheckAt < REMOTE_CHECK_MIN_MS) return;
  lastRemoteCheckAt = now;
  try {
    const remote = await TableBackend.loadAll(currentUserId);
    if (meta.dirty || pendingCount() > 0 || frozen || stale) return; // cambió mientras se consultaba
    const changed = !remote.empty && TableBackend.compareDocuments(doc, remote.doc).length > 0;
    if (changed) emit('sync:remote-changed', { source: 'device' });
    else if (syncStatus.state === 'offline' || syncStatus.state === 'error') {
      lastNotifiedError = null;
      setSyncStatus({ state: 'synced', lastError: null });
    }
  } catch (error) {
    if (isAuthError(error)) markSyncError(error);
  }
}

async function checkRemoteChanges() {
  if (storageMode === 'tables') { await checkRemoteChangesTables(); return; }
  if (!currentUserId || !doc || meta.dirty || !canUpload() || pendingCount() > 0) return;
  try {
    const remoteAt = await readRemoteUpdatedAt(currentUserId);
    if (meta.dirty || pendingCount() > 0 || conflict) return; // cambió mientras se consultaba
    const base = meta.baseUpdatedAt;
    const changed = remoteAt ? !sameInstant(remoteAt, base) : Boolean(base);
    if (changed) emit('sync:remote-changed', { source: 'device' });
    else if (syncStatus.state === 'offline' || syncStatus.state === 'error') {
      lastNotifiedError = null;
      setSyncStatus({ state: 'synced', lastError: null });
    }
  } catch (error) {
    if (isAuthError(error)) markSyncError(error);
  }
}

function onResume() {
  if (!currentUserId || !doc) return;
  if (storageMode === 'tables') {
    // Primero se empuja lo pendiente y después se lee (nunca al revés).
    (async () => {
      if (meta.dirty) { retryUpload(); await remoteWriteQueue; }
      await checkRemoteChangesTables();
    })();
    return;
  }
  if (meta.dirty) retryUpload();
  else checkRemoteChanges();
}

let lifecycleInstalled = false;
function installLifecycleHandlers() {
  if (lifecycleInstalled || typeof window === 'undefined' || typeof document === 'undefined') return;
  lifecycleInstalled = true;
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flushPending();
    else onResume();
  });
  window.addEventListener('pagehide', () => { flushPending(); });
  window.addEventListener('online', onResume);
  // Otra pestaña del mismo navegador cambió la caché o los metadatos de este usuario: el
  // documento en memoria de esta pestaña quedó viejo → deja de escribir y pide recargar.
  window.addEventListener('storage', (event) => {
    if (!currentUserId) return;
    if (event.key === scopedStorageKey() || event.key === metaStorageKey()) {
      markStale();
    }
  });
}

// Cadena de migraciones de esquema (infraestructura de V2-0, ver docs/v2-roadmap.md).
// MIGRATIONS[fromVersion] es una función PURA `(doc) => doc'` que transforma un documento de esa
// versión exactamente a la siguiente (fromVersion + 1) — nunca salta un escalón, nunca muta el
// documento recibido. Cada fase de contenido que cambie el esquema agrega aquí su paso y sube
// CURRENT_VERSION en 1 — nada más de este archivo necesita cambiar.
/** V2-1 (ver docs/v2-roadmap.md / docs/v2-migration-plan.md): separa `Product` (concepto) de
 * `ProductVariant` (SKU real: marca+presentación+unidad de compra). Cada `GroceryProduct`
 * existente genera EXACTAMENTE una `ProductVariant` con `purchaseUnit = product.preferredUnit`
 * — mapeo 1:1, sin ambigüedad ni decisión del usuario. `Product.preferredUnit` se conserva
 * (campo legacy, no se borra). `Price`/`GroceryListItem` ganan `productVariantId` de forma
 * ADITIVA — `productId` se conserva intacto, ningún código que ya lo lea se rompe. */
function migrateV1ToV2(doc) {
  const variantIdByProductId = new Map();
  const productVariants = (doc.groceryProducts || []).map((product) => {
    const variant = {
      id: generateId(),
      productId: product.id,
      brand: null,
      name: null,
      presentationAmount: null,
      presentationUnit: null,
      purchaseUnit: product.preferredUnit || 'pza',
      notes: '',
      status: 'active',
    };
    variantIdByProductId.set(product.id, variant.id);
    return variant;
  });

  const prices = (doc.prices || []).map((price) => ({
    ...price,
    productVariantId: variantIdByProductId.get(price.productId) || null,
  }));

  const groceryListItems = (doc.groceryListItems || []).map((item) => ({
    ...item,
    productVariantId: variantIdByProductId.get(item.productId) || null,
  }));

  return { ...doc, productVariants, prices, groceryListItems };
}

/** V2-2 (ver docs/v2-roadmap.md / docs/v2-migration-plan.md): separa `Store` (plano) en
 * `StoreChain` + `StoreBranch`. Cada `Store` existente genera una `StoreChain` homónima y se
 * convierte en `StoreBranch` conservando el MISMO `id` — a diferencia de la migración de
 * Product/Variant (que sí necesita un mapa de ids nuevos), aquí `branch.id === store.id`
 * siempre, así que `Price.branchId`/`GroceryListItem.selectedBranchId` son una copia directa de
 * `storeId`/`selectedStoreId` (mismo id, sin tabla de mapeo). La colección vieja `stores` se
 * conserva intacta sin tocar (nunca se borra); `js/modules/stores/store.repository.js` pasa a
 * ser un compatibilidad que delega en `storeBranches`, así que nada que ya lea `StoreRepository`
 * se rompe ni necesita cambiar en esta fase. */
function migrateV2ToV3(doc) {
  const storeChains = [];
  const storeBranches = (doc.stores || []).map((store) => {
    const chain = {
      id: generateId(),
      name: store.name,
      notes: '',
      status: 'active',
    };
    storeChains.push(chain);
    return {
      id: store.id,
      chainId: chain.id,
      name: store.name,
      location: store.location || '',
      notes: store.notes || '',
      status: store.status,
    };
  });

  const prices = (doc.prices || []).map((price) => ({
    ...price,
    branchId: price.storeId || null,
  }));

  const groceryListItems = (doc.groceryListItems || []).map((item) => ({
    ...item,
    selectedBranchId: item.selectedStoreId || null,
  }));

  return { ...doc, storeChains, storeBranches, prices, groceryListItems };
}

/** V2-3 (ver docs/v2-roadmap.md): `GroceryList` gana `activeBranchId` ("¿dónde estoy comprando
 * ahora?"). No hace falta ninguna entidad `ShoppingSession` — `GroceryList` ya cumple ese rol
 * (`status`, sus items, `linkedExpenseId`). Aditivo puro: cada lista existente recibe
 * `activeBranchId: null` (sin sucursal fijada todavía, igual que antes de esta fase). */
function migrateV3ToV4(doc) {
  const groceryLists = (doc.groceryLists || []).map((list) => ({
    ...list,
    activeBranchId: list.activeBranchId ?? null,
  }));
  return { ...doc, groceryLists };
}

/** V2-4 (ver docs/v2-roadmap.md): `Price` gana `source` ('purchase'|'manual'|'external') y
 * `groceryListItemId` (solo presente si `source==='purchase'`, para deduplicar la captura
 * automática). Todo precio capturado hasta hoy fue siempre manual — no existe código anterior
 * a esta fase que haya escrito `prices` automáticamente — así que el backfill es un hecho, no
 * una suposición: `source: 'manual'`. */
function migrateV4ToV5(doc) {
  const prices = (doc.prices || []).map((price) => ({
    ...price,
    source: price.source || 'manual',
    groceryListItemId: price.groceryListItemId ?? null,
  }));
  return { ...doc, prices };
}

/** V2-6 (ver docs/v2-roadmap.md): `ProductVariant` gana `preferredBranchId` opcional — "prefiero
 * comprar esto siempre aquí". Puramente una sugerencia (ver groceryService.js#effectiveBranchId,
 * que la usa como último escalón, por debajo de `selectedBranchId`/`activeBranchId`); nunca
 * bloquea elegir otra sucursal. Aditivo: `null` para toda variante existente. */
function migrateV5ToV6(doc) {
  const productVariants = (doc.productVariants || []).map((variant) => ({
    ...variant,
    preferredBranchId: variant.preferredBranchId ?? null,
  }));
  return { ...doc, productVariants };
}

/** "Marcar gasto como pagado" (ver docs/decisions.md): nueva colección `expensePayments`,
 * vacía por defecto — no hay nada que migrar desde `expenses` (el estado de pago nunca existió
 * antes). Un `Expense` recurrente no se marca pagado como registro completo (rompería la regla
 * de "nunca duplicar por ocurrencia"): cada `ExpensePayment` referencia `expenseId` +
 * `occurrenceDate` (la fecha concreta de esa ocurrencia, ya calculada por
 * `recurrenceService#getOccurrencesInRange`), así una misma `Expense` recurrente puede tener
 * varias ocurrencias marcadas independientemente sin tocar el registro base. */
function migrateV6ToV7(doc) {
  return { ...doc, expensePayments: doc.expensePayments || [] };
}

/** Tanda 4 (exactitud financiera): la categoría de mandado deja de resolverse por nombre y pasa a
 * `settings.mandadoCategoryId`. Backfill puro: si el documento todavía no tiene ese setting, se
 * busca UNA vez la categoría de gasto llamada "mandado" (sin distinguir mayúsculas/espacios),
 * que es exactamente lo que hacía la app hasta ahora; si no existe, null. Si ya hay un valor
 * (incluido null explícito), se respeta. `endDate` de Income/Expense es opcional (ausente =
 * sin fin), así que `incomes`/`expenses` pasan sin cambios. Nunca muta `doc`. */
function migrateV7ToV8(doc) {
  const settings = doc.settings && typeof doc.settings === 'object' ? doc.settings : {};
  if (settings.mandadoCategoryId !== undefined) {
    return { ...doc, settings: { ...settings }, incomes: doc.incomes || [], expenses: doc.expenses || [] };
  }
  const mandado = (doc.expenseCategories || [])
    .find((category) => typeof category?.name === 'string' && category.name.trim().toLowerCase() === 'mandado');
  return {
    ...doc,
    settings: { ...settings, mandadoCategoryId: mandado ? mandado.id : null },
    incomes: doc.incomes || [],
    expenses: doc.expenses || [],
  };
}

/** Unidades editables: el documento gana la colección `units` (antes eran valores fijos en el código).
 * Aditiva y pura: las referencias existentes (`unit`, `purchaseUnit`, `presentationUnit`,
 * `preferredUnit`) ya guardan el `code` ('kg', 'l', 'pza'...) y ese `code` se conserva en la
 * semilla, así que ningún dato se reescribe. Sin unidades se siembran las 6 de siempre; si ya hay
 * (ej. filas de la tabla `units`) solo se añaden las semilla que alguna fila ya referencia y falten. */
function migrateV8ToV9(doc) {
  const units = Array.isArray(doc.units) ? doc.units.map((unit) => ({ ...unit })) : [];
  const codes = new Set(units.map((unit) => unit?.code));
  const used = new Set();
  [['prices', 'unit'], ['groceryListItems', 'unit'], ['productVariants', 'purchaseUnit'],
    ['productVariants', 'presentationUnit'], ['groceryProducts', 'preferredUnit']].forEach(([key, field]) => {
    (Array.isArray(doc[key]) ? doc[key] : []).forEach((item) => { if (item && item[field]) used.add(item[field]); });
  });
  const seedAll = units.length === 0;
  defaultUnits().forEach((unit) => {
    if (codes.has(unit.code)) return;
    if (seedAll || used.has(unit.code)) units.push(unit);
  });
  return { ...doc, units };
}

const MIGRATIONS = {
  1: migrateV1ToV2,
  2: migrateV2ToV3,
  3: migrateV3ToV4,
  4: migrateV4ToV5,
  5: migrateV5ToV6,
  6: migrateV6ToV7,
  7: migrateV7ToV8,
  8: migrateV8ToV9,
};

/** Aplica, en orden, solo las migraciones pendientes (version actual -> CURRENT_VERSION).
 * Idempotente: si `doc.version` ya es CURRENT_VERSION (o mayor, ej. un documento de una
 * versión futura de la app), el bucle no corre y el documento vuelve sin cambios — nunca se
 * fuerza `version` hacia abajo. Si falta un escalón registrado (gap en `MIGRATIONS`), se
 * detiene sin forzar `version` hacia arriba tampoco: preferible dejar la versión real explícita
 * a fingir una compatibilidad que no se aplicó. */
function applyPendingMigrations(doc) {
  let version = Number.isInteger(doc.version) ? doc.version : 0;
  let next = doc;
  while (version < CURRENT_VERSION) {
    const step = MIGRATIONS[version];
    if (typeof step !== 'function') break;
    next = { ...step(next), version: version + 1 };
    version += 1;
  }
  return next;
}

// Punto único de entrada para cargar/restaurar un documento: fusiona con la forma vacía
// (por si faltan colecciones nuevas de una versión más reciente que esta sesión no conoce) y
// aplica solo las migraciones que falten. Determinista y sin efectos secundarios (no escribe
// en localStorage por sí sola — quien llama decide si persiste el resultado).
function migrate(raw) {
  const merged = { ...emptyDocument(), ...raw };
  return applyPendingMigrations(merged);
}

/** Valida que un objeto tenga la forma mínima de un respaldo restaurable: versión conocida
 * (nunca de una versión futura que esta app no sabe migrar), settings como objeto, y cada
 * colección PRESENTE como arreglo. No repara nada — solo determina si es seguro migrar/restaurar.
 * Un respaldo de una versión anterior no tiene por qué incluir colecciones agregadas después
 * (ej. `productVariants` desde V2-1) — `migrate()` las completa vacías al fusionar con
 * `emptyDocument()`; exigir que ya existan rompería la compatibilidad con respaldos legítimos
 * exportados antes de este cambio. */
function isValidBackupShape(json) {
  if (!json || typeof json !== 'object') return false;
  if (!Number.isInteger(json.version) || json.version < 1 || json.version > CURRENT_VERSION) return false;
  if (typeof json.settings !== 'object' || json.settings === null) return false;
  return COLLECTION_KEYS.every((key) => !(key in json) || Array.isArray(json[key]));
}

let doc = null;
// true si la última lectura remota de load() falló (red/sesión): init() no debe subir un seed
// sin haber confirmado que la nube está vacía.
let lastLoadRemoteFailed = false;

// Lee `storage_meta` para decidir el modo. Sin tabla (relation does not exist/404), sin fila o
// con storage_mode='json' → modo JSON. Ante un fallo de red/sesión se conserva el último modo
// conocido en este dispositivo (nunca se adivina). No emite eventos de sync.
async function detectMode() {
  storageMode = readCachedMode();
  if (!currentUserId || authLost) return storageMode;
  try {
    const row = await TableBackend.readMeta(currentUserId);
    storageMode = row && row.storage_mode === 'tables' ? 'tables' : 'json';
    writeCachedMode(storageMode);
  } catch (error) {
    if (error?.isMissingRelation) {
      storageMode = 'json';
      writeCachedMode(storageMode);
    }
  }
  return storageMode;
}

/** load() en modo tablas: empuja el outbox pendiente, lee las tablas y ensambla el documento. */
async function loadTables(switchedFromJson) {
  conflict = null;
  meta = readMeta();
  outbox = readOutbox();
  let cached = readLocalCache();
  if (switchedFromJson) {
    // Este dispositivo venía del modo JSON (otro dispositivo migró): su caché no sirve de base,
    // pero si tenía cambios sin subir se conserva una copia antes de descartarla.
    if (cached && meta.dirty) saveConflictCopy(`${conflictKeyPrefix()}${Date.now()}`, 'dispositivo', cached, cached.lastUpdated);
    cached = null;
    resetOutbox();
    persistMeta({ ...defaultMeta() });
  }
  lastLoadRemoteFailed = false;
  let remote = null;
  if (currentUserId && !authLost) {
    try {
      if (cached && !meta.seedOnly && TableBackend.countChanges(outbox) > 0) {
        await enqueueRemote(() => uploadTables(currentUserId, cached));
      }
      remote = await TableBackend.loadAll(currentUserId);
    } catch (error) {
      lastLoadRemoteFailed = true;
      console.error('StorageService: no se pudieron leer las tablas, se usa la caché local', error);
      markSyncError(error);
    }
  } else {
    lastLoadRemoteFailed = Boolean(currentUserId);
  }

  let raw = null;
  let upload = false;
  snapshot = TableBackend.makeSnapshot({});
  if (lastLoadRemoteFailed || !currentUserId) {
    raw = cached; // nunca se sube en este caso
    if (raw) snapshot = TableBackend.makeSnapshot(raw);
  } else if (!remote.empty) {
    raw = { ...remote.doc, version: remote.doc.version ?? CURRENT_VERSION };
    snapshot = TableBackend.makeSnapshot(raw);
    persistMeta({ dirty: TableBackend.countChanges(outbox) > 0, forceNext: false, seedOnly: false, attempts: [] });
  } else if (cached) {
    // Tablas vacías (nube confirmada) y caché local: se conserva el dato local y se sube completo.
    raw = cached;
    upload = true;
  }
  if (!raw) {
    persistMeta({ dirty: false });
    doc = null;
    installLifecycleHandlers();
    return null;
  }

  const migrated = migrate(raw);
  doc = migrated;
  const changedByMigration = migrated.version !== raw.version;
  needsVersionWrite = !lastLoadRemoteFailed && Boolean(currentUserId) && (changedByMigration || remote?.doc.version !== CURRENT_VERSION);
  if (lastLoadRemoteFailed || !currentUserId) {
    if (changedByMigration) writeRaw(migrated);
  } else if (upload || changedByMigration || needsVersionWrite) {
    writeRaw(migrated);
    flushPending();
  } else {
    writeLocalCache(migrated);
    lastNotifiedError = null;
    setSyncStatus({ state: 'synced', pending: 0, lastSyncedAt: new Date().toISOString(), lastError: null });
  }
  knownCacheStamp = doc?.lastUpdated ?? null;
  installLifecycleHandlers();
  return doc;
}

const StorageService = {
  /** Fase 1 Supabase: debe llamarse (app.js, tras un login exitoso) antes de load()/init() —
   * fija de qué usuario leer/escribir en la tabla `app_data`. Sin esto, load()/init() solo
   * pueden recurrir a la caché local (comportamiento equivalente a estar sin sesión/sin red). */
  setUserId(userId) {
    const nextUserId = userId || null;
    if (currentUserId === nextUserId) return;
    stopUploads();
    currentUserId = nextUserId;
    doc = null;
    conflict = null;
    authLost = false;
    frozen = false;
    lastNotifiedError = null;
    syncStatus = {
      state: 'idle',
      pending: 0,
      lastSyncedAt: null,
      lastError: null,
    };
    migrateLegacyLocalCache(currentUserId);
    meta = readMeta();
    storageMode = readCachedMode();
    outbox = readOutbox();
    snapshot = null;
    tablesPending = false;
    needsVersionWrite = false;
    lastRemoteCheckAt = 0;
  },

  /** Carga el documento combinando nube + caché local + metadatos (ver encabezado):
   * - Sin nube y sin caché → null (init() siembra).
   * - Nube OK y sin cambios locales pendientes → nube (y se refresca la caché).
   * - Nube OK y cambios locales pendientes: si nadie más escribió (updated_at === base) gana el
   *   local y se sube; si alguien escribió → CONFLICTO (copia local guardada, el usuario decide).
   * - Nube inaccesible → caché local, sin subir nada.
   * Si `migrate()` transformó el documento, el resultado se persiste (evita re-migrar y generar
   * ids nuevos en cada carga). */
  async load() {
    const previousMode = readCachedMode();
    await detectMode();
    if (storageMode === 'tables') return loadTables(previousMode === 'json');
    if (previousMode === 'tables') resetOutbox(); // volvió al modo JSON (otro dispositivo)
    conflict = null;
    meta = readMeta();
    const cached = readLocalCache();
    let remote = null;
    lastLoadRemoteFailed = false;
    if (currentUserId && !authLost) {
      try {
        remote = await readRemote();
      } catch (error) {
        lastLoadRemoteFailed = true;
        console.error('StorageService: no se pudo leer Supabase, se usa la caché local', error);
        markSyncError(error);
      }
    } else {
      lastLoadRemoteFailed = Boolean(currentUserId);
    }

    let raw = null;
    let upload = false;
    let conflictWith = null;
    let fromCloud = false;

    if (lastLoadRemoteFailed || !currentUserId) {
      raw = cached; // nunca se sube en este caso (podría pisar datos más nuevos de otro equipo)
    } else if (remote) {
      const ownLostWrite = isOwnAttempt(remote.updatedAt);
      if (!cached || !meta.dirty || meta.seedOnly) {
        raw = remote.doc;
        fromCloud = true;
      } else if (meta.forceNext || sameInstant(remote.updatedAt, meta.baseUpdatedAt) || ownLostWrite) {
        if (ownLostWrite) persistMeta({ baseUpdatedAt: remote.updatedAt });
        raw = cached;
        upload = true;
      } else if (sameDocument(remote.doc, cached)) {
        raw = remote.doc;
        fromCloud = true;
      } else {
        raw = cached;
        conflictWith = remote;
      }
    } else if (!cached) {
      persistMeta({ ...defaultMeta() });
    } else if (meta.dirty || !meta.baseUpdatedAt || meta.forceNext) {
      // Primer guardado (o instalación previa a esta versión): la caché local sube con insert.
      persistMeta({ baseUpdatedAt: null });
      raw = cached;
      upload = true;
    } else {
      // Ya habíamos sincronizado y la fila desapareció: otro dispositivo restableció los datos.
      raw = cached;
      conflictWith = { doc: null, updatedAt: null };
    }

    if (fromCloud) {
      persistMeta({
        baseUpdatedAt: remote.updatedAt, dirty: false, forceNext: false, seedOnly: false, attempts: [],
      });
    }

    if (!raw) {
      doc = null;
      installLifecycleHandlers();
      return null;
    }

    const migrated = migrate(raw);
    doc = migrated;
    const changedByMigration = migrated.version !== raw.version;

    if (conflictWith) {
      writeLocalCache(migrated);
      enterConflict(conflictWith);
    } else if (lastLoadRemoteFailed || !currentUserId) {
      // Sin confirmar la nube: solo se refresca la caché; `dirty` queda como estaba.
      if (changedByMigration) writeLocalCache(migrated);
    } else if (upload || changedByMigration) {
      writeRaw(migrated);
      flushPending();
    } else {
      writeLocalCache(migrated);
      lastNotifiedError = null;
      setSyncStatus({ state: 'synced', pending: 0, lastSyncedAt: new Date().toISOString(), lastError: null });
    }
    // La caché quedó igual al documento cargado (o es la caché leída tal cual).
    knownCacheStamp = doc?.lastUpdated ?? null;
    installLifecycleHandlers();
    return doc;
  },

  /** Carga datos guardados o, si no existen, inicializa con el seed y lo persiste. El seed
   * siempre tiene la forma más antigua conocida (`version: 1`, ver data/seed.js) — pasarlo por
   * `migrate()` (en vez de forzar `CURRENT_VERSION` directamente) evita mantener el seed
   * actualizado a mano en cada fase que cambie el esquema; una instalación nueva queda
   * exactamente igual de al día que una migrada. */
  async init(seedFactory) {
    const loaded = await this.load();
    if (loaded) return loaded;
    const seeded = { ...emptyDocument(), ...seedFactory(), version: 1 };
    doc = { ...migrate(seeded), lastUpdated: new Date().toISOString() };
    if (lastLoadRemoteFailed) {
      // No se pudo confirmar que la nube esté vacía (sin red, primer uso en este equipo): el
      // seed queda solo local y marcado `seedOnly`, para que nunca pise datos reales remotos.
      writeLocalCache(doc);
      persistMeta({ dirty: false, seedOnly: true, baseUpdatedAt: null });
      return doc;
    }
    writeRaw(doc);
    flushPending();
    return doc;
  },

  // `load()`/`init()` son async y siempre se esperan (await) en el bootstrap antes de montar
  // cualquier módulo — para cuando get()/getSettings() se llaman, `doc` ya está poblado.
  get(collection) {
    return doc ? doc[collection] : undefined;
  },

  set(collection, data) {
    if (!doc) doc = emptyDocument();
    doc[collection] = data;
    doc.lastUpdated = new Date().toISOString();
    return writeRaw(doc, [collection]);
  },

  getSettings() {
    return doc ? doc.settings : emptyDocument().settings;
  },

  setSettings(partial) {
    if (!doc) doc = emptyDocument();
    doc.settings = { ...doc.settings, ...partial };
    doc.lastUpdated = new Date().toISOString();
    return writeRaw(doc, ['settings']);
  },

  save() {
    if (!doc) return false;
    doc.lastUpdated = new Date().toISOString();
    return writeRaw(doc);
  },

  remove(collection) {
    return this.set(collection, []);
  },

  async clear() {
    const userId = currentUserId;
    // Cualquier subida pendiente se descarta (no se "vacía" antes): el documento va a borrarse.
    // Lo local (caché, meta, documento en memoria) se borra SOLO si el borrado remoto tuvo éxito;
    // si falla, todo queda intacto (y `dirty` permite reintentar la subida pendiente).
    stopUploads();
    // BUG real corregido (ver docs/decisions.md): subir un documento VACÍO a la nube hacía que
    // el próximo load() lo encontrara como "ya hay datos, son 0 de todo" en vez de "no hay
    // nada" — eso impedía que init() volviera a sembrar los datos de ejemplo tras un reset,
    // que es justo lo que "Restablecer datos" promete en su propio subtítulo. Borrar la fila
    // (en vez de vaciarla) hace que el próximo load()/init() la trate como ausente, igual que
    // el caso de un usuario nuevo, y sí reseeding.
    // El borrado entra en la misma cola que las escrituras. De esta forma no puede ser
    // sobrescrito por una subida que ya estaba en curso.
    try {
      await deleteRemote();
    } catch (error) {
      console.error('StorageService: no se pudieron eliminar los datos remotos', error);
      return false;
    }
    frozen = true; // la UI recarga enseguida para volver a sembrar
    conflict = null;
    doc = emptyDocument();
    snapshot = null;
    resetOutbox(userId);
    removeLocalCache();
    // Tras settleQueue (que pudo re-crear la meta): el próximo load() trata esta instalación
    // como nueva (sin base ni cambios).
    removeMetaAndConflictCopies(userId);
    meta = defaultMeta();
    return true;
  },

  exportData() {
    return doc ? JSON.parse(JSON.stringify(doc)) : null;
  },

  /** El usuario ya confirmó en Configuración que el respaldo reemplaza todo: la siguiente subida
   * sobrescribe la nube sin control de versión (forceNext, persistido por si se recarga antes de
   * terminar) y se encola de inmediato. Quien llama debe esperar `flush()` antes de recargar. */
  importData(json) {
    if (!isValidBackupShape(json)) {
      throw new Error('Respaldo inválido: la versión o la estructura no son compatibles con esta app.');
    }
    // Válido: recién aquí se toca el estado actual (nunca antes) — si la validación falla,
    // los datos existentes quedan intactos.
    doc = migrate(json);
    doc.lastUpdated = new Date().toISOString();
    conflict = null;
    persistMeta({ forceNext: true, conflictKey: null, seedOnly: false });
    writeRaw(doc);
    flushPending();
    return doc;
  },

  /** Sube ya lo pendiente (sin esperar el debounce) y espera a que la cola termine. Nunca
   * rechaza. Devuelve true si no quedó nada sin subir. */
  async flush() {
    await flushPending();
    await remoteWriteQueue;
    return !meta.dirty && !conflict;
  },

  /** Información del conflicto vigente (o null) para el diálogo de resolución. */
  getConflict() {
    if (!conflict) return null;
    return {
      remoteDoc: conflict.remoteDoc ? JSON.parse(JSON.stringify(conflict.remoteDoc)) : null,
      remoteUpdatedAt: conflict.remoteUpdatedAt,
      remoteLastUpdated: conflict.remoteDoc?.lastUpdated ?? null,
      localDoc: this.exportData(),
      localLastUpdated: doc?.lastUpdated ?? null,
      copyKey: conflict.copyKey,
      copySaved: conflict.copySaved,
    };
  },

  /** choice:
   * - 'cloud': descarta la versión local (queda su copia de conflicto) y deja la caché con la
   *   versión de la nube. Devuelve { reload: true }: quien llama debe recargar la app.
   * - 'local': la versión de este dispositivo sobrescribe la nube (la de la nube queda como
   *   copia de conflicto). Si alguien vuelve a escribir entretanto, habrá un nuevo conflicto.
   * - 'later': no cambia nada (sigue en conflicto, guardando solo local). */
  async resolveConflict(choice) {
    if (!conflict) return { ok: true, reload: false };
    const current = conflict;
    if (choice === 'cloud') {
      const copySaved = saveConflictCopy(current.copyKey, 'dispositivo', doc, doc?.lastUpdated);
      stopUploads();
      if (current.remoteDoc) {
        writeLocalCache(current.remoteDoc);
        persistMeta({
          baseUpdatedAt: current.remoteUpdatedAt, dirty: false, forceNext: false, conflictKey: null, seedOnly: false,
        });
      } else {
        // La nube fue restablecida: sin caché ni base, la próxima carga vuelve a sembrar.
        removeLocalCache();
        persistMeta({ ...defaultMeta() });
      }
      conflict = null;
      frozen = true;
      setSyncStatus({ state: 'synced', pending: 0, lastError: null });
      return { ok: true, reload: true, copySaved };
    }
    if (choice === 'local') {
      if (current.remoteDoc) {
        saveConflictCopy(current.copyKey, 'nube', current.remoteDoc, current.remoteUpdatedAt);
      }
      persistMeta({ baseUpdatedAt: current.remoteUpdatedAt, dirty: true, conflictKey: null });
      conflict = null;
      if (doc) pendingJson = JSON.stringify(doc);
      await this.flush();
      return { ok: !conflict, reload: false };
    }
    return { ok: true, reload: false };
  },

  /** La sesión terminó (cerrada aquí o en otra pestaña, o expiró sin poder renovarse): se
   * detienen las subidas; los cambios siguen guardándose localmente con `dirty`. */
  handleSessionEnded() {
    if (authLost) return;
    markSyncError(syncError('La sesión terminó.', { isAuthError: true }));
  },

  /** 'json' (fila única en app_data) o 'tables' (tablas relacionales). */
  getStorageMode() {
    return storageMode;
  },

  /** Antes de cambiar de modo (core/migrate-to-tables.js): sube lo pendiente y exige un estado
   * consolidado. Devuelve { ok, code, doc, mode }; `code`: no-user | no-doc | stale | conflict |
   * auth | pending. */
  async prepareModeSwitch() {
    if (!currentUserId) return { ok: false, code: 'no-user' };
    if (!doc) return { ok: false, code: 'no-doc' };
    await this.flush();
    let code = null;
    if (stale) code = 'stale';
    else if (conflict) code = 'conflict';
    else if (authLost) code = 'auth';
    else if (meta.dirty || pendingCount() > 0) code = 'pending';
    if (code) return { ok: false, code };
    return { ok: true, doc: this.exportData(), mode: storageMode };
  },

  /** Tras cambiar `storage_mode` en la nube: este dispositivo deja de escribir y descarta caché,
   * metadatos y outbox (el estado vigente se vuelve a leer del nuevo origen). Quien llama debe
   * recargar la app. */
  completeModeSwitch(mode) {
    stopUploads();
    frozen = true;
    storageMode = mode === 'tables' ? 'tables' : 'json';
    writeCachedMode(storageMode);
    resetOutbox();
    snapshot = null;
    removeLocalCache();
    try {
      localStorage.removeItem(metaStorageKey());
    } catch (error) {
      console.error('StorageService: no se pudieron eliminar los metadatos', error);
    }
    meta = defaultMeta();
    setSyncStatus({ state: 'synced', pending: 0, lastError: null });
    return true;
  },

  getLastUpdated() {
    return doc ? doc.lastUpdated : null;
  },

  getSyncStatus() {
    return { ...syncStatus, dirty: Boolean(meta.dirty), pendingChanges: this.getPendingChanges() };
  },

  /** Cambios que viven solo en este dispositivo (aún no confirmados por la nube): filas del outbox en
   * modo tablas, o 1 si hay una subida pendiente/en curso. 0 cuando todo está sincronizado, y también
   * en una pestaña desactualizada o congelada (sus cambios ya los tiene otra pestaña o se descartaron). */
  getPendingChanges() {
    if (!doc || stale || frozen) return 0;
    const rows = storageMode === 'tables' ? TableBackend.countChanges(outbox) : 0;
    if (rows > 0) return rows;
    return meta.dirty || pendingCount() > 0 ? 1 : 0;
  },

  hasPendingChanges() {
    return this.getPendingChanges() > 0;
  },
};

export default StorageService;
