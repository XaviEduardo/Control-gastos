// Configuración > Datos: moneda, información de almacenamiento, respaldo (exportar/importar)
// y restablecer. Usa exclusivamente StorageService (nunca localStorage directo) y State
// para leer/escribir settings — ver docs/architecture.md, docs/decisions.md.
// Rediseño "Minimal Finance" (ver docs/ui-ux-audit.md): misma lógica de siempre
// (exportData/importData/clear/getLastUpdated), presentación en lista de ajustes agrupada
// por secciones en vez de una card grande por acción.

import State from '../../core/state.js';
import StorageService from '../../core/storage.js';
import { setCurrency } from '../../core/currency.js';
import { signOut } from '../../core/auth.js';
import {
  PALETTES, getAppearance, setMode, setPalette,
} from '../../core/theme.js';
import { on } from '../../core/events.js';
import { DEFAULT_REMINDERS_DAYS_AHEAD } from '../../services/remindersService.js';
import { confirmDialog } from '../../components/confirm-dialog.js';
import { showToast } from '../../components/toast.js';
import { iconMarkup } from '../../components/icons.js';
import { formatDateTime, toISODate } from '../../core/dates.js';
import { escapeHtml } from '../../core/validators.js';
import { navigateTo } from '../../core/router.js';
import { renderMovementTemplatesSection } from './movement-templates-section.js';
import { renderUnitsSection } from './units-section.js';
import { renderGroceryProductsModule } from '../grocery/products.module.js';
import { createCategoryRepository } from '../shared/category-repository.js';
import { renderCategoryManagerContent } from '../../components/category-manager.js';
import { describeSync } from '../../core/sync-summary.js';
import { refreshAppShell } from '../../core/app-refresh.js';

const CURRENCY_OPTIONS = [
  { value: 'MXN', label: 'MXN — Peso mexicano' },
  { value: 'USD', label: 'USD — Dólar estadounidense' },
  { value: 'EUR', label: 'EUR — Euro' },
];

// T9: modo + paleta (ver js/core/theme.js). El valor anterior `settings.theme` se migra solo
// (theme.js lo lee como `mode` si aún no existe).
const MODE_OPTIONS = [
  { value: 'system', label: 'Sistema', icon: 'device' },
  { value: 'light', label: 'Claro', icon: 'sun' },
  { value: 'dark', label: 'Oscuro', icon: 'moon' },
];

const REMINDERS_DAYS_OPTIONS = [3, 7, 14, 30];

const expenseCategoryRepo = createCategoryRepository('expenseCategories');
const incomeTypeRepo = createCategoryRepository('incomeTypes');

// Hub de configuración: una sección por tema (pestañas en móvil, columna lateral en laptop).
const HUB_SECTIONS = [
  { id: 'finance', label: 'Finanzas', icon: 'wallet' },
  { id: 'grocery', label: 'Mandado', icon: 'cart' },
  { id: 'appearance', label: 'Apariencia', icon: 'sun' },
  { id: 'reminders', label: 'Recordatorios', icon: 'bell' },
  { id: 'data', label: 'Datos y cuenta', icon: 'settings' },
];

const COLLECTION_LABELS = {
  units: 'Unidades de medida',
  incomes: 'Ingresos',
  incomeTypes: 'Tipos de ingreso',
  expenses: 'Gastos',
  expensePayments: 'Gastos marcados como pagados',
  movementTemplates: 'Plantillas de movimientos',
  expenseCategories: 'Categorías de gasto',
  groceryCategories: 'Categorías de mandado',
  groceryProducts: 'Productos',
  stores: 'Tiendas',
  prices: 'Precios registrados',
  groceryLists: 'Listas de mandado',
  groceryListItems: 'Productos en listas',
  budgets: 'Presupuestos',
};

