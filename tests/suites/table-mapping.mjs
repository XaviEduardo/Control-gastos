// Suite table-mapping: js/core/table-mapping.js (puro). Round-trip exacto de TODAS las colecciones,
// ids no UUID, ausente vs null, campos legados, orden de dependencias y cobertura del SQL.
import {
  COLLECTIONS, SETTINGS, getMapping, getDefinition, toRow, fromRow, buildContext, dbId, derivedUuid, isUuid, rowCents,
} from './js/core/table-mapping.js';
import { buildSeed } from './js/data/seed.js';
import { makeRichDoc, uid } from './rich-doc.mjs';

let pass = 0; let fail = 0;
function check(name, cond, extra) { if (cond) pass += 1; else { fail += 1; print(`FAIL ${name}${extra ? ` | ${extra}` : ''}`); } }

// Comparador independiente: `undefined` == ausente, `null` distinto de ausente, arreglos en orden.
function same(a, b) {
  if (a === b) return true;
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) return a.length === b.length && a.every((v, i) => same(v, b[i]));
  const ka = Object.keys(a).filter((k) => a[k] !== undefined); const kb = Object.keys(b).filter((k) => b[k] !== undefined);
  return ka.length === kb.length && ka.every((k) => same(a[k], b[k]));
}
// Lo que haría Postgres/PostgREST: viaja por JSON y los timestamptz vuelven con otro formato.
function serverize(key, row) {
  const out = JSON.parse(JSON.stringify(row));
  getDefinition(key).cols.filter((c) => c.type === 'ts').forEach((c) => {
    if (out[c.column]) out[c.column] = out[c.column].replace(/\.(\d*?)0*Z$/, (m, f) => (f ? `.${f}Z` : 'Z')).replace('Z', '+00:00');
  });
  return out;
}
const USER = 'aaaaaaaa-0000-4000-8000-00000000000a';
function roundTrip(key, item, ctx) { return fromRow(key, serverize(key, toRow(key, item, USER, { ctx }))); }

// ---- documento rico: todas las colecciones ----
const rich = makeRichDoc();
const ctx = buildContext(rich);
COLLECTIONS.forEach((d) => {
  const items = rich[d.key];
  check(`rico ${d.key} tiene elementos`, items.length > 0);
  items.forEach((item, i) => {
    const back = roundTrip(d.key, item, ctx);
    check(`round-trip ${d.key}[${i}]`, same(back, item), JSON.stringify(back));
  });
});
check('round-trip settings', same(fromRow('settings', serverize('settings', toRow('settings', rich.settings, USER, { ctx }))), rich.settings));
check('settings: fila sin id y con user_id', toRow('settings', rich.settings, USER).user_id === USER && toRow('settings', rich.settings, USER).id === undefined);
check('settings: columnas', toRow('settings', rich.settings, USER).reminders_days === 7 && toRow('settings', rich.settings, USER).mandado_category_id === uid(11));
check('settings: desconocidos a extra', toRow('settings', rich.settings, USER).extra.reportsMonth === 3);

// ---- mapeo de columnas ----
const exp = toRow('expenses', rich.expenses[1], USER, { ctx, index: 4 });
check('gasto: columnas snake_case', exp.category_id === uid(11) && exp.amount === 842.35 && exp.payment_method === ' efectivo ' && exp.item_created_at);
check('gasto: user_id, position, deleted_at', exp.user_id === USER && exp.position === 4 && exp.deleted_at === null);
check('gasto: campo legado a extra', exp.extra.migratedFrom === 'excel');
check('gasto: ausente por defecto no ensucia extra', Object.keys(toRow('expenses', rich.expenses[1], USER, { ctx }).extra).join() === 'migratedFrom');
check('ingreso: customRule json', toRow('incomes', rich.incomes[0], USER).custom_rule.intervalDays === 15);
check('getMapping', getMapping('incomes').table === 'incomes' && getMapping('incomes').columns.some((c) => c.key === 'incomeTypeId' && c.column === 'income_type_id'));
check('getMapping toRow/fromRow', same(getMapping('incomes').fromRow(getMapping('incomes').toRow(rich.incomes[1], USER)), rich.incomes[1]));
check('rowCents', rowCents('incomes', toRow('incomes', rich.incomes[0], USER)) === 1250050);
check('rowCents list items', rowCents('groceryListItems', toRow('groceryListItems', rich.groceryListItems[0], USER)) === 1850 + 1925);

