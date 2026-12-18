// Servicio puro (sin DOM, sin State) para importar productos desde documentos: reconstruye líneas
// de un PDF a partir de las posiciones del texto, interpreta texto/CSV/hojas de cálculo y arma la
// vista previa. Devuelve estructuras simples; el alta real vive en groceryListBuilderService.js.
// Resultado de los parsers: [{ category, products: [{ name, unit?, price? }] }] (unit en bruto).

export const UNCATEGORIZED = 'Sin categoría';
export const MAX_IMPORT_PRODUCTS = 500;

/** Minúsculas, sin acentos, espacios colapsados (para comparar nombres/categorías). */
export function normalizeText(value) {
  return String(value ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim().replace(/\s+/g, ' ');
}

// ---------- PDF: items posicionados -> texto en orden de lectura por columnas ----------

const hasLetters = (s, n = 3) => (String(s).match(/\p{L}/gu) || []).length >= n;

/** Umbral X que separa dos columnas, o null si la página es de una sola columna. Solo cuentan los
 * textos con letras (así una columna de precios a la derecha no se confunde con otra columna). */
export function detectColumnSplit(items, pageWidth) {
  const xs = items.filter((i) => hasLetters(i.str)).map((i) => i.x).sort((a, b) => a - b);
  if (xs.length < 8) return null;
  let best = { gap: 0, at: 0, index: 0 };
  for (let i = 1; i < xs.length; i += 1) {
    const gap = xs[i] - xs[i - 1];
    if (gap > best.gap) best = { gap, at: (xs[i] + xs[i - 1]) / 2, index: i };
  }
  const minGap = (pageWidth || 600) * 0.2;
  const left = best.index;
  const right = xs.length - best.index;
  if (best.gap < minGap || left < 4 || right < 4) return null;
  return best.at;
}

function joinLine(parts) {
  let out = '';
  let prevEnd = null;
  parts.forEach((p) => {
    const text = p.str;
    if (!text) return;
    const gap = prevEnd === null ? 0 : p.x - prevEnd;
    if (out && !/\s$/.test(out) && !/^\s/.test(text) && gap > 1) out += ' ';
    out += text;
    prevEnd = p.x + (p.w || 0);
  });
  return out.replace(/\s+/g, ' ').trim();
}

function columnLines(items) {
  const rows = [];
  [...items].filter((i) => i.str && i.str.trim()).sort((a, b) => b.y - a.y || a.x - b.x).forEach((item) => {
    const row = rows.find((r) => Math.abs(r.y - item.y) <= 3);
    if (row) row.parts.push(item); else rows.push({ y: item.y, parts: [item] });
  });
  return rows.sort((a, b) => b.y - a.y).map((r) => joinLine(r.parts.sort((a, b) => a.x - b.x))).filter(Boolean);
}

/** pages: [{ width, items: [{ str, x, y, w }] }] (coordenadas PDF: y crece hacia arriba).
 * Por página: columna izquierda completa y luego la derecha. Devuelve las líneas de texto. */
export function pdfPagesToText(pages) {
  const lines = [];
  (pages || []).forEach((page) => {
    const items = page.items || [];
    const split = detectColumnSplit(items, page.width);
    if (split === null) { lines.push(...columnLines(items)); return; }
    lines.push(...columnLines(items.filter((i) => i.x < split)));
    lines.push(...columnLines(items.filter((i) => i.x >= split)));
  });
  return lines.join('\n');
}

// ---------- Texto -> categorías y productos ----------

const NOISE = [
  /^lista\s+de\s+(mandado|compras?|super|supermercado)\b/i,
  /p[aá]gina\s*\d+\s*(\/|de)\s*\d+/i,
  /^p[aá]g(ina)?\.?\s*\d+$/i,
  /^[\d\s.,/\-–—]+$/,
  /^[\p{P}\p{S}\s]+$/u,
];
const BOX_GLYPHS = /[□☐☑☒✓✔✗✘■▢◻◼▪▫]/gu;
const CONT_SUFFIX = /\s*[([]?\s*(?:cont\.?|continuaci[oó]n)\s*[)\]]?\s*$/i;
const MAX_NAME_LENGTH = 100;

function isCategoryLine(line) {
  const text = line.replace(/^[^\p{L}\p{N}]+/u, '').replace(CONT_SUFFIX, '').replace(/[:\s]+$/, '');
  if (!hasLetters(text)) return false;
  if (/\p{Ll}/u.test(text)) return false;
  return !/\d/.test(text) || /^\p{L}[\p{L}\s,/&.\-]*$/u.test(text);
}

function endsWithColon(line) {
  return /^[^\p{N}]{3,40}:\s*$/u.test(line) && line.split(/\s+/).length <= 4;
}

/** "HIGIENE PERSONAL" -> "Higiene personal"; conserva siglas cortas sin vocales (USB, TV). */
export function toTitleCase(raw) {
  const text = raw.toLocaleLowerCase('es');
  const words = raw.split(/(\s+)/).map((w, i) => (/^[A-ZÁÉÍÓÚÜÑ]{2,4}$/.test(w) && !/[AEIOUÁÉÍÓÚÜ]/.test(w) ? w : text.split(/(\s+)/)[i]));
  const out = words.join('');
  return out.charAt(0).toLocaleUpperCase('es') + out.slice(1);
}

function cleanCategory(line) {
  const name = line.replace(/^[^\p{L}\p{N}]+/u, '').replace(CONT_SUFFIX, '').replace(/[:\s]+$/, '').trim();
  return name ? toTitleCase(name) : UNCATEGORIZED;
}

const PRICE_TAIL = /(?:^|\s)(?:\$\s*(\d+(?:[.,]\d{1,2})?)|(\d+(?:[.,]\d{1,2})?)\s*\$|(\d+(?:[.,]\d{1,2})?)\s*(?:pesos|mxn))\s*$/i;
// Solo unidades de compra "grandes": g y ml suelen ser presentación ("600 ml") y se dejan en el nombre.
const UNIT_TAIL = /\s(\d+(?:[.,]\d+)?)\s*(kg|kilos?|l|lts?|litros?|pzas?|piezas?|paq|paquetes?)\s*$/i;

function toNumber(raw) {
  const n = Number(String(raw).replace(',', '.'));
  return Number.isFinite(n) ? n : null;
}

/** Interpreta una línea de producto. Conservador: ante duda todo queda en el nombre. */
export function parseProductLine(raw) {
  let text = String(raw)
    .replace(BOX_GLYPHS, ' ')
    .replace(/^\s*(?:\[\s*[xX]?\s*\]|[-•*·–—▪●○◦>]+)\s*/u, '')
    .replace(/^\s*\d{1,3}[.)]\s+/, '')
    .replace(/\s+/g, ' ')
    .trim();
  let price = null;
  const priceMatch = text.match(PRICE_TAIL);
  if (priceMatch) {
    const value = toNumber(priceMatch[1] ?? priceMatch[2] ?? priceMatch[3]);
    const rest = text.slice(0, priceMatch.index).trim();
    if (value && value > 0 && hasLetters(rest, 2)) { price = value; text = rest; }
  }
  let unit;
  const unitMatch = text.match(UNIT_TAIL);
  if (unitMatch && hasLetters(text.slice(0, unitMatch.index), 2)) {
    unit = unitMatch[2].toLowerCase();
    text = text.slice(0, unitMatch.index).trim();
  }
  const name = text.replace(/[\s.,;:]+$/, '').trim();
  const product = { name };
  if (unit) product.unit = unit;
  if (price) product.price = price;
  return product;
}

