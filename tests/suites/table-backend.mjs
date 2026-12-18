// Suite table-backend: js/core/table-backend.js contra el Supabase falso con tablas (RLS, paginación,
// upsert por lotes, orden de dependencias, borrado suave, dos usuarios, fallos a mitad de subida).
import { cloud, supabase } from './supabaseClient.js';
import * as B from './table-backend.js';
import { COLLECTIONS, derivedUuid } from './table-mapping.js';
import { makeRichDoc, makeBigDoc, uid } from './rich-doc.mjs';

let pass = 0; let fail = 0;
function check(name, cond, extra) { if (cond) pass += 1; else { fail += 1; print(`FAIL ${name}${extra ? ` | ${extra}` : ''}`); } }
const A = 'aaaaaaaa-0000-4000-8000-00000000000a';
const Bu = 'bbbbbbbb-0000-4000-8000-00000000000b';
function reset(user = A) {
  cloud.tables.clear(); cloud.tablesEnabled = true; cloud.down = false; cloud.tlog = []; cloud.tfail = null; cloud.missing = null;
  cloud.session = { user: { id: user } };
}
const rowsOf = (t) => [...(cloud.tables.get(t)?.values() || [])];
const clone = (v) => JSON.parse(JSON.stringify(v));
const order = (log, op) => { const seen = []; log.filter((e) => e.op === op).forEach((e) => { if (seen[seen.length - 1] !== e.table) seen.push(e.table); }); return seen; };
const empty = { settings: {} };

// ---- carga vacía y empuje completo ----
reset();
{
  const first = await B.loadAll(A);
  check('loadAll vacío', first.empty === true && first.doc.incomes.length === 0 && first.doc.version === null);
  const rich = makeRichDoc();
  const res = await B.pushDiff(A, empty, rich);
  check('pushDiff inicial sube todo', res.upserted === 1 + COLLECTIONS.reduce((n, d) => n + rich[d.key].length, 0));
  const ups = order(cloud.tlog, 'upsert');
  const expected = [...COLLECTIONS.map((d) => d.table), 'user_settings'];
  check('orden de inserción: padres antes que hijos', JSON.stringify(ups) === JSON.stringify(expected), ups.join());
  const loaded = await B.loadAll(A);
  check('loadAll reconstruye el documento (sin diferencias)', B.compareDocuments(rich, loaded.doc).length === 0, B.compareDocuments(rich, loaded.doc).join(' / '));
  check('loadAll conserva el orden del arreglo', COLLECTIONS.every((d) => JSON.stringify(loaded.doc[d.key].map((i) => i.id)) === JSON.stringify(rich[d.key].map((i) => i.id))));
  check('loadAll: no vacío y con lastUpdated', loaded.empty === false && /^\d{4}-/.test(loaded.doc.lastUpdated));
  check('loadAll: referencia colgante recuperada', loaded.doc.prices[1].branchId === uid(99) && loaded.doc.prices[1].storeId === uid(99));
  const priceRow = rowsOf('prices').find((r) => r.id === uid(91));
  check('FK colgante quedó null en la tabla', priceRow.branch_id === null && priceRow.store_id === uid(99));
  check('filas con user_id y sin borrar', rowsOf('expenses').every((r) => r.user_id === A && r.deleted_at === null));
  check('dinero numeric(12,2) exacto', rowsOf('expenses').find((r) => r.id === uid(63)).amount === 842.35);
}

// ---- pushDiff manda solo lo cambiado ----
reset();
{
  const rich = makeRichDoc();
  await B.pushDiff(A, empty, rich);
  cloud.tlog = [];
  const next = clone(rich);
  next.expenses[0].amount = 6600;          // modificado
  next.expenses.push({ id: uid(300), description: 'Nuevo', categoryId: uid(10), amount: 10, date: '2026-03-09', frequency: 'once', paymentMethod: '', notes: '', createdAt: null, updatedAt: null }); // nuevo
  next.prices = next.prices.filter((p) => p.id !== uid(91)); // eliminado
  next.settings.currency = 'USD';
  const res = await B.pushDiff(A, rich, next);
  const writes = cloud.tlog.filter((e) => e.op !== 'select');
  check('solo toca expenses, user_settings y prices', JSON.stringify(writes.map((e) => `${e.op}:${e.table}`)) === JSON.stringify(['upsert:expenses', 'upsert:user_settings', 'update:prices']), JSON.stringify(writes.map((e) => `${e.op}:${e.table}`)));
  check('expenses: 2 filas (1 modificada + 1 nueva)', writes[0].n === 2);
  check('contadores', res.upserted === 3 && res.deleted === 1);
  const gone = rowsOf('prices').find((r) => r.id === uid(91));
  check('borrado suave: la fila sigue con deleted_at', gone && gone.deleted_at);
  const loaded = await B.loadAll(A);
  check('loadAll ignora filas borradas', loaded.doc.prices.length === 1 && loaded.doc.expenses.length === 4 && loaded.doc.settings.currency === 'USD');
  check('el documento coincide', B.compareDocuments(next, loaded.doc).length === 0);
  // sin cambios -> ninguna escritura
  cloud.tlog = [];
  const nothing = await B.pushDiff(A, next, clone(next));
  check('sin cambios no hay escrituras', cloud.tlog.length === 0 && nothing.upserted === 0 && nothing.deleted === 0);
  // restaurar (deshacer): mismo id vuelve con deleted_at nulo
  const back = clone(next); back.prices.push(rich.prices[1]);
  await B.pushDiff(A, next, back);
  check('deshacer un borrado reactiva la fila', rowsOf('prices').find((r) => r.id === uid(91)).deleted_at === null && (await B.loadAll(A)).doc.prices.length === 2);
}

