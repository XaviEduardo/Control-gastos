// Suite table-storage: StorageService en MODO TABLAS (storage_meta.storage_mode='tables') contra el
// Supabase falso. Outbox persistido, empuje antes de leer, reintentos, dos dispositivos, clear,
// importación, migraciones y que el modo JSON no cambie. run.sh genera storage_N.js (instancias aisladas).
import { cloud } from './supabaseClient.js';
import { emptyAccount, emptyCatalogs, canReplaceAccount } from '../js/services/accountDataService.js';
import { uid, makeRichDoc } from './rich-doc.mjs';

let timers = []; let tid = 0;
globalThis.setTimeout = (fn, ms) => { tid += 1; timers.push({ id: tid, fn, ms }); return tid; };
globalThis.clearTimeout = (id) => { timers = timers.filter((t) => t.id !== id); };
globalThis.navigator = { onLine: true };
globalThis.console = { error() {}, log: print };
async function settle() { for (let i = 0; i < 400; i += 1) await Promise.resolve(); }
async function runTimers() { await settle(); while (timers.length) { const t = timers.shift(); t.fn(); await settle(); } }
function makeLS() {
  const m = new Map();
  return { m, getItem: (k) => (m.has(k) ? m.get(k) : null), setItem(k, v) { m.set(k, String(v)); }, removeItem: (k) => { m.delete(k); }, key: (i) => [...m.keys()][i] ?? null, get length() { return m.size; } };
}
function makeTarget() { const l = {}; return { visibilityState: 'visible', addEventListener(e, f) { (l[e] ||= []).push(f); }, fire(e, ev) { (l[e] || []).forEach((f) => f(ev || {})); } }; }

const U = 'aaaaaaaa-0000-4000-8000-00000000000a';
const U2 = 'bbbbbbbb-0000-4000-8000-00000000000b';
globalThis.__ctx = {};
let instN = 0;
const devices = {};
const device = (name) => (devices[name] ||= { ls: makeLS() });
async function boot(devName, { init = true, user = U, seed, session = true } = {}) {
  instN += 1;
  const dev = device(devName);
  const ctx = { ls: dev.ls, win: makeTarget(), doc: makeTarget() };
  globalThis.__ctx[instN] = ctx;
  const S = (await import(`./storage_${instN}.js`)).default;
  const ev = await import(`./events_${instN}.js`);
  const events = [];
  ['sync:conflict', 'sync:error', 'sync:auth', 'sync:remote-changed', 'sync:stale'].forEach((t) => ev.on(t, () => events.push(t)));
  cloud.session = session ? { user: { id: user } } : null;
  S.setUserId(user);
  const defaultSeed = () => ({
    settings: { currency: 'MXN' },
    expenseCategories: [{ id: uid(10), name: 'Mandado', icon: '', status: 'active' }, { id: uid(11), name: 'Renta', icon: '', status: 'active' }],
    incomeTypes: [{ id: uid(1), name: 'Sueldo', status: 'active' }],
    incomes: [
      { id: uid(60), description: 'Quincena', incomeTypeId: uid(1), amount: 100, date: '2026-03-01', frequency: 'once', notes: '', createdAt: '2026-03-01T00:00:00.000Z', updatedAt: '2026-03-01T00:00:00.000Z' },
      { id: uid(61), description: 'Extra', incomeTypeId: uid(1), amount: 50.5, date: '2026-03-02', frequency: 'once', notes: '', createdAt: '2026-03-01T00:00:00.000Z', updatedAt: '2026-03-01T00:00:00.000Z' },
    ],
  });
  if (init) await S.init(seed || defaultSeed); else await S.load();
  await settle();
  return { S, ctx, events, dev };
}
let fails = 0; let passes = 0;
function check(label, cond, extra) { if (cond) passes += 1; else { print(`FAIL ${label}${extra ? ` | ${extra}` : ''}`); fails += 1; } }
const rows = (t, user = U) => [...(cloud.tables.get(t)?.values() || [])].filter((r) => r.user_id === user);
const live = (t, user = U) => rows(t, user).filter((r) => !r.deleted_at);
const ids = (t) => live(t).map((r) => r.id).sort().join(',');
const writes = (from = 0) => cloud.tlog.slice(from).filter((e) => e.op !== 'select');
const metaOf = (dev, user = U) => JSON.parse(dev.ls.getItem(`control-gastos:meta:${user}`) || 'null');
const outboxOf = (dev, user = U) => JSON.parse(dev.ls.getItem(`control-gastos:outbox:${user}`) || 'null');
const income = (n, extra = {}) => ({ id: uid(n), description: `Ingreso ${n}`, incomeTypeId: uid(1), amount: n, date: '2026-03-03', frequency: 'once', notes: '', createdAt: '2026-03-03T00:00:00.000Z', updatedAt: '2026-03-03T00:00:00.000Z', ...extra });
function reset({ mode = 'tables' } = {}) {
  cloud.rows.clear(); cloud.tables.clear(); cloud.tablesEnabled = true; cloud.down = false; cloud.tlog = []; cloud.tfail = null; cloud.missing = null; cloud.log = [];
  cloud.session = { user: { id: U } }; Object.keys(devices).forEach((k) => delete devices[k]); timers = [];
  if (mode) cloud.tables.set('storage_meta', new Map([[U, { user_id: U, storage_mode: mode, doc_version: 8, counts: {}, created_at: 'x', updated_at: 'x' }]]));
}