class GroupCollector {
  constructor() { this.map = new Map(); this.current = UNCATEGORIZED; }

  setCategory(name) { this.current = name || UNCATEGORIZED; }

  add(product, category = this.current) {
    if (!product.name || !hasLetters(product.name, 2) || product.name.length > MAX_NAME_LENGTH) return;
    const key = normalizeText(category);
    if (!this.map.has(key)) this.map.set(key, { category, products: [] });
    this.map.get(key).products.push(product);
  }

  result() { return [...this.map.values()].filter((g) => g.products.length); }
}

/** Texto libre (PDF, OCR, TXT) -> [{ category, products }]. */
export function parseListText(text) {
  const lines = String(text || '').split(/\r?\n|\f/).map((l) => l.replace(BOX_GLYPHS, ' ').replace(/\s+/g, ' ').trim()).filter(Boolean);
  const candidates = lines.filter((l) => !NOISE.some((re) => re.test(l)));
  // Si casi todo está en mayúsculas no hay forma de distinguir categorías de productos.
  const letterLines = candidates.filter((l) => hasLetters(l, 2));
  const upper = letterLines.filter((l) => !/\p{Ll}/u.test(l)).length;
  const allowCategories = !(letterLines.length >= 4 && upper / letterLines.length > 0.8);
  const collector = new GroupCollector();
  candidates.forEach((line) => {
    if (allowCategories && (isCategoryLine(line) || endsWithColon(line))) { collector.setCategory(cleanCategory(line)); return; }
    collector.add(parseProductLine(line));
  });
  return collector.result();
}

