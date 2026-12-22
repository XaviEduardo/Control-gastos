import './minidom.mjs';
import State from './js/core/state.js';
import { priceSeries, newestPrices, comparablePrice, priceOpportunity } from './js/services/priceService.js';
import { toISODate } from './js/core/dates.js';
import { renderGroceryProductsModule } from './js/modules/grocery/products.module.js';
import { compareProductAcrossStores, compareListAcrossStores } from './js/services/comparisonService.js';
import { renderPriceHistoryModule } from './js/modules/prices/price-history.module.js';

let pass = 0, fail = 0;
function eq(name, actual, expected) {
  if (JSON.stringify(actual) === JSON.stringify(expected)) pass++;
  else { fail++; print('FAIL', name, JSON.stringify(actual), JSON.stringify(expected)); }
}
const product = { id: 'p', name: 'Café', status: 'active' };
const variants = ['red', 'blue'].map(id => ({ id, productId: 'p', status: 'active', brand: id, purchaseUnit: 'kg' }));
const stores = ['a','b'].map(id => ({ id, chainId: 'c', name: id, status: 'active' }));
const price = (id, storeId, unit, quantity, amount, hour, variant = 'red') => ({
  id, storeId, branchId: storeId, productId: 'p', productVariantId: variant, date: '2026-12-20',
  price: amount, unit, quantity, createdAt: '2026-12-20T' + hour + ':00:00Z',
});
const prices = [
  price('1','a','kg',1,100,'08'), price('2','b','g',250,30,'09'),
  price('3','a','g',500,55,'10'), price('4','a','pza',2,60,'11'),
  price('5','b','kg',1,55,'12','blue'), price('6','a','kg',1,0,'13'),
];
State.reset({
  groceryProducts: [product], productVariants: variants, prices, storeBranches: stores,
  storeChains: [{ id: 'c', name: 'Tienda', status: 'active' }],
  groceryListItems: [{ id: 'i', groceryListId: 'l', productId: 'p', productVariantId: 'red', unit: 'g', quantity: 1500 }],
});
eq('ignora cero',comparablePrice(prices[5]),null);
eq('cantidad inválida',comparablePrice({...prices[1],quantity:0}),null);
const red = newestPrices(prices.filter(p => p.productVariantId === 'red'));
const groups = priceSeries(red);
eq('unidades compatibles',groups.map(g => g.unit),['pza','kg']);
eq('resumen por kilo',[groups[1].current.amount,groups[1].average,groups[1].min,groups[1].max],[110,110,100,120]);
eq('variación misma sucursal',Math.round(groups[1].change*100),10);
eq('último del día',groups[1].latest.get('a').row.id,'3');
eq('variante distinta no desplaza el precio',compareProductAcrossStores('p','red').find(g=>g.dimension==='mass').entries.map(e=>e.priceEntry.id),['3','2']);
eq('sin filtro muestra todas las marcas',compareProductAcrossStores('p').find(g=>g.dimension==='mass').entries[0].priceEntry.id,'5');
const list = compareListAcrossStores('l');
eq('precio según cantidad y variante',list.optimizedTotal,165);
eq('por sucursal',list.optimizedByStore.map(s=>[s.store.id,s.count,s.total]),[['a',1,165]]);
State.setCollection('prices',[price('7','b','kg',1,50,'14',null)]);
eq('marca desconocida no reemplaza una marca específica',compareListAcrossStores('l').comparableCount,0);
State.setCollection('productVariants',variants.slice(0,1));
eq('compatibilidad con registros sin variante única',compareListAcrossStores('l').optimizedTotal,75);
State.setCollection('prices',prices);
State.setCollection('productVariants',variants);
const host = document.createElement('div');
document.body.appendChild(host);
const cleanup = renderPriceHistoryModule(host);
eq('historial preserva registros',host.querySelectorAll('.ph-record').length,6);
const picker = host.querySelector('.cmp-picker__variant');
picker.value = 'red';
picker.dispatchEvent({type:'change'});
eq('filtra la presentación',host.querySelectorAll('.ph-record').length,5);
const branch = host.querySelector('[data-branch]');
branch.value = 'b';
branch.dispatchEvent({type:'change'});
eq('filtra sucursal',host.querySelectorAll('.ph-record').length,1);
eq('sin mutar datos',State.getCollection('prices').map(p=>p.id),['1','2','3','4','5','6']);
cleanup();
const today = toISODate(new Date());
const recent = [
  price('a1','a','kg',1,110,'14'), price('b1','b','g',500,45,'13'),
  price('b2','b','kg',1,25,'12'), price('a2','a','kg',1,100,'11'),
  price('b3','b','kg',1,20,'10','blue'),
].map(row => ({ ...row, date: today }));
const branches = new Set(['a','b']);
const opportunity = rows => priceOpportunity(priceSeries(rows)[0], branches);
eq('compara presentaciones al último precio por kilo', opportunity(recent)?.savings,20);
eq('ignora sucursales desactivadas',priceOpportunity(priceSeries(recent)[0],new Set(['a'])),null);
eq('ignora otras marcas',opportunity([recent[0],recent[4]]),null);
eq('ignora alternativas antiguas',opportunity([recent[0],{...recent[1], date:'2000-01-01'}]),null);
eq('un empate no se anuncia como ahorro',opportunity([recent[0],{...recent[1],price:55}]),null);
State.setCollection('prices',recent);
host.replaceChildren();
renderPriceHistoryModule(host);
eq('aviso de alza',host.querySelector('[data-trend="up"]')?.textContent.includes('Subió'),true);
eq('enlace a la misma presentación',host.querySelector('.ph-deal')?.getAttribute('href'),'#/mandado/comparar?variant=red');
State.setCollection('groceryCategories',[{id:'c1', name:'Bebidas',status:'active'}]);
host.replaceChildren();
renderGroceryProductsModule(host);
const search = host.querySelector('.catalog-search');
search.value = 'blue';
search.dispatchEvent({type:'input'});
eq('busca una marca secundaria',host.querySelector('.catalog-row__title')?.textContent,'Café');
host.querySelector('[data-act="new"]').click();
const form = document.querySelector('.modal-overlay form');
const name = form.querySelector('[name="name"]');
name.value = ' CAFE  ';
name.dispatchEvent({type:'input'});
eq('advierte duplicado antes de enviar',name.getAttribute('aria-invalid'),'true');
form.querySelector('[name="categoryId"]').value = 'c1';
form.dispatchEvent({type:'submit',preventDefault(){}});
eq('evita alta duplicada',State.getCollection('groceryProducts').length,1);
form.querySelector('[data-match] button').click();
const extra = document.querySelector('.modal-overlay form');
extra.querySelector('[name="brand"]').value = 'RED';
extra.querySelector('[name="purchaseUnit"]').value = 'kg';
extra.dispatchEvent({type:'submit',preventDefault(){}});
eq('evita otra presentación idéntica',State.getCollection('productVariants').length,2);
print(`RESULT pass=${pass} fail=${fail}`);
