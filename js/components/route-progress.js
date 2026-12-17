// Barra de progreso fina en la parte superior durante cambios de ruta (T9, estilos en
// css/loading.css). Solo se ve si la ruta tarda más de 120 ms (animation-delay en CSS): en
// rutas instantáneas termina antes y nunca aparece, sin parpadeo.

const SHOW_DELAY_MS = 120;
let bar = null;
let startedAt = 0;

function ensureBar() {
  if (bar && bar.isConnected) return bar;
  bar = document.createElement('div');
  bar.className = 'route-progress';
  bar.setAttribute('aria-hidden', 'true');
  document.body.appendChild(bar);
  bar.addEventListener('animationend', (event) => {
    if (event.animationName === 'cg-progress-finish') bar.classList.remove('route-progress--finish');
  });
  return bar;
}

export function startRouteProgress() {
  const el = ensureBar();
  el.classList.remove('route-progress--finish');
  // Reinicia la animación si ya estaba activa (navegación rápida encadenada).
  el.classList.remove('route-progress--active');
  void el.offsetWidth;
  el.classList.add('route-progress--active');
  startedAt = performance.now();
}

export function finishRouteProgress() {
  if (!bar) return;
  const wasVisible = performance.now() - startedAt >= SHOW_DELAY_MS;
  bar.classList.remove('route-progress--active');
  if (wasVisible) {
    void bar.offsetWidth;
    bar.classList.add('route-progress--finish');
  }
}
