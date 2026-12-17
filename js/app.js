import StorageService from './core/storage.js';
import State from './core/state.js';
import { on } from './core/events.js';
import { registerRoute, initRouter, rerenderCurrentRoute } from './core/router.js';
import { formatDateShort } from './core/dates.js';
import { renderEmptyState } from './components/empty-state.js';
import { iconMarkup } from './components/icons.js';
import { buildSeed } from './data/seed.js';
import { renderIncomeModule } from './modules/income/income.module.js';
import { renderExpenseModule } from './modules/expenses/expense.module.js';
import { renderMovementsModule } from './modules/movements/movements.module.js';
import { renderWeeklyModule } from './modules/weekly/weekly.module.js';
import { renderMonthlyModule } from './modules/monthly/monthly.module.js';
import { renderDashboardModule } from './modules/dashboard/dashboard.module.js';
import { renderCalendarModule } from './modules/calendar/calendar.module.js';
import { renderGroceryListModule } from './modules/grocery/grocery-list.module.js';
import { renderGroceryBuilderModule } from './modules/grocery/grocery-builder.module.js';
import { renderGroceryProductsModule } from './modules/grocery/products.module.js';
import { renderGroceryCategoriesModule } from './modules/grocery/categories.module.js';
import { renderStoresModule } from './modules/stores/stores.module.js';
import { renderPriceHistoryModule } from './modules/prices/price-history.module.js';
import { renderComparisonModule } from './modules/price-comparison/comparison.module.js';
import { renderBudgetModule } from './modules/budget/budget.module.js';
import { renderReportsModule } from './modules/reports/reports.module.js';
import { renderSettingsModule } from './modules/settings/settings.module.js';
import { setCurrency } from './core/currency.js';
import { waitForSession } from './core/auth-gate.js';
import { onAuthStateChange } from './core/auth.js';
import { openSyncConflictDialog, showSyncNotice } from './components/sync-conflict-dialog.js';
import { showToast } from './components/toast.js';
import { applyTheme } from './core/theme.js';
import { hideBootSplash, failBootSplash } from './core/boot-splash.js';
import { renderSkeletonPage } from './components/skeleton.js';
import { openMovementForm } from './modules/shared/movement-form.js';

// Fuente única de verdad para título+icono de cada ruta (V2-8: antes existía también un
// <nav> hardcodeado en index.html que se podía desincronizar de esto). El sidebar real se
// genera abajo con buildSidebarNav() a partir de ROUTE_META + NAV_GROUPS.
const ROUTE_META = {
  '/dashboard': { title: 'Dashboard', icon: 'grid' },
  '/movimientos': { title: 'Movimientos', icon: 'receipt' },
  '/ingresos': { title: 'Ingresos', icon: 'trending-up' },
  '/gastos': { title: 'Gastos', icon: 'trending-down' },
  '/semana': { title: 'Semana', icon: 'calendar' },
  '/mes': { title: 'Mes', icon: 'calendar' },
  '/presupuesto': { title: 'Presupuesto', icon: 'target' },
  '/mandado/armar': { title: 'Armar mandado', icon: 'check' },
  '/mandado/lista': { title: 'Mi lista', icon: 'cart' },
  '/mandado/productos': { title: 'Catálogo', icon: 'box' },
  '/mandado/categorias': { title: 'Categorías', icon: 'tag' },
  '/mandado/tiendas': { title: 'Tiendas', icon: 'store' },
  '/mandado/comparar': { title: 'Comparar precios', icon: 'scale' },
  '/mandado/historial': { title: 'Historial de precios', icon: 'history' },
  '/calendario': { title: 'Calendario', icon: 'calendar' },
  '/reportes': { title: 'Reportes', icon: 'bar-chart' },
  '/configuracion': { title: 'Configuración', icon: 'settings' },
};

