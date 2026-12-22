import './minidom.mjs';
import State from './js/core/state.js';
import { renderComparisonModule } from './js/modules/price-comparison/comparison.module.js';
import { historyPath } from './js/modules/price-comparison/comparison-format.js';

let pass = 0, fail = 0;
function eq(name, actual, expected) {
  if (JSON.stringify(actual) === JSON.stringify(expected)) pass++;
  else { fail++; print('FAIL', name, JSON.stringify(actual), JSON.stringify(expected)); }
}
// jsc no trae las API de navegación de un navegador.
globalThis.URLSearchParams = class extends Map {
  constructor(query) { super(query.split('&').map(pair => pair.split('=').map(decodeURIComponent))); }
};
let currentPath;
globalThis.history = { replaceState(_, __, path) { currentPath = path; } };
const host = document.createElement('div');
document.body.appendChild(host);
function mount(query = '') {
  location.hash = '#/mandado/comparar' + query;
  host.replaceChildren();
  renderComparisonModule(host);
}
const one = selector => host.querySelector(selector);
const text = selector => one(selector)?.textContent.replace(/\s+/g, ' ').trim();
function select(selector, value) {
  const el = one(selector);
  el.value = value;
  el.dispatchEvent({ type: 'change' });
}

State.reset({});
mount();
eq('sin catálogo', one('.empty-state a').getAttribute('href'), '#/mandado/productos');
one('[data-mode="list"]').click();
eq('sin listas', one('.empty-state a').getAttribute('href'), '#/mandado/armar');
eq('no crea listas al entrar', State.getCollection('groceryLists'), []);

const active = { status: 'active' };
const price = (productId, productVariantId, branchId, price, quantity = 1, unit = 'kg') =>
  ({ productId, productVariantId, branchId, price, quantity, unit, date: '2026-12-17' });
const prices = [
  price('rice', 'v1', 'north', 12, 500, 'g'), price('rice', 'v1', 'south', 25),
  price('rice', 'v2', 'south', 20), price('rice', 'v1', 'south', 10, 1, 'pza'),
  price('fruit', null, 'north', 40), price('fruit', null, 'south', 30),
];
const rice = { id: 'r', groceryListId: 'list', productId: 'rice', productVariantId: 'v1', quantity: 2, unit: 'kg', estimatedPrice: 31, actualPrice: null };
const fruit = { id: 'f', groceryListId: 'list', productId: 'fruit', quantity: 1, unit: 'kg', purchased: true, actualPrice: 25 };
State.reset({
  settings: { selectedGroceryListId: 'list' },
  groceryProducts: [{ ...active, id: 'rice', name: 'Arroz' }, { ...active, id: 'fruit', name: 'Plátano' }, { ...active, id: 'x y', name: '<b>Pan</b>' }],
  productVariants: [{ ...active, id: 'v1', productId: 'rice', brand: 'Ámbar', purchaseUnit: 'kg' }, { ...active, id: 'v2', productId: 'rice', brand: 'Otro', purchaseUnit: 'kg' }],
  storeChains: [{ ...active, id: 'a', name: 'Mercado' }, { ...active, id: 'b', name: 'Tienda' }],
  storeBranches: [{ ...active, id: 'north', chainId: 'a', name: 'Norte' }, { ...active, id: 'south', chainId: 'b', name: 'Tienda Sur' }],
  prices,
  groceryLists: [{ id: 'old', name: 'Anterior', status: 'closed' }, { id: 'list', name: 'Esta semana', status: 'open', startDate: '2026-12-18' }],
  groceryListItems: [rice, fruit, { ...rice, id: 'x', productId: 'x y', productVariantId: null }, { ...rice, id: 'old-r', groceryListId: 'old' }],
});

