// Mapeo PURO entre el documento JSON versionado (storage.js) y las tablas relacionales de
// supabase/schema-tables.sql. Sin red, sin localStorage, sin estado: solo funciones.
//
// Reglas de fidelidad (fromRow(toRow(x)) debe ser igual a x, campo por campo):
// - Cada colección ↔ una tabla; cada campo conocido ↔ una columna tipada (camelCase → snake_case).
// - Campos desconocidos/legados viajan en `extra` (jsonb): nada se pierde.
// - Lo que una columna no puede representar (tipo inesperado, dinero con >2 decimales, fecha con
//   hora, referencia colgante, id que no es UUID...) se guarda tal cual en `extra.__m.raw[campo]` y
//   la columna recibe un valor seguro; fromRow prefiere siempre el valor original.
// - `undefined` (ausente) vs `null`: cada columna tiene un "vacío por defecto" (ausente si `a`,
//   null si no). Solo se anota en `extra.__m` (`abs`/`nul`) cuando una fila se aparta del defecto.
// - Ids: los UUID válidos (minúsculas) se usan tal cual. Los demás se regeneran de forma
//   determinista a partir de (usuario|id) y el original queda en `extra.__m.raw.id`; las
//   referencias a ese id derivan al mismo UUID, así que son consistentes en todas partes.

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const TS_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const STATUS = ['active', 'inactive'];
const FALLBACK_DATE = '1970-01-01';

export function isUuid(value) {
  return typeof value === 'string' && UUID_RE.test(value);
}

// cyrb128: hash de 128 bits, sin dependencias (crypto.subtle es asíncrono; esto debe ser puro).
function hash128(text) {
  let h1 = 1779033703; let h2 = 3144134277; let h3 = 1013904242; let h4 = 2773480762;
  for (let i = 0; i < text.length; i += 1) {
    const k = text.charCodeAt(i);
    h1 = h2 ^ Math.imul(h1 ^ k, 597399067);
    h2 = h3 ^ Math.imul(h2 ^ k, 2869860233);
    h3 = h4 ^ Math.imul(h3 ^ k, 951274213);
    h4 = h1 ^ Math.imul(h4 ^ k, 2716044179);
  }
  h1 = Math.imul(h3 ^ (h1 >>> 18), 597399067);
  h2 = Math.imul(h4 ^ (h2 >>> 22), 2869860233);
  h3 = Math.imul(h1 ^ (h3 >>> 17), 951274213);
  h4 = Math.imul(h2 ^ (h4 >>> 19), 2716044179);
  h1 ^= (h2 ^ h3 ^ h4); h2 ^= h1; h3 ^= h1; h4 ^= h1;
  return [h1, h2, h3, h4].map((n) => (n >>> 0).toString(16).padStart(8, '0')).join('');
}

/** UUID determinista (forma v5) para una semilla de texto. */
export function derivedUuid(seed) {
  const h = hash128(String(seed));
  const variant = '89ab'[parseInt(h[16], 16) % 4];
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-${variant}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

/** Id de base de datos para un id del documento. */
export function dbId(original, userId) {
  return isUuid(original) ? original : derivedUuid(`${userId}|${original}`);
}

function isDateString(v) {
  const m = typeof v === 'string' && DATE_RE.exec(v);
  if (!m) return false;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.getUTCFullYear() === Number(m[1]) && d.getUTCMonth() === Number(m[2]) - 1 && d.getUTCDate() === Number(m[3]);
}

function isCanonicalTs(v) {
  if (typeof v !== 'string' || !TS_RE.test(v)) return false;
  const ms = Date.parse(v);
  return Number.isFinite(ms) && new Date(ms).toISOString() === v;
}

const round2 = (n) => Math.round(n * 100) / 100;

/** Serialización estable (claves ordenadas, `undefined` omitido) para comparar sin importar el orden. */
export function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).filter((k) => value[k] !== undefined).sort()
      .map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`).join(',')}}`;
  }
  return JSON.stringify(value === undefined ? null : value);
}

export function stableEqual(a, b) {
  return canonicalJson(a) === canonicalJson(b);
}

