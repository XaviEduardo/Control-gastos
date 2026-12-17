// Suite grocery-catalog: sugerencia de precio, importación masiva de productos, createProductWithVariant.
import State from './js/core/state.js';
import { suggestedPrice, parseBulkProducts, importProducts, createProductWithVariant } from './js/services/groceryListBuilderService.js';
import ProductRepository from './js/modules/grocery/product.repository.js';
import ProductVariantRepository from './js/modules/grocery/product-variant.repository.js';
let pass=0, fail=0;
function eq(n,a,e){const A=JSON.stringify(a),E=JSON.stringify(e); if(A===E){pass++;} else {fail++; print('FAIL',n,A,'!=',E);} }
const cats=[{id:'c1',name:'Lácteos',status:'active'},{id:'c2',name:'Frutas',status:'active'},{id:'c3',name:'Viejo',status:'inactive'}];
State.reset({groceryCategories:cats,groceryProducts:[{id:'p0',name:'Leche',categoryId:'c1',status:'active'}],productVariants:[],groceryLists:[],groceryListItems:[],prices:[]});
let r=parseBulkProducts('Manzana\nMANZANA, kg\n leche \nPera; kg; 25.5; frutas\nQueso, zz\nAtún, pza, abc\n\nLimón,kg,0,Inexistente\nSal\tpza\t12\tLÁCTEOS\n,kg',{defaultCategoryId:'c2',defaultUnit:'pza'});
eq('create',r.toCreate,[{name:'Manzana',categoryId:'c2',unit:'pza',price:null},{name:'Pera',categoryId:'c2',unit:'kg',price:25.5},{name:'Limón',categoryId:'c2',unit:'kg',price:null},{name:'Sal',categoryId:'c1',unit:'pza',price:12}]);
eq('dups',r.duplicates.map(d=>d.line),[2,3]);
eq('errs',r.errors.map(e=>e.line),[5,6,10]);
eq('inactive cat ignored',parseBulkProducts('X,pza,,Viejo',{defaultCategoryId:'c2'}).toCreate[0].categoryId,'c2');
eq('no new cats',State.getCollection('groceryCategories').length,3);
// suggestedPrice
const v=ProductVariantRepository.create({productId:'p0',purchaseUnit:'pza'});
eq('null',suggestedPrice(v.id),null);
State.setCollection('prices',[{productVariantId:v.id,price:30,date:'2026-01-01'},{productVariantId:v.id,price:32,date:'2026-03-01'},{productVariantId:v.id,price:0,date:'2026-05-01'}]);
eq('prices',suggestedPrice(v.id),32);
State.setCollection('groceryLists',[{id:'L1',startDate:'2026-02-01'},{id:'L2',startDate:'2026-04-01'}]);
State.setCollection('groceryListItems',[{groceryListId:'L2',productVariantId:v.id,actualPrice:40},{groceryListId:'L1',productVariantId:v.id,actualPrice:35},{groceryListId:'L2',productVariantId:v.id,actualPrice:0}]);
eq('list item',suggestedPrice(v.id),40);
ProductVariantRepository.update(v.id,{defaultPrice:'45'});
eq('default',suggestedPrice(v.id),45);
ProductVariantRepository.update(v.id,{defaultPrice:'0'});
eq('default 0->null',ProductVariantRepository.getById(v.id).defaultPrice,null);
// import 20
let sets={}; const orig=State.setCollection; State.setCollection=(n,d)=>{sets[n]=(sets[n]||0)+1; orig(n,d);};
const lines=Array.from({length:20},(_,i)=>`Prod${i}, kg, ${i+1}`).join('\n');
const p=parseBulkProducts(lines,{defaultCategoryId:'c1'});
eq('20 parse',p.toCreate.length,20);
const out=importProducts(p.toCreate);
eq('sets',sets,{groceryProducts:1,productVariants:1});
eq('linked',out.every(o=>o.variant.productId===o.product.id&&o.variant.defaultPrice>0),true);
let threw=''; try{importProducts([{name:'prod1',categoryId:'c1'}]);}catch(e){threw=e.message;}
eq('dup throws',threw.startsWith('Ya existe'),true);
const one=createProductWithVariant({name:'Café',categoryId:'c1',unit:'g',defaultPrice:'',brand:'X'});
eq('single',[one.variant.defaultPrice,one.variant.purchaseUnit,one.variant.brand],[null,'g','X']);
print(`RESULT pass=${pass} fail=${fail}`);