mount('?variant=v1');
eq('presentación del historial', one('.cmp-picker__variant').value, 'v1');
eq('agrupa unidades incompatibles', host.querySelectorAll('.cmp-ranking').length, 2);
eq('precio por kilo', text('.cmp-ranking .cmp-amount strong'), '$24.00/kg');
eq('cantidad de la presentación', text('.cmp-pack .cmp-note'), '$12.00 por 500 g');
eq('sucursal y cadena', text('.cmp-place strong'), 'Mercado · Norte');
eq('sin cadena duplicada', host.querySelectorAll('.cmp-place strong')[1].textContent, 'Tienda Sur');
eq('no proclama ganador si solo hay un precio', host.querySelectorAll('.cmp-row--best').length, 1);
eq('detalle por cadena', host.querySelectorAll('.cmp-chains li').length, 2);
eq('enlace al historial', one('.cmp-actions a').getAttribute('href'), '#/mandado/historial?variant=v1');
eq('ruta para capturar precio', historyPath('x y', null, true), '#/mandado/historial?product=x%20y&add=1');
select('.cmp-picker__variant', '');
eq('cambio de presentación', text('.cmp-ranking .cmp-amount strong'), '$20.00/kg');
eq('mantiene el foco', document.activeElement === one('.cmp-picker__variant'), true);

one('.cmp-picker__product').click();
const search = document.querySelector('.cmp-search input');
eq('foco en búsqueda', document.activeElement === search, true);
eq('escapa nombres del catálogo', Boolean(document.querySelector('.cmp-search b')), false);
search.value = 'xxxx';
search.dispatchEvent({ type: 'input' });
eq('sin coincidencias', document.querySelectorAll('.cmp-search button').length, 0);
search.value = 'ambar';
search.dispatchEvent({ type: 'input' });
eq('marca sin acento', document.querySelectorAll('.cmp-search button').length, 1);
document.querySelector('.cmp-search button').click();
eq('marca seleccionada', currentPath, '#/mandado/comparar?variant=v1');
eq('vuelve al botón', document.activeElement === one('.cmp-picker__product'), true);

one('[data-mode="list"]').click();
eq('lista activa por defecto', one('#compareListSelect').value, 'list');
eq('fecha fuera del selector', text('.cmp-controls .cmp-heading span'), '18/12/2026');
eq('nombre sin fecha duplicada', text('#compareListSelect option'), 'Esta semana');
eq('cobertura visible', text('.cmp-summary .card-title'), 'Productos con precio · 2 de 3');
eq('ahorro con precios comparables', text('.cmp-saving'), '$2.00');
eq('sin precio con alta contextual', one('.cmp-missing a').getAttribute('href').includes('product=x%20y'), true);
eq('omitir producto comprado de acciones', host.querySelectorAll('.cmp-suggestion button').length, 1);
const detail = one('.cmp-cart');
detail.open = true;
one('.cmp-suggestion button').click();
const updated = State.getCollection('groceryListItems')[0];
eq('asigna sucursal y precio unitario', [updated.selectedBranchId, updated.selectedStoreId, updated.estimatedPrice], ['north', 'north', 24]);
eq('no altera precio real', updated.actualPrice, null);
eq('no genera compras al asignar', State.getCollection('prices').length, prices.length);
eq('detalle permanece abierto', one('.cmp-cart') === detail && detail.open, true);
State.setCollection('groceryLists', [
  ...State.getCollection('groceryLists'),
  { id: 'same', name: 'Esta semana', status: 'open', startDate: '2026-12-01' },
]);
select('#compareListSelect', 'old');
eq('distingue listas homónimas', text('#compareListSelect option'), '18/12/2026 · Esta semana');
eq('solo lectura al terminar', one('.cmp-suggestion button'), null);
one('[data-mode="product"]').click();
eq('conserva la selección al alternar', one('.cmp-picker__variant').value, 'v1');

State.setCollection('prices', [prices[0], prices[5]]);
mount('?list=list');
eq('sin cobertura conjunta', one('.cmp-saving'), null);
eq('explica ahorro no disponible', text('.cmp-summary').includes('no se puede estimar'), true);
State.setCollection('prices', []);
mount('?list=list');
eq('lista sin coincidencias', one('.cmp-missing').open, true);
eq('evita falsos totales', one('.cmp-summary'), null);
mount('?product=x%20y');
eq('producto sin cotizaciones', text('.empty-state__title'), 'Sin precios para comparar');
State.setCollection('storeBranches', []);
mount();
eq('sin sucursales', one('.empty-state a').getAttribute('href'), '#/mandado/tiendas');
print(`RESULT pass=${pass} fail=${fail}`);