// ---------- primer uso en modo tablas ----------
print('--- T1 primer uso');
{
  reset();
  const { S, dev } = await boot('laptop'); await runTimers();
  check('T1 modo tablas', S.getStorageMode() === 'tables');
  check('T1 categorías e ingresos en tablas', ids('expense_categories') === `${uid(10)},${uid(11)}` && ids('incomes') === `${uid(60)},${uid(61)}` && live('user_settings').length === 1);
  check('T1 nada en app_data', cloud.rows.size === 0 && cloud.log.length === 0);
  check('T1 estado synced y sin pendientes', S.getSyncStatus().state === 'synced' && metaOf(dev).dirty === false && outboxOf(dev) === null);
  check('T1 doc_version en storage_meta', cloud.tables.get('storage_meta').get(U).doc_version >= 8);
  check('T1 modo cacheado', dev.ls.getItem(`control-gastos:mode:${U}`) === 'tables');
}

// ---------- debounce y solo lo modificado ----------
print('--- T2 debounce / diferencias');
{
  reset();
  const { S } = await boot('laptop'); await runTimers();
  let from = cloud.tlog.length;
  for (let i = 0; i < 5; i += 1) S.set('incomes', [...S.get('incomes'), income(100 + i)]);
  check('T2 estado syncing antes del timer', S.getSyncStatus().state === 'syncing');
  await runTimers();
  const ups = writes(from);
  check('T2 5 cambios = 1 upsert de 5 filas', ups.length === 1 && ups[0].table === 'incomes' && ups[0].n === 5, JSON.stringify(ups));
  from = cloud.tlog.length;
  const next = S.get('incomes').map((i) => (i.id === uid(60) ? { ...i, amount: 999 } : i));
  S.set('incomes', next); await runTimers();
  const w = writes(from);
  check('T2 editar una fila = 1 fila subida', w.length === 1 && w[0].n === 1 && live('incomes').find((r) => r.id === uid(60)).amount === 999);
  from = cloud.tlog.length;
  S.setSettings({ currency: 'USD', reportsMonth: 4 }); await runTimers();
  const ws = writes(from);
  check('T2 setSettings solo toca user_settings', ws.length === 1 && ws[0].table === 'user_settings' && live('user_settings')[0].currency === 'USD' && live('user_settings')[0].extra.reportsMonth === 4);
  from = cloud.tlog.length;
  S.set('incomes', S.get('incomes').filter((i) => i.id !== uid(61))); await runTimers();
  check('T2 borrar = borrado suave', rows('incomes').find((r) => r.id === uid(61)).deleted_at && !ids('incomes').includes(uid(61)));
  const reload = await boot('laptop', { init: false }); await runTimers();
  check('T2 recarga: el borrado se respeta', !reload.S.get('incomes').some((i) => i.id === uid(61)) && reload.S.get('incomes').length === 6);
}

