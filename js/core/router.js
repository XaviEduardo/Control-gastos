// Router hash-based simple, sin dependencias externas.

import { emit } from './events.js';
import { startRouteProgress, finishRouteProgress } from '../components/route-progress.js';

const routes = new Map();
let notFoundHandler = (container) => {
  container.innerHTML = '<p class="text-muted">Página no encontrada.</p>';
};
let container = null;
let currentCleanup = null;
let pendingNavigation = 0;

export function registerRoute(path, handler) {
  routes.set(path, handler);
}

export function setNotFound(handler) {
  notFoundHandler = handler;
}

export function initRouter(rootEl, defaultPath = '/dashboard') {
  container = rootEl;
  window.addEventListener('hashchange', handleHashChange);
  if (!window.location.hash) {
    window.location.hash = `#${defaultPath}`;
  }
  renderRoute();
}

export function navigateTo(path) {
  window.location.hash = `#${path}`;
}

function currentPath() {
  const hash = window.location.hash || '#/dashboard';
  return hash.slice(1).split('?')[0] || '/dashboard';
}

// T9: en navegaciones, arranca la barra de progreso y cede un cuadro antes de renderizar para
// que el navegador la registre (su aparición tras 120 ms y su avance son animaciones de
// opacity/transform que el compositor sigue mostrando aunque el render del módulo bloquee el
// hilo principal). Si llegan varios hashchange seguidos, solo se renderiza el último.
// T8: tras un cambio real de ruta (no en re-render por tema) se reinicia el scroll (la ventana
// es quien hace scroll; #appContent no tiene overflow propio), el foco pasa a #appContent
// (tabindex=-1, sin outline) y el título del documento refleja la página.
function afterNavigation(path) {
  try {
    window.scrollTo(0, 0);
    if (container?.scrollTo && container.scrollHeight > container.clientHeight) container.scrollTo(0, 0);
    container?.focus?.({ preventScroll: true });
    const heading = document.getElementById('pageTitle')?.textContent?.trim();
    if (heading) document.title = `${heading} · Control de Gastos`;
    else if (path) document.title = 'Control de Gastos';
  } catch { /* entornos sin DOM completo */ }
}

function handleHashChange() {
  const token = ++pendingNavigation;
  startRouteProgress();
  const run = () => {
    if (token !== pendingNavigation) return;
    try {
      renderRoute();
      afterNavigation(currentPath());
    } finally {
      finishRouteProgress();
    }
  };
  if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => setTimeout(run, 0));
  else setTimeout(run, 0);
}

// Vuelve a montar la ruta actual (p. ej. al cambiar de tema, para recrear gráficas Chart.js
// con los colores nuevos). Ejecuta la limpieza del módulo como cualquier navegación.
export function rerenderCurrentRoute() {
  renderRoute();
}

function renderRoute() {
  if (!container) return;
  if (typeof currentCleanup === 'function') currentCleanup();
  currentCleanup = null;

  const path = currentPath();
  const handler = routes.get(path) || notFoundHandler;
  container.innerHTML = '';
  // Un handler puede devolver una función de limpieza (ej. destruir gráficas Chart.js,
  // cancelar listeners) que se ejecuta antes de renderizar la siguiente ruta.
  const result = handler(container);
  if (typeof result === 'function') currentCleanup = result;
  emit('route:change', path);
}