// ---------- CSV / hojas de cálculo ----------

/** CSV -> matriz de filas (comillas, saltos dentro de comillas; separador , ; o tab detectado). */
export function parseCsv(text) {
  const src = String(text || '').replace(/^﻿/, '');
  const firstLine = src.split(/\r?\n/, 1)[0] || '';
  const counts = [',', ';', '\t'].map((d) => ({ d, n: firstLine.split(d).length - 1 }));
  const delim = counts.sort((a, b) => b.n - a.n)[0].n > 0 ? counts[0].d : ',';
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < src.length; i += 1) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"' && src[i + 1] === '"') { cell += '"'; i += 1; } else if (ch === '"') quoted = false; else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === delim) { row.push(cell); cell = ''; } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i += 1;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += ch;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

const HEADER_ALIASES = {
  name: ['producto', 'productos', 'nombre', 'articulo', 'articulos', 'item', 'descripcion', 'concepto'],
  category: ['categoria', 'categorias', 'rubro', 'seccion', 'departamento', 'tipo'],
  unit: ['unidad', 'um', 'u m', 'unidad de medida', 'medida'],
  price: ['precio', 'precio unitario', 'costo', 'importe'],
};

function detectHeader(matrix) {
  for (let r = 0; r < Math.min(5, matrix.length); r += 1) {
    const cols = {};
    matrix[r].forEach((cell, c) => {
      const key = normalizeText(cell);
      Object.keys(HEADER_ALIASES).forEach((field) => {
        if (cols[field] === undefined && HEADER_ALIASES[field].includes(key)) cols[field] = c;
      });
    });
    if (cols.name !== undefined) return { row: r, cols };
  }
  return null;
}

/** Matriz de celdas (XLSX/XLS/CSV) -> [{ category, products }].
 * Con encabezados (Producto/Nombre, Categoría, Unidad, Precio) los usa; sin ellos, la primera
 * columna es el nombre y una fila de una sola celda en mayúsculas es una categoría. */
