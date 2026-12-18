// Supabase FALSO en memoria para el harness (sin red).
// - app_data: modo JSON (clase Q, igual que siempre).
// - Resto de tablas (modo tablas, schema-tables.sql): clase TQ. Desactivadas por defecto
//   (`cloud.tablesEnabled = false`): responden 42P01 "relation does not exist", así que el modo JSON
//   ve exactamente el mismo mundo que antes. Con `cloud.tablesEnabled = true` simulan: RLS por
//   user_id (sesión `cloud.session`), paginación con tope de 1000 filas, upsert/update/delete,
//   trigger updated_at, redondeo numeric(12,2), NOT NULL/CHECK de enums y dinero, FK (RESTRICT/SET
//   NULL), duplicados dentro de un lote y formato timestamptz de Postgres. Sus llamadas se registran
//   en `cloud.tlog` (no en `cloud.log`, que sigue contando solo app_data).
import { COLLECTIONS, SETTINGS } from './table-mapping.js';
function sortKeys(v) {
  if (Array.isArray(v)) return v.map(sortKeys);
  if (v && typeof v === 'object') { const o = {}; Object.keys(v).sort((a, b) => b.localeCompare(a)).forEach((k) => { o[k] = sortKeys(v[k]); }); return o; }
  return v;
}
let micro = 0;
function pgTs(iso) { micro += 1; return iso.replace('Z', '+00:00'); }
export const cloud = {
  tablesEnabled: false, tables: new Map(), tlog: [], tfail: null, maxRows: 1000, tick: 0,
  rows: new Map(), down: false, loseResponse: false, session: { user: { id: 'u1' } }, log: [],
  serverWrite(userId, doc) { // escritura desde "otro sitio" fuera del harness
    const updated_at = pgTs(new Date(Date.now() + 5).toISOString());
    this.rows.set(userId, { doc: sortKeys(JSON.parse(JSON.stringify(doc))), updated_at });
    return updated_at;
  },
};
function netErr() { return { data: null, error: { message: 'TypeError: Failed to fetch', code: '' }, status: 0 }; }
class Q {
  constructor() { this.op = 'select'; this.filters = []; this.wantSelect = false; }
  select(cols) { if (this.op === 'select') this.cols = cols; else this.wantSelect = true; return this; }
  insert(v) { this.op = 'insert'; this.val = v; return this; }
  upsert(v) { this.op = 'upsert'; this.val = v; return this; }
  update(v) { this.op = 'update'; this.val = v; return this; }
  delete() { this.op = 'delete'; return this; }
  eq(c, v) { this.filters.push([c, v]); return this; }
  maybeSingle() { this.single = true; return this; }
  then(res, rej) { return Promise.resolve().then(() => this.exec()).then(res, rej); }
  match(row, uid) { return this.filters.every(([c, v]) => (c === 'user_id' ? uid === v : String(row[c]).replace(/(Z|\+00:00)$/,'') === String(v).replace(/(Z|\+00:00)$/,''))); }
  exec() {
    cloud.log.push(this.op);
    if (cloud.down) return netErr();
    const uidF = (this.filters.find(([c]) => c === 'user_id') || [])[1];
    if (this.op === 'select') {
      const row = cloud.rows.get(uidF);
      if (!row) return { data: null, error: null, status: 200 };
      const data = {}; this.cols.split(',').map((s) => s.trim()).forEach((c) => { data[c] = JSON.parse(JSON.stringify(row[c])); });
      return { data, error: null, status: 200 };
    }
    let result;
    if (this.op === 'delete') { cloud.rows.delete(uidF); result = { data: null, error: null, status: 204 }; }
    else if (this.op === 'insert') {
      if (cloud.rows.has(this.val.user_id)) return { data: null, error: { code: '23505', message: 'duplicate key' }, status: 409 };
      const row = { doc: sortKeys(this.val.doc), updated_at: pgTs(this.val.updated_at) };
      cloud.rows.set(this.val.user_id, row); result = { data: [{ updated_at: row.updated_at }], error: null, status: 201 };
    } else if (this.op === 'upsert') {
      const row = { doc: sortKeys(this.val.doc), updated_at: pgTs(this.val.updated_at) };
      cloud.rows.set(this.val.user_id, row); result = { data: [{ updated_at: row.updated_at }], error: null, status: 201 };
    } else if (this.op === 'update') {
      const row = cloud.rows.get(uidF);
      if (!row || !this.match(row, uidF)) result = { data: [], error: null, status: 200 };
      else { row.doc = sortKeys(this.val.doc); row.updated_at = pgTs(this.val.updated_at); result = { data: [{ updated_at: row.updated_at }], error: null, status: 200 }; }
    }
    if (cloud.loseResponse) { cloud.loseResponse = false; return netErr(); }
    return result;
  }
}
// ---------- Tablas relacionales ----------
const TDEFS = new Map();
COLLECTIONS.forEach((d) => TDEFS.set(d.table, { pk: 'id', cols: d.cols }));
TDEFS.set(SETTINGS.table, { pk: 'user_id', cols: SETTINGS.cols });
TDEFS.set('storage_meta', { pk: 'user_id', cols: [] });
TDEFS.set('units', { pk: 'id', cols: [] });
TDEFS.set('payment_methods', { pk: 'id', cols: [] });
const tableByKey = Object.fromEntries(COLLECTIONS.map((d) => [d.key, d.table]));
const clone = (v) => JSON.parse(JSON.stringify(v));
function pgTime(iso) { // timestamptz como lo devuelve PostgREST: sin ceros finales, con +00:00
  return iso.replace(/\.(\d*?)0*Z$/, (m, f) => (f ? `.${f}Z` : 'Z')).replace('Z', '+00:00');
}
function tableRows(name) {
  if (!cloud.tables.has(name)) cloud.tables.set(name, new Map());
  return cloud.tables.get(name);
}
const pgErr = (code, message, status) => ({ data: null, error: { code, message }, status });
class TQ {
  constructor(table) { this.table = table; this.op = 'select'; this.filters = []; this.orders = []; }
  select() { return this; }
  insert(v) { this.op = 'upsert'; this.val = v; return this; }
  upsert(v) { this.op = 'upsert'; this.val = v; return this; }
  update(v) { this.op = 'update'; this.val = v; return this; }
  delete() { this.op = 'delete'; return this; }
  eq(c, v) { this.filters.push((r) => r[c] === v); return this; }
  noCol(c) { const def = TDEFS.get(this.table); if (def && def.pk !== 'id' && (c === 'deleted_at' || c === 'id')) this.badCol = this.badCol || c; }
  is(c, v) { this.noCol(c); this.filters.push((r) => (v === null ? r[c] === null || r[c] === undefined : r[c] === v)); return this; }
  in(c, list) { this.filters.push((r) => list.includes(r[c])); return this; }
  order(c) { this.noCol(c); this.orders.push(c); return this; }
  range(a, b) { this.from = a; this.to = b; return this; }
  limit(n) { this.max = n; return this; }
  maybeSingle() { this.single = true; return this; }
  then(res, rej) { return Promise.resolve().then(() => this.exec()).then(res, rej); }
  stamp(row, isNew) {
    cloud.tick += 1;
    const t = pgTime(new Date(1800000000000 + cloud.tick * 1000).toISOString());
    row.updated_at = t;
    if (isNew) row.created_at = t;
  }
  normalize(row, info) {
    const out = clone(row);
    for (const col of info.cols) {
      const v = out[col.column];
      if (v === undefined) out[col.column] = null;
      if (v === null || v === undefined) {
        if (!col.n) return { error: pgErr('23502', `null value in column "${col.column}" violates not-null constraint`, 400) };
        continue;
      }
      if (col.type === 'money') { if (v < 0) return { error: pgErr('23514', `check violation ${col.column}`, 400) }; out[col.column] = Number(v.toFixed(2)); }
      if (col.type === 'enum' && !col.values.includes(v)) return { error: pgErr('23514', `check violation ${col.column}`, 400) };
      if (col.type === 'ts') out[col.column] = pgTime(v);
      if (col.type === 'ref') {
        const parent = tableRows(tableByKey[col.ref]).get(v);
        if (!parent || parent.user_id !== out.user_id) return { error: pgErr('23503', `foreign key violation ${col.column}`, 409) };
      }
      if (col.type === 'json') out[col.column] = sortKeys(clone(v));
    }
    out.extra = sortKeys(out.extra === undefined ? {} : clone(out.extra));
    if (info.pk === 'id' && out.deleted_at === undefined) out.deleted_at = null;
    return { row: out };
  }
  exec() {
    cloud.tlog.push({ op: this.op, table: this.table, n: Array.isArray(this.val) ? this.val.length : 0 });
    if (cloud.down) return netErr();
    if (this.badCol) return pgErr('42703', `column ${this.table}.${this.badCol} does not exist`, 400);
    const info = TDEFS.get(this.table);
    if (!cloud.tablesEnabled || !info || (cloud.missing && cloud.missing.has(this.table))) return pgErr('42P01', `relation "public.${this.table}" does not exist`, 404);
    if (cloud.tfail) { const failure = cloud.tfail(this.op, this.table, this.val); if (failure) return failure; }
    const uid = cloud.session?.user?.id;
    const store = tableRows(this.table);
    const visible = () => [...store.values()].filter((r) => r.user_id === uid && this.filters.every((f) => f(r)));
    if (this.op === 'select') {
      let rows = visible();
      this.orders.forEach((c) => { rows = rows.sort((a, b) => String(a[c]).localeCompare(String(b[c]))); });
      const cap = Math.min(cloud.maxRows, this.max ?? Infinity);
      rows = rows.slice(this.from || 0, this.to === undefined ? undefined : this.to + 1).slice(0, cap);
      const data = clone(rows);
      return { data: this.single ? (data[0] || null) : data, error: null, status: 200 };
    }
    if (this.op === 'upsert') {
      const list = Array.isArray(this.val) ? this.val : [this.val];
      const seen = new Set();
      const staged = [];
      for (const raw of list) {
        const row = { ...raw, user_id: raw.user_id ?? uid };
        if (row.user_id !== uid) return pgErr('42501', 'new row violates row-level security policy', 403);
        if (seen.has(row[info.pk])) return pgErr('21000', 'ON CONFLICT DO UPDATE command cannot affect row a second time', 500);
        seen.add(row[info.pk]);
        const existing = store.get(row[info.pk]);
        if (existing && existing.user_id !== uid) return pgErr('42501', 'new row violates row-level security policy', 403);
        const merged = existing ? { ...existing, ...row } : row;
        const result = this.normalize(merged, info);
        if (result.error) return result.error;
        if (cloud.tmutate) cloud.tmutate(this.table, result.row);
        this.stamp(result.row, !existing);
        if (existing) result.row.created_at = existing.created_at;
        staged.push(result.row);
      }
      staged.forEach((r) => store.set(r[info.pk], r));
      return { data: null, error: null, status: 201 };
    }
    if (this.op === 'update') {
      const rows = visible();
      for (const r of rows) {
        Object.assign(r, clone(this.val));
        this.stamp(r, false);
      }
      return { data: null, error: null, status: 204 };
    }
    // delete: RESTRICT / SET NULL como Postgres (aunque el hijo esté borrado suave)
    const rows = visible();
    for (const r of rows) {
      for (const d of COLLECTIONS) for (const col of d.cols) {
        if (col.type !== 'ref' || tableByKey[col.ref] !== this.table) continue;
        const kids = [...tableRows(d.table).values()].filter((k) => k[col.column] === r.id && !rows.includes(k));
        if (kids.length && col.onDelete === 'restrict') return pgErr('23503', `delete on ${this.table} violates foreign key ${d.table}.${col.column}`, 409);
        kids.forEach((k) => { k[col.column] = null; });
      }
    }
    rows.forEach((r) => store.delete(r[info.pk]));
    return { data: null, error: null, status: 204 };
  }
}

export const supabase = {
  from(table) { return table === 'app_data' ? new Q() : new TQ(table); },
  auth: { async getSession() { return { data: { session: cloud.session }, error: null }; } },
};