function jsonSafe(v) {
  try {
    const text = JSON.stringify(v);
    return text !== undefined && canonicalJson(JSON.parse(text)) === canonicalJson(v);
  } catch {
    return false;
  }
}

const CHECKS = {
  text: (v) => typeof v === 'string',
  money: (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v < 1e9 && round2(v) === v,
  num: (v) => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) < 1e15,
  int: (v) => Number.isInteger(v) && Math.abs(v) < 2147483648,
  bool: (v) => typeof v === 'boolean',
  date: isDateString,
  ts: isCanonicalTs,
  ref: (v) => typeof v === 'string' && v !== '',
  loose: (v) => typeof v === 'string' && v !== '',
  json: (v) => v !== null && jsonSafe(v),
  enum: (v, col) => col.values.includes(v),
};

function fallbackValue(col, v) {
  if (col.type === 'money' && typeof v === 'number' && Number.isFinite(v)) {
    return Math.min(Math.max(round2(v), 0), 999999999.99);
  }
  if (col.type === 'date') {
    if (typeof v === 'string' && isDateString(v.slice(0, 10))) return v.slice(0, 10);
    return col.n ? null : FALLBACK_DATE;
  }
  if (col.n) return null;
  switch (col.type) {
    case 'text': return '';
    case 'money': case 'num': case 'int': return 0;
    case 'bool': return false;
    case 'enum': return col.values[0];
    case 'json': return {};
    default: return null;
  }
}

// ---------- Definición de columnas ----------

// c(campo, columna, tipo, opciones): n = la columna admite NULL; a = el vacío por defecto del
// documento es "ausente" (no null); ref = colección referenciada (FK); values = enum permitido.
const c = (key, column, type, o = {}) => ({ key, column, type, n: false, a: false, ...o });
const ref = (key, column, to, o = {}) => c(key, column, 'ref', { n: true, ref: to, onDelete: 'set null', ...o });
const created = [
  c('createdAt', 'item_created_at', 'ts', { n: true }),
  c('updatedAt', 'item_updated_at', 'ts', { n: true }),
];
const name = c('name', 'name', 'text');
const notes = c('notes', 'notes', 'text');
const status = c('status', 'status', 'enum', { values: STATUS });
const recurrence = [
  c('frequency', 'frequency', 'text'),
  c('customRule', 'custom_rule', 'json', { n: true, a: true }),
  c('dueDay', 'due_day', 'int', { n: true, a: true }),
  c('endDate', 'end_date', 'date', { n: true, a: true }),
];

function def(key, table, comment, cols, o = {}) {
  return { key, table, comment, cols, sums: [], dateColumn: null, ...o };
}

