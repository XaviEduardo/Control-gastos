import './minidom.mjs';
import State from './js/core/state.js';
import { priceSeries, newestPrices, comparablePrice } from './js/services/priceService.js';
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
print(`RESULT pass=${pass} fail=${fail}`);
