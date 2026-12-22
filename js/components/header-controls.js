// Controles de la pestaña (periodo y filtros) en la barra global: slot #headerControls, entre el
// título y "+ Ingreso"/"+ Gasto". Cada vista monta su nodo de controles en la página, donde
// siempre estuvo, y lo registra con setHeaderControls(node, { root }). En ancho grande y si cabe
// en la fila, el MISMO nodo se mueve al slot; si no (tablet, móvil o barra llena) vuelve a su
// lugar en la página, que recuerda un marcador vacío. Mover el nodo conserva su estado y sus
// listeners (no se duplica nada); si tenía el foco, se le devuelve. Al moverse se emite
// `headercontrols:dismiss` sobre el nodo para que cierre sus desplegables; lo mismo con un clic
// fuera o Escape mientras está en la barra. El registro se descarta en `route:change` si la
// vista ya no está montada, o al registrar otro nodo (re-render).

const WIDE_QUERY = '(min-width: 1024px)';
export const DISMISS_EVENT = 'headercontrols:dismiss';

let current = null; // { node, root, marker }
let listening = false;
let frame = 0;

const slot = () => document.getElementById('headerControls');

function isWide() {
  return typeof window.matchMedia !== 'function' || window.matchMedia(WIDE_QUERY).matches;
}

// Solo en navegador real: el DOM de pruebas no mide (scrollWidth indefinido) y siempre "cabe".
// Se mide el ancho de los controles, no el scrollWidth del slot: un desplegable abierto
// (position:absolute dentro del slot) desborda el slot y lo devolvía a la página.
function overflows(host, node) {
  if (typeof node.scrollWidth !== 'number') return false;
  return Math.max(node.scrollWidth, node.offsetWidth || 0) > host.clientWidth + 1;
}

const EDGE = 8; // margen mínimo del desplegable al borde de la ventana

/**
 * Posición horizontal (px, relativa al slot) de un desplegable bajo su botón: alineado a su
 * borde izquierdo; si no cabe, a su borde derecho; siempre dentro de la ventana.
 */
export function popoverLeft({ anchorLeft, anchorRight, hostLeft, panelWidth, viewportWidth }) {
  const min = EDGE - hostLeft;
  const max = viewportWidth - EDGE - panelWidth - hostLeft;
  let left = anchorLeft - hostLeft;
  if (left > max) left = anchorRight - hostLeft - panelWidth;
  return Math.round(Math.max(min, Math.min(left, max)));
}

// Mecanismo único para todos los desplegables de la barra (fecha/semana, mes/año, Filtros):
// cualquier botón con aria-controls + aria-expanded="true" ancla su panel bajo sí mismo.
function positionPopovers() {
  const host = slot();
  if (!current || !host || current.node.parentElement !== host) return;
  if (typeof host.getBoundingClientRect !== 'function') return;
  const hostRect = host.getBoundingClientRect();
  const viewportWidth = document.documentElement?.clientWidth || window.innerWidth || 0;
  current.node.querySelectorAll('[aria-controls][aria-expanded="true"]').forEach((anchor) => {
    const panel = document.getElementById(anchor.getAttribute('aria-controls'));
    if (!panel || !current.node.contains(panel) || typeof panel.style?.setProperty !== 'function') return;
    const rect = anchor.getBoundingClientRect();
    panel.style.setProperty('--hc-popover-left', `${popoverLeft({
      anchorLeft: rect.left, anchorRight: rect.right, hostLeft: hostRect.left, panelWidth: panel.offsetWidth || 0, viewportWidth,
    })}px`);
  });
}

// reason: 'move' | 'outside' | 'escape' (con Escape el desplegable devuelve el foco a su botón).
function dismiss(node, reason) {
  const event = new Event(DISMISS_EVENT);
  event.reason = reason;
  node.dispatchEvent(event);
}

function syncSlot() {
  const host = slot();
  if (host) host.hidden = !host.firstElementChild;
}

/** true si los controles vigentes están en la barra global. */
export function headerControlsInHeader(node = current?.node) {
  const host = slot();
  return Boolean(node && host && node.parentElement === host);
}