// ---------- offline -> outbox persistido -> recarga; empuje antes de leer ----------
print('--- T3 offline / outbox / empuje previo');
{
  reset();
  let { S, dev } = await boot('movil'); await runTimers();
  cloud.down = true;
  S.set('incomes', [...S.get('incomes'), income(120)]);
  S.set('expenseCategories', S.get('expenseCategories').map((c) => (c.id === uid(11) ? { ...c, name: 'Renta casa' } : c)));
  await runTimers();
  check('T3 estado offline', S.getSyncStatus().state === 'offline');
  check('T3 cambios pendientes contados (2 filas) y aviso activo', S.getPendingChanges() === 2 && S.getSyncStatus().pendingChanges === 2 && S.hasPendingChanges() === true);
  check('T3 outbox persistido con ids', outboxOf(dev) && Object.keys(outboxOf(dev).items.incomes).join() === uid(120) && Object.keys(outboxOf(dev).items.expenseCategories).join() === uid(11));
  check('T3 dirty persistido y nube sin cambios', metaOf(dev).dirty === true && !ids('incomes').includes(uid(120)));
  cloud.down = false; cloud.tlog = [];
  ({ S } = await boot('movil', { init: false })); await runTimers();
  const firstSelectIdx = cloud.tlog.findIndex((e) => e.op === 'select' && e.table === 'incomes');
  const firstWriteIdx = cloud.tlog.findIndex((e) => e.op === 'upsert' && e.table === 'incomes');
  check('T3 se empuja el outbox ANTES de leer', firstWriteIdx >= 0 && firstWriteIdx < firstSelectIdx, `${firstWriteIdx} ${firstSelectIdx}`);
  check('T3 cambios subidos y conservados', ids('incomes').includes(uid(120)) && live('expense_categories').find((r) => r.id === uid(11)).name === 'Renta casa' && S.get('incomes').some((i) => i.id === uid(120)));
  check('T3 sin pendientes tras sincronizar: sin falso aviso', S.getPendingChanges() === 0 && S.hasPendingChanges() === false);
  check('T3 outbox vacío tras subir', outboxOf(dev) === null && metaOf(dev).dirty === false && S.getSyncStatus().state === 'synced');
}

print('--- T4 reintento en evento online');
{
  reset();
  const { S, ctx, dev } = await boot('movil'); await runTimers();
  cloud.down = true;
  S.set('incomes', [...S.get('incomes'), income(130)]); await runTimers();
  cloud.down = false;
  ctx.win.fire('online'); await runTimers();
  check('T4 subido tras online', ids('incomes').includes(uid(130)) && metaOf(dev).dirty === false && outboxOf(dev) === null);
}

// ---------- fallo de servidor: se conserva y se reintenta ----------
print('--- T5 error de servidor');
{
  reset();
  const { S, ctx, dev, events } = await boot('laptop'); await runTimers();
  let failing = true;
  cloud.tfail = (op, table) => (failing && op === 'upsert' && table === 'incomes' ? { data: null, error: { code: '', message: 'server exploded' }, status: 500 } : null);
  S.set('incomes', [...S.get('incomes'), income(140)]); await runTimers();
  check('T5 estado error y evento', S.getSyncStatus().state === 'error' && events.includes('sync:error'));
  check('T5 outbox intacto', metaOf(dev).dirty === true && Object.keys(outboxOf(dev).items.incomes).join() === uid(140));
  failing = false;
  ctx.doc.visibilityState = 'visible'; ctx.doc.fire('visibilitychange'); await runTimers();
  check('T5 reintento al volver a visible', ids('incomes').includes(uid(140)) && S.getSyncStatus().state === 'synced');
}

