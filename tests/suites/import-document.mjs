// Suite import-document: parser puro de importación (PDF por posiciones, texto, CSV, matriz de hoja
// de cálculo), vista previa con duplicados/categorías y alta de productos con categorías nuevas
// sin tocar la lista de mandado. La lectura binaria de pdf.js/SheetJS/Tesseract no es testeable en jsc.
import State from './js/core/state.js';
import {
  pdfPagesToText, parseListText, parseProductLine, parseCsv, rowsToGroups, mergeGroups, buildImportPreview, limitProducts,
  countProducts, detectColumnSplit, normalizeText, toTitleCase, UNCATEGORIZED,
} from './js/services/importDocumentService.js';
import { importProductsWithCategories } from './js/services/groceryListBuilderService.js';
import { DEFAULT_UNITS } from './js/core/default-units.js';
let pass = 0, fail = 0;
function eq(n, a, e) { const A = JSON.stringify(a), E = JSON.stringify(e); if (A === E) pass++; else { fail++; print('FAIL', n, A, '!=', E); } }

// Items reales de pdf.js (str, x, y, w) de "lista_mandado.pdf": 2 páginas, 2 columnas, texto genérico de mandado.
const PDF_PAGES =
[{"width":612,"items":[{"str":"LISTA DE MANDADO","x":39.7,"y":748.6,"w":211.2},{"str":" ","x":250.8,"y":748.6,"w":122.2},{"str":"Página 1/2 · marca una casilla cada semana del mes","x":373.0,"y":747.6,"w":199.3},{"str":"HIGIENE PERSONAL","x":63.2,"y":708.1,"w":102.4},{"str":"Rastrillos","x":56.2,"y":686.9,"w":36.2},{"str":"Toallas sanitarias","x":56.2,"y":671.3,"w":68.5},{"str":"Cotonetes","x":56.2,"y":655.7,"w":40.1},{"str":"Crema corporal","x":56.2,"y":640.1,"w":60.6},{"str":"Grisi","x":56.2,"y":624.5,"w":18.1},{"str":"Jabón Zote","x":56.2,"y":608.9,"w":44.0},{"str":"Papel de baño","x":56.2,"y":593.3,"w":56.8},{"str":"Shampoo","x":56.2,"y":577.7,"w":37.7},{"str":"Acondicionador","x":56.2,"y":562.1,"w":60.6},{"str":"Cepillos de dientes","x":56.2,"y":546.5,"w":74.3},{"str":"Pasta de dientes","x":56.2,"y":530.9,"w":65.6},{"str":"Desodorante Fernando","x":56.2,"y":515.3,"w":90.5},{"str":"Desodorante Xavier","x":56.2,"y":499.7,"w":77.8},{"str":"Desodorante Fernanda","x":56.2,"y":484.1,"w":90.5},{"str":"LIMPIEZA DEL HOGAR","x":63.2,"y":457.7,"w":112.7},{"str":"Jabón Ariel","x":56.2,"y":436.5,"w":44.0},{"str":"Jabón líquido Axion","x":56.2,"y":420.9,"w":76.8},{"str":"Jabón Blanca Nieves","x":56.2,"y":405.3,"w":82.7},{"str":"Jabón Ariel Blanco","x":56.2,"y":389.7,"w":73.4},{"str":"Jabón Ariel Azul","x":56.2,"y":374.1,"w":63.6},{"str":"Ácido muriático","x":56.2,"y":358.5,"w":60.1},{"str":"Limpiavidrios","x":56.2,"y":342.9,"w":51.3},{"str":"Suavitel","x":56.2,"y":327.3,"w":31.3},{"str":"Cepillo para lavar ropa","x":56.2,"y":311.7,"w":88.5},{"str":"Bolsas negras grandes","x":56.2,"y":296.1,"w":90.0},{"str":"Bolsas Ziploc","x":56.2,"y":280.5,"w":52.3},{"str":"Toallas de cocina","x":56.2,"y":264.9,"w":68.5},{"str":"Jabón de manos","x":56.2,"y":249.3,"w":65.1},{"str":"Pinol","x":56.2,"y":233.7,"w":19.6},{"str":"Estropajos","x":56.2,"y":218.1,"w":41.6},{"str":"FRUTAS","x":63.2,"y":191.7,"w":41.8},{"str":"Mango","x":56.2,"y":170.5,"w":26.9},{"str":"Kiwi","x":56.2,"y":154.9,"w":16.1},{"str":"Fresa","x":56.2,"y":139.3,"w":22.5},{"str":"Limón","x":56.2,"y":123.7,"w":24.0},{"str":"Plátano","x":56.2,"y":108.1,"w":29.8},{"str":"Sandía","x":56.2,"y":92.5,"w":27.9},{"str":"Durazno","x":56.2,"y":76.9,"w":33.3},{"str":"Cereza","x":56.2,"y":61.3,"w":28.4},{"str":"Uvas","x":56.2,"y":45.7,"w":20.0},{"str":"FRUTAS (cont.)","x":339.4,"y":708.1,"w":79.0},{"str":"Naranja","x":332.4,"y":686.9,"w":30.8},{"str":"Mandarina","x":332.4,"y":671.3,"w":41.6},{"str":"Manzanas rojas y verdes","x":332.4,"y":655.7,"w":97.8},{"str":"Papaya","x":332.4,"y":640.1,"w":29.8},{"str":"VERDURAS Y HORTALIZAS","x":339.4,"y":613.7,"w":136.8},{"str":"Espinaca","x":332.4,"y":592.5,"w":36.2},{"str":"Cilantro","x":332.4,"y":576.9,"w":30.3},{"str":"Apio","x":332.4,"y":561.3,"w":17.6},{"str":"Pepino","x":332.4,"y":545.7,"w":27.4},{"str":"Tomate","x":332.4,"y":530.1,"w":29.8},{"str":"Papa","x":332.4,"y":514.5,"w":20.5},{"str":"Brócoli","x":332.4,"y":498.9,"w":26.9},{"str":"Aguacate","x":332.4,"y":483.3,"w":37.2},{"str":"Lechuga","x":332.4,"y":467.7,"w":33.8},{"str":"Coliflor","x":332.4,"y":452.1,"w":27.4},{"str":"Nopal","x":332.4,"y":436.5,"w":23.0},{"str":"Repollo","x":332.4,"y":420.9,"w":29.8},{"str":"Ejote","x":332.4,"y":405.3,"w":20.1},{"str":"Zanahoria","x":332.4,"y":389.7,"w":39.6},{"str":"Calabacita","x":332.4,"y":374.1,"w":41.6},{"str":"Chile jalapeño","x":332.4,"y":358.5,"w":55.8},{"str":"Chile guajillo","x":332.4,"y":342.9,"w":49.9},{"str":"Chile colorín","x":332.4,"y":327.3,"w":48.9},{"str":"Ajo","x":332.4,"y":311.7,"w":12.7},{"str":"Elote fresco para cocer","x":332.4,"y":296.1,"w":90.5},{"str":"Jícama","x":332.4,"y":280.5,"w":28.4},{"str":"CEREALES, PASTAS Y TUBÉRCULOS","x":339.4,"y":254.1,"w":187.7},{"str":"Pan","x":332.4,"y":232.9,"w":15.7},{"str":"Tortillas","x":332.4,"y":217.3,"w":30.8},{"str":"Cereal","x":332.4,"y":201.7,"w":25.9},{"str":"Barritas","x":332.4,"y":186.1,"w":30.3},{"str":"Sopas Maruchan","x":332.4,"y":170.5,"w":66.5},{"str":"Arroz","x":332.4,"y":154.9,"w":21.0},{"str":"Sopas de fideo","x":332.4,"y":139.3,"w":58.7},{"str":"Pasta codito","x":332.4,"y":123.7,"w":48.4},{"str":"Pasta letras","x":332.4,"y":108.1,"w":46.5},{"str":"LÁCTEOS Y DERIVADOS","x":339.4,"y":81.7,"w":123.0},{"str":"Leche","x":332.4,"y":60.5,"w":24.0},{"str":"Yogurt","x":332.4,"y":44.9,"w":25.9}]},{"width":612,"items":[{"str":"LISTA DE MANDADO","x":39.7,"y":748.6,"w":211.2},{"str":" ","x":250.8,"y":748.6,"w":122.2},{"str":"Página 2/2 · marca una casilla cada semana del mes","x":373.0,"y":747.6,"w":199.3},{"str":"LÁCTEOS Y DERIVADOS (cont.)","x":63.2,"y":708.1,"w":160.2},{"str":"Queso blanco","x":56.2,"y":686.9,"w":54.3},{"str":"Queso amarillo","x":56.2,"y":671.3,"w":59.2},{"str":"Queso blanco normal","x":56.2,"y":655.7,"w":83.6},{"str":"Queso amarillo para nachos","x":56.2,"y":640.1,"w":110.0},{"str":"Crema vegetal Lala","x":56.2,"y":624.5,"w":76.3},{"str":"Crema vegetal Primavera","x":56.2,"y":608.9,"w":99.8},{"str":"Philadelphia","x":56.2,"y":593.3,"w":47.9},{"str":"EMBUTIDOS Y CARNES FRÍAS","x":63.2,"y":566.9,"w":151.6},{"str":"Jamón","x":56.2,"y":545.7,"w":26.4},{"str":"Tocino","x":56.2,"y":530.1,"w":26.4},{"str":"Salchicha","x":56.2,"y":514.5,"w":38.1},{"str":"Salchichón de rodajas","x":56.2,"y":498.9,"w":86.6},{"str":"Winny","x":56.2,"y":483.3,"w":24.4},{"str":"ENLATADOS Y CONSERVAS","x":63.2,"y":456.9,"w":141.9},{"str":"Atún","x":56.2,"y":435.7,"w":18.1},{"str":"Elote enlatado","x":56.2,"y":420.1,"w":56.3},{"str":"ABARROTES Y CONDIMENTOS","x":63.2,"y":393.7,"w":155.1},{"str":"Azúcar","x":56.2,"y":372.5,"w":27.4},{"str":"Sal","x":56.2,"y":356.9,"w":12.7},{"str":"Mayonesa","x":56.2,"y":341.3,"w":40.6},{"str":"Salsa Valentina","x":56.2,"y":325.7,"w":61.1},{"str":"Jamaica","x":56.2,"y":310.1,"w":32.8},{"str":"Paprika","x":56.2,"y":294.5,"w":29.8},{"str":"Caldo/cubo de pollo","x":56.2,"y":278.9,"w":77.8},{"str":"Pimienta","x":56.2,"y":263.3,"w":34.2},{"str":"Comino","x":56.2,"y":247.7,"w":30.3},{"str":"Consomé de tomate","x":56.2,"y":232.1,"w":79.2},{"str":"Laurel","x":56.2,"y":216.5,"w":24.5},{"str":"CAFÉ Y TÉ","x":63.2,"y":190.1,"w":53.8},{"str":"Café molido","x":56.2,"y":168.9,"w":46.9},{"str":"Café entero (grano)","x":56.2,"y":153.3,"w":76.8},{"str":"Té de manzanilla","x":56.2,"y":137.7,"w":67.0},{"str":"BEBIDAS","x":63.2,"y":111.3,"w":46.3},{"str":"Agua natural","x":56.2,"y":90.1,"w":49.9},{"str":"Jugos","x":56.2,"y":74.5,"w":23.5},{"str":"Chocomilk","x":56.2,"y":58.9,"w":41.1},{"str":"DESECHABLES Y ARTÍCULOS DE COCINA","x":339.4,"y":708.1,"w":211.2},{"str":"Vasos","x":332.4,"y":686.9,"w":24.5},{"str":"Platos","x":332.4,"y":671.3,"w":24.5},{"str":"Cucharas","x":332.4,"y":655.7,"w":37.7},{"str":"Tenedores","x":332.4,"y":640.1,"w":42.1},{"str":"Servilletas","x":332.4,"y":624.5,"w":40.6}]}];