/** Coloca el nodo vigente en la barra (si es ancho y cabe) o en su lugar de la página. */
export function placeHeaderControls() {
  const host = slot();
  if (!current || !host) { syncSlot(); return; }
  const { node, marker } = current;
  const wasInHeader = node.parentElement === host;
  const active = document.activeElement;
  const hadFocus = Boolean(active && node.contains(active));
  let inHeader = false;
  if (isWide()) {
    host.hidden = false;
    if (wasInHeader) inHeader = !overflows(host, node);
    else if (fitsInSlot(host, node)) { host.appendChild(node); inHeader = true; }
  }
  if (!inHeader && wasInHeader) {
    if (marker.isConnected) marker.after(node);
    else node.remove();
  }
  syncSlot();
  if (inHeader !== wasInHeader) {
    dismiss(node, 'move');
    if (hadFocus && document.activeElement !== active && node.contains(active)) active.focus({ preventScroll: true });
  }
  positionPopovers();
}

// Mide con una copia para no sacar el nodo real de la página si al final no cabe.
function fitsInSlot(host, node) {
  if (typeof node.cloneNode !== 'function') return true;
  const probe = node.cloneNode(true);
  probe.setAttribute('aria-hidden', 'true');
  probe.removeAttribute('id');
  host.appendChild(probe);
  const fits = !overflows(host, probe);
  probe.remove();
  return fits;
}

function schedulePlace() {
  if (frame) return;
  const run = () => { frame = 0; placeHeaderControls(); };
  frame = typeof requestAnimationFrame === 'function' ? requestAnimationFrame(run) : setTimeout(run, 0);
}

function listen() {
  if (listening || typeof window.addEventListener !== 'function') return;
  listening = true;
  window.addEventListener('resize', schedulePlace);
  // El aviso de sincronización y el menú lateral también cambian el espacio disponible.
  if (typeof ResizeObserver === 'function') {
    const observer = new ResizeObserver(schedulePlace);
    const header = slot()?.parentElement;
    if (header) observer.observe(header);
    const actions = header?.querySelector('.app-header__actions');
    if (actions) observer.observe(actions);
  }
  // Al abrir un desplegable (aria-expanded="true") se ancla bajo su botón.
  const host = slot();
  if (host && typeof MutationObserver === 'function') {
    new MutationObserver(positionPopovers).observe(host, { subtree: true, attributes: true, attributeFilter: ['aria-expanded'] });
  }
  // Un solo listener global: clic fuera o Escape cierran los desplegables de los controles.
  document.addEventListener('pointerdown', (event) => {
    if (current && headerControlsInHeader() && !current.node.contains(event.target)) dismiss(current.node, 'outside');
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && current && headerControlsInHeader() && current.node.contains(event.target)) dismiss(current.node, 'escape');
  });
}

/**
 * Registra los controles de la vista. `node` ya debe estar en la página (su lugar en ancho
 * medio/móvil); `root` es la vista dueña. `null` quita los controles vigentes.
 */
export function setHeaderControls(node, { root } = {}) {
  let focusKey = null;
  if (current && current.node !== node) {
    // Vistas que se repintan completas (Calendario, Reportes…) entregan un nodo nuevo: si el
    // foco estaba en un control del anterior, pasa al equivalente del nuevo (misma etiqueta).
    const active = document.activeElement;
    if (active && active !== document.body && current.node.contains(active)) focusKey = controlKey(active);
    if (headerControlsInHeader()) current.node.remove();
    current.marker.remove();
    current = null;
  }
  if (!node) { syncSlot(); return; }
  if (!current) {
    const marker = document.createElement('span');
    marker.hidden = true;
    marker.className = 'header-controls-home';
    if (node.parentElement) node.before(marker);
    current = { node, root: root || node.parentElement, marker };
  }
  listen();
  placeHeaderControls();
  if (focusKey) Array.from(node.querySelectorAll('button, input, select, a')).find((el) => controlKey(el) === focusKey)?.focus({ preventScroll: true });
}

function controlKey(el) {
  return `${el.tagName}|${el.getAttribute('aria-label') || el.textContent.trim()}`;
}

/** Limpieza de la vista dueña: solo quita los controles si siguen siendo suyos. */
export function clearHeaderControls(root) {
  if (current && (!root || current.root === root)) setHeaderControls(null);
}

/** Se llama en cada `route:change`: descarta los controles de una vista que ya no está montada. */
export function pruneHeaderControls() {
  if (current && !current.root?.isConnected) setHeaderControls(null);
  else if (current) schedulePlace();
}

/** Controles vigentes (pruebas y diagnóstico). */
export function getHeaderControls() {
  return current?.node || null;
}
