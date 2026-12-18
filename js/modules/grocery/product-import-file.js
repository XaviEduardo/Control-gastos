// Lectura de archivos para "Importar productos": decide el formato, carga de forma perezosa la
// librería necesaria (pdf.js, SheetJS o Tesseract) y devuelve [{ category, products }] con el
// parser puro de importDocumentService.js. No toca el catálogo ni el estado.

import {
  pdfPagesToText, parseListText, parseCsv, rowsToGroups, mergeGroups, countProducts, limitProducts, MAX_IMPORT_PRODUCTS,
} from '../../services/importDocumentService.js';

export const MAX_FILE_BYTES = 15 * 1024 * 1024;
export const FILE_ACCEPT = '.pdf,.xlsx,.xls,.csv,.txt,image/*';
export const OCR_WARNING = 'Reconocimiento de texto: puede haber errores, revisa la vista previa.';

const TESSERACT_SRC = 'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js';
const TESSERACT_SRI = 'sha384-GJqSu7vueQ9qN0E9yLPb3Wtpd7OrgK8KmYzC8T1IysG1bcvxvIO4qtYR/D3A991F';
const vendorUrl = (file) => new URL(`../../vendor/${file}`, import.meta.url).href;
const MAX_OCR_PAGES = 10;
const OCR_MAX_SIDE = 2200;

/** 'pdf' | 'sheet' | 'csv' | 'text' | 'image' | null según extensión/MIME. */
export function detectKind(file) {
  const name = String(file?.name || '').toLowerCase();
  const type = String(file?.type || '').toLowerCase();
  if (type === 'application/pdf' || name.endsWith('.pdf')) return 'pdf';
  if (/\.(xlsx|xls)$/.test(name) || type.includes('spreadsheetml') || type === 'application/vnd.ms-excel' && !name.endsWith('.csv')) return 'sheet';
  if (name.endsWith('.csv') || type === 'text/csv') return 'csv';
  if (name.endsWith('.txt') || type === 'text/plain') return 'text';
  if (type.startsWith('image/') || /\.(png|jpe?g|webp|heic|heif|gif|bmp)$/.test(name)) return 'image';
  return null;
}

const scriptPromises = new Map();
function loadScript(src, { integrity } = {}) {
  if (scriptPromises.has(src)) return scriptPromises.get(src);
  const promise = new Promise((resolve, reject) => {
    const el = document.createElement('script');
    el.src = src;
    el.async = true;
    if (integrity) { el.integrity = integrity; el.crossOrigin = 'anonymous'; }
    el.onload = () => resolve();
    el.onerror = () => { scriptPromises.delete(src); reject(new Error(`No se pudo cargar ${src}`)); };
    document.head.appendChild(el);
  });
  scriptPromises.set(src, promise);
  return promise;
}

async function loadPdfJs() {
  if (!window.pdfjsLib) await loadScript(vendorUrl('pdf.min.js'));
  window.pdfjsLib.GlobalWorkerOptions.workerSrc = vendorUrl('pdf.worker.min.js');
  return window.pdfjsLib;
}

async function loadSheetJs() {
  if (!window.XLSX) await loadScript(vendorUrl('xlsx.mini.min.js'));
  return window.XLSX;
}

async function loadTesseract() {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new Error('Reconocer texto de imágenes necesita conexión a internet. Conéctate e inténtalo de nuevo.');
  }
  if (!window.Tesseract) {
    try { await loadScript(TESSERACT_SRC, { integrity: TESSERACT_SRI }); } catch (error) {
      throw new Error('No se pudo cargar el reconocimiento de texto. Revisa tu conexión e inténtalo de nuevo.');
    }
  }
  return window.Tesseract;
}

/** OCR en español de una lista de canvas. onProgress(0..1). Devuelve el texto de todas las páginas. */
async function ocrCanvases(canvases, onProgress) {
  const Tesseract = await loadTesseract();
  let page = 0;
  let worker;
  try {
    worker = await Tesseract.createWorker('spa', 1, {
      logger: (m) => { if (m.status === 'recognizing text' && onProgress) onProgress((page + m.progress) / canvases.length); },
    });
  } catch (error) {
    throw new Error('No se pudo iniciar el reconocimiento de texto. Revisa tu conexión e inténtalo de nuevo.');
  }
  try {
    const texts = [];
    for (page = 0; page < canvases.length; page += 1) {
      const { data } = await worker.recognize(canvases[page]);
      texts.push(data.text || '');
    }
    if (onProgress) onProgress(1);
    return texts.join('\n');
  } finally {
    await worker.terminate();
  }
}