// ---- borrado: orden inverso ----
reset();
{
  const rich = makeRichDoc();
  await B.pushDiff(A, empty, rich);
  cloud.tlog = [];
  const next = clone(rich);
  next.expensePayments = []; next.expenses = next.expenses.filter((e) => e.id !== uid(62)); next.prices = []; next.groceryListItems = [];
  await B.pushDiff(A, rich, next);
  const dels = order(cloud.tlog, 'update');
  check('borrados en orden inverso de dependencias', JSON.stringify(dels) === JSON.stringify(['prices', 'grocery_list_items', 'expense_payments', 'expenses']), dels.join());
}

// ---- lotes <= 500 y paginación de 1000 ----
reset();
{
  const big = makeBigDoc(1200);
  await B.pushDiff(A, empty, big);
  const sizes = cloud.tlog.filter((e) => e.op === 'upsert' && e.table === 'expenses').map((e) => e.n);
  check('subida en lotes <= 500', JSON.stringify(sizes) === '[500,500,200]', sizes.join());
  cloud.tlog = [];
  const loaded = await B.loadAll(A);
  const pages = cloud.tlog.filter((e) => e.op === 'select' && e.table === 'expenses').length;
  check('paginación: 1200 filas = 2 páginas', pages === 2 && loaded.doc.expenses.length === 1200, `${pages} ${loaded.doc.expenses.length}`);
  check('paginación conserva el orden', loaded.doc.expenses.every((e, i) => e.id === big.expenses[i].id));
  check('el servidor limita a 1000 por consulta', (await supabase.from('expenses').select('*').eq('user_id', A)).data.length === 1000);
  // exactamente 2000 -> 3 consultas (la última vacía)
  reset(); await B.pushDiff(A, empty, makeBigDoc(2000)); cloud.tlog = [];
  const l2 = await B.loadAll(A);
  check('2000 filas = 3 páginas', cloud.tlog.filter((e) => e.op === 'select' && e.table === 'expenses').length === 3 && l2.doc.expenses.length === 2000);
}

// ---- ids legados no UUID ----
reset();
{
  const legacy = { settings: { currency: 'MXN', mandadoCategoryId: 'cat-m' },
    expenseCategories: [{ id: 'cat-m', name: 'Mandado', icon: '', status: 'active' }],
    expenses: [{ id: 'exp-1', description: 'x', categoryId: 'cat-m', amount: 5, date: '2026-01-01', frequency: 'once', paymentMethod: '', notes: '' },
      { id: 'exp-2', description: 'huérfano', categoryId: 'cat-borrada', amount: 7.25, date: '2026-01-02', frequency: 'once', paymentMethod: '', notes: '' }] };
  await B.pushDiff(A, empty, legacy);
  check('ids legados: filas con uuid', rowsOf('expenses').every((r) => /^[0-9a-f-]{36}$/.test(r.id) && /^[0-9a-f-]{36}$/.test(r.category_id) || r.category_id === null));
  const loaded = await B.loadAll(A);
  check('ids legados: documento idéntico', B.compareDocuments(legacy, loaded.doc).length === 0 && loaded.doc.expenses[0].id === 'exp-1' && loaded.doc.settings.mandadoCategoryId === 'cat-m');
  cloud.tlog = [];
  await B.pushDiff(A, loaded.doc, legacy);
  check('ids legados: re-subir no manda nada', cloud.tlog.length === 0);
}

