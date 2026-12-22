// Suite chart-summary: services/chartSummaryService.js (porcentajes y descripciones puras).
import { shareOfTotal, describeDistribution, describeSeries } from './js/services/chartSummaryService.js';
let pass = 0; let fail = 0;
function eq(name, actual, expected) {
  const a = JSON.stringify(actual); const e = JSON.stringify(expected);
  if (a === e) pass += 1; else { fail += 1; print(`FAIL ${name} | got ${a} | exp ${e}`); }
}
const fmt = (n) => `$${Number(n).toFixed(2)}`;

const shares = shareOfTotal([{ name: 'A', total: 25 }, { name: 'B', total: 75 }, { name: 'Z', total: 0 }, { name: 'N', total: -3 }]);
eq('orden y filtro', shares.map((s) => s.name), ['B', 'A']);
eq('porcentajes', shares.map((s) => s.percentLabel), ['75%', '25%']);
eq('menor a 1', shareOfTotal([{ name: 'a', total: 1000 }, { name: 'b', total: 1 }]).map((s) => s.percentLabel), ['100%', '<1%']);
eq('vacío', shareOfTotal([]), []);
eq('texto no numérico', shareOfTotal([{ name: 'x', total: 'abc' }]), []);
eq('no muta', (() => { const r = [{ name: 'a', total: 1 }]; shareOfTotal(r); return r; })(), [{ name: 'a', total: 1 }]);
eq('distribución', describeDistribution('Gastos', [{ name: 'A', total: 50 }, { name: 'B', total: 50 }], fmt), 'Gastos. A $50.00 (50%); B $50.00 (50%).');
eq('distribución vacía', describeDistribution('Gastos', [], fmt), 'Gastos: sin datos.');
const text = describeSeries('Tendencia', ['ene', 'feb', 'mar'], [{ label: 'Ingresos', data: [10, 30, 20] }, { label: 'Gastos', data: [null, null, null] }], fmt);
eq('serie max', text.includes('máximo $30.00 (feb)'), true);
eq('serie último', text.includes('último $20.00 (mar)'), true);
eq('serie min', text.includes('mínimo $10.00 (ene)'), true);
eq('serie sin datos', text.includes('Gastos: sin datos'), true);
eq('serie cabecera', text.startsWith('Tendencia. 3 puntos, de ene a mar.'), true);
print(`RESULT pass=${pass} fail=${fail}`);