function scaledCanvas(source, width, height) {
  const scale = Math.min(1, OCR_MAX_SIDE / Math.max(width, height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  canvas.getContext('2d').drawImage(source, 0, 0, canvas.width, canvas.height);
  return canvas;
}

async function readImage(file, { onProgress, onStatus }) {
  let bitmap;
  try { bitmap = await createImageBitmap(file); } catch (error) {
    throw new Error('Tu navegador no pudo abrir esta imagen (los HEIC no siempre se admiten). Usa una foto JPG o PNG, o una captura.');
  }
  onStatus?.('Reconociendo texto…');
  const text = await ocrCanvases([scaledCanvas(bitmap, bitmap.width, bitmap.height)], onProgress);
  if (bitmap.close) bitmap.close();
  return { groups: parseListText(text), source: 'ocr' };
}

async function readPdf(file, { onProgress, onStatus }) {
  const pdfjs = await loadPdfJs();
  let doc;
  try {
    doc = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
  } catch (error) {
    if (error?.name === 'PasswordException') throw new Error('El PDF está protegido con contraseña. Quítale la protección e inténtalo de nuevo.');
    throw new Error('No se pudo leer el PDF: el archivo está dañado o no es un PDF válido.');
  }
  const pages = [];
  for (let n = 1; n <= doc.numPages; n += 1) {
    const page = await doc.getPage(n);
    const content = await page.getTextContent();
    pages.push({
      width: page.getViewport({ scale: 1 }).width,
      items: content.items.map((i) => ({ str: i.str, x: i.transform[4], y: i.transform[5], w: i.width })),
    });
    if (onProgress) onProgress(n / doc.numPages);
  }
  const text = pdfPagesToText(pages);
  if ((text.match(/\p{L}/gu) || []).length >= 15) return { groups: parseListText(text), source: 'pdf' };

  // PDF escaneado (sin texto): se dibuja cada página y se reconoce con OCR.
  onStatus?.('El PDF no tiene texto seleccionable. Reconociendo texto…');
  const canvases = [];
  for (let n = 1; n <= Math.min(doc.numPages, MAX_OCR_PAGES); n += 1) {
    const page = await doc.getPage(n);
    const viewport = page.getViewport({ scale: 2 });
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(viewport.width);
    canvas.height = Math.round(viewport.height);
    await page.render({ canvasContext: canvas.getContext('2d'), viewport }).promise;
    canvases.push(canvas);
  }
  const ocrText = await ocrCanvases(canvases, onProgress);
  return { groups: parseListText(ocrText), source: 'ocr', truncatedPages: doc.numPages > MAX_OCR_PAGES };
}

async function readSheet(file) {
  const XLSX = await loadSheetJs();
  let workbook;
  try {
    workbook = XLSX.read(new Uint8Array(await file.arrayBuffer()), { type: 'array' });
  } catch (error) {
    if (/password|encrypt/i.test(String(error?.message))) throw new Error('El archivo está protegido con contraseña. Quítale la protección e inténtalo de nuevo.');
    throw new Error('No se pudo leer la hoja de cálculo: el archivo está dañado o no es válido.');
  }
  const lists = workbook.SheetNames.map((name) => rowsToGroups(XLSX.utils.sheet_to_json(workbook.Sheets[name], { header: 1, raw: false, defval: '' })));
  return { groups: mergeGroups(lists), source: 'sheet' };
}

async function readPlainText(file) {
  let text = await file.text();
  if (text.includes('�')) text = new TextDecoder('windows-1252').decode(await file.arrayBuffer());
  return text;
}

/** Lee el archivo y devuelve { groups, source, warnings }. Lanza Error con mensaje en español. */
export async function readProductFile(file, { onProgress, onStatus } = {}) {
  if (!file) throw new Error('Elige un archivo.');
  if (!file.size) throw new Error('El archivo está vacío.');
  if (file.size > MAX_FILE_BYTES) throw new Error(`El archivo pesa más de ${Math.round(MAX_FILE_BYTES / 1048576)} MB. Elige uno más pequeño.`);
  const kind = detectKind(file);
  if (!kind) throw new Error('Formato no compatible. Usa PDF, Excel (.xlsx, .xls), CSV, TXT o una imagen.');

  const ctx = { onProgress, onStatus };
  let result;
  if (kind === 'pdf') result = await readPdf(file, ctx);
  else if (kind === 'sheet') result = await readSheet(file);
  else if (kind === 'image') result = await readImage(file, ctx);
  else {
    const text = await readPlainText(file);
    const groups = kind === 'csv' ? rowsToGroups(parseCsv(text)) : [];
    result = { groups: groups.length ? groups : parseListText(text), source: 'text' };
  }

  if (!countProducts(result.groups)) throw new Error('No se encontraron productos en el archivo. Revisa que tenga una lista de nombres, uno por línea o fila.');
  const limited = limitProducts(result.groups, MAX_IMPORT_PRODUCTS);
  const warnings = [];
  if (result.source === 'ocr') warnings.push(OCR_WARNING);
  if (limited.truncated) warnings.push(`El archivo tiene más de ${MAX_IMPORT_PRODUCTS} productos; solo se muestran los primeros ${MAX_IMPORT_PRODUCTS}.`);
  if (result.truncatedPages) warnings.push(`Solo se reconocieron las primeras ${MAX_OCR_PAGES} páginas.`);
  return { groups: limited.groups, source: result.source, warnings };
}
