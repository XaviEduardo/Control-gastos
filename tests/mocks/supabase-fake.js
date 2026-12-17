// Supabase FALSO en memoria para el harness (sin red).
function sortKeys(v) {
  if (Array.isArray(v)) return v.map(sortKeys);
  if (v && typeof v === 'object') { const o = {}; Object.keys(v).sort((a, b) => b.localeCompare(a)).forEach((k) => { o[k] = sortKeys(v[k]); }); return o; }
  return v;
}
let micro = 0;
function pgTs(iso) { micro += 1; return iso.replace('Z', '+00:00'); }
export const cloud = {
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
export const supabase = {
  from() { return new Q(); },
  auth: { async getSession() { return { data: { session: cloud.session }, error: null }; } },
};