// ---------- dos dispositivos ----------
print('--- T6 dos dispositivos');
{
  reset();
  const lap = await boot('laptop'); await runTimers();
  let mov = await boot('movil'); await runTimers();
  check('T6 el móvil ve el seed de la laptop', mov.S.get('incomes').length === 2);
  cloud.down = true;
  mov.S.set('incomes', mov.S.get('incomes').map((i) => (i.id === uid(60) ? { ...i, description: 'editado en móvil' } : i))); await runTimers();
  cloud.down = false;
  lap.S.set('incomes', lap.S.get('incomes').map((i) => (i.id === uid(61) ? { ...i, description: 'editado en laptop' } : i))); await runTimers();
  mov = await boot('movil', { init: false }); await runTimers();
  const byId = Object.fromEntries(mov.S.get('incomes').map((i) => [i.id, i.description]));
  check('T6 sin conflicto: se conservan ambas ediciones', byId[uid(60)] === 'editado en móvil' && byId[uid(61)] === 'editado en laptop' && mov.S.getSyncStatus().state === 'synced' && mov.S.getConflict() === null);
  check('T6 sin eventos de conflicto', !mov.events.includes('sync:conflict'));
  // aviso de cambio remoto al volver a visible
  lap.S.set('incomes', [...lap.S.get('incomes'), income(150)]); await runTimers();
  mov.ctx.doc.visibilityState = 'visible'; mov.ctx.doc.fire('visibilitychange'); await runTimers();
  check('T6 aviso sync:remote-changed al volver a visible', mov.events.includes('sync:remote-changed'));
  // si no hay cambios remotos, no hay aviso
  const quiet = await boot('tablet', { init: false }); await runTimers();
  quiet.ctx.doc.fire('visibilitychange'); await runTimers();
  check('T6 sin cambios remotos no hay aviso', !quiet.events.includes('sync:remote-changed'));
}

print('--- T7 resume con pendientes: empuja y luego lee');
{
  reset();
  const { S, ctx, events } = await boot('movil'); await runTimers();
  cloud.down = true;
  S.set('incomes', [...S.get('incomes'), income(160)]); await runTimers();
  cloud.down = false; cloud.tlog = [];
  ctx.doc.visibilityState = 'visible'; ctx.doc.fire('visibilitychange'); await runTimers();
  const iw = cloud.tlog.findIndex((e) => e.op === 'upsert' && e.table === 'incomes');
  const ir = cloud.tlog.findIndex((e) => e.op === 'select' && e.table === 'incomes');
  check('T7 push antes de la lectura', iw >= 0 && ir > iw);
  check('T7 lo propio no se anuncia como cambio remoto', !events.includes('sync:remote-changed') && ids('incomes').includes(uid(160)));
}

// ---------- dos usuarios aislados ----------
print('--- T8 dos usuarios');
{
  reset();
  cloud.tables.get('storage_meta').set(U2, { user_id: U2, storage_mode: 'tables', doc_version: 8, counts: {}, created_at: 'x', updated_at: 'x' });
  const a = await boot('compartido', { user: U }); await runTimers();
  a.S.set('incomes', [...a.S.get('incomes'), income(170)]); await runTimers();
  const b = await boot('compartido', { user: U2, seed: () => ({ settings: { currency: 'EUR' }, incomeTypeId: [] , incomeTypes: [{ id: uid(900), name: 'Solo B', status: 'active' }] }) }); await runTimers();
  check('T8 usuario B no ve lo de A', b.S.get('incomes').length === 0 && b.S.get('incomeTypes').length === 1 && b.S.getSettings().currency === 'EUR');
  check('T8 filas separadas por user_id', live('incomes', U).length === 3 && live('incomes', U2).length === 0 && live('income_types', U2).length === 1 && live('income_types', U).length === 1);
  check('T8 cachés/outbox separados', device('compartido').ls.getItem(`control-gastos:data:${U}`) && device('compartido').ls.getItem(`control-gastos:data:${U2}`));
  const a2 = await boot('compartido', { user: U, init: false }); await runTimers();
  check('T8 A sigue con lo suyo', a2.S.get('incomes').length === 3 && a2.S.get('incomeTypes').every((t) => t.id !== uid(900)));
}