// Orden de dependencias: padres antes que hijos (inserción); el borrado usa el orden inverso.
export const COLLECTIONS = [
  def('units', 'units', 'Unidades de medida del usuario: factor para convertir a la unidad base de su dimensión.', [
    c('code', 'code', 'text'), c('label', 'label', 'text'),
    c('dimension', 'dimension', 'enum', { values: ['mass', 'volume', 'piece', 'pack'] }),
    c('toBaseFactor', 'to_base_factor', 'num'), c('baseLabel', 'base_label', 'text'), status,
  ]),
  def('incomeTypes', 'income_types', 'Tipos de ingreso (catálogo editable).', [name, status]),
  def('expenseCategories', 'expense_categories', 'Categorías de gasto (catálogo editable).', [name, c('icon', 'icon', 'text'), status]),
  def('groceryCategories', 'grocery_categories', 'Categorías de mandado (catálogo editable).', [name, c('icon', 'icon', 'text'), status]),
  def('storeChains', 'store_chains', 'Cadenas de tiendas.', [name, notes, status]),
  def('stores', 'legacy_stores', 'Tiendas planas heredadas (v1/v2); se conservan por compatibilidad.', [
    name, c('location', 'location', 'text'), notes, status,
  ]),
  def('storeBranches', 'store_branches', 'Sucursales de una cadena de tiendas.', [
    ref('chainId', 'chain_id', 'storeChains', { onDelete: 'restrict' }),
    name, c('location', 'location', 'text'), notes, status,
  ]),
  def('groceryProducts', 'grocery_products', 'Productos de mandado (concepto, sin marca ni presentación).', [
    name,
    ref('categoryId', 'category_id', 'groceryCategories', { onDelete: 'restrict' }),
    c('preferredUnit', 'preferred_unit', 'text'), notes, status,
  ]),
  def('productVariants', 'product_variants', 'Variantes (SKU) de un producto: marca, presentación y unidad de compra.', [
    ref('productId', 'product_id', 'groceryProducts', { onDelete: 'restrict' }),
    c('brand', 'brand', 'text', { n: true }),
    c('name', 'name', 'text', { n: true }),
    c('presentationAmount', 'presentation_amount', 'num', { n: true }),
    c('presentationUnit', 'presentation_unit', 'text', { n: true }),
    c('purchaseUnit', 'purchase_unit', 'text'),
    notes,
    ref('preferredBranchId', 'preferred_branch_id', 'storeBranches'),
    c('defaultPrice', 'default_price', 'money', { n: true }),
    status,
  ]),
  def('incomes', 'incomes', 'Ingresos (únicos o recurrentes).', [
    c('description', 'description', 'text'),
    ref('incomeTypeId', 'income_type_id', 'incomeTypes', { onDelete: 'restrict' }),
    c('amount', 'amount', 'money'),
    c('date', 'date', 'date'),
    ...recurrence, notes, ...created,
  ], { sums: ['amount'], dateColumn: 'date' }),
  def('expenses', 'expenses', 'Gastos (únicos o recurrentes).', [
    c('description', 'description', 'text'),
    ref('categoryId', 'category_id', 'expenseCategories', { onDelete: 'restrict' }),
    c('amount', 'amount', 'money'),
    c('date', 'date', 'date'),
    ...recurrence,
    c('paymentMethod', 'payment_method', 'text'),
    notes, ...created,
  ], { sums: ['amount'], dateColumn: 'date' }),
  def('expensePayments', 'expense_payments', 'Ocurrencias de gastos marcadas como pagadas.', [
    ref('expenseId', 'expense_id', 'expenses', { onDelete: 'restrict' }),
    c('occurrenceDate', 'occurrence_date', 'date'),
    c('paidDate', 'paid_date', 'date', { n: true }),
    created[0],
  ], { dateColumn: 'occurrence_date' }),
  def('movementTemplates', 'movement_templates', 'Plantillas para registrar movimientos rápido.', [
    c('type', 'type', 'enum', { values: ['income', 'expense'] }),
    name,
    c('description', 'description', 'text'),
    c('amount', 'amount', 'money', { n: true }),
    ref('incomeTypeId', 'income_type_id', 'incomeTypes'),
    ref('categoryId', 'category_id', 'expenseCategories'),
    c('frequency', 'frequency', 'text'),
    c('weekday', 'weekday', 'int', { n: true }),
    c('dueDay', 'due_day', 'int', { n: true }),
    c('intervalDays', 'interval_days', 'int', { n: true }),
    c('paymentMethod', 'payment_method', 'text'),
    notes, ...created,
  ]),
  def('groceryLists', 'grocery_lists', 'Listas de mandado.', [
    name,
    c('startDate', 'start_date', 'date'),
    c('weekNumber', 'week_number', 'int', { n: true }),
    c('status', 'status', 'text'),
    c('budget', 'budget', 'money', { n: true }),
    notes,
    ref('linkedExpenseId', 'linked_expense_id', 'expenses'),
    ref('activeBranchId', 'active_branch_id', 'storeBranches'),
    ...created,
  ], { dateColumn: 'start_date' }),
  def('groceryListItems', 'grocery_list_items', 'Productos dentro de una lista de mandado.', [
    ref('groceryListId', 'grocery_list_id', 'groceryLists', { onDelete: 'restrict' }),
    ref('productId', 'product_id', 'groceryProducts', { onDelete: 'restrict' }),
    ref('productVariantId', 'product_variant_id', 'productVariants'),
    ref('categoryId', 'category_id', 'groceryCategories'),
    c('quantity', 'quantity', 'num'),
    c('unit', 'unit', 'text'),
    c('selectedStoreId', 'selected_store_id', 'loose', { n: true }),
    ref('selectedBranchId', 'selected_branch_id', 'storeBranches'),
    c('estimatedPrice', 'estimated_price', 'money', { n: true }),
    c('actualPrice', 'actual_price', 'money', { n: true }),
    c('purchased', 'purchased', 'bool'),
    notes,
  ], { sums: ['estimated_price', 'actual_price'] }),
  def('prices', 'prices', 'Precios observados de productos en sucursales.', [
    ref('productId', 'product_id', 'groceryProducts', { onDelete: 'restrict' }),
    ref('productVariantId', 'product_variant_id', 'productVariants'),
    c('storeId', 'store_id', 'loose', { n: true }),
    ref('branchId', 'branch_id', 'storeBranches'),
    c('price', 'price', 'money'),
    c('unit', 'unit', 'text'),
    c('quantity', 'quantity', 'num'),
    c('date', 'date', 'date'),
    notes,
    c('source', 'source', 'enum', { values: ['purchase', 'manual', 'external'] }),
    ref('groceryListItemId', 'grocery_list_item_id', 'groceryListItems'),
    created[0],
  ], { sums: ['price'], dateColumn: 'date' }),
  def('budgets', 'budgets', 'Presupuestos (semanal, mensual, mandado o por categoría).', [
    c('scope', 'scope', 'enum', { values: ['weekly', 'monthly', 'grocery', 'category'] }),
    ref('categoryId', 'category_id', 'expenseCategories'),
    c('amount', 'amount', 'money'),
    ...created,
  ]),
];