// Estructura del sidebar (V2-8 — simplificación de navegación). Ingresos/Gastos ya no son
// entradas directas: Movimientos los reemplaza en el sidebar y sigue enlazando a ambos para
// gestión avanzada (dueDay, método de pago) — ver movements.module.js#renderManageLinks.
// En Mandado, `links` son las tareas frecuentes (priorizadas primero) y `secondaryLinks` las
// menos frecuentes (Categorías/Tiendas/Historial), visualmente de-enfatizadas pero sin
// eliminarse del sidebar — todo sigue accesible en 1 interacción.
const NAV_GROUPS = [
  { links: ['/dashboard'] },
  { title: 'Finanzas', links: ['/movimientos', '/semana', '/mes', '/presupuesto'] },
  {
    title: 'Mandado',
    links: ['/mandado/armar', '/mandado/lista', '/mandado/productos', '/mandado/comparar'],
    secondaryLinks: ['/mandado/historial'],
  },
  { title: 'General', links: ['/calendario', '/reportes', '/configuracion'] },
];

// Navegación primaria para pantallas pequeñas. Se mantiene junto a NAV_GROUPS para que las
// dos experiencias usen las mismas rutas reales y no creen una navegación paralela con datos
// de presentación repartidos por cada módulo.
const MOBILE_NAV_ITEMS = [
  { path: '/dashboard', label: 'Inicio', icon: 'grid' },
  { path: '/movimientos', label: 'Movimientos', icon: 'receipt' },
  { path: '/mandado/lista', label: 'Mandado', icon: 'cart' },
  { path: '/presupuesto', label: 'Presupuesto', icon: 'target' },
  { action: 'menu', label: 'Más', icon: 'menu' },
];

function renderPlaceholder(meta) {
  return (container) => {
    container.appendChild(renderEmptyState({
      iconMarkup: 'receipt',
      title: meta.title,
      message: meta.description,
    }));
  };
}

function registerRoutes() {
  registerRoute('/dashboard', renderDashboardModule);
  registerRoute('/movimientos', renderMovementsModule);
  registerRoute('/ingresos', renderIncomeModule);
  registerRoute('/gastos', renderExpenseModule);
  registerRoute('/semana', renderWeeklyModule);
  registerRoute('/mes', renderMonthlyModule);
  registerRoute('/calendario', renderCalendarModule);
  registerRoute('/mandado/armar', renderGroceryBuilderModule);
  registerRoute('/mandado/lista', renderGroceryListModule);
  registerRoute('/mandado/productos', renderGroceryProductsModule);
  registerRoute('/mandado/categorias', renderGroceryCategoriesModule);
  registerRoute('/mandado/tiendas', renderStoresModule);
  registerRoute('/mandado/historial', renderPriceHistoryModule);
  registerRoute('/mandado/comparar', renderComparisonModule);
  registerRoute('/presupuesto', renderBudgetModule);
  registerRoute('/reportes', renderReportsModule);
  registerRoute('/configuracion', renderSettingsModule);

  const implemented = new Set([
    '/dashboard', '/movimientos', '/ingresos', '/gastos', '/semana', '/mes', '/calendario', '/presupuesto', '/reportes', '/configuracion',
    '/mandado/armar', '/mandado/lista', '/mandado/productos', '/mandado/categorias',
    '/mandado/tiendas', '/mandado/historial', '/mandado/comparar',
  ]);
  Object.entries(ROUTE_META).forEach(([path, meta]) => {
    if (implemented.has(path)) return;
    registerRoute(path, renderPlaceholder(meta));
  });
}

function buildNavLink(path, { secondary = false } = {}) {
  const meta = ROUTE_META[path];
  if (!meta) return null;
  const link = document.createElement('a');
  link.className = `sidebar__link${secondary ? ' sidebar__link--secondary' : ''}`;
  link.href = `#${path}`;
  link.dataset.route = path;
  const icon = document.createElement('span');
  icon.className = 'sidebar__icon';
  icon.setAttribute('aria-hidden', 'true');
  icon.innerHTML = iconMarkup(meta.icon, { size: 20 });
  link.append(icon, ` ${meta.title}`);
  return link;
}