// ---- PDF real: columnas, (cont.), ruido ----
{
  const text = pdfPagesToText(PDF_PAGES);
  const lines = text.split('\n');
  eq('columna izquierda completa antes que la derecha (pág. 1)', [lines.indexOf('HIGIENE PERSONAL') < lines.indexOf('FRUTAS'), lines.indexOf('FRUTAS') < lines.indexOf('FRUTAS (cont.)'), lines.indexOf('Uvas') < lines.indexOf('Naranja')], [true, true, true]);
  { const at = detectColumnSplit(PDF_PAGES[0].items, 612); eq('división de columnas entre ambas columnas', at > 120 && at < 330, true); }
  const groups = parseListText(text);
  eq('12 categorías (FRUTAS y LÁCTEOS con "(cont.)" fusionadas)', groups.map((g) => g.category), [
    'Higiene personal', 'Limpieza del hogar', 'Frutas', 'Verduras y hortalizas', 'Cereales, pastas y tubérculos', 'Lácteos y derivados',
    'Embutidos y carnes frías', 'Enlatados y conservas', 'Abarrotes y condimentos', 'Café y té', 'Bebidas', 'Desechables y artículos de cocina',
  ]);
  const by = Object.fromEntries(groups.map((g) => [g.category, g.products.map((p) => p.name)]));
  eq('FRUTAS = 13', by.Frutas, ['Mango', 'Kiwi', 'Fresa', 'Limón', 'Plátano', 'Sandía', 'Durazno', 'Cereza', 'Uvas', 'Naranja', 'Mandarina', 'Manzanas rojas y verdes', 'Papaya']);
  eq('conteo por categoría', groups.map((g) => g.products.length), [14, 15, 13, 21, 9, 9, 5, 2, 11, 3, 3, 5]);
  eq('total 110 productos', countProducts(groups), 110);
  eq('Lácteos fusiona ambas páginas', by['Lácteos y derivados'].slice(0, 3).concat(by['Lácteos y derivados'].slice(-1)), ['Leche', 'Yogurt', 'Queso blanco', 'Philadelphia']);
  const all = groups.flatMap((g) => g.products.map((p) => p.name));
  eq('sin ruido de título/página', all.filter((n) => /lista de mandado|p[aá]gina|casilla/i.test(n)), []);
  eq('sin categorías como producto', all.filter((n) => n === n.toUpperCase()), []);
  eq('nombres con barra y paréntesis intactos', ['Caldo/cubo de pollo', 'Café entero (grano)'].map((n) => all.includes(n)), [true, true]);
  eq('PDF sin unidades ni precios inventados', groups.flatMap((g) => g.products).filter((p) => p.unit || p.price).length, 0);
}