// ---- dos usuarios aislados (RLS) ----
reset();
{
  const rich = makeRichDoc();
  await B.pushDiff(A, empty, rich);
  cloud.session = { user: { id: Bu } };
  const otherEmpty = await B.loadAll(Bu);
  check('usuario B no ve datos de A', otherEmpty.empty === true);
  let err = null;
  try { await B.loadAll(A); } catch (e) { err = e; }
  check('leer con el id de otro usuario falla (sesión)', err && err.isAuthError);
  err = null;
  try { await B.pushDiff(A, empty, rich); } catch (e) { err = e; }
  check('escribir como otro usuario falla (sesión)', err && err.isAuthError);
  const direct = await supabase.from('expenses').select('*').eq('user_id', A);
  check('RLS: select directo de filas ajenas = 0', direct.data.length === 0);
  const hijack = await supabase.from('expenses').upsert([{ id: uid(62), user_id: A, description: 'robo' }], { onConflict: 'id' });
  check('RLS: no se escribe con user_id ajeno', hijack.error && hijack.error.code === '42501');
  const takeover = await supabase.from('expenses').upsert([{ id: uid(62), user_id: Bu, description: 'robo' }], { onConflict: 'id' });
  check('RLS: no se pisa una fila ajena con el mismo id', takeover.error && takeover.error.code === '42501');
  const other = { settings: { currency: 'USD' }, incomeTypes: [{ id: uid(500), name: 'Propio', status: 'active' }] };
  await B.pushDiff(Bu, empty, other);
  const mine = await B.loadAll(Bu);
  check('B guarda lo suyo', mine.doc.incomeTypes.length === 1 && mine.doc.settings.currency === 'USD');
  cloud.session = { user: { id: A } };
  const back = await B.loadAll(A);
  check('A conserva lo suyo, sin lo de B', B.compareDocuments(rich, back.doc).length === 0 && back.doc.incomeTypes.every((t) => t.id !== uid(500)));
  await B.writeMeta(A, { storage_mode: 'tables', doc_version: 8 });
  cloud.session = { user: { id: Bu } };
  check('storage_meta por usuario', (await B.readMeta(Bu)) === null);
  cloud.session = { user: { id: A } };
  check('storage_meta propio', (await B.readMeta(A)).storage_mode === 'tables');
}

// ---- tablas inexistentes y errores ----
reset();
{
  cloud.tablesEnabled = false;
  let err = null;
  try { await B.readMeta(A); } catch (e) { err = e; }
  check('readMeta sin tablas: relation does not exist', err && err.isMissingRelation && B.isMissingRelation(err));
  const chk = await B.checkTables(A);
  check('checkTables sin tablas: lista las faltantes', chk.ok === false && chk.missing.length === 20);
  cloud.tablesEnabled = true; cloud.missing = new Set(['units']);
  const chk2 = await B.checkTables(A);
  check('checkTables detecta una sola faltante', chk2.ok === false && chk2.missing.join() === 'units');
  cloud.missing = null;
  check('checkTables ok', (await B.checkTables(A)).ok === true);
  check('isMissingRelation distingue otros errores', !B.isMissingRelation({ code: '23505', message: 'dup' }) && !B.isMissingRelation({ status: 0, message: 'Failed to fetch' }) && B.isMissingRelation({ status: 404 }));
  cloud.down = true;
  err = null;
  try { await B.loadAll(A); } catch (e) { err = e; }
  check('sin red lanza error no-relación', err && !err.isMissingRelation && /fetch/i.test(err.message));
  cloud.down = false;
  cloud.session = null;
  err = null;
  try { await B.loadAll(A); } catch (e) { err = e; }
  check('sin sesión lanza isAuthError', err && err.isAuthError);
}

// ---- fallo a mitad de subida: reintento idempotente ----
reset();
{
  const rich = makeRichDoc();
  let failures = 1;
  cloud.tfail = (op, table) => (op === 'upsert' && table === 'expenses' && failures-- > 0 ? { data: null, error: { code: '', message: 'boom' }, status: 500 } : null);
  let err = null;
  try { await B.pushDiff(A, empty, rich); } catch (e) { err = e; }
  check('fallo a mitad de subida lanza', err && /boom/.test(err.message));
  check('los padres ya subidos, los hijos no', rowsOf('expense_categories').length === 2 && rowsOf('expenses').length === 0);
  await B.pushDiff(A, empty, rich); // reintento completo (mismos upserts)
  const loaded = await B.loadAll(A);
  check('reintento sin duplicados', B.compareDocuments(rich, loaded.doc).length === 0 && rowsOf('expense_categories').length === 2 && rowsOf('expenses').length === 3);
  const again = await B.pushDiff(A, empty, rich);
  check('upsert repetido es idempotente', rowsOf('expenses').length === 3 && again.upserted > 0);
}

