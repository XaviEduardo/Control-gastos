// Modal "Importar productos": pestaña "Pegar texto" (alta masiva, una línea por producto) y
// pestaña "Subir archivo" (PDF, Excel, CSV, TXT o imagen) con vista previa antes de guardar. Todo
// el parseo/alta vive en servicios (groceryListBuilderService.js, importDocumentService.js); aquí
// solo hay UI. Importar NUNCA agrega nada a la lista de mandado.

import { openModal } from '../../components/modal.js';
import { showToast } from '../../components/toast.js';
import { createCategoryRepository } from '../shared/category-repository.js';
import ProductRepository from './product.repository.js';
import { parseBulkProducts, importProducts, importProductsWithCategories } from '../../services/groceryListBuilderService.js';
import { buildImportPreview, normalizeText, MAX_IMPORT_PRODUCTS } from '../../services/importDocumentService.js';
import { resolveUnitCode } from '../../services/unitService.js';
import { readProductFile, FILE_ACCEPT, MAX_FILE_BYTES } from './product-import-file.js';
import { escapeHtml } from '../../core/validators.js';

const categoryRepo = createCategoryRepository('groceryCategories');
const EXAMPLE = 'Leche, pza, 28.5\nManzana, kg, 45\nJabón; pza\nPollo, kg, 95, Carnes';
const NONE = 'none';