// Ajustes del documento: 1 fila por usuario (la PK es user_id). Todo lo no listado va a `extra`.
export const SETTINGS = {
  key: 'settings',
  table: 'user_settings',
  single: true,
  comment: 'Preferencias del usuario (1 fila por usuario); lo no mapeado queda en extra.',
  sums: [],
  dateColumn: null,
  cols: [
    c('currency', 'currency', 'text', { n: true, a: true }),
    c('mode', 'mode', 'enum', { n: true, a: true, values: ['system', 'light', 'dark'] }),
    c('palette', 'palette', 'text', { n: true, a: true }),
    c('theme', 'theme', 'text', { n: true, a: true }),
    ref('mandadoCategoryId', 'mandado_category_id', 'expenseCategories'),
    c('remindersDaysAhead', 'reminders_days', 'int', { n: true, a: true }),
    c('selectedWeek', 'selected_week', 'int', { n: true, a: true }),
    c('selectedMonth', 'selected_month', 'int', { n: true, a: true }),
    c('selectedYear', 'selected_year', 'int', { n: true, a: true }),
    c('selectedWeekDate', 'selected_week_date', 'text', { n: true, a: true }),
    c('selectedGroceryListId', 'selected_grocery_list_id', 'loose', { n: true, a: true }),
    c('sidebarCollapsed', 'sidebar_collapsed', 'bool', { n: true, a: true }),
  ],
};

export const COLLECTION_KEYS = COLLECTIONS.map((d) => d.key);
const DEFS = Object.fromEntries([...COLLECTIONS, SETTINGS].map((d) => [d.key, d]));

export function getDefinition(key) {
  return DEFS[key];
}

/** Conjuntos de ids originales por colección (para detectar referencias colgantes). */
export function buildContext(doc) {
  const ids = {};
  COLLECTIONS.forEach((d) => {
    const set = new Set();
    (Array.isArray(doc?.[d.key]) ? doc[d.key] : []).forEach((item) => { if (item && item.id !== undefined) set.add(item.id); });
    ids[d.key] = set;
  });
  return { ids };
}

// ---------- toRow / fromRow ----------

