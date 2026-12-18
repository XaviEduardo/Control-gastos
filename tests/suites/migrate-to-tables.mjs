// Suite migrate-to-tables: js/core/migrate-to-tables.js con un StorageService real (modo JSON) y el
// Supabase falso con tablas. Éxito con verificación, fallos que NO cambian el modo, tablas
// inexistentes, reintento idempotente y volver a JSON reconstruyendo el mismo documento.
import { cloud } from './supabaseClient.js';
import { migrateToTables, revertToJson, findDocumentProblems, NO_TABLES_MESSAGE } from './migrate-to-tables.js';
import * as B from './table-backend.js';
import { makeRichDoc, uid } from './rich-doc.mjs';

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
async function boot(devName, { init = true, user = U } = {}) {
  instN += 1;
  const dev = device(devName);
  const ctx = { ls: dev.ls, win: makeTarget(), doc: makeTarget() };
  globalThis.__ctx[instN] = ctx;
  const S = (await import(`./storage_${instN}.js`)).default;
  cloud.session = { user: { id: user } };
  S.setUserId(user);
  if (init) await S.init(() => ({ settings: { currency: 'MXN' } })); else await S.load();
  await settle();
  return { S, ctx, dev };
}
async function bootRich(devName = 'laptop', doc = makeRichDoc(), user = U) {
  const b = await boot(devName, { user });
  b.S.importData(doc);
  await b.S.flush(); await runTimers();
  return b;
}
let fails = 0; let passes = 0;
function check(label, cond, extra) { if (cond) passes += 1; else { print(`FAIL ${label}${extra ? ` | ${extra}` : ''}`); fails += 1; } }
const rows = (t, user = U) => [...(cloud.tables.get(t)?.values() || [])].filter((r) => r.user_id === user);
const live = (t, user = U) => rows(t, user).filter((r) => !r.deleted_at);
const metaRow = (user = U) => cloud.tables.get('storage_meta')?.get(user) || null;
const clone = (v) => JSON.parse(JSON.stringify(v));
function reset() {
  cloud.rows.clear(); cloud.tables.clear(); cloud.tablesEnabled = true; cloud.down = false; cloud.tlog = []; cloud.tfail = null; cloud.tmutate = null; cloud.missing = null; cloud.log = [];
  cloud.session = { user: { id: U } }; Object.keys(devices).forEach((k) => delete devices[k]); timers = [];
}
const tablesTouched = () => cloud.tlog.filter((e) => e.op !== 'select' && e.table !== 'storage_meta');

