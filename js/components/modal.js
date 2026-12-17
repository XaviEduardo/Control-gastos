let activeModal = null;
const modalStack = [];
let scrollLocks = 0;
let savedBodyStyle = null;
let modalSeq = 0;

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

function isVisible(el) {
  return !el.hidden && !el.closest('.hidden, [hidden]') && el.getAttribute('aria-hidden') !== 'true';
}

function focusablesIn(root) {
  return [...root.querySelectorAll(FOCUSABLE)].filter(isVisible);
}

// Bloqueo de scroll con contador: solo el primer modal guarda el estilo y el último lo restaura.
// Se compensa el ancho de la barra de scroll solo si existía (sin salto de layout).
function lockScroll() {
  if (scrollLocks++ > 0) return;
  const body = document.body;
  savedBodyStyle = { overflow: body.style.overflow, paddingRight: body.style.paddingRight };
  const scrollbar = (window.innerWidth || 0) - (document.documentElement.clientWidth || 0);
  body.style.overflow = 'hidden';
  if (scrollbar > 0) {
    const current = parseFloat(window.getComputedStyle?.(body)?.paddingRight) || 0;
    body.style.paddingRight = `${current + scrollbar}px`;
  }
}

function unlockScroll() {
  if (scrollLocks === 0) return;
  if (--scrollLocks > 0) return;
  const body = document.body;
  body.style.overflow = savedBodyStyle?.overflow ?? '';
  body.style.paddingRight = savedBodyStyle?.paddingRight ?? '';
  savedBodyStyle = null;
}

// Un único listener global: Escape cierra solo el modal superior; Tab cicla dentro de él.
function onGlobalKeydown(event) {
  const top = modalStack[modalStack.length - 1];
  if (!top) return;
  if (event.key === 'Escape') {
    event.preventDefault?.();
    top.close();
    return;
  }
  if (event.key !== 'Tab') return;
  const dialog = top.dialog;
  const items = focusablesIn(dialog);
  if (!items.length) {
    event.preventDefault?.();
    dialog.focus();
    return;
  }
  const first = items[0];
  const last = items[items.length - 1];
  const current = document.activeElement;
  if (event.shiftKey && (current === first || current === dialog || !dialog.contains(current))) {
    event.preventDefault?.();
    last.focus();
  } else if (!event.shiftKey && (current === last || !dialog.contains(current))) {
    event.preventDefault?.();
    first.focus();
  }
}

// variant: 'form' (default) — formularios largos, casi pantalla completa en móvil.
// 'compact' — confirmaciones/mensajes cortos (ver confirm-dialog.js): SIEMPRE centrado y
// pequeño, nunca full-screen, incluso en móvil (ver css/responsive.css).
export function openModal({ title = '', content, footer, onClose, variant = 'form', stacked = false } = {}) {
  // stacked: true apila sobre el modal abierto (Escape/Tab afectan solo al superior).
  if (!stacked) closeModal();

  const titleId = `modal-title-${++modalSeq}`;
  const previousFocus = document.activeElement;

  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay';
  overlay.innerHTML = `
    <div class="modal modal--${variant}" role="dialog" aria-modal="true" aria-labelledby="${titleId}" tabindex="-1">
      <div class="modal-header">
        <h3 class="modal-title" id="${titleId}"></h3>
        <button type="button" class="modal-close" aria-label="Cerrar">&times;</button>
      </div>
      <div class="modal-body"></div>
      <div class="modal-footer"></div>
    </div>
  `;

  overlay.querySelector('.modal-title').textContent = title;

  const body = overlay.querySelector('.modal-body');
  if (content instanceof HTMLElement) body.appendChild(content);
  else if (typeof content === 'string') body.innerHTML = content;

  const footerEl = overlay.querySelector('.modal-footer');
  if (footer instanceof HTMLElement) footerEl.appendChild(footer);
  else footerEl.remove();

  const dialog = overlay.querySelector('.modal');
  let closed = false;

  function close() {
    if (closed) return;
    closed = true;
    overlay.remove();
    const index = modalStack.findIndex((entry) => entry.close === close);
    if (index !== -1) modalStack.splice(index, 1);
    if (!modalStack.length) document.removeEventListener('keydown', onGlobalKeydown);
    unlockScroll();
    if (activeModal?.close === close) activeModal = modalStack[modalStack.length - 1] || null;
    if (previousFocus instanceof HTMLElement && previousFocus.isConnected) previousFocus.focus();
    if (onClose) onClose();
  }

  overlay.querySelector('.modal-close').addEventListener('click', close);
  overlay.addEventListener('click', (event) => {
    if (event.target === overlay) close();
  });
  if (!modalStack.length) document.addEventListener('keydown', onGlobalKeydown);
  modalStack.push({ close, dialog });
  lockScroll();

  document.body.appendChild(overlay);
  overlay.querySelector('.modal-close').focus();
  activeModal = { close };
  return { close, element: overlay };
}

export function closeModal() {
  activeModal?.close();
}