// Genera el <nav> del sidebar a partir de NAV_GROUPS + ROUTE_META en vez de HTML hardcodeado
// en index.html (V2-8 — elimina la segunda fuente de verdad que podía desincronizarse).
function buildSidebarNav() {
  const nav = document.querySelector('.sidebar__nav');
  if (!nav) return;
  nav.innerHTML = '';

  NAV_GROUPS.forEach((group) => {
    if (group.title) {
      const title = document.createElement('p');
      title.className = 'sidebar__group-title';
      title.textContent = group.title;
      nav.appendChild(title);
    }
    group.links.forEach((path) => {
      const link = buildNavLink(path);
      if (link) nav.appendChild(link);
    });
    (group.secondaryLinks || []).forEach((path) => {
      const link = buildNavLink(path, { secondary: true });
      if (link) nav.appendChild(link);
    });
  });
}

function buildMobileNav() {
  const nav = document.getElementById('mobileNav');
  if (!nav) return;
  nav.innerHTML = '';

  MOBILE_NAV_ITEMS.forEach((item) => {
    const control = document.createElement(item.action ? 'button' : 'a');
    control.className = 'mobile-nav__link';
    control.dataset.route = item.path || '';
    if (item.action === 'menu') {
      control.type = 'button';
      control.classList.add('mobile-nav__more');
      control.dataset.mobileMenu = 'true';
      control.setAttribute('aria-controls', 'sidebar');
      control.setAttribute('aria-expanded', 'false');
    } else {
      control.href = `#${item.path}`;
    }

    const icon = document.createElement('span');
    icon.className = 'mobile-nav__icon';
    icon.innerHTML = iconMarkup(item.icon, { size: 20 });
    const label = document.createElement('span');
    label.className = 'mobile-nav__label';
    label.textContent = item.label;
    control.append(icon, label);
    nav.appendChild(control);
  });
}

function isMobileNavActive(path, item) {
  if (item.action) return false;
  if (item.path === '/mandado/lista') return path.startsWith('/mandado/');
  return item.path === path;
}

function updatePageHeader(path) {
  const meta = ROUTE_META[path] || { title: 'Control de Gastos' };
  const titleEl = document.getElementById('pageTitle');
  if (titleEl) titleEl.textContent = meta.title;

  const primaryMobileItemActive = MOBILE_NAV_ITEMS.some((item) => (
    item.path && isMobileNavActive(path, item)
  ));

  document.querySelectorAll('.sidebar__link').forEach((link) => {
    link.classList.toggle('sidebar__link--active', link.dataset.route === path);
  });

  document.querySelectorAll('.mobile-nav__link').forEach((link) => {
    const item = MOBILE_NAV_ITEMS.find((entry) => (entry.path || '') === link.dataset.route)
      || MOBILE_NAV_ITEMS.find((entry) => entry.action === 'menu' && link.dataset.mobileMenu === 'true');
    const active = item
      ? (item.action ? !primaryMobileItemActive : isMobileNavActive(path, item))
      : false;
    link.classList.toggle('mobile-nav__link--active', active);
    if (active) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  });

  document.body.classList.remove('sidebar-open');
  const toggle = document.getElementById('sidebarToggle');
  toggle?.setAttribute('aria-expanded', 'false');
  toggle?.setAttribute('aria-label', 'Abrir menú');
  document.querySelector('[data-mobile-menu="true"]')?.setAttribute('aria-expanded', 'false');
}