// ---------- éxito ----------
print('--- M1 éxito con verificación');
{
  reset();
  const { S, dev } = await bootRich();
  dev.ls.setItem('cg:appearance', '{"mode":"dark"}');
  const original = S.exportData();
  const appDataBefore = JSON.stringify(cloud.rows.get(U));
  const steps = [];
  const noBackup = await migrateToTables({ storage: S, userId: U, backupDownloaded: false });
  check('M1 sin respaldo no avanza', noBackup.ok === false && noBackup.code === 'backup' && metaRow() === null && tablesTouched().length === 0);
  const res = await migrateToTables({ storage: S, userId: U, backupDownloaded: true, onProgress: (m) => steps.push(m) });
  check('M1 migración ok', res.ok === true, JSON.stringify(res));
  check('M1 progreso informado', steps.length >= 4 && /tablas/i.test(steps[0]));
  check('M1 conteos por colección', res.counts.incomes === 2 && res.counts.expenses === 3 && res.counts.prices === 2 && res.counts.groceryListItems === 2 && res.counts.productVariants === 3);
  check('M1 sumas de montos', res.cents.incomes === 1280050 && res.cents.expenses === 744234 && res.cents.prices === 4325 && res.cents.groceryListItems === 3775);
  check('M1 tablas llenas', live('incomes').length === 2 && live('expenses').length === 3 && live('prices').length === 2 && live('user_settings').length === 1 && live('store_branches').length === 2 && live('legacy_stores').length === 1);
  check('M1 storage_meta', metaRow().storage_mode === 'tables' && metaRow().doc_version === 9 && metaRow().migrated_at && metaRow().counts.expenses === 3);
  check('M1 app_data NO se borra ni cambia', JSON.stringify(cloud.rows.get(U)) === appDataBefore);
  check('M1 catálogos sembrados', live('units').length === 7 && live('payment_methods').length === 2 && live('payment_methods').map((r) => r.name).sort().join() === 'Transferencia,efectivo');
  check('M1 StorageService ya en modo tablas y sin escribir', S.getStorageMode() === 'tables' && (S.set('incomes', []), live('incomes').length === 2));
  check('M1 caché y outbox locales limpios', dev.ls.getItem(`control-gastos:data:${U}`) === null && dev.ls.getItem(`control-gastos:outbox:${U}`) === null && dev.ls.getItem(`control-gastos:mode:${U}`) === 'tables');
  check('M1 el tema local no se toca', dev.ls.getItem('cg:appearance') === '{"mode":"dark"}');
  const again = await migrateToTables({ storage: S, userId: U, backupDownloaded: true });
  check('M1 migrar de nuevo = ya migrado', again.ok === false && again.code === 'already');
  const after = await boot('laptop', { init: false }); await runTimers();
  check('M1 tras recargar se usa el modo tablas con el mismo documento', after.S.getStorageMode() === 'tables' && B.compareDocuments(original, after.S.exportData()).length === 0);
  check('M1 el documento recargado conserva orden y ausentes', JSON.stringify(after.S.get('incomes').map((i) => i.id)) === JSON.stringify(original.incomes.map((i) => i.id)) && !('dueDay' in after.S.get('incomes')[1]));
}

// ---------- fallos de verificación: NO cambian el modo ----------
print('--- M2 verificación falla');
{
  reset();
  const { S } = await bootRich();
  cloud.tfail = (op, table) => (op === 'upsert' && table === 'prices' ? { data: null, error: null, status: 201 } : null); // "éxito" que no guarda
  const res = await migrateToTables({ storage: S, userId: U, backupDownloaded: true });
  check('M2 conteo distinto -> falla', res.ok === false && res.code === 'verify' && res.details.some((d) => /prices: documento 2 filas, tablas 0/.test(d)), JSON.stringify(res.details));
  check('M2 no cambia el modo', metaRow() === null && S.getStorageMode() === 'json' && live('incomes').length === 2);
  check('M2 el usuario puede seguir editando (sin congelar)', (S.set('incomes', [...S.get('incomes')]), true) && S.getSyncStatus().state !== 'stale');
  cloud.tfail = null;
  cloud.tables.clear();
  cloud.tmutate = (table, row) => { if (table === 'expenses' && row.id === uid(62)) row.amount += 1; };
  const sums = await migrateToTables({ storage: S, userId: U, backupDownloaded: true });
  check('M2 suma distinta -> falla con detalle', sums.ok === false && sums.code === 'verify' && sums.details.some((d) => /suma de montos documento 7442\.34, tablas 7443\.34/.test(d)), JSON.stringify(sums.details));
  check('M2 sigue sin cambiar el modo', metaRow() === null && S.getStorageMode() === 'json');
  cloud.tmutate = null;
  const ok = await migrateToTables({ storage: S, userId: U, backupDownloaded: true });
  check('M2 al corregirse, reintentar funciona (sin duplicados)', ok.ok === true && live('expenses').length === 3 && rows('expenses').length === 3);
}

