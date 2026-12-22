import State from '../../core/state.js';
import { formatMoney } from '../../core/currency.js';
import { escapeHtml } from '../../core/validators.js';
import { iconMarkup } from '../../components/icons.js';
import { ensureOpenList, shoppingProgress, hasCatalog } from '../../services/groceryListBuilderService.js';

const tools = [
  ['productos', 'box', 'Catálogo de productos', 'Configuración · Registrar y editar'],
  ['comparar', 'scale', 'Comparar precios', 'Ver dónde conviene comprar'],
  ['categorias', 'tag', 'Categorías', 'Organizar productos'],
  ['tiendas', 'store', 'Tiendas', 'Gestionar cadenas y sucursales'],
  ['historial', 'history', 'Historial de precios', 'Consultar precios anteriores'],
];

export function renderGroceryHome(container) {
  const selectedId = State.getSettings().selectedGroceryListId;
  const list = ensureOpenList({ preferId: selectedId, create: false });
  const progress = shoppingProgress(list);
  const root = document.createElement('div');
  root.className = 'module-view grocery-home';
  const hasItems = progress.total > 0;
  const needsCatalog = !hasItems && !hasCatalog();
  const title = list ? list.name : '¿Qué necesitas comprar?';
  const status = hasItems
    ? `${progress.purchased} de ${progress.total} ${progress.total === 1 ? 'producto' : 'productos'} en el carrito`
    : needsCatalog ? 'Registra o activa productos en el catálogo. Después podrás elegir cuáles llevar.'
    : 'Elige del catálogo los productos que necesitas.';
  const openList = `<a class="btn" href="#/mandado/lista" data-current-list>${progress.pending ? 'Continuar compra' : 'Revisar compra'}</a>`;
  root.innerHTML = `
    <section class="grocery-home__current">
      <div>
        <h2>${escapeHtml(title)}</h2>
        <p>${status}</p>
        ${hasItems ? `<progress aria-label="Productos en el carrito" max="${progress.total}" value="${progress.purchased}"></progress>
          <div class="grocery-home__totals">
            <span>${progress.unpriced ? 'Lista parcial' : 'Lista estimada'} <strong>${escapeHtml(formatMoney(progress.estimatedTotal))}</strong></span>
            <span>${progress.cartUnpriced ? 'Carrito parcial' : progress.cartMissingPrices ? 'Carrito estimado' : 'En el carrito'} <strong>${escapeHtml(formatMoney(progress.cartTotal))}</strong></span>
          </div>
          ${progress.unpriced ? `<small>${progress.unpriced} sin precio en la lista</small>` : ''}` : ''}
      </div>
      <div class="grocery-home__actions">
        ${hasItems ? openList : ''}
        ${needsCatalog ? '<a class="btn" href="#/mandado/productos">Abrir catálogo</a>'
          : '<a class="btn" href="#/mandado/armar">Elegir productos</a>'}
        <a class="btn" href="#/mandado/listas">Mis listas</a>
      </div>
    </section>
    <div class="grocery-home__links">
      ${tools.map(([path, icon, label, hint]) => `
        <a class="card" href="#/mandado/${path}">
          <span class="kpi-card__icon">${iconMarkup(icon, { size: 20 })}</span>
          <span><strong>${label}</strong><small>${hint}</small></span>
          ${iconMarkup('chevron-right', { size: 18 })}
        </a>`).join('')}
    </div>
  `;
  root.querySelector('[data-current-list]')?.addEventListener('click', () => {
    if (list.id !== selectedId) State.setSettings({ selectedGroceryListId: list.id });
  });

  container.appendChild(root);
}