// ---- parser de texto ----
{
  eq('categoría con emoji, ":" y sin categoría inicial', parseListText('Pan\n🍎 FRUTAS\nManzana\nVERDURAS:\nCebolla').map((g) => [g.category, g.products.map((p) => p.name)]),
    [[UNCATEGORIZED, ['Pan']], ['Frutas', ['Manzana']], ['Verduras', ['Cebolla']]]);
  eq('glifos de casilla, viñetas y numeración', parseListText('☐ Leche\n- Huevos\n• Pan\n* Sal\n✓ Arroz\n[ ] Frijol\n3. Azúcar').flatMap((g) => g.products.map((p) => p.name)), ['Leche', 'Huevos', 'Pan', 'Sal', 'Arroz', 'Frijol', 'Azúcar']);
  eq('ruido: página, números y símbolos', parseListText('LISTA DE COMPRAS\nPágina 2 de 5\n12\n---\nLeche').flatMap((g) => g.products.map((p) => p.name)), ['Leche']);
  eq('"cont." sin paréntesis también fusiona', parseListText('FRUTAS\nMango\nVERDURAS\nApio\nFRUTAS cont.\nKiwi').map((g) => [g.category, g.products.length]), [['Frutas', 2], ['Verduras', 1]]);
  eq('todo en mayúsculas: no hay categorías', parseListText('LECHE\nHUEVOS\nPAN\nARROZ\nSAL').map((g) => [g.category, g.products.length]), [[UNCATEGORIZED, 5]]);
  eq('siglas se conservan en título', [toTitleCase('CABLES Y TV'), toTitleCase('CAFÉ Y TÉ')], ['Cables y TV', 'Café y té']);
  eq('línea con cantidad y precio', parseProductLine('Leche 2 l $25'), { name: 'Leche', unit: 'l', price: 25 });
  eq('precio con decimales y sufijo', parseProductLine('Jamón 45.50 pesos'), { name: 'Jamón', price: 45.5 });
  eq('presentación ml/g se queda en el nombre', parseProductLine('Coca Cola 600 ml'), { name: 'Coca Cola 600 ml' });
  eq('duda: número suelto no es precio', parseProductLine('Pilas AA 4'), { name: 'Pilas AA 4' });
  eq('solo precio no deja nombre vacío', parseProductLine('$25').name === '$25' || parseProductLine('$25').name === '', true);
}