function updateLastSavedLabel() {
  const label = document.getElementById('lastSavedLabel');
  if (!label) return;
  const lastUpdated = StorageService.getLastUpdated();
  const sync = StorageService.getSyncStatus();
  const actionable = sync.state === 'conflict';
  if (sync.state === 'syncing') {
    label.textContent = sync.pending > 1 ? `Guardando ${sync.pending} cambios…` : 'Guardando…';
  } else if (sync.state === 'conflict') {
    label.textContent = 'Conflicto de sincronización';
  } else if (sync.state === 'offline') {
    label.textContent = sync.dirty ? 'Sin conexión · guardado en este dispositivo' : 'Sin conexión';
  } else if (sync.state === 'auth') {
    label.textContent = 'Sesión terminada · guardado local';
  } else if (sync.state === 'stale') {
    label.textContent = 'Pestaña desactualizada · recarga';
  } else if (sync.state === 'error') {
    label.textContent = lastUpdated ? `Guardado local · pendiente de nube` : 'Pendiente de nube';
  } else {
    label.textContent = lastUpdated ? `Sincronizado ${formatDateShort(lastUpdated)}` : '';
  }
  // En conflicto el rótulo es accionable (abre el diálogo de resolución).
  label.classList.toggle('app-header__saved--action', actionable);
  label.style.cursor = actionable ? 'pointer' : '';
  label.style.textDecoration = actionable ? 'underline' : '';
  if (actionable) {
    label.setAttribute('role', 'button');
    label.setAttribute('tabindex', '0');
  } else {
    label.removeAttribute('role');
    label.removeAttribute('tabindex');
  }
}

// Tanda 3 — sincronización segura: conflictos, avisos de cambios remotos y fin de sesión.
function showSessionEndedNotice() {
  showSyncNotice({
    id: 'syncSessionNotice',
    message: 'Tu sesión terminó, vuelve a iniciar sesión. Tus cambios quedan guardados en este dispositivo.',
    actionText: 'Iniciar sesión',
    dismissible: false,
  });
}

function showStaleTabNotice() {
  showSyncNotice({
    id: 'syncStaleNotice',
    message: 'Esta pestaña está desactualizada — recarga.',
    actionText: 'Recargar',
    dismissible: false,
  });
}

function setupSyncUi() {
  const label = document.getElementById('lastSavedLabel');
  const openIfConflict = () => {
    if (StorageService.getSyncStatus().state === 'conflict') openSyncConflictDialog();
  };
  label?.addEventListener('click', openIfConflict);
  label?.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      openIfConflict();
    }
  });

  on('sync:conflict', () => openSyncConflictDialog());
  on('sync:auth', showSessionEndedNotice);
  on('sync:remote-changed', ({ source } = {}) => {
    showSyncNotice({
      id: 'syncRemoteNotice',
      message: source === 'tab'
        ? 'Hay cambios nuevos desde otra pestaña — recarga para verlos.'
        : 'Hay cambios nuevos de otro dispositivo — recarga para verlos.',
    });
  });
  // Otra pestaña escribió los datos de este usuario: esta pestaña ya no guarda (ver storage.js).
  on('sync:stale', showStaleTabNotice);
  on('storage:local-error', () => {
    showToast('No se pudo guardar en este dispositivo (almacenamiento lleno o bloqueado). Exporta un respaldo desde Configuración.', { type: 'error', duration: 6000 });
  });

  // La sesión puede cerrarse en otra pestaña o expirar sin poder renovarse: se detienen las
  // subidas (no es un error de red) y se pide volver a iniciar sesión.
  onAuthStateChange((session, event) => {
    if (event === 'SIGNED_OUT' || !session) StorageService.handleSessionEnded();
  });

  // Estado que pudo producirse en load(), antes de que existieran estas suscripciones.
  const initial = StorageService.getSyncStatus();
  if (initial.state === 'conflict') openSyncConflictDialog();
  else if (initial.state === 'auth') showSessionEndedNotice();
  else if (initial.state === 'stale') showStaleTabNotice();
  else if (initial.state === 'offline') {
    showToast('Sin conexión: trabajas con los datos guardados en este dispositivo.', { type: 'error' });
  }
}

