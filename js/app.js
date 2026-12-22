import StorageService from './core/storage.js';
import State from './core/state.js';
import { emit, on } from './core/events.js';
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
import { renderGroceryHome } from './modules/grocery/grocery-home.js';
import { renderGroceryBuilderModule } from './modules/grocery/grocery-builder.module.js';
import { renderGroceryCategoriesModule } from './modules/grocery/categories.module.js';
import { renderStoresModule } from './modules/stores/stores.module.js';
import { renderPriceHistoryModule } from './modules/prices/price-history.module.js';
import { renderComparisonModule } from './modules/price-comparison/comparison.module.js';
import { renderBudgetModule } from './modules/budget/budget.module.js';
import { renderReportsModule } from './modules/reports/reports.module.js';
import { renderSettingsModule } from './modules/settings/settings.module.js';
import { setCurrency } from './core/currency.js';
import { waitForSession } from './core/auth-gate.js';
import { onAuthStateChange, getSession } from './core/auth.js';
import { requestSignOut } from './components/sign-out-action.js';
import { openSyncConflictDialog, showSyncNotice } from './components/sync-conflict-dialog.js';
import { describeSync } from './core/sync-summary.js';
import { showToast } from './components/toast.js';
import { applyTheme } from './core/theme.js';
import { hideBootSplash, failBootSplash } from './core/boot-splash.js';
import { renderSkeletonPage } from './components/skeleton.js';
import { openMovementForm } from './modules/shared/movement-form.js';