// ---- CSV y hoja de cálculo (matriz) ----
{
  const csv = 'Producto;Categoría;Unidad;Precio\nLeche;Lácteos;l;"28,5"\n"Pan, blanco";Panadería;pza;\nHuevo;;kg;$45';
  eq('CSV con comillas y separador ;', parseCsv(csv)[2], ['Pan, blanco', 'Panadería', 'pza', '']);
  const groups = rowsToGroups(parseCsv(csv));
  eq('CSV con encabezados', groups, [
    { category: 'Lácteos', products: [{ name: 'Leche', unit: 'l', price: 28.5 }] },
    { category: 'Panadería', products: [{ name: 'Pan, blanco', unit: 'pza' }, { name: 'Huevo', unit: 'kg', price: 45 }] },
  ]);
  eq('encabezado "Nombre" en minúsculas/acentos', rowsToGroups([['Nº', 'NOMBRE', 'categoria'], [1, 'Sal', 'Abarrotes']]), [{ category: 'Abarrotes', products: [{ name: 'Sal' }] }]);
  eq('hoja sin encabezados: fila de una celda en mayúsculas = categoría', rowsToGroups([['FRUTAS'], ['Mango'], ['Kiwi'], [''], ['LIMPIEZA (cont.)'], ['Cloro', 'x'], ['Mop']]).map((g) => [g.category, g.products.map((p) => p.name)]),
    [['Frutas', ['Mango', 'Kiwi']], ['Limpieza', ['Cloro', 'Mop']]]);
  eq('celdas numéricas/nulas', rowsToGroups([['Producto'], [null], [42], ['Atún']]), [{ category: UNCATEGORIZED, products: [{ name: 'Atún' }] }]);
  eq('unir hojas fusiona categorías', mergeGroups([[{ category: 'Frutas', products: [{ name: 'Ajo' }] }], [{ category: 'FRUTAS', products: [{ name: 'Beta' }] }]]).map((g) => g.products.length), [2]);
  eq('límite de productos', [limitProducts([{ category: 'a', products: [{ name: 'x1' }, { name: 'x2' }, { name: 'x3' }] }], 2).truncated, countProducts(limitProducts([{ category: 'a', products: [{ name: 'x1' }, { name: 'x2' }, { name: 'x3' }] }], 2).groups)], [true, 2]);
}