// ---------- clear() ----------
print('--- T9 clear');
{
  reset();
  const { S, dev } = await boot('laptop'); await runTimers();
  dev.ls.setItem('cg:appearance', JSON.stringify({ mode: 'dark', palette: 'ocean' }));
  const ok = await S.clear();
  check('T9 clear ok y filas eliminadas', ok === true && rows('incomes').length === 0 && rows('expense_categories').length === 0 && rows('user_settings').length === 0);
  check('T9 meta del modo se conserva', cloud.tables.get('storage_meta').get(U).storage_mode === 'tables');
  check('T9 caché, meta y outbox locales eliminados', dev.ls.getItem(`control-gastos:data:${U}`) === null && outboxOf(dev) === null && dev.ls.getItem(`control-gastos:meta:${U}`) === null);
  check('T9 el espejo de apariencia sigue', dev.ls.getItem('cg:appearance') === '{"mode":"dark","palette":"ocean"}');
  S.set('incomes', [income(1)]);
  check('T9 congelado: no escribe tras clear', rows('incomes').length === 0);
  const again = await boot('laptop'); await runTimers();
  check('T9 tras recargar vuelve a sembrar en tablas', again.S.get('expenseCategories').length === 2 && ids('incomes') === `${uid(60)},${uid(61)}`);
  const failing = await boot('laptop2'); await runTimers();
  cloud.tfail = (op, table) => (op === 'delete' && table === 'expenses' ? { data: null, error: { code: '', message: 'nope' }, status: 500 } : null);
  const bad = await failing.S.clear();
  check('T9 clear fallido conserva todo', bad === false && failing.S.get('incomes').length === 2 && live('incomes').length === 2);
  cloud.tfail = null;
}

// ---------- exportar / importar ----------
print('--- T10 exportar / importar');
{
  reset();
  const { S } = await boot('laptop'); await runTimers();
  const exported = S.exportData();
  check('T10 exportData = mismo JSON de respaldo', exported.version === 9 && Array.isArray(exported.incomes) && exported.incomes.length === 2 && exported.settings.currency === 'MXN');
  const backup = JSON.parse(JSON.stringify(exported));
  backup.incomes = [income(180), income(181)];
  backup.incomeTypes = [{ id: uid(2), name: 'Otro tipo', status: 'active' }];
  backup.incomes.forEach((i) => { i.incomeTypeId = uid(2); });
  S.importData(backup);
  check('T10 importData valida', (() => { try { S.importData({ version: 99, settings: {} }); return false; } catch { return true; } })());
  S.importData(backup);
  await S.flush(); await runTimers();
  check('T10 importar reemplaza: nuevos arriba, viejos borrados suave', ids('incomes') === `${uid(180)},${uid(181)}` && rows('incomes').length === 4 && ids('income_types') === uid(2));
  const reloaded = await boot('laptop', { init: false }); await runTimers();
  check('T10 recarga trae lo importado', reloaded.S.get('incomes').map((i) => i.id).join() === `${uid(180)},${uid(181)}`);
  // respaldo viejo (v1): se migra y se sube
  const old = { version: 1, settings: { currency: 'MXN' }, incomes: [income(190)], incomeTypes: [{ id: uid(1), name: 'Sueldo', status: 'active' }], groceryProducts: [{ id: uid(40), name: 'Tomate', categoryId: uid(20), preferredUnit: 'kg', notes: '', status: 'active' }], groceryCategories: [{ id: uid(20), name: 'Verduras', icon: '', status: 'active' }], stores: [{ id: uid(31), name: 'Super', location: '', notes: '', status: 'active' }] };
  reloaded.S.importData(old);
  await reloaded.S.flush(); await runTimers();
  check('T10 respaldo v1 migrado y subido', reloaded.S.exportData().version === 9 && live('product_variants').length === 1 && live('store_branches').length === 1 && live('store_chains').length === 1 && live('legacy_stores').length === 1);
  check('T10 la versión del documento queda en storage_meta', cloud.tables.get('storage_meta').get(U).doc_version === 9);
}

// ---------- migraciones del documento ensamblado ----------
print('--- T11 migración v7 -> v8 sobre tablas');
{
  reset();
  cloud.tables.get('storage_meta').get(U).doc_version = 7;
  // filas escritas como lo haría la versión 7: sin mandadoCategoryId
  const seedDoc = { settings: { currency: 'MXN' }, expenseCategories: [{ id: uid(10), name: ' MANDADO ', icon: '', status: 'active' }] };
  const B = await import('./table-backend.js');
  await B.pushDiff(U, { settings: {} }, seedDoc);
  const { S } = await boot('laptop', { init: false }); await runTimers();
  check('T11 migración aplicada al documento', S.getSettings().mandadoCategoryId === uid(10) && S.exportData().version === 9);
  check('T11 migración persistida en tablas', live('user_settings')[0].mandado_category_id === uid(10) && cloud.tables.get('storage_meta').get(U).doc_version === 9);
}

