// Suite grocery-builder-shopping-ui: módulos grocery-list / grocery-builder sobre DOM simulado (mocks/minidom.mjs).
import './minidom.mjs';
import { renderGroceryProductsModule } from './js/modules/grocery/products.module.js';
import State from './js/core/state.js';
import { renderGroceryListModule } from './js/modules/grocery/grocery-list.module.js';
import { renderGroceryHome } from './js/modules/grocery/grocery-home.js';
import { renderGroceryBuilderModule } from './js/modules/grocery/grocery-builder.module.js';
let pass=0, fail=0;
function eq(n,a,e){const A=JSON.stringify(a),E=JSON.stringify(e); if(A===E){pass++;} else {fail++; print('FAIL',n,A,'!=',E);} }
const txt=(el)=>el?el.textContent.replace(/\s+/g,' ').trim():null;
State.reset({
  groceryCategories:[{id:'c1',name:'Lácteos',status:'active'},{id:'c2',name:'Frutas',status:'active'}],
  groceryProducts:[{id:'p1',name:'Leche',categoryId:'c1',status:'active'},{id:'p2',name:'Plátano',categoryId:'c2',status:'active'},{id:'p3',name:'Queso <b>',categoryId:'c1',status:'active'},{id:'pL',name:'Legacy',categoryId:'c1',status:'active'}],
  productVariants:[{id:'v1',productId:'p1',purchaseUnit:'pza',status:'active',defaultPrice:28},{id:'v2',productId:'p2',purchaseUnit:'kg',status:'active',defaultPrice:20},{id:'v3',productId:'p3',purchaseUnit:'pza',status:'active'}],
  groceryLists:[{id:'L',name:'Mandado 1',startDate:'2026-12-17',status:'open',budget:null,linkedExpenseId:null,activeBranchId:null}],
  groceryListItems:[
    {id:'a',groceryListId:'L',productId:'p1',productVariantId:'v1',categoryId:'c1',quantity:2,unit:'pza',estimatedPrice:28,actualPrice:null,purchased:false,notes:''},
    {id:'b',groceryListId:'L',productId:'p2',productVariantId:'v2',categoryId:'c2',quantity:1.5,unit:'kg',estimatedPrice:20,actualPrice:null,purchased:false,notes:''},
    {id:'c',groceryListId:'L',productId:'pL',productVariantId:null,categoryId:'c1',quantity:1,unit:'pza',estimatedPrice:10,actualPrice:null,purchased:false,notes:''},
  ],
  prices:[], expenses:[], expenseCategories:[{id:'e1',name:'Mandado'}], storeChains:[], storeBranches:[],
});
const host=document.createElement('div'); document.body.appendChild(host);
const cleanup=renderGroceryListModule(host);
const root=host.firstElementChild;
const groupsOf=()=>root.querySelectorAll('.shop-pending .shop-group').map(g=>[g.dataset.group, g.querySelectorAll('.shop-row').map(r=>r.dataset.itemId)]);
eq('body class',document.body.classList.contains('has-bottom-bar'),true);
eq('initial groups',groupsOf(),[['c1',['a','c']],['c2',['b']]]);
eq('legacy shown',txt(root.querySelector('.shop-row[data-item-id="c"] .shop-row__name')),'Legacy');
eq('progress',txt(root.querySelector('[data-progress-text]')),'0 de 3 en el carrito');
const counts=()=>root.querySelectorAll('.shop-filters [data-count]').map(txt);
eq('abre en pendientes',root.querySelector('.shop-filters .chip--active').dataset.filter,'pending');
eq('contadores iniciales',counts(),['3','0','3']);
eq('comparar solo pendientes',root.querySelector('.shop-compare').getAttribute('href'),'#/mandado/comparar?list=L&scope=pending');
eq('carrito vacío',txt(root.querySelector('[data-bar-cart]')),'$0.00');
eq('toolbar sticky separada',[Boolean(root.querySelector('.shop-toolbar [data-progress-text]')),Boolean(root.querySelector('.shop-head [data-progress-text]'))],[true,false]);
eq('pct 0',txt(root.querySelector('[data-progress-pct]')),'0%');
const beforeGroupNode=root.querySelector('.shop-group[data-group="c2"]');
root.querySelector('.shop-row[data-item-id="a"] input').focus();
root.querySelector('.shop-row[data-item-id="a"] input').click();
eq('foco en el siguiente pendiente',document.activeElement===root.querySelector('.shop-row[data-item-id="c"] input'),true);
eq('a moved to purchased',root.querySelectorAll('.shop-purchased .shop-row').map(r=>r.dataset.itemId),['a']);
eq('groups after',groupsOf(),[['c1',['c']],['c2',['b']]]);
eq('no full repaint',root.querySelector('.shop-group[data-group="c2"]')===beforeGroupNode,true);
eq('summary',txt(root.querySelector('.shop-purchased summary')),'Comprados (1)');
eq('progress2',txt(root.querySelector('[data-progress-text]')),'1 de 3 en el carrito');
eq('contadores al comprar',counts(),['2','1','3']);
eq('estimado del carrito sin pendientes',[txt(root.querySelector('[data-bar-cart]')),txt(root.querySelector('[data-bar-missing]'))],['$56.00','1 sin precio real']);
root.querySelector('[data-filter="purchased"]').click();
eq('filtrar comprados',[root.classList.contains('shop--filter-purchased'),root.querySelector('.shop-purchased').open],[true,true]);
root.querySelector('[data-filter="all"]').click();
eq('filtro todos',root.classList.contains('shop--filter-all'),true);
eq('pct 33',txt(root.querySelector('[data-progress-pct]')),'33%');
eq('feedback inmediato',root.querySelector('.shop-row[data-item-id="a"]').classList.contains('shop-row--just-changed'),true);
eq('persisted',State.getCollection('groceryListItems').find(i=>i.id==='a').purchased,true);
root.querySelector('.shop-row[data-item-id="b"] input').click();
eq('group c2 removed',groupsOf(),[['c1',['c']]]);
root.querySelector('.shop-row[data-item-id="b"] input').click();
eq('unmark recreates group in order',groupsOf(),[['c1',['c']],['c2',['b']]]);
// El acceso al precio enfoca el campo e incluye el estado del carrito.
root.querySelector('.shop-row[data-item-id="a"] .shop-row__price').click();
let modal=document.querySelector('.modal-overlay');
eq('sheet open',Boolean(modal),true);
const real=modal.querySelector('[name="actualPrice"]');
eq('direct price focus',document.activeElement===real,true);
const inCart=modal.querySelector('[name="purchased"]');
inCart.checked=false; inCart.dispatchEvent({type:'change',target:inCart,bubbles:true});
eq('sheet unmarks a',State.getCollection('groceryListItems').find(i=>i.id==='a').purchased,false);
inCart.checked=true; inCart.dispatchEvent({type:'change',target:inCart,bubbles:true});
real.value='30'; real.dispatchEvent({type:'change',target:real,bubbles:true});
eq('real saved',State.getCollection('groceryListItems').find(i=>i.id==='a').actualPrice,30);
eq('subtotal en hoja',txt(modal.querySelector('[data-subtotal]')),'$60.00');
eq('subtotal tipo',txt(modal.querySelector('[data-subtotal-kind]')),'(precio real)');
eq('progress3',txt(root.querySelector('[data-progress-text]')),'1 de 3 en el carrito');
eq('carrito real',[txt(root.querySelector('[data-bar-cart]')),txt(root.querySelector('[data-bar-label]'))],['$60.00','Total del carrito']);
// remove via sheet + undo
modal.querySelector('.shop-sheet__remove').click();
eq('modal closed',document.querySelector('.modal-overlay'),null);
eq('removed a',State.getCollection('groceryListItems').some(i=>i.id==='a'),false);
eq('purchased hidden',root.querySelector('.shop-purchased').classList.contains('hidden'),true);
const undo=document.querySelector('.toast__action');
eq('undo label',txt(undo),'Deshacer');
undo.click();
eq('restored a',State.getCollection('groceryListItems').find(i=>i.id==='a')?.actualPrice,30);
eq('a back in purchased',root.querySelectorAll('.shop-purchased .shop-row').map(r=>r.dataset.itemId),['a']);
root.querySelector('[data-filter="pending"]').click();
root.querySelector('.shop-row[data-item-id="b"] .shop-row__price').click();
const fast=document.querySelector('.modal-overlay');
const price=fast.querySelector('[name="actualPrice"]');
price.value='25'; price.dispatchEvent({type:'change',bubbles:true});
eq('precio pendiente fuera del carrito',txt(root.querySelector('[data-bar-cart]')),'$60.00');
fast.querySelector('form').dispatchEvent({type:'submit',submitter:fast.querySelector('[data-add-to-cart]'),preventDefault(){}});
eq('precio y compra en una hoja',[document.querySelector('.modal-overlay'),txt(root.querySelector('[data-bar-cart]')),counts()],[null,'$97.50',['1','2','3']]);
root.querySelector('.shop-row[data-item-id="c"] input').click();
eq('sin pendientes',[root.querySelector('.shop-compare').hidden,root.querySelector('.shop-empty-hint').classList.contains('hidden')],[true,false]);
root.querySelector('[data-filter="purchased"]').click();
root.querySelector('.shop-row[data-item-id="c"] input').click();
root.querySelector('.shop-row[data-item-id="b"] input').click();
eq('desmarcar restaura pendientes',[root.querySelector('.shop-compare').hidden,txt(root.querySelector('[data-bar-cart]'))],[false,'$60.00']);
// finish needsCategory
root.querySelector('[data-finish]').click();
await new Promise(r=>r()); 
// confirm dialog due to pending -> click confirm
let confirmBtn=document.querySelectorAll('.modal-overlay .btn').find(b=>txt(b)==='Terminar');
eq('confirm shown',Boolean(confirmBtn),true);
confirmBtn.click(); await null; await null;
eq('not closed w/o category',State.getCollection('groceryLists')[0].status,'open');
eq('nav to config',location.hash,'#/configuracion');
State.setSettings({mandadoCategoryId:'e1'});
// re-render fresh
host.innerHTML=''; renderGroceryListModule(host); const root2=host.firstElementChild;
root2.querySelector('[data-finish]').click(); await null;
document.querySelectorAll('.modal-overlay .btn').find(b=>txt(b)==='Terminar').click(); await null; await null;
eq('closed',State.getCollection('groceryLists')[0].status,'closed');
eq('1 expense',State.getCollection('expenses').map(e=>e.amount),[60]);
eq('reopen btn',txt(host.firstElementChild.querySelector('.shop-bar__btn')),'Reabrir lista');
cleanup(); eq('cleanup',document.body.classList.contains('has-bottom-bar'),false);
// ---- builder ----
document.body.children=[]; const h2=document.createElement('div'); document.body.appendChild(h2);
State.setCollection('groceryLists',[]); State.setCollection('groceryListItems',[]); State.setSettings({selectedGroceryListId:null});
renderGroceryBuilderModule(h2); const b=h2.firstElementChild;
eq('no list created on open',State.getCollection('groceryLists').length,0);
eq('groups',b.querySelectorAll('.builder-group').map(g=>[txt(g.querySelector('.builder-group__title')),txt(g.querySelector('[data-count]'))]),[['Lácteos','0/2'],['Frutas','0/1']]);
eq('escaped name',b.querySelectorAll('.catalog-row__title').some(t=>txt(t)==='Queso &lt;b&gt;'),true);
eq('go disabled',b.querySelector('[data-go]').getAttribute('aria-disabled'),'true');
eq('ir a comprar',txt(b.querySelector('[data-go]')),'Ver mi lista →');
eq('busqueda en toolbar sticky',[Boolean(b.querySelector('.builder-toolbar .builder-search')),Boolean(b.querySelector('.builder-head .builder-search'))],[true,false]);
eq('bar hint vacío',txt(b.querySelector('[data-bar-summary]')),'Agrega un producto');
const rowV2=b.querySelector('.builder-row[data-variant-id="v2"]');
rowV2.querySelector('.builder-toggle').click();
eq('list created',State.getCollection('groceryLists').map(l=>l.status),['open']);
eq('row checked',[rowV2.classList.contains('is-checked'),rowV2.querySelector('.builder-stepper').hidden,txt(rowV2.querySelector('[data-qty]'))],[true,false,'1 kg']);
eq('same node',b.querySelector('.builder-row[data-variant-id="v2"]')===rowV2,true);
eq('count',txt(rowV2.closest('.builder-group').querySelector('[data-count]')),'1/1');
eq('bar',txt(b.querySelector('[data-bar-summary]')),'1 producto · Est. $20.00');
eq('go enabled',b.querySelector('[data-go]').getAttribute('aria-disabled'),'false');
rowV2.querySelector('[data-step="1"]').click();
eq('stepper kg',[txt(rowV2.querySelector('[data-qty]')),State.getCollection('groceryListItems')[0].quantity],['1.5 kg',1.5]);
rowV2.querySelector('[data-step="-1"]').click(); rowV2.querySelector('[data-step="-1"]').click();
eq('min > 0',State.getCollection('groceryListItems')[0].quantity,0.5);
eq('minus disabled at min',rowV2.querySelector('[data-step="-1"]').disabled,true);
rowV2.querySelector('.builder-toggle').click();
eq('uncheck removes',State.getCollection('groceryListItems').length,0);
const s=b.querySelector('.builder-search'); s.value='platano'; s.dispatchEvent({type:'input'});
eq('search accent',b.querySelectorAll('.builder-row').map(r=>r.dataset.variantId),['v2']);
eq('exacto: sin alta rápida',b.querySelector('[data-quick-add]'),null);
s.value='que'; s.dispatchEvent({type:'input'});
eq('parcial: solo productos existentes',[b.querySelectorAll('.builder-row').length,b.querySelector('[data-quick-add]')],[1,null]);
s.value='xyz'; s.dispatchEvent({type:'input'});
eq('sin resultados: ir al catálogo',b.querySelector('.builder-body .btn').getAttribute('href'),'#/mandado/productos?q=xyz');
eq('búsqueda sin altas',State.getCollection('groceryProducts').length,4);
eq('búsqueda sin compras',State.getCollection('groceryListItems').length,0);
s.value='leche'; s.dispatchEvent({type:'input'});
b.querySelector('.builder-toggle').click();
eq('solo la selección agrega',State.getCollection('groceryListItems').map(i=>i.productVariantId),['v1']);
// repeat last: close current list, re-render builder
const Lid=State.getCollection('groceryLists')[0].id;
State.setCollection('groceryLists',State.getCollection('groceryLists').map(l=>({...l,status:'closed'})));
document.body.children=[]; const h3=document.createElement('div'); document.body.appendChild(h3);
renderGroceryBuilderModule(h3); const b3=h3.firstElementChild;
const rep=b3.querySelectorAll('.builder-head .btn').find(x=>txt(x)==='Repetir último mandado');
eq('repeat btn',Boolean(rep),true);
rep.click();
const open=State.getCollection('groceryLists').filter(l=>l.status==='open');
eq('repeat into new open list',[open.length,State.getCollection('groceryListItems').filter(i=>i.groceryListId===open[0].id).length],[1,1]);
eq('repeat row checked',b3.querySelectorAll('.builder-row.is-checked').length,1);
// El alta por formulario (incluido Enter) no debe cambiar la selección ni las listas abiertas.
const snapshotLists=()=>JSON.stringify([State.getCollection('groceryLists'),State.getCollection('groceryListItems'),State.getSettings().selectedGroceryListId]);
const beforeCatalog=snapshotLists();
document.body.children=[];
const catalogHost=document.createElement('div');
document.body.appendChild(catalogHost);
renderGroceryProductsModule(catalogHost);
catalogHost.querySelector('[data-act="new"]').click();
const productForm=document.querySelector('.modal-overlay form');
productForm.querySelector('[name="name"]').value='Avena';
productForm.querySelector('[name="categoryId"]').value='c1';
productForm.querySelector('[name="unit"]').value='kg';
productForm.dispatchEvent({type:'submit',bubbles:true,preventDefault(){}});
eq('alta en catálogo',State.getCollection('groceryProducts').some(p=>p.name==='Avena'),true);
eq('alta deja intactas las listas',snapshotLists(),beforeCatalog);
const directory=document.createElement('div');
document.body.appendChild(directory);
renderGroceryListModule(directory,{directory:true});
eq('mis listas: activas',directory.querySelectorAll('.list-card').length,1);
directory.querySelector('[data-list-status="closed"]').click();
eq('mis listas: terminadas',directory.querySelectorAll('.list-card').length,1);
eq('consultar listas no cambia selección ni datos',snapshotLists(),beforeCatalog);
directory.querySelector('.list-card .btn--primary').click();
const copied=State.getCollection('groceryLists').find(l=>l.id===State.getSettings().selectedGroceryListId);
eq('repetir sin presupuesto conserva null',[copied.status,copied.budget,copied.linkedExpenseId],['open',null,null]);
eq('repetir reinicia compra',State.getCollection('groceryListItems').filter(i=>i.groceryListId===copied.id).map(i=>[i.purchased,i.actualPrice]),[[false,null]]);
// Solo se sugieren compras reales repetidas. Ver la sugerencia nunca crea una lista.
State.reset({
  groceryCategories: [{ id: 'cat', name: 'Básicos', status: 'active' }],
  groceryProducts: [{ id: 'p', name: 'Café', categoryId: 'cat', status: 'active' }],
  productVariants: [{ id: 'v', productId: 'p', purchaseUnit: 'kg', status: 'active', barcode: '012345678905' }],
  groceryLists: ['a','b'].map((id,i) => ({ id, status: 'closed', startDate: '2026-12-0'+(i+1) })),
  groceryListItems: ['a','b'].map((id,i) => ({ id, groceryListId: id, productId: 'p', productVariantId: 'v',
    purchased: Boolean(i), quantity: i+1, unit: 'kg' })),
  settings: {}, prices: [], budgets: [],
});
const past = document.createElement('div');
document.body.appendChild(past);
renderGroceryBuilderModule(past);
eq('una compra y una pendiente no bastan', past.querySelector('[data-suggested]'), null);
State.getCollection('groceryListItems')[0].purchased=true;
const nextList = document.createElement('div');
document.body.appendChild(nextList);
renderGroceryBuilderModule(nextList);
eq('sugiere una sola vez sin crear lista', [nextList.querySelectorAll('.builder-row').length,
  nextList.querySelector('[data-suggested]').dataset.suggested,State.getCollection('groceryLists').length],[1,'2',2]);
nextList.querySelector('.builder-toggle').click();
const added = State.getCollection('groceryListItems').at(-1);
eq('cantidad comprada más reciente, pendiente', [added.quantity,added.purchased],[2,false]);
const lookup=nextList.querySelector('.builder-search');
lookup.value='0012345678905';
lookup.dispatchEvent({type:'input'});
eq('buscar UPC como EAN y evitar repetición', [nextList.querySelectorAll('.builder-row').length,
  nextList.querySelector('[data-suggested]')],[1,null]);
added.actualPrice=50;
const landing = document.createElement('div');
renderGroceryHome(landing);
eq('portada excluye pendientes del carrito',landing.querySelectorAll('.grocery-home__totals strong').map(txt),['$100.00','$0.00']);
print(`RESULT pass=${pass} fail=${fail}`);