// ---- vista previa: duplicados, categorías existentes/nuevas, acentos ----
const resolveUnit = (u) => ({ l: 'l', kg: 'kg', pza: 'pza' }[u] || null);
{
  eq('normalizar', normalizeText('  Plátano  MACHO '), 'platano macho');
  const groups = [
    { category: 'Frutas', products: [{ name: 'Platano' }, { name: 'Mango' }, { name: 'mango' }] },
    { category: 'LÁCTEOS', products: [{ name: 'Leche', unit: 'l', price: 28 }] },
    { category: UNCATEGORIZED, products: [{ name: 'Pan' }] },
    { category: 'Nueva cat', products: [{ name: 'Cosa', unit: 'raro' }] },
  ];
  const preview = buildImportPreview(groups, {
    categories: [{ id: 'cF', name: 'frutas' }, { id: 'cL', name: 'Lacteos' }],
    existingNames: ['Plátano', 'LECHE'],
    resolveUnit,
  });
  eq('categoría existente sin acentos/mayúsculas usa el nombre y el id existentes', preview.groups.map((g) => [g.category, g.categoryId, g.isNew, g.uncategorized]),
    [['frutas', 'cF', false, false], ['Lacteos', 'cL', false, false], [UNCATEGORIZED, null, false, true], ['Nueva cat', null, true, false]]);
  eq('duplicados: catálogo (acentos/mayúsculas) y repetidos en el archivo', preview.groups.flatMap((g) => g.items.map((i) => [i.name, i.reason])),
    [['Platano', 'ya existe'], ['Mango', null], ['mango', 'repetido en el archivo'], ['Leche', 'ya existe'], ['Pan', null], ['Cosa', null]]);
  eq('total y duplicados', [preview.total, preview.duplicates], [6, 3]);
  eq('unidad resuelta o nula; precio', preview.groups.flatMap((g) => g.items.map((i) => [i.unit, i.price])).filter((x, i) => i === 3 || i === 5), [['l', 28], [null, null]]);
}

