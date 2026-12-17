// Suite migration-v8: migrateV7ToV8 extraída tal cual de js/core/storage.js por tests/run.sh.
import { migrateV7ToV8 } from './migration.mjs';
let pass = 0; let fail = 0;
function eq(name, actual, expected) {
  const a = JSON.stringify(actual); const e = JSON.stringify(expected);
  if (a === e) { pass += 1; } else { fail += 1; print(`FAIL ${name} | got ${a} | exp ${e}`); }
}
const d = (iso) => { const [y, m, dd] = iso.split("-").map(Number); return new Date(y, m - 1, dd); };
const endD = (iso) => { const x = d(iso); x.setHours(23, 59, 59, 999); return x; };
const occ = (item, a, b) => getOccurrencesInRange(item, d(a), endD(b)).map(toISODate);
const allMidnight = (item, a, b) => getOccurrencesInRange(item, d(a), endD(b)).every((x) => x.getHours() === 0 && x.getMinutes() === 0);

// ---- migración v7 -> v8 ----
{
  const input = { version: 7, settings: { currency: 'USD' }, expenseCategories: [{ id: 'a', name: 'Renta' }, { id: 'm', name: '  MANDADO ' }], expenses: [{ id: 'e' }], incomes: [{ id: 'i' }] };
  const snapshot = JSON.stringify(input);
  const out = migrateV7ToV8(input);
  eq('v8 con categoría Mandado', out.settings, { currency: 'USD', mandadoCategoryId: 'm' });
  eq('v8 no muta la entrada', JSON.stringify(input), snapshot);
  eq('v8 devuelve objeto nuevo', [out !== input, out.settings !== input.settings], [true, true]);
  eq('v8 conserva expenses/incomes', [out.expenses, out.incomes], [[{ id: 'e' }], [{ id: 'i' }]]);
  eq('v8 sin categoría -> null', migrateV7ToV8({ settings: {}, expenseCategories: [{ id: 'a', name: 'Renta' }] }).settings.mandadoCategoryId, null);
  eq('v8 respeta id previo', migrateV7ToV8({ settings: { mandadoCategoryId: 'x' }, expenseCategories: [{ id: 'm', name: 'Mandado' }] }).settings.mandadoCategoryId, 'x');
  eq('v8 sin settings ni colecciones', migrateV7ToV8({}), { settings: { mandadoCategoryId: null }, incomes: [], expenses: [] });
}
print(`RESULT pass=${pass} fail=${fail}`);