export function renderSettingsModule(container, initialSection) {
  let offThemeChange = null;
  let sectionId = initialSection || HUB_SECTIONS[0].id;
  const root = document.createElement('div');
  root.className = 'module-view settings-hub';
  container.appendChild(root);

  function sectionBuilders() {
    return {
      finance: [renderPreferencesSection, renderFinanceLinksSection,
        () => renderCatalogManager('Categorías de gasto', expenseCategoryRepo, 'categoryId', 'expenses', 'gasto'),
        () => renderCatalogManager('Tipos de ingreso', incomeTypeRepo, 'incomeTypeId', 'incomes', 'ingreso'),
        () => renderMovementTemplatesSection({ onChange: render })],
      grocery: [renderCatalogSection, renderMandadoCategorySection, renderGrocerySection, () => renderUnitsSection({ onChange: render })],
      appearance: [renderAppearanceSection],
      reminders: [renderRemindersSection],
      data: [renderSyncSection, renderAccountSection, renderBackupSection, renderDataSection, renderResetSection],
    };
  }

  function render({ focusNav = false } = {}) {
    root.innerHTML = '';
    offThemeChange?.();
    offThemeChange = null;

    const nav = document.createElement('nav');
    nav.className = 'settings-nav';
    nav.setAttribute('aria-label', 'Secciones de configuración');
    HUB_SECTIONS.forEach((entry) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'settings-nav__item';
      button.innerHTML = `${iconMarkup(entry.icon, { size: 18 })}<span>${escapeHtml(entry.label)}</span>`;
      if (entry.id === sectionId) button.setAttribute('aria-current', 'page');
      button.addEventListener('click', () => {
        sectionId = entry.id;
        render({ focusNav: true });
      });
      nav.appendChild(button);
    });

    const content = document.createElement('div');
    content.className = 'settings-hub__content';
    content.setAttribute('role', 'region');
    content.setAttribute('aria-label', HUB_SECTIONS.find((entry) => entry.id === sectionId).label);
    sectionBuilders()[sectionId].forEach((builder) => content.appendChild(builder()));

    const layout = document.createElement('div');
    layout.className = 'settings-hub__layout';
    layout.append(nav, content);
    root.append(renderHeader(), layout);
    if (focusNav) root.querySelector('[aria-current="page"]').focus({ preventScroll: true });
  }

  function renderHeader() {
    const wrap = document.createElement('div');
    wrap.className = 'dashboard-header mb-md';
    wrap.innerHTML = `
      <div class="dashboard-header__eyebrow">Configuración</div>
      <h2 class="dashboard-header__title">Ajustes de tu cuenta</h2>
    `;
    return wrap;
  }

  // Contenedor genérico: título de sección (eyebrow) + lista de filas agrupadas — evita que
  // cada ajuste sea su propia card grande (ver PASS 5, "no convertir todo en cards enormes").
  function renderSection(title, rows) {
    const section = document.createElement('div');
    section.className = 'settings-section mb-md';
    section.innerHTML = `<div class="settings-section__title">${escapeHtml(title)}</div>`;
    const list = document.createElement('div');
    list.className = 'settings-list';
    rows.forEach((row) => list.appendChild(row));
    section.appendChild(list);
    return section;
  }

  // Fila de ajuste "de control" (ej. un <select>) — no es tappable, no lleva chevron.
  function settingsControlRow({ icon, title, subtitle, control }) {
    const row = document.createElement('div');
    row.className = 'settings-row settings-row--control';
    const iconChip = icon ? `<span class="kpi-card__icon">${iconMarkup(icon, { size: 18 })}</span>` : '';
    row.innerHTML = `
      ${iconChip}
      <span class="settings-row__body">
        <span class="settings-row__title">${escapeHtml(title)}</span>
        ${subtitle ? `<span class="settings-row__subtitle">${escapeHtml(subtitle)}</span>` : ''}
      </span>
    `;
    row.appendChild(control);
    return row;
  }

  // Fila de ajuste "tappable" (dispara una acción al hacer click en toda la fila, con
  // chevron a la derecha) — ej. "Exportar respaldo", "Restablecer datos".
  function settingsActionRow({ icon, title, subtitle, danger, onAction }) {
    const row = document.createElement('button');
    row.type = 'button';
    row.className = 'settings-row settings-row--action';
    const iconChip = icon ? `<span class="kpi-card__icon${danger ? ' kpi-card__icon--danger' : ''}">${iconMarkup(icon, { size: 18 })}</span>` : '';
    row.innerHTML = `
      ${iconChip}
      <span class="settings-row__body">
        <span class="settings-row__title${danger ? ' settings-row__title--danger' : ''}">${escapeHtml(title)}</span>
        ${subtitle ? `<span class="settings-row__subtitle">${escapeHtml(subtitle)}</span>` : ''}
      </span>
      <span class="settings-row__chevron" aria-hidden="true">${iconMarkup('chevron-down', { size: 16 })}</span>
    `;
    row.querySelector('.settings-row__chevron').style.transform = 'rotate(-90deg)';
    row.addEventListener('click', onAction);
    return row;
  }

  // ---------- Mandado ----------
  // Catálogo (alta/edición de productos, presentaciones, precio y unidad): la misma pantalla de
  // siempre, montada aquí. Registrar un producto nunca lo agrega a la lista; la lista se arma en
  // Mandado > Agregar productos.

  function renderCatalogSection() {
    const section = document.createElement('div');
    section.className = 'settings-section mb-md';
    section.innerHTML = '<div class="settings-section__title">Catálogo de productos</div>';
    const host = document.createElement('div');
    host.className = 'settings-embed';
    renderGroceryProductsModule(host);
    section.appendChild(host);
    return section;
  }

  function renderGrocerySection() {
    return renderSection('Categorías, tiendas y listas', [
      settingsActionRow({ icon: 'tag', title: 'Categorías de mandado', subtitle: 'Organiza tus productos', onAction: () => navigateTo('/mandado/categorias') }),
      settingsActionRow({ icon: 'store', title: 'Tiendas y sucursales', subtitle: 'Cadenas y sucursales', onAction: () => navigateTo('/mandado/tiendas') }),
      settingsActionRow({ icon: 'cart', title: 'Armar mi lista', subtitle: 'Elige entre los productos del catálogo', onAction: () => navigateTo('/mandado/armar') }),
    ]);
  }

  function renderMandadoCategorySection() {
    return renderSection('Mandado en tus finanzas', [renderMandadoCategoryRow()]);
  }

  // ---------- Finanzas ----------

  function renderFinanceLinksSection() {
    return renderSection('Presupuesto', [
      settingsActionRow({ icon: 'target', title: 'Presupuesto', subtitle: 'Límites semanales, mensuales y por categoría', onAction: () => navigateTo('/presupuesto') }),
    ]);
  }

  // Categorías de gasto / tipos de ingreso: mismo administrador que usaban Gastos e Ingresos.
  function renderCatalogManager(title, repository, refField, collection, noun) {
    const countOf = (item) => {
      const count = State.getCollection(collection).filter((entry) => entry[refField] === item.id).length;
      return `${count} ${noun}${count === 1 ? '' : 's'}`;
    };
    const section = document.createElement('div');
    section.className = 'settings-section mb-md';
    section.innerHTML = `<div class="settings-section__title">${escapeHtml(title)}</div>`;
    const panel = document.createElement('div');
    panel.className = 'settings-list settings-panel';
    panel.appendChild(renderCategoryManagerContent({ repository, itemCount: countOf }));
    section.appendChild(panel);
    return section;
  }

  // ---------- Preferencias ----------

  function renderPreferencesSection() {
    const settings = State.getSettings();
    const select = document.createElement('select');
    select.setAttribute('aria-label', 'Moneda');
    select.style.width = 'auto';
    select.innerHTML = CURRENCY_OPTIONS.map((c) => `<option value="${c.value}">${escapeHtml(c.label)}</option>`).join('');
    select.value = settings.currency || 'MXN';
    select.addEventListener('change', () => {
      State.setSettings({ currency: select.value });
      setCurrency(select.value);
      showToast('Moneda actualizada');
      render();
    });

    const row = settingsControlRow({ icon: 'wallet', title: 'Moneda', control: select });
    return renderSection('Moneda', [row]);
  }

  // Categoría de gasto que cuenta como "mandado" (Dashboard/Semana/Mes/presupuesto de mandado y
  // "Registrar como gasto" de las listas). Se guarda por id, nunca por nombre.
  function renderMandadoCategoryRow() {
    const settings = State.getSettings();
    const categories = State.getCollection('expenseCategories');
    const currentId = settings.mandadoCategoryId || '';
    const options = categories.filter((c) => c.status === 'active' || c.id === currentId);
    const select = document.createElement('select');
    select.setAttribute('aria-label', 'Categoría de mandado');
    select.style.width = 'auto';
    select.innerHTML = `<option value="">Sin categoría de mandado</option>${options
      .map((c) => `<option value="${escapeHtml(c.id)}">${escapeHtml(c.name)}${c.status === 'active' ? '' : ' (inactiva)'}</option>`)
      .join('')}`;
    select.value = options.some((c) => c.id === currentId) ? currentId : '';
    select.addEventListener('change', () => {
      State.setSettings({ mandadoCategoryId: select.value || null });
      showToast('Categoría de mandado actualizada');
      render();
    });

    return settingsControlRow({
      icon: 'cart',
      title: 'Categoría de mandado',
      subtitle: 'Gastos de esta categoría cuentan como mandado en resúmenes y presupuesto',
      control: select,
    });
  }

  // ---------- Apariencia (T9) ----------
  // Dos grupos de radios nativos (role=radiogroup implícito por name + fieldset): flechas para
  // moverse, Espacio/clic para elegir, estado "checked" anunciado por el lector de pantalla.
  // El cambio se aplica al instante (transición suave en theme.js) y se guarda solo; no se
  // vuelve a renderizar toda la página para no perder el foco al usar las flechas.

  function resolvedModeNow(mode) {
    if (mode === 'light' || mode === 'dark') return mode;
    return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }

  function paintPalettePreviews(section) {
    const mode = resolvedModeNow(getAppearance().mode);
    section.querySelectorAll('[data-palette-preview]').forEach((preview) => {
      const palette = PALETTES.find((p) => p.id === preview.dataset.palettePreview);
      const colors = palette[mode];
      preview.style.setProperty('--pv-primary', colors.primary);
      preview.style.setProperty('--pv-accent', colors.accent);
      preview.style.setProperty('--pv-bg', colors.bg);
      preview.style.setProperty('--pv-surface', colors.surface);
      preview.style.setProperty('--pv-text', colors.text);
      preview.style.setProperty('--pv-strong', colors.strong);
    });
  }

  function renderAppearanceSection() {
    const current = getAppearance();
    const section = document.createElement('div');
    section.className = 'settings-section mb-md';
    section.innerHTML = `
      <div class="settings-section__title">Apariencia</div>
      <div class="settings-list appearance">
        <fieldset class="appearance__group" role="radiogroup" aria-labelledby="appearanceModeLegend" aria-describedby="appearanceModeHint">
          <legend class="appearance__legend" id="appearanceModeLegend">Modo</legend>
          <div class="segmented">
            ${MODE_OPTIONS.map((m) => `
              <label class="segmented__option">
                <input type="radio" name="appearanceMode" value="${m.value}"${m.value === current.mode ? ' checked' : ''}>
                <span class="segmented__body">${iconMarkup(m.icon, { size: 16 })}<span>${escapeHtml(m.label)}</span></span>
              </label>`).join('')}
          </div>
          <p class="appearance__hint" id="appearanceModeHint">"Sistema" sigue el modo claro/oscuro de tu dispositivo.</p>
        </fieldset>
        <fieldset class="appearance__group" role="radiogroup" aria-labelledby="appearancePaletteLegend">
          <legend class="appearance__legend" id="appearancePaletteLegend">Paleta de color</legend>
          <div class="palette-grid">
            ${PALETTES.map((p) => `
              <label class="palette-card">
                <input type="radio" name="appearancePalette" value="${p.id}"${p.id === current.palette ? ' checked' : ''}>
                <span class="palette-card__preview" data-palette-preview="${p.id}" aria-hidden="true">
                  <span class="palette-card__bar"></span>
                  <span class="palette-card__panel">
                    <span class="palette-card__line"></span>
                    <span class="palette-card__line palette-card__line--short"></span>
                    <span class="palette-card__row"><span class="palette-card__btn"></span><span class="palette-card__dot"></span></span>
                  </span>
                </span>
                <span class="palette-card__footer">
                  <span class="palette-card__name">${escapeHtml(p.name)}</span>
                  <span class="palette-card__check" aria-hidden="true">${iconMarkup('check', { size: 14 })}</span>
                </span>
              </label>`).join('')}
          </div>
        </fieldset>
      </div>
    `;
    paintPalettePreviews(section);

    section.querySelectorAll('input[name="appearanceMode"]').forEach((input) => {
      input.addEventListener('change', () => {
        if (!input.checked) return;
        setMode(input.value);
        paintPalettePreviews(section);
      });
    });
    section.querySelectorAll('input[name="appearancePalette"]').forEach((input) => {
      input.addEventListener('change', () => {
        if (input.checked) setPalette(input.value);
      });
    });
    // Si cambia el modo del sistema con "Sistema" elegido, las vistas previas lo siguen.
    offThemeChange?.();
    offThemeChange = on('theme:change', () => {
      if (section.isConnected) paintPalettePreviews(section);
    });
    return section;
  }

  // ---------- Recordatorios ----------

  function renderRemindersSection() {
    const settings = State.getSettings();
    const select = document.createElement('select');
    select.setAttribute('aria-label', 'Días de anticipación para recordatorios');
    select.style.width = 'auto';
    select.innerHTML = REMINDERS_DAYS_OPTIONS.map((d) => `<option value="${d}">${d} días</option>`).join('');
    select.value = String(settings.remindersDaysAhead || DEFAULT_REMINDERS_DAYS_AHEAD);
    select.addEventListener('change', () => {
      State.setSettings({ remindersDaysAhead: Number(select.value) });
      showToast('Recordatorios actualizados');
      render();
    });

    const row = settingsControlRow({
      icon: 'bell',
      title: 'Recordatorios',
      subtitle: 'Mostrar en Inicio los próximos gastos pendientes de pago',
      control: select,
    });
    return renderSection('Recordatorios', [row]);
  }

  // ---------- Datos (información del almacenamiento) ----------

  function storageStats() {
    const data = StorageService.exportData() || {};
    const json = JSON.stringify(data);
    const sizeKB = (new Blob([json]).size / 1024).toFixed(1);
    const counts = Object.entries(COLLECTION_LABELS).map(([key, label]) => ({
      label,
      count: Array.isArray(data[key]) ? data[key].length : 0,
    }));
    return { sizeKB, counts, lastUpdated: StorageService.getLastUpdated(), sync: StorageService.getSyncStatus() };
  }

  function renderDataSection() {
    const { sizeKB, counts, lastUpdated, sync } = storageStats();
    const syncText = describeSync(sync).text || 'sincronizado con la nube';
    const lastUpdatedText = lastUpdated ? formatDateTime(lastUpdated) : 'todavía no se ha guardado nada';

    const row = document.createElement('div');
    row.className = 'settings-row';
    row.innerHTML = `
      <span class="kpi-card__icon">${iconMarkup('bar-chart', { size: 18 })}</span>
      <span class="settings-row__body">
        <span class="settings-row__title">Uso de almacenamiento</span>
        <span class="settings-row__subtitle">Esta cuenta · ${sizeKB} KB · ${escapeHtml(syncText)} · Último cambio: ${escapeHtml(lastUpdatedText)}</span>
      </span>
    `;

    const detail = document.createElement('details');
    const summary = document.createElement('summary');
    summary.textContent = 'Ver detalle por tipo de dato';
    detail.appendChild(summary);
    const list = document.createElement('ul');
    list.className = 'breakdown-list mt-md';
    counts.forEach(({ label, count }) => {
      const li = document.createElement('li');
      li.innerHTML = `<span>${escapeHtml(label)}</span><span>${count}</span>`;
      list.appendChild(li);
    });
    detail.appendChild(list);

    const wrap = document.createElement('div');
    wrap.className = 'settings-list';
    wrap.appendChild(row);
    const detailWrap = document.createElement('div');
    detailWrap.style.padding = 'var(--space-md)';
    detailWrap.appendChild(detail);
    wrap.appendChild(detailWrap);

    const section = document.createElement('div');
    section.className = 'settings-section mb-md';
    section.innerHTML = '<div class="settings-section__title">Datos</div>';
    section.appendChild(wrap);
    return section;
  }

  // ---------- Respaldo (exportar / importar) ----------

  function renderBackupSection() {
    const exportRow = settingsActionRow({
      icon: 'arrow-down-right',
      title: 'Exportar respaldo',
      subtitle: 'Descarga una copia de todos tus datos',
      onAction: exportBackup,
    });

    // Fila-<label> nativa: tocar toda la fila abre el selector de archivos, igual que antes
    // (el <input type="file"> real sigue siendo el único mecanismo, solo cambia el envoltorio).
    const importRow = document.createElement('label');
    importRow.className = 'settings-row settings-row--action';
    importRow.innerHTML = `
      <span class="kpi-card__icon">${iconMarkup('arrow-up-right', { size: 18 })}</span>
      <span class="settings-row__body">
        <span class="settings-row__title">Importar respaldo</span>
        <span class="settings-row__subtitle">Reemplaza por completo los datos actuales</span>
      </span>
      <span class="settings-row__chevron" aria-hidden="true" style="transform:rotate(-90deg)">${iconMarkup('chevron-down', { size: 16 })}</span>
    `;
    const importInput = document.createElement('input');
    importInput.type = 'file';
    importInput.accept = 'application/json,.json';
    importInput.className = 'hidden';
    importInput.addEventListener('change', () => {
      const file = importInput.files?.[0];
      if (file) importBackup(file);
      importInput.value = '';
    });
    importRow.appendChild(importInput);

    return renderSection('Respaldo', [exportRow, importRow]);
  }

  function exportBackup() {
    const data = StorageService.exportData();
    if (!data) {
      showToast('No hay datos para exportar todavía.', { type: 'error' });
      return;
    }
    const json = JSON.stringify(data, null, 2);
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `control-gastos-backup-${toISODate(new Date())}.json`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    showToast('Descarga del respaldo iniciada');
    return true;
  }

  async function importBackup(file) {
    let text;
    try {
      text = await file.text();
    } catch {
      showToast('No se pudo leer el archivo.', { type: 'error' });
      return;
    }

    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch {
      showToast('El archivo no es un JSON válido.', { type: 'error' });
      return;
    }

    const confirmed = await confirmDialog({
      title: 'Restaurar respaldo',
      message: '¿Restaurar este respaldo? Esto reemplazará TODOS tus datos actuales (ingresos, gastos, mandado, precios, presupuestos...). Esta acción no se puede deshacer.',
      confirmText: 'Restaurar',
      danger: true,
    });
    if (!confirmed) return;

    try {
      // Si el respaldo es inválido, importData lanza un error ANTES de tocar los datos
      // actuales — nada se destruye en caso de falla.
      StorageService.importData(parsed);
    } catch (error) {
      showToast(error.message || 'No se pudo restaurar el respaldo.', { type: 'error' });
      return;
    }

    // Se espera la subida antes de recargar (si no hay red, queda pendiente y marcada para
    // sobrescribir la nube en la próxima carga — ver StorageService.importData).
    const uploaded = await StorageService.flush();
    showToast(uploaded
      ? 'Respaldo restaurado. Recargando la aplicación…'
      : 'Respaldo restaurado en este dispositivo; se subirá a la nube al recuperar conexión. Recargando…');
    // La recarga debe traer la versión más reciente de la app (ver js/core/app-refresh.js).
    await refreshAppShell();
    setTimeout(() => window.location.reload(), 700);
  }

  // ---------- Sincronización ----------
  // Estado en vivo (mismo texto que el encabezado) y aviso de que limpiar los datos del navegador
  // pierde lo que aún no se subió.

  function renderSyncSection() {
    const sync = StorageService.getSyncStatus();
    const lastUpdated = StorageService.getLastUpdated();
    const { text, tone } = describeSync(sync, { lastUpdatedText: lastUpdated ? formatDateTime(lastUpdated) : '' });
    const pending = sync.pendingChanges || 0;
    const row = document.createElement('div');
    row.className = 'settings-row';
    row.innerHTML = `
      <span class="kpi-card__icon">${iconMarkup('bar-chart', { size: 18 })}</span>
      <span class="settings-row__body">
        <span class="settings-row__title">Sincronización</span>
        <span class="settings-row__subtitle" data-sync-tone="${tone}">${escapeHtml(text || 'Sin cambios todavía')}</span>
        <span class="settings-row__subtitle">Almacenamiento: ${StorageService.getStorageMode() === 'tables' ? 'tablas de base de datos' : 'documento en la nube'}</span>
      </span>
    `;
    const warning = document.createElement('div');
    warning.className = 'settings-row';
    warning.innerHTML = `
      <span class="kpi-card__icon">${iconMarkup('bell', { size: 18 })}</span>
      <span class="settings-row__body">
        <span class="settings-row__title">Antes de borrar los datos del navegador</span>
        <span class="settings-row__subtitle">Tus datos viven en la nube y este dispositivo guarda una copia. Si limpias los datos del navegador con cambios sin sincronizar${pending ? ` (ahora hay ${pending})` : ''}, esos cambios se pierden. Espera a ver «Sincronizado» arriba o exporta un respaldo.</span>
      </span>
    `;
    return renderSection('Sincronización', [row, warning]);
  }

  // ---------- Restablecer ----------
  // Estilo danger en el texto/icono (ver settingsActionRow danger:true) — sin exagerar
  // visualmente (no es un botón rojo enorme), la confirmación existente es la barrera real.

  function renderResetSection() {
    const row = settingsActionRow({
      icon: 'settings',
      title: 'Borrar mis datos y cargar ejemplos',
      subtitle: 'Reemplaza movimientos, listas, catálogos y preferencias de esta cuenta en todos tus dispositivos',
      danger: true,
      onAction: async () => {
        const confirmed = await confirmDialog({
          title: '¿Reemplazar tus datos con ejemplos?',
          message: 'Se iniciará la descarga de una copia JSON y se borrarán los datos de esta cuenta en la nube y en este dispositivo. Al volver a entrar verás los ejemplos y las preferencias iniciales; tu modo y paleta de color se conservan en este dispositivo. Para recuperar una copia anterior, cancela y elige «Importar respaldo».',
          confirmText: 'Borrar y cargar ejemplos',
          danger: true,
        });
        if (!confirmed) return;

        // Red de seguridad (ver docs/decisions.md): un reset ya NO puede ser una pérdida total
        // e irreversible — siempre queda un .json descargado con el estado justo antes de
        // borrar, aunque un bug futuro vuelva a romper algo en el camino.
        if (!exportBackup()) return;
        const cleared = await StorageService.clear();
        if (!cleared) {
          showToast('No se pudo completar el borrado en la nube. Se conservaron tus datos en este dispositivo.', { type: 'error' });
          return;
        }
        showToast('Respaldo descargado y datos restablecidos. Recargando la aplicación…');
        // Sin esto la recarga podía servir CSS/JS viejos desde la caché del Service Worker y la
        // app "volvía al diseño anterior" (ver js/core/app-refresh.js).
        await refreshAppShell();
        setTimeout(() => window.location.reload(), 900);
      },
    });
    return renderSection('Borrado de datos', [row]);
  }

  // ---------- Cuenta ----------

  function renderAccountSection() {
    const row = settingsActionRow({
      icon: 'arrow-up-right',
      title: 'Cerrar sesión',
      subtitle: 'Salir de esta cuenta en este dispositivo',
      onAction: async () => {
        // Sube lo pendiente antes de cerrar sesión; si no hay red, los cambios siguen marcados
        // como pendientes en este dispositivo y se suben al volver a entrar.
        await StorageService.flush();
        await signOut();
        window.location.reload();
      },
    });
    return renderSection('Cuenta', [row]);
  }

  render();
  return () => offThemeChange?.();
}
