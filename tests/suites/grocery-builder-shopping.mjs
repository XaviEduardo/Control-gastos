// Suite grocery-builder-shopping: servicios del armador de lista y modo compra (groceryListBuilderService).
import State from './js/core/state.js';
import { catalogEntries, catalogEntry, hasCatalog, ensureOpenList, setListItemQuantity, repeatLastList, shoppingProgress, finishShopping, updateListItem, removeListItem, restoreListItem, quantityStep } from './js/services/groceryListBuilderService.js';
import GroceryListItemRepository from './js/modules/grocery/grocery-list-item.repository.js';
let pass=0, fail=0;
function eq(n,a,e){const A=JSON.stringify(a),E=JSON.stringify(e); if(A===E){pass++;} else {fail++; print('FAIL',n,A,'!=',E);} }
const cats=[{id:'c1',name:'Lácteos',status:'active'},{id:'c2',name:'Frutas',status:'active'},{id:'c3',name:'Viejo',status:'inactive'}];
State.reset({
  groceryCategories:cats,
  groceryProducts:[
    {id:'p1',name:'Leche',categoryId:'c1',status:'active'},
    {id:'p2',name:'Plátano',categoryId:'c2',status:'active'},
    {id:'p3',name:'Jamón',categoryId:'c3',status:'active'},
    {id:'p4',name:'Inactivo',categoryId:'c1',status:'inactive'},
    {id:'p5',name:'Legacy',categoryId:'c1',status:'active'},
    {id:'p6',name:'Árbol',categoryId:'c2',status:'active'},
  ],
  productVariants:[
    {id:'v1',productId:'p1',brand:'Lala',presentationAmount:1,presentationUnit:'l',purchaseUnit:'pza',status:'active',defaultPrice:28},
    {id:'v1b',productId:'p1',brand:'Alpura',purchaseUnit:'pza',status:'inactive'},
    {id:'v2',productId:'p2',purchaseUnit:'kg',status:'active',defaultPrice:null},
    {id:'v3',productId:'p3',purchaseUnit:'kg',status:'active'},
    {id:'v4',productId:'p4',purchaseUnit:'pza',status:'active'},
    {id:'v6',productId:'p6',purchaseUnit:'pza',status:'active'},
  ],
  groceryLists:[], groceryListItems:[], prices:[{productVariantId:'v2',price:22,date:'2026-01-01'}],
  expenses:[], expenseCategories:[{id:'e1',name:'Mandado'}],
});
const names=(g)=>g.map(x=>[x.name,x.entries.map(e=>e.label)]);
eq('hasCatalog',hasCatalog(),true);
let g=catalogEntries();
eq('group order + omit legacy/inactive',names(g),[['Lácteos',['Leche · Lala · 1 L']],['Frutas',['Árbol','Plátano']],['Otros',['Jamón']]]);
eq('entry shape',g[0].entries[0],{variantId:'v1',productId:'p1',categoryId:'c1',name:'Leche',detail:'Lala · 1 L',label:'Leche · Lala · 1 L',unit:'pza',suggestedPrice:28,inListQty:0,itemId:null,frequent:false});
eq('suggested from prices',g[1].entries[1].suggestedPrice,22);
eq('search accents',names(catalogEntries({search:'PLATANO'})),[['Frutas',['Plátano']]]);
eq('search accent in query',names(catalogEntries({search:'árb'})),[['Frutas',['Árbol']]]);
eq('search brand',names(catalogEntries({search:'lala'})),[['Lácteos',['Leche · Lala · 1 L']]]);
eq('cat filter',names(catalogEntries({categoryId:'c2'})),[['Frutas',['Árbol','Plátano']]]);
eq('frequent empty',catalogEntries({categoryId:'frequent'}).length,0);
eq('step',[quantityStep('kg'),quantityStep('l'),quantityStep('pza'),quantityStep('paquete')],[0.5,0.5,1,1]);
// ensureOpenList
const L=ensureOpenList({today:new Date(2026,11,17)});
eq('created name',[L.name,L.startDate,L.status],['Mandado 17 dic','2026-12-17','open']);
eq('reuse',ensureOpenList().id,L.id);
// setListItemQuantity
let sets={}; const orig=State.setCollection; State.setCollection=(n,d)=>{sets[n]=(sets[n]||0)+1; orig(n,d);};
const it=setListItemQuantity(L.id,'v1',1);
eq('create item',[it.quantity,it.unit,it.estimatedPrice,it.categoryId,it.productId,it.productVariantId,it.purchased],[1,'pza',28,'c1','p1','v1',false]);
const it2=setListItemQuantity(L.id,'v2',0.5);
eq('create kg w/ price from prices',[it2.quantity,it2.unit,it2.estimatedPrice],[0.5,'kg',22]);
const it6=setListItemQuantity(L.id,'v6',2);
eq('no price -> null',it6.estimatedPrice,null);
setListItemQuantity(L.id,'v1',3);
setListItemQuantity(L.id,'v1',3);
eq('no dup',GroceryListItemRepository.forList(L.id).filter(i=>i.productVariantId==='v1').map(i=>i.quantity),[3]);
eq('inListQty',catalogEntry('v1',L.id).inListQty,3);
eq('inListQty in group',catalogEntries({listId:L.id})[0].entries[0].inListQty,3);
eq('remove',setListItemQuantity(L.id,'v6',0),null);
eq('removed',GroceryListItemRepository.forList(L.id).length,2);
eq('bad ids',setListItemQuantity('nope','v1',1),null);
// progress
updateListItem(it.id,{purchased:true,actualPrice:30});
let p=shoppingProgress(ensureOpenList());
eq('progress',p,{pending:1,purchased:1,total:2,estimatedTotal:101,unpriced:0,realTotal:90,cartTotal:90,cartUnpriced:0,cartMissingPrices:0,budget:null});
// remove/undo
const snap=removeListItem(it2.id);
eq('removed2',GroceryListItemRepository.forList(L.id).length,1);
restoreListItem(snap);restoreListItem(snap);
eq('restored once',GroceryListItemRepository.forList(L.id).map(i=>i.id).sort(),[it.id,it2.id].sort());
// finish
eq('needsCategory',finishShopping(L.id),{ok:false,needsCategory:true});
eq('still open',ensureOpenList().id,L.id);
State.setSettings({mandadoCategoryId:'e1'});
updateListItem(it2.id,{actualPrice:75});
eq('precio pendiente no suma al carrito',shoppingProgress(L).cartTotal,90);
let r=finishShopping(L.id);
eq('finish',[r.ok,r.created,r.expense.amount,r.expense.categoryId,r.expense.date],[true,true,90,'e1','2026-12-17']);
eq('closed+linked',[State.getCollection('groceryLists')[0].status,State.getCollection('groceryLists')[0].linkedExpenseId],['closed',r.expense.id]);
r=finishShopping(L.id);
eq('no dup expense',[r.created,State.getCollection('expenses').length],[false,1]);
// reopen + finish again -> still 1
State.setCollection('groceryLists',State.getCollection('groceryLists').map(l=>({...l,status:'open'})));
finishShopping(L.id);
eq('reopen no dup',State.getCollection('expenses').length,1);
// needsAmount
const L2=ensureOpenList({today:new Date(2026,11,18)});
eq('new list after close',[L2.id!==L.id,L2.name],[true,'Mandado 18 dic']);
setListItemQuantity(L2.id,'v1',2);
const i3=GroceryListItemRepository.forList(L2.id)[0];
eq('sin marcar pide ticket vacío',finishShopping(L2.id).suggestedAmount,0);
updateListItem(i3.id,{purchased:true});
eq('carrito con estimación',[shoppingProgress(L2).cartTotal,shoppingProgress(L2).cartMissingPrices],[56,1]);
r=finishShopping(L2.id);
eq('needsAmount',[r.needsAmount,r.suggestedAmount],[true,56]);
r=finishShopping(L2.id,{amount:'60'});
eq('explicit amount',[r.created,r.expense.amount],[true,60]);
// repeat last
const L3=ensureOpenList({today:new Date(2026,11,19)});
setListItemQuantity(L3.id,'v1',1);
GroceryListItemRepository.create({groceryListId:L2.id,productId:'p5',productVariantId:null,categoryId:'c1',quantity:4,unit:'pza'});
sets={};
let rep=repeatLastList(L3.id);
eq('repeat source = latest closed',rep.source.id,L2.id);
eq('repeat counts',[rep.added,rep.skipped],[1,1]);
eq('1 setCollection',sets,{groceryListItems:1});
const legacy=GroceryListItemRepository.forList(L3.id).find(i=>i.productId==='p5');
eq('copied clean',[legacy.quantity,legacy.purchased,legacy.actualPrice],[4,false,null]);
rep=repeatLastList(L3.id);
eq('repeat again no dup',[rep.added,GroceryListItemRepository.forList(L3.id).length],[0,2]);
eq('no closed', repeatLastList('x').source?.id, L2.id);
// M1: compra con precios reales PARCIALES -> pide total (no registra gasto parcial)
{
  const v1Item=GroceryListItemRepository.forList(L3.id).find(i=>i.productVariantId==='v1');
  updateListItem(v1Item.id,{purchased:true,actualPrice:30});
  updateListItem(legacy.id,{purchased:true,estimatedPrice:null});
  eq('ticket parcial no propone pagar un subtotal',[shoppingProgress(L3).cartUnpriced,finishShopping(L3.id).suggestedAmount],[1,0]);
  updateListItem(legacy.id,{purchased:true,estimatedPrice:5});
  const before=State.getCollection('expenses').length;
  const rp=finishShopping(L3.id);
  eq('partial -> needsAmount',[rp.ok,rp.needsAmount,rp.partial,rp.missingPrices,rp.suggestedAmount],[false,true,true,1,50]);
  eq('partial: sin gasto ni cierre',[State.getCollection('expenses').length,State.getCollection('groceryLists').find(l=>l.id===L3.id).status],[before,'open']);
  const rp2=finishShopping(L3.id,{amount:52});
  eq('partial: confirmado registra total pagado',[rp2.created,rp2.expense.amount],[true,52]);
}
print(`RESULT pass=${pass} fail=${fail}`);