// ---------- estado desactualizado, sesión, red ----------
print('--- T12 pestaña desactualizada / sesión / modo offline');
{
  reset();
  const { S, ctx, dev } = await boot('laptop'); await runTimers();
  const from = cloud.tlog.length;
  ctx.win.fire('storage', { key: `control-gastos:data:${U}` });
  check('T12 evento storage = pestaña desactualizada', S.getSyncStatus().state === 'stale');
  S.set('incomes', [...S.get('incomes'), income(200)]); await runTimers();
  check('T12 desactualizada no sube ni toca el outbox', writes(from).length === 0 && outboxOf(dev) === null);
}
{
  reset();
  const { S, dev } = await boot('laptop'); await runTimers();
  cloud.down = true;
  const offline = await boot('laptop', { init: false }); await runTimers();
  check('T12 offline arranca en modo tablas con la caché', offline.S.getStorageMode() === 'tables' && offline.S.get('incomes').length === 2);
  offline.S.set('incomes', [...offline.S.get('incomes'), income(210)]); await runTimers();
  check('T12 offline: cambios al outbox, no a app_data', outboxOf(dev) && cloud.rows.size === 0);
  cloud.down = false;
  const noSession = await boot('laptop', { init: false, session: false }); await runTimers();
  cloud.session = { user: { id: U } };
  check('T12 sin sesión: usa caché y marca auth', noSession.S.getSyncStatus().state === 'auth' && noSession.S.get('incomes').some((i) => i.id === uid(210)));
}

// ---------- el modo JSON no cambia ----------
print('--- T13 modo JSON intacto');
for (const mode of [null, 'json']) {
  reset({ mode });
  const { S, dev } = await boot('laptop'); await runTimers();
  check(`T13(${mode}) modo JSON`, S.getStorageMode() === 'json');
  S.set('incomes', [...S.get('incomes'), income(220)]); await runTimers();
  check(`T13(${mode}) escribe app_data y no las tablas`, cloud.rows.get(U) && cloud.rows.get(U).doc.incomes.length === 3 && writes().every((e) => e.table === 'storage_meta') && !cloud.tables.get('incomes'));
  check(`T13(${mode}) sin outbox`, outboxOf(dev) === null && metaOf(dev).dirty === false);
}
{
  reset({ mode: null }); cloud.tablesEnabled = false;
  const { S } = await boot('laptop'); await runTimers();
  check('T13 sin tablas existentes sigue en JSON', S.getStorageMode() === 'json' && cloud.rows.get(U).doc.incomes.length === 2);
}

// ---------- otro dispositivo migró a tablas / volvió a JSON ----------
print('--- T14 cambio de modo visto desde otro dispositivo');
{
  reset({ mode: 'json' });
  let { S, dev } = await boot('movil'); await runTimers();
  check('T14 empieza en JSON', S.getStorageMode() === 'json');
  cloud.down = true;
  S.set('incomes', [...S.get('incomes'), income(230)]); await runTimers(); // cambio local sin subir
  cloud.down = false;
  // "otro dispositivo" migró: tablas con los datos remotos
  const B = await import('./table-backend.js');
  await B.pushDiff(U, { settings: {} }, cloud.rows.get(U).doc);
  cloud.tables.get('storage_meta').get(U).storage_mode = 'tables';
  ({ S } = await boot('movil', { init: false })); await runTimers();
  check('T14 detecta modo tablas y usa las tablas', S.getStorageMode() === 'tables' && S.get('incomes').length === 2);
  const copies = [...dev.ls.m.keys()].filter((k) => k.startsWith(`control-gastos:conflict:${U}:`));
  check('T14 el cambio local sin subir quedó en una copia', copies.length === 1 && JSON.parse(dev.ls.getItem(copies[0])).doc.incomes.some((i) => i.id === uid(230)));
  // y de vuelta a JSON
  cloud.tables.get('storage_meta').get(U).storage_mode = 'json';
  ({ S } = await boot('movil', { init: false })); await runTimers();
  check('T14 vuelve a JSON', S.getStorageMode() === 'json' && outboxOf(dev) === null);
}