export function rowsToGroups(matrix) {
  const rows = (matrix || []).map((r) => (r || []).map((c) => (c === null || c === undefined ? '' : String(c).trim())));
  const collector = new GroupCollector();
  const header = detectHeader(rows);
  if (header) {
    const { cols } = header;
    rows.slice(header.row + 1).forEach((row) => {
      const name = (row[cols.name] || '').replace(/\s+/g, ' ');
      if (!name) return;
      if (cols.category !== undefined && row[cols.category]) collector.setCategory(cleanCategoryCell(row[cols.category]));
      const product = { name: name.replace(BOX_GLYPHS, '').trim() };
      if (cols.unit !== undefined && row[cols.unit]) product.unit = row[cols.unit];
      const price = cols.price !== undefined ? toNumber(row[cols.price].replace(/[$\s]/g, '')) : null;
      if (price && price > 0) product.price = price;
      collector.add(product);
    });
    return collector.result();
  }
  rows.forEach((row) => {
    const filled = row.filter(Boolean);
    if (!filled.length) return;
    const first = row.find(Boolean);
    if (filled.length === 1 && (isCategoryLine(first) || endsWithColon(first))) { collector.setCategory(cleanCategory(first)); return; }
    if (NOISE.some((re) => re.test(first))) return;
    collector.add(parseProductLine(first));
  });
  return collector.result();
}

function cleanCategoryCell(value) {
  const name = String(value).replace(CONT_SUFFIX, '').trim();
  if (!name) return UNCATEGORIZED;
  return /\p{Ll}/u.test(name) ? name : toTitleCase(name);
}

/** Une varios resultados (p. ej. una hoja por pestaña) fusionando categorías iguales. */
export function mergeGroups(lists) {
  const collector = new GroupCollector();
  (lists || []).forEach((groups) => groups.forEach((g) => g.products.forEach((p) => collector.add(p, g.category))));
  return collector.result();
}

// ---------- Vista previa ----------

/** Cuenta productos de grupos. */
export function countProducts(groups) {
  return (groups || []).reduce((n, g) => n + g.products.length, 0);
}

/** Recorta a `max` productos conservando el orden. Devuelve { groups, truncated }. */
export function limitProducts(groups, max = MAX_IMPORT_PRODUCTS) {
  let left = max;
  let truncated = false;
  const out = [];
  (groups || []).forEach((g) => {
    if (left <= 0) { truncated = truncated || g.products.length > 0; return; }
    const products = g.products.slice(0, left);
    if (products.length < g.products.length) truncated = true;
    left -= products.length;
    out.push({ ...g, products });
  });
  return { groups: out, truncated };
}

/** Arma la vista previa. categories: [{ id, name }] de mandado. existingNames: nombres del catálogo.
 * resolveUnit(raw) -> código de unidad o null. Devuelve:
 * { groups: [{ category, categoryId|null, isNew, uncategorized, items: [{ name, unit, price, duplicate, reason }] }], total, duplicates }.
 * Duplicado = existe en el catálogo o ya apareció antes en el archivo (sin mayúsculas/acentos). */
export function buildImportPreview(groups, { categories = [], existingNames = [], resolveUnit = () => null } = {}) {
  const existing = new Set(existingNames.map(normalizeText));
  const byName = new Map(categories.map((c) => [normalizeText(c.name), c]));
  const seen = new Set();
  let total = 0;
  let duplicates = 0;
  const out = (groups || []).map((g) => {
    const uncategorized = normalizeText(g.category) === normalizeText(UNCATEGORIZED) && !byName.has(normalizeText(g.category));
    const match = uncategorized ? null : byName.get(normalizeText(g.category));
    const items = g.products.map((p) => {
      const key = normalizeText(p.name);
      let reason = null;
      if (existing.has(key)) reason = 'ya existe';
      else if (seen.has(key)) reason = 'repetido en el archivo';
      seen.add(key);
      total += 1;
      if (reason) duplicates += 1;
      return { name: p.name, unit: p.unit ? (resolveUnit(p.unit) || null) : null, price: p.price || null, duplicate: Boolean(reason), reason };
    });
    return { category: uncategorized ? UNCATEGORIZED : (match ? match.name : g.category), categoryId: match ? match.id : null, isNew: !uncategorized && !match, uncategorized, items };
  });
  return { groups: out, total, duplicates };
}
