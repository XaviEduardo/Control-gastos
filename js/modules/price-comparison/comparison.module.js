import { iconMarkup } from '../../components/icons.js';
import ProductVariantRepository from '../grocery/product-variant.repository.js';
import { renderLevelOne } from './comparison-level-one.js';
import { renderLevelTwo } from './comparison-level-two.js';

export function renderComparisonModule(container) {
  const query = location.hash.split('?')[1];
  const params = query ? new URLSearchParams(query) : null;
  const variant = ProductVariantRepository.getById(params?.get('variant'));
  const state = {
    productId: variant?.productId || params?.get('product'),
    variantId: variant?.status === 'active' ? variant.id : null,
    listId: params?.get('list'),
    scope: params?.get('scope') === 'pending' ? 'pending' : 'all',
  };
  let mode = params?.has('list') ? 'list' : 'product';
  const root = document.createElement('div');
  root.className = 'module-view cmp';
  root.innerHTML = `
    <div class="filter-switch cmp-mode" role="group" aria-label="Qué comparar">
      <button type="button" class="filter-switch__button" data-mode="product">${iconMarkup('box', { size: 17 })} Por producto</button>
      <button type="button" class="filter-switch__button" data-mode="list">${iconMarkup('cart', { size: 17 })} Por lista</button>
    </div>
    <div class="cmp-content"></div>`;
  container.appendChild(root);

  function render(focusSelector) {
    for (const button of root.querySelectorAll('[data-mode]')) {
      button.setAttribute('aria-pressed', String(button.dataset.mode === mode));
    }
    const content = root.querySelector('.cmp-content');
    content.replaceChildren(mode === 'list' ? renderLevelTwo(state, render) : renderLevelOne(state, render));
    if (focusSelector) content.querySelector(focusSelector)?.focus({ preventScroll: true });
    // Volver desde Historial recupera los filtros sin crear una entrada por cada selección.
    const key = mode === 'list' ? 'list' : state.variantId ? 'variant' : 'product';
    const value = mode === 'list' ? state.listId : state.variantId || state.productId;
    const scope = mode === 'list' && state.scope === 'pending' ? '&scope=pending' : '';
    if (value) window.history?.replaceState(window.history.state, '', `#/mandado/comparar?${key}=${encodeURIComponent(value)}${scope}`);
  }

  for (const button of root.querySelectorAll('[data-mode]')) {
    button.addEventListener('click', () => {
      if (mode === button.dataset.mode) return;
      mode = button.dataset.mode;
      render();
    });
  }
  render();
}