// ---------- tablas inexistentes ----------
print('--- M3 tablas inexistentes');
{
  reset();
  const { S } = await bootRich();
  cloud.tablesEnabled = false;
  const res = await migrateToTables({ storage: S, userId: U, backupDownloaded: true });
  check('M3 mensaje claro', res.ok === false && res.code === 'no-tables' && res.message === NO_TABLES_MESSAGE && /supabase\/schema-tables\.sql/.test(res.message) && /SQL Editor/.test(res.message));
  check('M3 no cambia nada', S.getStorageMode() === 'json' && tablesTouched().length === 0 && rows('incomes').length === 0);
  cloud.tablesEnabled = true; cloud.missing = new Set(['payment_methods']);
  const partial = await migrateToTables({ storage: S, userId: U, backupDownloaded: true });
  check('M3 tabla faltante concreta', partial.ok === false && partial.code === 'no-tables' && partial.details.join() === 'payment_methods' && tablesTouched().length === 0);
  cloud.missing = null; cloud.down = true;
  const offline = await migrateToTables({ storage: S, userId: U, backupDownloaded: true });
  check('M3 sin red: error claro, sin cambios', offline.ok === false && offline.code === 'error' && S.getStorageMode() === 'json');
}

// ---------- reintento idempotente ----------
print('--- M4 reintento idempotente');
{
  reset();
  const { S } = await bootRich();
  let failures = 1;
  cloud.tfail = (op, table) => (op === 'upsert' && table === 'payment_methods' && failures-- > 0 ? { data: null, error: { code: '', message: 'boom' }, status: 500 } : null);
  const first = await migrateToTables({ storage: S, userId: U, backupDownloaded: true });
  check('M4 fallo a mitad: no cambia el modo', first.ok === false && first.code === 'error' && metaRow() === null && S.getStorageMode() === 'json');
  check('M4 las tablas quedaron parcialmente llenas', live('expenses').length === 3);
  cloud.tlog = [];
  const second = await migrateToTables({ storage: S, userId: U, backupDownloaded: true });
  check('M4 el reintento termina', second.ok === true && metaRow().storage_mode === 'tables');
  const docUpserts = cloud.tlog.filter((e) => e.op === 'upsert' && !['units', 'payment_methods', 'storage_meta'].includes(e.table));
  check('M4 el reintento no vuelve a subir filas iguales', docUpserts.length === 0, JSON.stringify(docUpserts));
  check('M4 sin duplicados', rows('incomes').length === 2 && rows('expenses').length === 3 && rows('units').length === 7 && rows('payment_methods').length === 2);
}

// ---------- precondiciones ----------
print('--- M5 precondiciones');
{
  reset();
  const { S, ctx } = await bootRich();
  const server = cloud.rows.get(U).doc;
  cloud.serverWrite(U, { ...server, incomes: [] }); // otro dispositivo escribe
  S.set('incomes', [...S.get('incomes')]); await runTimers();
  const conflict = await migrateToTables({ storage: S, userId: U, backupDownloaded: true });
  check('M5 conflicto pendiente bloquea', conflict.ok === false && conflict.code === 'conflict' && metaRow() === null);
  const tabs = await bootRich('movil2');
  tabs.ctx.win.fire('storage', { key: `control-gastos:data:${U}` });
  const stale = await migrateToTables({ storage: tabs.S, userId: U, backupDownloaded: true });
  check('M5 pestaña desactualizada bloquea', stale.ok === false && stale.code === 'stale');
  reset();
  const dup = makeRichDoc(); dup.incomes.push({ ...dup.incomes[0] });
  const bad = await bootRich('laptop', dup);
  const invalid = await migrateToTables({ storage: bad.S, userId: U, backupDownloaded: true });
  check('M5 ids repetidos bloquean antes de subir', invalid.ok === false && invalid.code === 'invalid-doc' && /id repetido/.test(invalid.details[0]) && tablesTouched().length === 0);
  check('findDocumentProblems', findDocumentProblems({ incomes: [{ id: 'a' }, { id: 'a' }, { name: 'x' }, null], expenses: 'no' }).length === 4 && findDocumentProblems(makeRichDoc()).length === 0);
}
{
  reset();
  const { S } = await bootRich();
  let once = true;
  cloud.tfail = (op, table) => { if (once && op === 'select' && table === 'expenses' && cloud.tlog.length > 40) { once = false; S.set('incomes', [...S.get('incomes'), { id: uid(777), description: 'tarde', incomeTypeId: uid(1), amount: 1, date: '2026-03-03', frequency: 'once', notes: '' }]); } return null; };
  const res = await migrateToTables({ storage: S, userId: U, backupDownloaded: true });
  check('M5 edición durante la migración: no cambia el modo', res.ok === false && res.code === 'changed' && metaRow() === null && S.getStorageMode() === 'json');
  cloud.tfail = null;
  await S.flush(); await runTimers();
  const retry = await migrateToTables({ storage: S, userId: U, backupDownloaded: true });
  check('M5 y al reintentar incluye la edición', retry.ok === true && live('incomes').length === 3);
}