export function openProductImport({ onDone } = {}) {
  const categories = categoryRepo.list({ includeInactive: false });
  const hasCategories = categories.length > 0;

  const formId = `product-import-${Date.now()}`;
  const form = document.createElement('form');
  form.id = formId;
  form.className = 'form-grid';
  form.noValidate = true;
  form.innerHTML = `
    <div class="import-tabs" role="tablist" aria-label="Cómo importar">
      <button type="button" class="chip chip--active" role="tab" id="${formId}-tab-text" aria-selected="true" aria-controls="${formId}-panel-text" data-tab="text">Pegar texto</button>
      <button type="button" class="chip" role="tab" id="${formId}-tab-file" aria-selected="false" aria-controls="${formId}-panel-file" tabindex="-1" data-tab="file">Subir archivo</button>
    </div>
    <div class="form-grid" role="tabpanel" id="${formId}-panel-text" aria-labelledby="${formId}-tab-text" data-panel="text">
      ${hasCategories ? `
      <div>
        <label for="${formId}-text">Productos (uno por línea)</label>
        <textarea id="${formId}-text" rows="8" placeholder="${escapeHtml(EXAMPLE)}" autocomplete="off"></textarea>
        <p class="text-muted text-xs mt-md">Formato: nombre, unidad, precio, categoría. Solo el nombre es obligatorio. Ejemplo: <code>Leche, pza, 28.5</code></p>
      </div>
      <div>
        <label for="${formId}-category">Categoría para todos</label>
        <select id="${formId}-category">${categories.map((c) => `<option value="${c.id}">${escapeHtml(c.name)}</option>`).join('')}</select>
      </div>
      <div class="import-preview" aria-live="polite"></div>` : '<p class="text-muted">Primero agrega una categoría de mandado, o usa «Subir archivo» (puede crear las categorías).</p>'}
    </div>
    <div class="form-grid" role="tabpanel" id="${formId}-panel-file" aria-labelledby="${formId}-tab-file" data-panel="file" hidden>
      <div class="import-drop" data-drop>
        <input type="file" id="${formId}-file" class="import-drop__input" accept="${FILE_ACCEPT}">
        <label for="${formId}-file" class="btn btn--secondary">Elegir archivo</label>
        <p class="import-drop__hint text-muted text-xs">o arrástralo aquí. PDF, Excel (.xlsx, .xls), CSV, TXT o foto/captura de una lista. Máximo ${Math.round(MAX_FILE_BYTES / 1048576)} MB.</p>
      </div>
      <div class="import-status" role="status" aria-live="polite"></div>
      <div class="import-file-preview"></div>
    </div>
  `;

  const tabs = [...form.querySelectorAll('[role="tab"]')];
  const panels = { text: form.querySelector('[data-panel="text"]'), file: form.querySelector('[data-panel="file"]') };
  const textarea = form.querySelector('textarea');
  const select = form.querySelector(`#${formId}-category`);
  const preview = form.querySelector('.import-preview');
  const fileInput = form.querySelector('input[type="file"]');
  const dropZone = form.querySelector('[data-drop]');
  const statusEl = form.querySelector('.import-status');
  const filePreview = form.querySelector('.import-file-preview');

  const footer = document.createElement('div');
  const cancelBtn = document.createElement('button');
  cancelBtn.type = 'button';
  cancelBtn.className = 'btn btn--ghost';
  cancelBtn.textContent = 'Cancelar';
  const importBtn = document.createElement('button');
  importBtn.type = 'submit';
  importBtn.className = 'btn btn--primary';
  importBtn.setAttribute('form', formId);
  footer.append(cancelBtn, importBtn);

  let mode = 'text';
  let parsed = { toCreate: [], duplicates: [], errors: [] };
  let rows = [];
  let options = [];
  let readToken = 0;

  // ---------- Pestaña "Pegar texto" (comportamiento original) ----------
  function updateText() {
    if (!textarea) { importBtn.textContent = 'Importar 0'; importBtn.disabled = true; return; }
    parsed = parseBulkProducts(textarea.value, { defaultCategoryId: select.value, defaultUnit: 'pza' });
    const { toCreate, duplicates, errors } = parsed;
    const hasText = textarea.value.trim().length > 0;
    preview.innerHTML = hasText
      ? `<div class="text-sm"><strong>${toCreate.length} nuevos</strong> · ${duplicates.length} duplicados (omitidos) · ${errors.length} con error</div>
         ${errors.length ? `<ul class="import-preview__errors">${errors.map((e) => `<li>Línea ${e.line}: ${escapeHtml(e.reason)}</li>`).join('')}</ul>` : ''}`
      : '';
    importBtn.textContent = `Importar ${toCreate.length}`;
    importBtn.disabled = toCreate.length === 0;
  }

  // ---------- Pestaña "Subir archivo": vista previa ----------
  const selectedRows = () => rows.filter((r) => r.selected && !r.duplicate);
  const optionLabel = (key) => options.find((o) => o.key === key)?.label || '';

  function recomputeDuplicates() {
    const existing = new Set(ProductRepository.list().map((p) => normalizeText(p.name)));
    const seen = new Set();
    rows.forEach((row) => {
      const key = normalizeText(row.name);
      let reason = null;
      if (!key) reason = null;
      else if (existing.has(key)) reason = 'ya existe';
      else if (seen.has(key)) reason = 'repetido en el archivo';
      if (key) seen.add(key);
      row.duplicate = Boolean(reason);
      row.reason = reason;
      if (row.duplicate) row.selected = false;
    });
  }

  function problems() {
    const chosen = selectedRows();
    const noCategory = chosen.filter((r) => r.catKey === NONE).length;
    const noName = chosen.filter((r) => !r.name.trim()).length;
    return { chosen, noCategory, noName };
  }

  function updateFileButton() {
    const { chosen, noCategory, noName } = problems();
    importBtn.textContent = `Importar ${chosen.length}`;
    importBtn.disabled = chosen.length === 0 || noCategory > 0 || noName > 0;
  }

  function renderFilePreview(focusSelector) {
    const { chosen, noCategory, noName } = problems();
    const categoryCount = new Set(chosen.map((r) => r.catKey)).size;
    const order = options.filter((o) => rows.some((r) => r.catKey === o.key));
    const dupCount = rows.filter((r) => r.duplicate).length;
    const categorySelect = (row, i) => `<select class="import-row__category" data-i="${i}" data-field="category" aria-label="Categoría de ${escapeHtml(row.name || 'producto')}">
      <option value="${NONE}"${row.catKey === NONE ? ' selected' : ''}>Elegir categoría…</option>
      ${options.filter((o) => o.key !== NONE).map((o) => `<option value="${escapeHtml(o.key)}"${o.key === row.catKey ? ' selected' : ''}>${escapeHtml(o.label)}${o.isNew ? ' (nueva)' : ''}</option>`).join('')}
    </select>`;
    filePreview.innerHTML = `
      <h3 class="import-summary" tabindex="-1">${chosen.length} ${chosen.length === 1 ? 'producto' : 'productos'} en ${categoryCount} ${categoryCount === 1 ? 'categoría' : 'categorías'}</h3>
      <p class="text-muted text-xs">${dupCount ? `${dupCount} ya existen o se repiten (desmarcados, no se importan; cámbiales el nombre si son distintos). ` : ''}Revisa nombres y categorías. Solo se agregan al catálogo; tu lista de mandado no cambia.</p>
      ${noCategory ? `<p class="form-error">Elige categoría para ${noCategory} ${noCategory === 1 ? 'producto marcado' : 'productos marcados'}.</p>` : ''}
      ${noName ? `<p class="form-error">Hay ${noName} ${noName === 1 ? 'producto marcado sin nombre' : 'productos marcados sin nombre'}.</p>` : ''}
      ${order.map((o) => {
        const group = rows.map((r, i) => ({ r, i })).filter(({ r }) => r.catKey === o.key);
        const selectable = group.filter(({ r }) => !r.duplicate);
        const allOn = selectable.length > 0 && selectable.every(({ r }) => r.selected);
        return `<section class="import-group" aria-label="${escapeHtml(o.label)}">
          <div class="import-group__head">
            <label class="choice"><input type="checkbox" data-group="${escapeHtml(o.key)}" ${allOn ? 'checked' : ''} ${selectable.length ? '' : 'disabled'} aria-label="Marcar todos en ${escapeHtml(o.label)}"><span class="import-group__title">${escapeHtml(o.key === NONE ? 'Sin categoría' : o.label)}</span></label>
            ${o.isNew ? '<span class="badge badge--info">nueva</span>' : ''}${o.key === NONE ? '<span class="badge badge--warning">elige una</span>' : ''}
            <span class="text-muted text-xs">${group.length}</span>
          </div>
          ${group.map(({ r, i }) => `<div class="import-row${r.duplicate ? ' import-row--dup' : ''}">
            <label class="choice import-row__check"><input type="checkbox" data-i="${i}" data-field="selected" ${r.selected ? 'checked' : ''} ${r.duplicate ? 'disabled' : ''} aria-label="Importar ${escapeHtml(r.name || 'producto')}"></label>
            <input type="text" class="import-row__name" data-i="${i}" data-field="name" value="${escapeHtml(r.name)}" maxlength="120" aria-label="Nombre del producto" autocomplete="off">
            ${categorySelect(r, i)}
            ${r.duplicate ? `<span class="badge badge--warning import-row__badge">${escapeHtml(r.reason)}</span>` : ''}
          </div>`).join('')}
        </section>`;
      }).join('')}`;
    updateFileButton();
    if (focusSelector) filePreview.querySelector(focusSelector)?.focus();
  }

  function startPreview(groups) {
    const active = categoryRepo.list({ includeInactive: false });
    const result = buildImportPreview(groups, {
      categories: active,
      existingNames: ProductRepository.list().map((p) => p.name),
      resolveUnit: resolveUnitCode,
    });
    options = [{ key: NONE, label: 'Sin categoría', isNew: false }];
    active.forEach((c) => options.push({ key: `id:${c.id}`, label: c.name, categoryId: c.id, isNew: false }));
    rows = [];
    result.groups.forEach((g) => {
      let key = NONE;
      if (g.categoryId) key = `id:${g.categoryId}`;
      else if (g.isNew) {
        key = `new:${normalizeText(g.category)}`;
        if (!options.some((o) => o.key === key)) options.push({ key, label: g.category, isNew: true });
      }
      g.items.forEach((item) => rows.push({ name: item.name, unit: item.unit, price: item.price, catKey: key, selected: !item.duplicate, duplicate: item.duplicate, reason: item.reason }));
    });
    // Orden de grupos: primero los detectados en el archivo, luego el resto.
    const used = result.groups.map((g) => (g.categoryId ? `id:${g.categoryId}` : g.isNew ? `new:${normalizeText(g.category)}` : NONE));
    options.sort((a, b) => {
      const ia = used.indexOf(a.key); const ib = used.indexOf(b.key);
      return (ia < 0 ? 1e6 : ia) - (ib < 0 ? 1e6 : ib);
    });
    renderFilePreview();
    filePreview.querySelector('.import-summary')?.focus();
  }

  let busyText = '';
  function setStatus(html) { statusEl.innerHTML = html; }
  const busyHtml = (text, progress) => `<div class="import-status__row"><span class="spinner" aria-hidden="true"></span><span>${escapeHtml(text)}</span></div>
    ${progress !== null && progress !== undefined ? `<div class="progress-bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(progress * 100)}"><div class="progress-bar__fill" style="width:${Math.round(progress * 100)}%"></div></div>` : ''}`;

  async function handleFile(file) {
    if (!file) return;
    const token = ++readToken;
    rows = []; options = [];
    filePreview.innerHTML = '';
    updateFileButton();
    dropZone.setAttribute('aria-busy', 'true');
    busyText = `Leyendo «${file.name}»…`;
    setStatus(busyHtml(busyText, null));
    try {
      const result = await readProductFile(file, {
        onStatus: (text) => { busyText = text; if (token === readToken) setStatus(busyHtml(text, 0)); },
        onProgress: (p) => { if (token === readToken) setStatus(busyHtml(busyText, p)); },
      });
      if (token !== readToken) return;
      setStatus(result.warnings.length ? `<ul class="import-warnings">${result.warnings.map((w) => `<li>${escapeHtml(w)}</li>`).join('')}</ul>` : '');
      startPreview(result.groups);
    } catch (error) {
      if (token !== readToken) return;
      setStatus(`<p class="form-error">${escapeHtml(error.message || 'No se pudo leer el archivo.')}</p>`);
    } finally {
      if (token === readToken) dropZone.removeAttribute('aria-busy');
      fileInput.value = '';
    }
  }

  // ---------- Pestañas ----------
  function setMode(next, { focus = false } = {}) {
    mode = next;
    tabs.forEach((tab) => {
      const on = tab.dataset.tab === next;
      tab.classList.toggle('chip--active', on);
      tab.setAttribute('aria-selected', String(on));
      tab.tabIndex = on ? 0 : -1;
      if (on && focus) tab.focus();
    });
    panels.text.hidden = next !== 'text';
    panels.file.hidden = next !== 'file';
    if (next === 'text') updateText(); else updateFileButton();
  }
  tabs.forEach((tab) => {
    tab.addEventListener('click', () => setMode(tab.dataset.tab));
    tab.addEventListener('keydown', (event) => {
      if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
      event.preventDefault();
      setMode(mode === 'text' ? 'file' : 'text', { focus: true });
    });
  });

  if (textarea) { textarea.addEventListener('input', updateText); select.addEventListener('change', updateText); }

  fileInput.addEventListener('change', () => handleFile(fileInput.files && fileInput.files[0]));
  ['dragenter', 'dragover'].forEach((type) => dropZone.addEventListener(type, (event) => { event.preventDefault(); dropZone.classList.add('import-drop--over'); }));
  ['dragleave', 'drop'].forEach((type) => dropZone.addEventListener(type, (event) => { event.preventDefault(); dropZone.classList.remove('import-drop--over'); }));
  dropZone.addEventListener('drop', (event) => handleFile(event.dataTransfer && event.dataTransfer.files && event.dataTransfer.files[0]));

  filePreview.addEventListener('change', (event) => {
    const el = event.target;
    const i = Number(el.dataset.i);
    if (el.dataset.group !== undefined) {
      rows.forEach((r) => { if (r.catKey === el.dataset.group && !r.duplicate) r.selected = el.checked; });
      renderFilePreview(`[data-group="${CSS.escape(el.dataset.group)}"]`);
      return;
    }
    if (!rows[i]) return;
    if (el.dataset.field === 'selected') { rows[i].selected = el.checked; renderFilePreview(`[data-i="${i}"][data-field="selected"]`); }
    else if (el.dataset.field === 'name') {
      rows[i].name = el.value.replace(/\s+/g, ' ').trim();
      recomputeDuplicates();
      renderFilePreview(`[data-i="${i}"][data-field="name"]`);
    } else if (el.dataset.field === 'category') { rows[i].catKey = el.value; renderFilePreview(`[data-i="${i}"][data-field="category"]`); }
  });

  setMode('text');
  const modal = openModal({ title: 'Importar productos', content: form, footer });
  cancelBtn.addEventListener('click', () => modal.close());

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    try {
      if (mode === 'text') {
        if (!parsed.toCreate.length) return;
        const created = importProducts(parsed.toCreate);
        modal.close();
        showToast(`${created.length} productos importados`);
        if (onDone) onDone(created);
        return;
      }
      const { chosen, noCategory, noName } = problems();
      if (!chosen.length || noCategory || noName) return;
      if (chosen.length > MAX_IMPORT_PRODUCTS) { showToast(`Importa máximo ${MAX_IMPORT_PRODUCTS} productos a la vez.`, { type: 'error' }); return; }
      const created = importProductsWithCategories(chosen.map((r) => ({
        name: r.name,
        categoryId: r.catKey.startsWith('id:') ? r.catKey.slice(3) : undefined,
        categoryName: r.catKey.startsWith('new:') ? optionLabel(r.catKey) : undefined,
        unit: r.unit || undefined,
        price: r.price || undefined,
      })));
      modal.close();
      showToast(`${created.length} productos importados`);
      if (onDone) onDone(created);
    } catch (error) {
      showToast(error.message, { type: 'error' });
    }
  });
}