// ---- última escritura por fila gana; dos dispositivos no se pisan ----
reset();
{
  const rich = makeRichDoc();
  await B.pushDiff(A, empty, rich);
  const devA = clone(rich); const devB = clone(rich);
  devA.expenses[0].description = 'editado en A';
  devB.expenses[1].description = 'editado en B';
  await B.pushDiff(A, rich, devA);
  await B.pushDiff(A, rich, devB);
  const merged = (await B.loadAll(A)).doc;
  check('ediciones en filas distintas se conservan ambas', merged.expenses[0].description === 'editado en A' && merged.expenses[1].description === 'editado en B');
  const stampA = rowsOf('expenses').find((r) => r.id === uid(62)).updated_at;
  const w1 = clone(rich); w1.expenses[0].amount = 1; const w2 = clone(rich); w2.expenses[0].amount = 2;
  await B.pushDiff(A, rich, w1); await B.pushDiff(A, rich, w2);
  const row = rowsOf('expenses').find((r) => r.id === uid(62));
  check('misma fila: gana la última escritura', row.amount === 2 && row.updated_at > stampA);
}

// ---- snapshot / diff ----
{
  const rich = makeRichDoc();
  const snap = B.makeSnapshot(rich);
  check('diff sin cambios vacío', B.countChanges(B.advanceSnapshot(snap, rich)) === 0);
  const next = clone(rich); next.incomes[0].notes = 'x'; next.settings.currency = 'EUR';
  const only = B.advanceSnapshot(snap, next, ['incomes']);
  check('advanceSnapshot respeta el filtro', Object.keys(only.items).join() === 'incomes' && only.items.incomes[uid(60)] === 'u' && only.settings === false);
  const rest = B.advanceSnapshot(snap, next);
  check('lo ya visto no se repite; settings pendiente', B.countChanges(rest) === 1 && rest.settings === true);
  const merged = B.mergeChanges(B.emptyChanges(), { items: { incomes: { a: 'u' } }, settings: false });
  B.mergeChanges(merged, { items: { incomes: { a: 'd', b: 'u' } }, settings: true });
  check('mergeChanges: la última operación gana', merged.items.incomes.a === 'd' && merged.settings === true && B.countChanges(merged) === 3);
  const diff = B.diffDocs(rich, next);
  check('diffDocs', diff.items.incomes[uid(60)] === 'u' && diff.settings === true);
  const del = clone(rich); del.budgets = [];
  check('eliminaciones detectadas por id', B.diffDocs(rich, del).items.budgets[uid(95)] === 'd');
}

// ---- catálogos, resúmenes y borrado total ----
reset();
{
  const rich = makeRichDoc();
  await B.pushDiff(A, empty, rich);
  check('métodos de pago distintos', B.distinctPaymentMethods(rich).join() === 'Transferencia,efectivo');
  const seeded = await B.seedCatalogs(A, rich);
  check('siembra: 2 métodos de pago; las unidades viajan con el documento', seeded.paymentMethods === 2 && rowsOf('units').length === 7 && rowsOf('payment_methods').length === 2);
  await B.seedCatalogs(A, rich);
  check('siembra idempotente', rowsOf('units').length === 7 && rowsOf('payment_methods').length === 2);
  const kg = rowsOf('units').find((u) => u.code === 'kg'); const lb = rowsOf('units').find((u) => u.code === 'lb');
  check('unidades: factores, dimensión y estado', kg.dimension === 'mass' && lb.to_base_factor === 0.4536 && lb.status === 'inactive' && lb.base_label === 'kg');
  check('unidad sembrada con id "unit|kg" deriva al UUID de la siembra anterior', kg.id === derivedUuid(`${A}|unit|kg`));
  const loaded = await B.loadAll(A);
  const docSum = B.summarizeDocument(rich, A); const rowSum = B.summarizeRows(loaded.rows);
  check('resumen documento == resumen tablas', JSON.stringify(docSum) === JSON.stringify(rowSum), `${JSON.stringify(docSum.cents)} ${JSON.stringify(rowSum.cents)}`);
  check('sumas en centavos', docSum.cents.incomes === 1280050 && docSum.cents.expenses === 650000 + 84235 + 9999 && docSum.cents.groceryListItems === 1850 + 1925 && docSum.cents.prices === 1925 + 2400);
  await B.writeMeta(A, { storage_mode: 'tables' });
  await B.deleteAllRows(A);
  check('deleteAllRows borra documento (hijos primero, unidades incluidas) y conserva métodos de pago y meta', COLLECTIONS.every((d) => rowsOf(d.table).length === 0) && rowsOf('user_settings').length === 0 && rowsOf('payment_methods').length === 2 && (await B.readMeta(A)).storage_mode === 'tables');
  check('tras borrar, loadAll vacío', (await B.loadAll(A)).empty === true);
}

print(`RESULT pass=${pass} fail=${fail}`);
