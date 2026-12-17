let container = null;

function ensureContainer() {
  if (!container) {
    container = document.createElement('div');
    container.className = 'toast-container';
    container.setAttribute('role', 'status');
    container.setAttribute('aria-live', 'polite');
    container.setAttribute('aria-atomic', 'false');
    document.body.appendChild(container);
  }
  return container;
}

// `action` (opcional, T7): { label, onClick } — agrega un botón (ej. "Deshacer") que ejecuta
// onClick y cierra el toast. Retrocompatible: sin action se comporta igual que siempre.
export function showToast(message, { type = 'success', duration, action } = {}) {
  const el = document.createElement('div');
  el.className = `toast toast--${type}${action ? ' toast--action' : ''}`;
  // Los errores se anuncian de inmediato (assertive); el resto de forma educada vía el contenedor.
  if (type === 'error') el.setAttribute('role', 'alert');
  const text = document.createElement('span');
  text.textContent = message;
  el.appendChild(text);
  ensureContainer().appendChild(el);

  let closed = false;
  function close() {
    if (closed) return;
    closed = true;
    el.classList.remove('toast--visible');
    setTimeout(() => el.remove(), 200);
  }

  if (action?.label && typeof action.onClick === 'function') {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'toast__action';
    btn.textContent = action.label;
    btn.addEventListener('click', () => {
      close();
      action.onClick();
    });
    el.appendChild(btn);
  }

  // Duración mínima legible: ~60 ms por carácter, nunca menos de 3 s (6 s con acción).
  const minimum = Math.max(action ? 6000 : 3000, Math.min(10000, 1500 + String(message).length * 60));
  const total = Math.max(duration ?? 0, minimum);
  let timer = null;
  let hovering = false;
  function schedule() {
    clearTimeout(timer);
    timer = setTimeout(() => { if (!hovering) close(); else schedule(); }, total);
  }
  // Con acción, el toast no desaparece mientras tenga hover o foco (alcanzable por teclado).
  if (action) {
    const pause = () => { hovering = true; clearTimeout(timer); };
    const resume = () => { hovering = false; schedule(); };
    el.addEventListener('mouseenter', pause);
    el.addEventListener('mouseleave', resume);
    el.addEventListener('focusin', pause);
    el.addEventListener('focusout', resume);
  }

  requestAnimationFrame(() => el.classList.add('toast--visible'));
  schedule();
  return { close };
}
