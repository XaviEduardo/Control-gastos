// Esqueletos de carga (T9, estilos en css/loading.css). Solo para cargas reales perceptibles
// (p. ej. mientras State.init trae el documento tras iniciar sesión) — nunca con retrasos
// artificiales. Son decorativos: aria-hidden, y el contenedor lleva aria-busy.

function line(extraClass = '') {
  return `<span class="skeleton skeleton--text${extraClass ? ` ${extraClass}` : ''}"></span>`;
}

function wrap(className, html) {
  const el = document.createElement('div');
  el.className = className;
  el.setAttribute('aria-hidden', 'true');
  el.innerHTML = html;
  return el;
}

/** Lista de `n` filas (icono + dos líneas + monto), como Movimientos/Mi lista. */
export function renderSkeletonList(n = 5) {
  const rows = Array.from({ length: Math.max(1, n) }, () => `
    <div class="skeleton--row">
      <span class="skeleton skeleton--avatar"></span>
      <span class="skeleton__grow">${line()}${line('skeleton--text-sm')}</span>
      <span class="skeleton skeleton--text skeleton--amount"></span>
    </div>`).join('');
  return wrap('skeleton-stack', rows);
}

/** Cuadrícula de `n` tarjetas (título + valor + línea), como los KPI del Dashboard. */
export function renderSkeletonCards(n = 4) {
  const cards = Array.from({ length: Math.max(1, n) }, () => `
    <div class="skeleton--card">
      ${line('skeleton--text-sm')}
      ${line('skeleton--text-lg')}
      ${line()}
    </div>`).join('');
  return wrap('skeleton-grid', cards);
}

/** Vista genérica de "cargando página": encabezado + tarjetas + lista, con aria-busy. */
export function renderSkeletonPage({ cards = 4, rows = 4, label = 'Cargando…' } = {}) {
  const page = document.createElement('div');
  page.className = 'module-view skeleton-page';
  page.setAttribute('aria-busy', 'true');
  const status = document.createElement('p');
  status.className = 'visually-hidden';
  status.setAttribute('role', 'status');
  status.textContent = label;
  const header = wrap('skeleton-page__header', `${line('skeleton--text-sm')}${line('skeleton--text-lg')}`);
  const list = renderSkeletonList(rows);
  list.classList.add('mt-md');
  page.append(status, header, renderSkeletonCards(cards), list);
  return page;
}