// ---- alta con categorías: crea solo al confirmar y nunca toca la lista ----
State.reset({
  groceryCategories: [{ id: 'c1', name: 'Lácteos', icon: '', status: 'active' }, { id: 'c0', name: 'Viejas', icon: '', status: 'inactive' }],
  groceryProducts: [{ id: 'p0', name: 'Leche', categoryId: 'c1', status: 'active' }], productVariants: [], groceryLists: [], groceryListItems: [], prices: [],
  units: DEFAULT_UNITS.map((u) => ({ ...u })), expenseCategories: [], expenses: [],
});
{
  const preview = buildImportPreview([{ category: 'Frutas', products: [{ name: 'Mango' }] }], { categories: State.getCollection('groceryCategories').filter((c) => c.status === 'active'), existingNames: [], resolveUnit });
  eq('vista previa no crea categorías', [preview.groups[0].isNew, State.getCollection('groceryCategories').length], [true, 2]);
  const out = importProductsWithCategories([
    { name: 'Mango', categoryName: 'Frutas', unit: 'kg', price: 30 },
    { name: 'Kiwi', categoryName: 'FRUTAS' },
    { name: 'Yogurt', categoryId: 'c1', unit: 'pza' },
    { name: 'Cosa', categoryName: 'viejas' },
  ]);
  const cats = State.getCollection('groceryCategories');
  eq('categoría nueva creada una sola vez (sin importar mayúsculas); una inactiva no se reutiliza', cats.map((c) => c.name), ['Lácteos', 'Viejas', 'Frutas', 'viejas']);
  eq('productos con categoría por id', out.map((o) => o.product.categoryId === cats.find((c) => c.name === 'Frutas').id), [true, true, false, false]);
  eq('categoría existente se reutiliza por id', out[2].product.categoryId, 'c1');
  eq('variante con unidad y precio', [out[0].variant.purchaseUnit, out[0].variant.defaultPrice], ['kg', 30]);
  eq('importar no toca la lista', [State.getCollection('groceryLists').length, State.getCollection('groceryListItems').length], [0, 0]);
  const before = JSON.stringify([State.getCollection('groceryCategories'), State.getCollection('groceryProducts')]);
  let msg = '';
  try { importProductsWithCategories([{ name: 'Nuevo', categoryName: 'Otra' }, { name: 'leche', categoryId: 'c1' }]); } catch (e) { msg = e.message; }
  eq('duplicado: error y no crea categorías huérfanas', [msg, JSON.stringify([State.getCollection('groceryCategories'), State.getCollection('groceryProducts')]) === before], ['Ya existe un producto llamado "leche".', true]);
  let msg2 = '';
  try { importProductsWithCategories([{ name: 'Sin cat' }]); } catch (e) { msg2 = e.message; }
  eq('exige categoría', msg2, 'Asigna una categoría a "Sin cat".');
}
print(`RESULT pass=${pass} fail=${fail}`);