// ---- ausente vs null vs valor ----
{
  const base = { id: uid(200), description: 'x', incomeTypeId: uid(1), amount: 1, date: '2026-01-01', frequency: 'once', notes: '' };
  const cases = [
    ['dueDay ausente', { ...base }],
    ['dueDay undefined explícito', { ...base, dueDay: undefined }],
    ['dueDay null', { ...base, dueDay: null }],
    ['dueDay valor', { ...base, dueDay: 12 }],
    ['customRule null', { ...base, customRule: null }],
    ['customRule objeto', { ...base, customRule: { intervalDays: 3, nested: { a: [1, 2, { b: null }] } } }],
    ['customRule arreglo', { ...base, customRule: [1, 'dos', null] }],
    ['customRule cadena', { ...base, customRule: 'cada 3 dias' }],
    ['endDate null', { ...base, endDate: null }],
    ['notes ausente (NOT NULL)', (() => { const o = { ...base }; delete o.notes; return o; })()],
    ['description null (NOT NULL)', { ...base, description: null }],
    ['amount ausente', (() => { const o = { ...base }; delete o.amount; return o; })()],
    ['createdAt null', { ...base, createdAt: null }],
  ];
  cases.forEach(([label, item]) => {
    const back = roundTrip('incomes', item, null);
    check(`ausente/null: ${label}`, same(back, item), JSON.stringify(back));
    check(`ausente/null: ${label} (clave presente=${'dueDay' in item})`, ('dueDay' in back && back.dueDay !== undefined) === ('dueDay' in item && item.dueDay !== undefined));
  });
  const withNull = toRow('incomes', { ...base, dueDay: null }, USER);
  check('null explícito se anota (el defecto es ausente)', withNull.extra.__m.nul.join() === 'dueDay');
  const plain = toRow('incomes', { ...base, createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' }, USER);
  check('fila normal sin __m', plain.extra.__m === undefined);
  const tmpl = { id: uid(201), type: 'income', name: 'a', description: '', amount: null, incomeTypeId: null, categoryId: null, frequency: 'once', weekday: null, dueDay: null, intervalDays: null, paymentMethod: '', notes: '', createdAt: null, updatedAt: null };
  check('plantilla: null por defecto no ensucia', toRow('movementTemplates', tmpl, USER).extra.__m === undefined);
  check('plantilla: round-trip nulls', same(roundTrip('movementTemplates', tmpl, null), tmpl));
  const tmplAbs = { ...tmpl }; delete tmplAbs.weekday;
  check('plantilla: ausente se distingue de null', same(roundTrip('movementTemplates', tmplAbs, null), tmplAbs) && !('weekday' in roundTrip('movementTemplates', tmplAbs, null)));
}

// ---- valores que la columna no puede representar ----
{
  const base = { id: uid(210), description: 'x', incomeTypeId: uid(1), amount: 5, date: '2026-01-01', frequency: 'once', notes: '' };
  const cases = [
    ['dinero con 3 decimales', { ...base, amount: 12.345 }, 'amount', 12.35],
    ['dinero negativo', { ...base, amount: -50 }, 'amount', 0],
    ['dinero como texto', { ...base, amount: '12.50' }, 'amount', 0],
    ['dinero NaN-like (null)', { ...base, amount: null }, 'amount', 0],
    ['fecha con hora', { ...base, date: '2026-01-01T10:00:00' }, 'date', '2026-01-01'],
    ['fecha inválida', { ...base, date: 'ayer' }, 'date', '1970-01-01'],
    ['dueDay decimal', { ...base, dueDay: 2.5 }, 'due_day', null],
    ['createdAt sin milisegundos', { ...base, createdAt: '2026-01-01T00:00:00Z' }, 'item_created_at', null],
    ['texto con número', { ...base, description: 42 }, 'description', ''],
    ['frecuencia objeto', { ...base, frequency: { x: 1 } }, 'frequency', ''],
  ];
  cases.forEach(([label, item, column, columnValue]) => {
    const row = toRow('incomes', item, USER);
    check(`legado ${label}: columna segura`, row[column] === columnValue, `${row[column]}`);
    check(`legado ${label}: original en extra`, row.extra.__m && Object.keys(row.extra.__m.raw).length === 1);
    check(`legado ${label}: round-trip`, same(roundTrip('incomes', item, null), item), JSON.stringify(roundTrip('incomes', item, null)));
  });
  const bad = { id: uid(211), name: 'x', status: 'archivada' };
  check('enum inválido: columna segura y round-trip', toRow('incomeTypes', bad, USER).status === 'active' && same(roundTrip('incomeTypes', bad, null), bad));
  const big = toRow('incomes', { ...base, amount: 5_000_000_000 }, USER);
  check('dinero fuera de rango se conserva', big.amount === 999999999.99 && same(roundTrip('incomes', { ...base, amount: 5_000_000_000 }, null), { ...base, amount: 5_000_000_000 }));
}

// ---- campos desconocidos / legados ----
{
  const item = { id: uid(220), name: 'Cat', status: 'active', legacyFlag: true, tags: ['a', 'b'], deep: { x: { y: null } }, nothing: null };
  const row = toRow('incomeTypes', item, USER);
  check('desconocidos van a extra', row.extra.legacyFlag === true && row.extra.tags.length === 2 && row.extra.nothing === null);
  check('desconocidos round-trip', same(roundTrip('incomeTypes', item, null), item));
  check('undefined desconocido se omite', !('gone' in toRow('incomeTypes', { ...item, gone: undefined }, USER).extra));
  check('elemento sin id no se mapea', toRow('incomeTypes', { name: 'x' }, USER) === null && toRow('incomeTypes', null, USER) === null);
}

// ---- ids no UUID ----
{
  const catId = 'cat-legacy-1'; const prodId = 'prod_legacy_1'; const upper = 'ABCDEF01-0000-4000-8000-000000000001';
  const cat = { id: catId, name: 'Verduras', icon: '', status: 'active' };
  const product = { id: prodId, name: 'Tomate', categoryId: catId, preferredUnit: 'kg', notes: '', status: 'active' };
  const lower = { id: upper, name: 'x', icon: '', status: 'active' };
  const docLegacy = { groceryCategories: [cat, lower], groceryProducts: [product] };
  const lctx = buildContext(docLegacy);
  const catRow = toRow('groceryCategories', cat, USER, { ctx: lctx });
  const prodRow = toRow('groceryProducts', product, USER, { ctx: lctx });
  check('id legado -> uuid válido', isUuid(catRow.id) && isUuid(prodRow.id));
  check('id derivado determinista', catRow.id === toRow('groceryCategories', cat, USER).id && catRow.id === dbId(catId, USER));
  check('referencia consistente con el id del padre', prodRow.category_id === catRow.id);
  check('id derivado distinto por usuario', toRow('groceryCategories', cat, 'bbbbbbbb-0000-4000-8000-00000000000b').id !== catRow.id);
  check('id derivado distinto por id', derivedUuid('a') !== derivedUuid('b') && isUuid(derivedUuid('a')));
  check('uuid válido se conserva', toRow('groceryCategories', { id: uid(1), name: 'a', icon: '', status: 'active' }, USER).id === uid(1));
  check('UUID en mayúsculas se trata como legado', !isUuid(upper) && isUuid(toRow('groceryCategories', lower, USER).id) && toRow('groceryCategories', lower, USER).id !== upper);
  check('round-trip con ids legados (original recuperado)', same(roundTrip('groceryCategories', cat, lctx), cat) && same(roundTrip('groceryProducts', product, lctx), product) && same(roundTrip('groceryCategories', lower, lctx), lower));
  const dangling = { ...product, categoryId: 'no-existe' };
  const dRow = toRow('groceryProducts', dangling, USER, { ctx: lctx });
  check('referencia colgante: columna null y original en extra', dRow.category_id === null && dRow.extra.__m.raw.categoryId === 'no-existe');
  check('referencia colgante: round-trip', same(roundTrip('groceryProducts', dangling, lctx), dangling));
  const danglingUuid = { ...product, categoryId: uid(777) };
  check('referencia colgante UUID: round-trip', same(roundTrip('groceryProducts', danglingUuid, lctx), danglingUuid) && toRow('groceryProducts', danglingUuid, USER, { ctx: lctx }).category_id === null);
  check('sin contexto no se anulan referencias', toRow('groceryProducts', danglingUuid, USER).category_id === uid(777));
}

// ---- seed real (ids no UUID en este entorno si no hay crypto.randomUUID) ----
{
  const seed = buildSeed();
  const sctx = buildContext(seed);
  let all = true;
  COLLECTIONS.forEach((d) => (seed[d.key] || []).forEach((item) => { if (!same(roundTrip(d.key, item, sctx), item)) all = false; }));
  check('seed: round-trip de todas las colecciones', all);
  check('seed: settings', same(roundTrip('settings', seed.settings, sctx), seed.settings));
  check('inicio sin productos ni compras de ejemplo', [seed.groceryLists, seed.groceryProducts, seed.groceryListItems].every(items => items.length === 0));
  const item = rich.groceryListItems[0];
  const row = toRow('groceryListItems', item, USER, { ctx });
  check('FK de item apunta a lista y producto', row.grocery_list_id === dbId(item.groceryListId, USER) && row.product_id === dbId(item.productId, USER));
}

// ---- orden de dependencias ----
{
  const position = Object.fromEntries(COLLECTIONS.map((d, i) => [d.key, i]));
  let ok = true;
  COLLECTIONS.forEach((d) => d.cols.filter((c) => c.type === 'ref').forEach((c) => { if (!(position[c.ref] < position[d.key])) { ok = false; print(`orden: ${d.key}.${c.key} -> ${c.ref}`); } }));
  check('padres antes que hijos', ok);
  check('ajustes depende de categorías de gasto', position.expenseCategories < COLLECTIONS.length && SETTINGS.cols.some((c) => c.ref === 'expenseCategories'));
  check('17 colecciones (16 + unidades)', COLLECTIONS.length === 17 && new Set(COLLECTIONS.map((d) => d.table)).size === 17);
}

// ---- el SQL cubre todas las tablas y columnas del mapeo ----
{
  const sql = read('schema-tables.sql');
  const block = (table) => { const m = new RegExp(`create table if not exists public\\.${table} \\(([\\s\\S]*?)\\n\\);`).exec(sql); return m ? m[1] : null; };
  [...COLLECTIONS, SETTINGS].forEach((d) => {
    const body = block(d.table);
    check(`sql: tabla ${d.table}`, body !== null);
    if (!body) return;
    const needed = [...d.cols.map((c) => c.column), 'extra', 'created_at', 'updated_at', ...(d.single ? ['user_id'] : ['id', 'user_id', 'position', 'deleted_at'])];
    needed.forEach((column) => check(`sql: ${d.table}.${column}`, new RegExp(`\\n  ${column} `).test(`\n${body}`)));
    check(`sql: RLS ${d.table}`, sql.includes(`alter table public.${d.table} enable row level security;`));
    ['select', 'insert', 'update', 'delete'].forEach((op) => check(`sql: política ${op} ${d.table}`, sql.includes(`create policy "${op}_own_${d.table}"`)));
    check(`sql: trigger ${d.table}`, sql.includes(`create trigger trg_${d.table}_updated_at`));
    check(`sql: comment ${d.table}`, sql.includes(`comment on table public.${d.table} is`));
    d.cols.filter((c) => c.type === 'ref').forEach((c) => check(`sql: FK+índice ${d.table}.${c.column}`, sql.includes(`create index if not exists idx_${d.table}_${c.column} on`)));
  });
  ['storage_meta', 'payment_methods'].forEach((t) => check(`sql: tabla ${t}`, block(t) !== null && sql.includes(`alter table public.${t} enable row level security;`)));
  check('sql: unidades con dimensión', /dimension in \('mass', 'volume', 'piece', 'pack'\)/.test(sql));
  check('sql: storage_mode', /storage_mode in \('json', 'tables'\)/.test(sql));
  check('sql: no toca app_data', !/(create|alter|drop|insert|update|delete)[^;]*public\.app_data/i.test(sql));
  check('sql: idempotente (sin create policy suelto)', (sql.match(/create policy/g) || []).length === (sql.match(/drop policy if exists/g) || []).length);
  check('sql: dinero con CHECK >= 0', /numeric\(12,2\)[^\n]*check \(amount >= 0\)/.test(sql));
}

print(`RESULT pass=${pass} fail=${fail}`);