// ---------- ids legados ----------
print('--- M6 ids legados');
{
  reset();
  const legacy = makeRichDoc();
  const swap = { [uid(11)]: 'cat-mandado', [uid(62)]: 'exp-renta', [uid(60)]: 'inc-1' };
  const text = JSON.stringify(legacy);
  const replaced = JSON.parse(Object.entries(swap).reduce((t, [from, to]) => t.split(from).join(to), text));
  const { S } = await bootRich('laptop', replaced);
  const res = await migrateToTables({ storage: S, userId: U, backupDownloaded: true });
  check('M6 migra con ids no UUID', res.ok === true, JSON.stringify(res));
  check('M6 todas las filas con uuid y FK consistentes', live('expenses').every((r) => /^[0-9a-f-]{36}$/.test(r.id)) && live('expenses').find((r) => r.description === 'Mandado semanal').category_id === live('expense_categories').find((r) => r.name === 'Mandado').id);
  const after = await boot('laptop', { init: false }); await runTimers();
  check('M6 ids originales recuperados', B.compareDocuments(replaced, after.S.exportData()).length === 0, JSON.stringify(B.compareDocuments(replaced, after.S.exportData()))); check('M6 ids originales recuperados (categoría)', after.S.get('expenseCategories').some((c) => c.id === 'cat-mandado') && after.S.getSettings().mandadoCategoryId === 'cat-mandado');
}

// ---------- volver a JSON ----------
print('--- M7 volver a JSON');
{
  reset();
  const { S } = await bootRich();
  await migrateToTables({ storage: S, userId: U, backupDownloaded: true });
  const t = await boot('laptop', { init: false }); await runTimers();
  t.S.set('expenses', [...t.S.get('expenses'), { id: uid(301), description: 'creado en tablas', categoryId: uid(10), amount: 12.34, date: '2026-03-10', frequency: 'once', paymentMethod: '', notes: '' }]);
  t.S.setSettings({ currency: 'USD' });
  await t.S.flush(); await runTimers();
  const inTables = t.S.exportData();
  check('M7 en modo tablas: la edición está en tablas, no en app_data', live('expenses').length === 4 && !JSON.stringify(cloud.rows.get(U).doc).includes('creado en tablas'));
  const notTables = await revertToJson({ storage: { getStorageMode: () => 'json' }, userId: U });
  check('M7 revertir fuera del modo tablas se rechaza', notTables.ok === false && notTables.code === 'not-tables');
  const steps = [];
  const res = await revertToJson({ storage: t.S, userId: U, onProgress: (m) => steps.push(m) });
  check('M7 revertir ok', res.ok === true, JSON.stringify(res));
  check('M7 progreso', steps.length >= 3);
  check('M7 app_data reconstruido con los cambios hechos en tablas', B.compareDocuments(inTables, cloud.rows.get(U).doc).length === 0 && cloud.rows.get(U).doc.expenses.length === 4);
  check('M7 storage_mode = json y tablas conservadas', metaRow().storage_mode === 'json' && live('expenses').length === 4 && t.S.getStorageMode() === 'json');
  const back = await boot('laptop', { init: false }); await runTimers();
  check('M7 recarga en JSON con el mismo documento', back.S.getStorageMode() === 'json' && B.compareDocuments(inTables, back.S.exportData()).length === 0 && back.S.getSettings().currency === 'USD');
  // y se puede volver a migrar (idempotente)
  const again = await migrateToTables({ storage: back.S, userId: U, backupDownloaded: true });
  check('M7 migrar de nuevo funciona', again.ok === true && metaRow().storage_mode === 'tables' && rows('expenses').length === 4);
}