// ---------- autorreparación: la nube perdió el padre de una fila pendiente ----------
print('--- T15 FK huérfana se repara sola');
{
  reset();
  const { S, dev } = await boot('laptop'); await runTimers();
  // La nube pierde el tipo de ingreso (padre) que la caché local da por subido.
  cloud.tables.get('incomes').clear(); cloud.tables.get('income_types').clear();
  S.set('incomes', [...S.get('incomes'), income(300)]); await runTimers();
  check('T15 el tipo de ingreso se volvió a subir', ids('income_types') === uid(1), ids('income_types'));
  check('T15 los ingresos quedaron completos', ids('incomes').split(',').length === 3, ids('incomes'));
  check('T15 sin pendientes ni error', S.getSyncStatus().state === 'synced' && outboxOf(dev) === null, JSON.stringify(S.getSyncStatus()));
}

// Un borrado explícito conserva la cuenta y las unidades, sin resembrar en otro dispositivo.
{
  reset();
  const { S } = await boot('laptop'); await runTimers();
  S.setSettings({ palette: 'indigo', mandadoCategoryId: uid(10), selectedGroceryListId: uid(90) });
  check('T16 bloqueo con cambios pendientes', !canReplaceAccount(S.getSyncStatus()));
  await runTimers();
  check('T16 permite borrado sincronizado', canReplaceAccount(S.getSyncStatus()));
  const backup = S.exportData();
  check('T16 ejemplos solo para catálogos vacíos', emptyCatalogs(backup).join() === 'groceryCategories');
  S.importData(emptyAccount(backup));
  check('T16 borrado confirmado', await S.flush());
  const { S: mobile } = await boot('movil'); await runTimers();
  check('T16 sin registros de ejemplo', mobile.get('incomes').length === 0 && emptyCatalogs(mobile.exportData()).length === 3);
  check('T16 conserva unidades y preferencias', mobile.get('units').length > 0 && mobile.getSettings().palette === 'indigo');
  check('T16 sin vínculos rotos', !mobile.getSettings().mandadoCategoryId && !mobile.getSettings().selectedGroceryListId);
  check('T16 respaldo intacto', backup.incomes.length === 2 && backup.settings.mandadoCategoryId === uid(10));
  for (const state of ['offline', 'auth', 'stale', 'conflict', 'error', 'syncing', 'idle']) {
    check('T16 bloquea ' + state, !canReplaceAccount({ state }));
  }
}

// Catálogo y compra en dispositivos distintos, con una recarga sin conexión.
{
  reset();
  const desk = await boot('escritorio'); await runTimers();
  desk.S.importData(makeRichDoc()); await desk.S.flush();
  const phone = await boot('telefono'); await runTimers();
  cloud.down = true;
  phone.S.set('groceryListItems', phone.S.get('groceryListItems').map(row =>
    row.id === uid(81) ? { ...row, purchased: true, actualPrice: 23.75 } : row));
  await runTimers();
  check('T17 compra sin conexión pendiente', phone.S.getPendingChanges() === 1);
  const offline = await boot('telefono', { init: false }); await runTimers();
  check('T17 mantiene el carrito al recargar sin red', offline.S.get('groceryListItems').find(row => row.id === uid(81))?.actualPrice === 23.75);
  cloud.down = false;
  desk.S.set('productVariants', desk.S.get('productVariants').map(row =>
    row.id === uid(50) ? { ...row, barcode: '012345678905' } : row));
  await desk.S.flush();
  const back = await boot('telefono', { init: false }); await runTimers();
  check('T17 baja la presentación con ceros iniciales', back.S.get('productVariants').find(row => row.id === uid(50))?.barcode === '012345678905');
  check('T17 sin pendientes al reconectar', back.S.getPendingChanges() === 0);
  const fresh = await boot('escritorio', { init: false }); await runTimers();
  const items = fresh.S.get('groceryListItems').filter(row => row.id === uid(81));
  check('T17 una sola compra en escritorio', items.length === 1 && items[0].purchased && items[0].actualPrice === 23.75);
}

print(`RESULT pass=${passes} fail=${fails}`);