// Fuente única de verdad para título+icono de cada ruta (V2-8: antes existía también un
// <nav> hardcodeado en index.html que se podía desincronizar de esto). El sidebar real se
// genera abajo con buildSidebarNav() a partir de ROUTE_META + NAV_GROUPS.
const ROUTE_META = {
  '/dashboard': { title: 'Inicio', icon: 'grid' },
  '/movimientos': { title: 'Movimientos', icon: 'receipt' },
  '/ingresos': { title: 'Ingresos', icon: 'trending-up' },
  '/gastos': { title: 'Gastos', icon: 'trending-down' },
  '/semana': { title: 'Semana', icon: 'calendar' },
  '/mes': { title: 'Mes', icon: 'calendar' },
  '/presupuesto': { title: 'Presupuesto', icon: 'target' },
  '/mandado': { title: 'Mandado', icon: 'cart' },
  '/mandado/armar': { title: 'Agregar productos', icon: 'plus' },
  '/mandado/listas': { title: 'Mis listas', icon: 'cart' },
  '/mandado/lista': { title: 'Mi lista', icon: 'cart' },
  '/mandado/productos': { title: 'Configuración', icon: 'settings' },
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
    links: ['/mandado', '/mandado/listas', '/mandado/comparar'],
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
  { action: 'add', label: 'Gasto', icon: 'plus' },
  { path: '/mandado', label: 'Mandado', icon: 'cart' },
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
  registerRoute('/mandado', renderGroceryHome);
  registerRoute('/mandado/armar', renderGroceryBuilderModule);
  registerRoute('/mandado/listas', (container) => renderGroceryListModule(container, { directory: true }));
  registerRoute('/mandado/lista', renderGroceryListModule);
  registerRoute('/mandado/productos', (container) => renderSettingsModule(container, 'grocery'));
  registerRoute('/mandado/categorias', renderGroceryCategoriesModule);
  registerRoute('/mandado/tiendas', renderStoresModule);
  registerRoute('/mandado/historial', renderPriceHistoryModule);
  registerRoute('/mandado/comparar', renderComparisonModule);
  registerRoute('/presupuesto', renderBudgetModule);
  registerRoute('/reportes', renderReportsModule);
  registerRoute('/configuracion', renderSettingsModule);

  const implemented = new Set([
    '/dashboard', '/movimientos', '/ingresos', '/gastos', '/semana', '/mes', '/calendario', '/presupuesto', '/reportes', '/configuracion',
    '/mandado', '/mandado/armar', '/mandado/listas', '/mandado/lista', '/mandado/productos', '/mandado/categorias',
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

// Pie de la barra lateral (también es el menú "Más" en móvil): "Cerrar sesión" siempre a mano.
// Solo muestra la inicial de la cuenta (nunca el correo completo) y deshabilita el botón mientras
// el flujo de confirmación está en curso para evitar dobles diálogos.
function buildSidebarFooter() {
  const footer = document.querySelector('.sidebar__footer');
  if (!footer) return;
  footer.innerHTML = '';
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'sidebar__signout';
  button.dataset.signOut = '';
  const avatar = document.createElement('span');
  avatar.className = 'sidebar__avatar';
  avatar.setAttribute('aria-hidden', 'true');
  avatar.innerHTML = iconMarkup('log-out', { size: 18 });
  const label = document.createElement('span');
  label.className = 'sidebar__signout-label';
  label.textContent = 'Cerrar sesión';
  const hint = document.createElement('span');
  hint.className = 'sidebar__signout-hint';
  hint.textContent = 'Salir de esta cuenta';
  const text = document.createElement('span');
  text.className = 'sidebar__signout-text';
  text.append(label, hint);
  button.append(avatar, text);
  button.addEventListener('click', async () => {
    button.disabled = true;
    try { await requestSignOut(); } finally { button.disabled = false; }
  });
  footer.appendChild(button);

  getSession().then((session) => {
    const initial = (session?.user?.email || '').trim().charAt(0).toUpperCase();
    if (!initial) return;
    avatar.textContent = initial;
    button.setAttribute('aria-label', 'Cerrar sesión de tu cuenta');
  }).catch(() => {});
}

function buildMobileNav() {
  const nav = document.getElementById('mobileNav');
  if (!nav) return;
  nav.innerHTML = '';

  MOBILE_NAV_ITEMS.forEach((item) => {
    const control = document.createElement(item.action ? 'button' : 'a');
    control.className = 'mobile-nav__link';
    if (item.path) control.dataset.route = item.path;
    if (item.action === 'menu') {
      control.type = 'button';
      control.classList.add('mobile-nav__more');
      control.dataset.mobileMenu = 'true';
      control.setAttribute('aria-controls', 'sidebar');
      control.setAttribute('aria-expanded', 'false');
    } else if (item.action === 'add') {
      control.type = 'button';
      control.dataset.quickAdd = '';
      control.disabled = true;
      control.setAttribute('aria-label', 'Agregar movimiento');
      control.classList.add('mobile-nav__add');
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
  if (item.path === '/mandado') return path === '/mandado' || path.startsWith('/mandado/');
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
    const active = link.dataset.route === (['/mandado/armar', '/mandado/lista'].includes(path) ? '/mandado/listas' : path === '/mandado/productos' ? '/configuracion' : path);
    link.classList.toggle('sidebar__link--active', active);
    if (active) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  });

  document.querySelectorAll('.mobile-nav__link').forEach((link) => {
    const item = MOBILE_NAV_ITEMS.find((entry) => entry.path && entry.path === link.dataset.route);
    const active = link.dataset.mobileMenu ? !primaryMobileItemActive : item && isMobileNavActive(path, item);
    link.classList.toggle('mobile-nav__link--active', active);
    if (active) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  });
}

function updateLastSavedLabel() {
  const label = document.getElementById('lastSavedLabel');
  if (!label) return;
  const lastUpdated = StorageService.getLastUpdated();
  const sync = StorageService.getSyncStatus();
  const actionable = sync.state === 'conflict';
  const { text, tone } = describeSync(sync, { lastUpdatedText: lastUpdated ? formatDateShort(lastUpdated) : '' });
  label.textContent = text;
  label.dataset.syncTone = tone;
  label.title = tone === 'ok' ? '' : 'Hay cambios que todavía no están en la nube. No borres los datos del navegador hasta que se sincronicen.';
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
  const sidebar = document.getElementById('sidebar');
  const main = document.querySelector('.app-main');
  const menu = document.querySelector('[data-mobile-menu]');
  const close = document.getElementById('sidebarClose');
  const small = window.matchMedia('(max-width: 639px)');

  function setOpen(open, restoreFocus = false) {
    document.body.classList.toggle('sidebar-open', open);
    sidebar.inert = small.matches && !open;
    main.inert = open;
    menu.setAttribute('aria-expanded', String(open));
    if (open) close.focus();
    else if (restoreFocus) menu.focus();
  }

  menu.addEventListener('click', () => setOpen(true));
  close.addEventListener('click', () => setOpen(false, true));
  document.getElementById('sidebarOverlay').addEventListener('click', () => setOpen(false, true));
  sidebar.addEventListener('click', (event) => {
    if (small.matches && event.target.closest('a')) {
      setOpen(false);
      document.getElementById('appContent').focus({ preventScroll: true });
    }
  });
  sidebar.addEventListener('keydown', (event) => {
    if (small.matches && event.key === 'Escape') setOpen(false, true);
  });
  small.addEventListener('change', () => setOpen(false));
  on('route:change', () => setOpen(false));
  setOpen(false);
}

function setupQuickAdd() {
  document.querySelectorAll('[data-quick-add]').forEach((button) => {
    button.disabled = false;
    button.addEventListener('click', () => {
      // En las vistas con periodo usa el mismo formulario, fecha y refresco de la vista.
      const contextual = document.querySelector('#appContent [data-add-movement="expense"]');
      if (contextual) {
        contextual.click();
        return;
      }
      openMovementForm({ type: 'expense', quick: true, onSaved: () => {
        const path = window.location.hash.slice(1).split('?')[0];
        if (['/dashboard', '/semana', '/mes', '/presupuesto', '/reportes'].includes(path)) rerenderCurrentRoute();
        else emit('expense:quick-added');
      } });
    });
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
  document.querySelector('.skip-link').addEventListener('click', (event) => {
    event.preventDefault();
    content.focus();
  });
  buildSidebarNav();
  buildSidebarFooter();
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
  // Solo avisa si de verdad hay cambios que viven únicamente en este dispositivo (sin falsos positivos).
  window.addEventListener('beforeunload', (event) => {
    if (!StorageService.hasPendingChanges()) return;
    event.preventDefault();
    event.returnValue = '';
  });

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