print('--- M8 revertir con verificación fallida');
{
  reset();
  const { S } = await bootRich();
  await migrateToTables({ storage: S, userId: U, backupDownloaded: true });
  const t = await boot('laptop', { init: false }); await runTimers();
  const appDataBefore = JSON.stringify(cloud.rows.get(U));
  rows('incomes')[0].amount = 1; // otro dispositivo cambió una fila: las tablas ya no coinciden con la memoria
  const res = await revertToJson({ storage: t.S, userId: U });
  check('M8 falla y no cambia el modo', res.ok === false && res.code === 'verify' && metaRow().storage_mode === 'tables' && t.S.getStorageMode() === 'tables');
  check('M8 app_data intacto', JSON.stringify(cloud.rows.get(U)) === appDataBefore);
  cloud.tfail = (op, table) => (op === 'upsert' && table === 'storage_meta' ? { data: null, error: { code: '', message: 'boom' }, status: 500 } : null);
  rows('incomes')[0].amount = 100;
  const t2 = await boot('laptop2', { init: false }); await runTimers();
  const res2 = await revertToJson({ storage: t2.S, userId: U });
  check('M8 si falla storage_meta no se congela ni cambia', res2.ok === false && t2.S.getStorageMode() === 'tables' && metaRow().storage_mode === 'tables');
  cloud.tfail = null;
}

// ---------- aislamiento entre usuarios ----------
print('--- M9 dos usuarios');
{
  reset();
  const a = await bootRich('laptop', makeRichDoc(), U);
  const bDoc = { version: 8, settings: { currency: 'EUR' }, incomeTypes: [{ id: uid(850), name: 'B', status: 'active' }], incomes: [{ id: uid(801), description: 'de B', incomeTypeId: uid(850), amount: 7, date: '2026-03-03', frequency: 'once', notes: '' }] };
  const b = await bootRich('movil', bDoc, U2);
  cloud.session = { user: { id: U } };
  const res = await migrateToTables({ storage: a.S, userId: U, backupDownloaded: true });
  check('M9 A migra', res.ok === true);
  check('M9 B no tiene filas ni modo tablas', live('incomes', U2).length === 0 && metaRow(U2) === null && b.S.getStorageMode() === 'json');
  cloud.session = { user: { id: U2 } };
  const resB = await migrateToTables({ storage: b.S, userId: U2, backupDownloaded: true });
  check('M9 B migra lo suyo', resB.ok === true && live('incomes', U2).length === 1 && live('incomes', U).length === 2 && live('units', U2).length === 6);
  const wrong = await migrateToTables({ storage: a.S, userId: U, backupDownloaded: true });
  check('M9 no migra dos veces', wrong.ok === false);
}

// Limitación conocida (id uuid primary key global, ver reporte): el MISMO respaldo en dos cuentas
// choca con RLS; falla de forma segura y sin cambiar el modo.
print('--- M10 mismo respaldo en dos cuentas');
{
  reset();
  await bootRich('laptop', makeRichDoc(), U);
  const a = await boot('laptop', { init: false });
  await migrateToTables({ storage: a.S, userId: U, backupDownloaded: true });
  const b = await bootRich('movil', makeRichDoc(), U2);
  const res = await migrateToTables({ storage: b.S, userId: U2, backupDownloaded: true });
  check('M10 ids ajenos: falla segura, sin cambiar el modo', res.ok === false && res.code === 'error' && /row-level security/.test(res.message) && metaRow(U2) === null && b.S.getStorageMode() === 'json');
}

print(`RESULT pass=${passes} fail=${fails}`);
