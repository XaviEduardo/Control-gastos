let container = null;

function ensureContainer() {
  if (!container) {
    container = document.createElement('div');
    container.className = 'toast-container';
    container.setAttribute('aria-live', 'polite');
    container.setAttribute('aria-atomic', 'true');
    document.body.appendChild(container);
  }
  return container;
}

// `action` (opcional, T7): { label, onClick } — agrega un botón (ej. "Deshacer") que ejecuta
// onClick y cierra el toast. Retrocompatible: sin action se comporta igual que siempre.
export function showToast(message, { type = 'success', duration, action } = {}) {
  const el = document.createElement('div');
  el.className = `toast toast--${type}${action ? ' toast--action' : ''}`;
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

  requestAnimationFrame(() => el.classList.add('toast--visible'));
  setTimeout(close, duration ?? (action ? 5000 : 2200));
  return { close };
}