function setupSidebarToggle() {
  const toggle = document.getElementById('sidebarToggle');
  const overlay = document.getElementById('sidebarOverlay');
  const mobileMenuButton = document.querySelector('[data-mobile-menu="true"]');
  // Mismo umbral que el drawer en css/responsive.css (mobile < 640px).
  const desktopQuery = window.matchMedia('(min-width: 640px)');

  function setOpen(open) {
    document.body.classList.toggle('sidebar-open', open);
    toggle?.setAttribute('aria-expanded', String(open));
    toggle?.setAttribute('aria-label', open ? 'Cerrar menú' : 'Abrir menú');
    mobileMenuButton?.setAttribute('aria-expanded', String(open));
  }

  toggle?.addEventListener('click', () => {
    setOpen(!document.body.classList.contains('sidebar-open'));
  });
  mobileMenuButton?.addEventListener('click', () => setOpen(true));
  overlay?.addEventListener('click', () => setOpen(false));

  // Si el viewport crece a tablet/desktop mientras el drawer estaba abierto, se cierra.
  // El CSS del drawer ya está scopeado a <640px (deja de tener efecto visual solo), pero
  // sin esto la clase seguiría en el body y el drawer reaparecería "ya abierto" si el
  // usuario volviera a angostar la ventana sin tocar antes el botón de menú.
  desktopQuery.addEventListener('change', (event) => {
    if (event.matches) setOpen(false);
  });
}

// Captura rápida (ver docs/decisions.md): botón fijo fuera de #appShell (ver index.html),
// visible en cualquier ruta una vez hay sesión. Reutiliza el mismo formulario ligero que ya
// usan Calendario/Movimientos (openMovementForm) — no hay una versión "del FAB" aparte que
// mantener. onSaved no necesita refrescar nada: el propio formulario ya muestra su toast de
// éxito, y la ruta activa (si lista gastos) se actualiza sola la próxima vez que se re-renderice.
function setupQuickAdd() {
  const fab = document.getElementById('fabAddExpense');
  if (!fab) return;
  fab.innerHTML = iconMarkup('plus', { size: 24 });
  fab.classList.remove('hidden');
  fab.addEventListener('click', () => {
    openMovementForm({ type: 'expense', quick: true, onSaved: () => {} });
  });
}

async function bootstrap() {
  // Fase 1 Supabase (ver docs/decisions.md): no se monta nada de la app hasta que exista una
  // sesión — waitForSession() muestra el login (#authScreen) y resuelve apenas el usuario
  // entra o crea cuenta, revelando #appShell recién en ese momento. #bootSplash (index.html)
  // cubre la espera inicial; auth-gate la oculta al mostrar el login.
  const session = await waitForSession(
    document.getElementById('authScreen'),
    document.getElementById('appShell'),
  );
  StorageService.setUserId(session.user.id);

  // T9: la navegación no depende de los datos — se arma ya y, mientras State.init trae el
  // documento (red real tras iniciar sesión), el contenido muestra esqueletos en vez de vacío.
  const content = document.getElementById('appContent');
  buildSidebarNav();
  buildMobileNav();
  content.replaceChildren(renderSkeletonPage());

  await State.init(buildSeed);
  setCurrency(State.getSettings().currency || 'MXN');
  applyTheme();

  on('route:change', updatePageHeader);
  on('change', updateLastSavedLabel);
  on('sync:status', updateLastSavedLabel);
  // Las gráficas leen los tokens de color al crearse: si cambia el tema (o el modo del sistema)
  // con una ruta con gráficas montada, se vuelve a montar para recrearlas con la paleta nueva.
  on('theme:change', () => {
    if (content.querySelector('canvas')) rerenderCurrentRoute();
  });
  // No bloquea nada (ver storage.js#writeRaw): solo avisa si una escritura no llegó a la nube,
  // para que el usuario sepa que ese cambio por ahora solo vive en este dispositivo.
  on('sync:error', () => {
    const { state } = StorageService.getSyncStatus();
    showToast(state === 'offline'
      ? 'Sin conexión con la nube: tus cambios se guardaron solo en este dispositivo.'
      : 'La nube no respondió: tus cambios se guardaron en este dispositivo y se reintentará.', { type: 'error' });
  });
  setupSyncUi();

  registerRoutes();
  setupSidebarToggle();
  setupQuickAdd();
  initRouter(content, '/dashboard');

  updateLastSavedLabel();
  hideBootSplash();
}

document.addEventListener('DOMContentLoaded', () => {
  bootstrap().catch((error) => {
    // Nunca dejar la pantalla de carga (o los esqueletos) pegados sin salida.
    console.error('No se pudo iniciar la app', error);
    failBootSplash('No se pudo cargar.');
  });
});