function encodeColumn(col, v, userId, ctx, raw) {
  if (col.type === 'ref' || col.type === 'loose') {
    if (!CHECKS[col.type](v)) { raw[col.key] = v; return null; }
    if (col.type === 'ref' && ctx?.ids?.[col.ref] && !ctx.ids[col.ref].has(v)) { raw[col.key] = v; return null; }
    if (!isUuid(v)) raw[col.key] = v;
    return dbId(v, userId);
  }
  if (CHECKS[col.type](v, col)) return v;
  raw[col.key] = v;
  return fallbackValue(col, v);
}

function encode(d, item, userId, ctx) {
  const row = {};
  const raw = {};
  const abs = [];
  const nul = [];
  d.cols.forEach((col) => {
    const v = item[col.key];
    if (v === undefined) {
      if (!col.a) abs.push(col.key);
      row[col.column] = fallbackValue(col, undefined);
    } else if (v === null) {
      if (col.n) {
        if (col.a) nul.push(col.key);
        row[col.column] = null;
      } else {
        raw[col.key] = null;
        row[col.column] = fallbackValue(col, null);
      }
    } else {
      row[col.column] = encodeColumn(col, v, userId, ctx, raw);
    }
  });
  const known = new Set(d.cols.map((col) => col.key));
  if (!d.single) known.add('id');
  const extra = {};
  Object.keys(item).forEach((k) => { if (!known.has(k) && item[k] !== undefined) extra[k] = item[k]; });
  const m = {};
  if (Object.keys(raw).length) m.raw = raw;
  if (abs.length) m.abs = abs;
  if (nul.length) m.nul = nul;
  return { row, extra, m };
}

function decodeColumn(col, value) {
  switch (col.type) {
    case 'ts': return new Date(value).toISOString();
    case 'money': case 'num': case 'int': return Number(value);
    case 'date': return String(value).slice(0, 10);
    default: return value;
  }
}

function decode(d, row) {
  const m = (row.extra && row.extra.__m) || {};
  const item = {};
  if (!d.single) item.id = m.raw && m.raw.id !== undefined ? m.raw.id : row.id;
  d.cols.forEach((col) => {
    if (m.raw && Object.prototype.hasOwnProperty.call(m.raw, col.key)) { item[col.key] = m.raw[col.key]; return; }
    if (m.abs && m.abs.includes(col.key)) return;
    const value = row[col.column];
    if (value === null || value === undefined) {
      if (col.a && !(m.nul && m.nul.includes(col.key))) return;
      item[col.key] = null;
      return;
    }
    item[col.key] = decodeColumn(col, value);
  });
  Object.keys(row.extra || {}).forEach((k) => { if (k !== '__m') item[k] = row.extra[k]; });
  return item;
}

/** Fila de tabla para un elemento (o null si no es un objeto con id). `index` = posición en el arreglo. */
export function toRow(key, item, userId, { ctx = null, index = 0 } = {}) {
  const d = DEFS[key];
  if (!d || !item || typeof item !== 'object' || Array.isArray(item)) return null;
  if (!d.single && (item.id === undefined || item.id === null || item.id === '')) return null;
  const { row, extra, m } = encode(d, item, userId, ctx);
  const out = d.single ? { user_id: userId } : { id: dbId(item.id, userId), user_id: userId };
  if (!d.single && !isUuid(item.id)) m.raw = { id: item.id, ...(m.raw || {}) };
  if (Object.keys(m).length) extra.__m = m;
  Object.assign(out, row);
  if (!d.single) { out.position = index; out.deleted_at = null; }
  out.extra = extra;
  return out;
}

/** Elemento del documento a partir de una fila de tabla. */
export function fromRow(key, row) {
  return decode(DEFS[key], row);
}

/** Atajo por colección: { table, columns, toRow(item, userId), fromRow(row) }. */
export function getMapping(key) {
  const d = DEFS[key];
  return {
    table: d.table,
    columns: d.cols.map((col) => ({ key: col.key, column: col.column, type: col.type })),
    toRow: (item, userId, opts) => toRow(key, item, userId, opts),
    fromRow: (row) => fromRow(key, row),
  };
}

/** Columnas de dinero (en centavos) de una fila, para verificar sumas. */
export function rowCents(key, row) {
  return DEFS[key].sums.reduce((total, column) => total + Math.round(Number(row[column] || 0) * 100), 0);
}
