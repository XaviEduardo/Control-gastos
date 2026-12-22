// Suite header-controls: slot #headerControls de la barra global (js/components/header-controls.js)
// sobre DOM simulado. Montaje desde Movimientos y Semana, mismo nodo entre barra y página
// (estado, foco y listeners intactos), cierre de desplegables, limpieza en route:change y sin
// fugas entre pestañas.
import './minidom.mjs';
import State from './js/core/state.js';

let pass = 0; let fail = 0;
function eq(name, actual, expected) {
  const a = JSON.stringify(actual); const e = JSON.stringify(expected);
  if (a === e) pass += 1; else { fail += 1; print(`FAIL ${name} | got ${a} | exp ${e}`); }
}
const txt = (el) => (el ? el.textContent.replace(/\s+/g, ' ').trim() : null);

State.reset({
  incomeTypes: [{ id: 'it1', name: 'Sueldo', status: 'active' }],
  expenseCategories: [{ id: 'c1', name: 'Súper', icon: '🛒', status: 'active' }],
  incomes: [],
  expenses: [{ id: 'e1', description: 'Mandado', categoryId: 'c1', amount: 10, date: '2026-12-15', frequency: 'once' }],
  expensePayments: [],
  movementTemplates: [],
});

const hc = await import('./js/components/header-controls.js');
const slot = document.createElement('div');
slot.id = 'headerControls';
slot.hidden = true;
document.body.appendChild(slot);
const wide = (on) => { globalThis.matchMedia = () => ({ matches: on }); };
wide(true);

// ---- Movimientos: periodo + filtros suben a la barra ----
const { renderMovementsModule } = await import('./js/modules/movements/movements.module.js');
const host = document.createElement('div'); document.body.appendChild(host);
const cleanupMovements = renderMovementsModule(host);
const root = host.firstElementChild;
const bar = slot.querySelector('.movements-toolbar');
eq('movimientos: controles en la barra', [Boolean(bar), slot.hidden, Boolean(root.querySelector('.movements-toolbar'))], [true, false, false]);
eq('movimientos: hooks conservados', ['[data-period-step="-1"]', '[data-period-step="1"]', '[data-period-today]', '[data-filter="all"]', '[data-search]', '[data-category]'].map((s) => Boolean(bar.querySelector(s))), [true, true, true, true, true, true]);
eq('movimientos: etiqueta con aria-live', bar.querySelector('[data-period-label]').getAttribute('aria-live'), 'polite');
const more = bar.querySelector('.movements-more');
eq('movimientos: panel de filtros cerrado en la barra', [more.getAttribute('aria-expanded'), more.getAttribute('aria-controls') === bar.querySelector('.movements-filters__panel').id], ['false', true]);
const before = txt(bar.querySelector('[data-period-label]'));
bar.querySelector('[data-period-step="1"]').click();
eq('movimientos: navegar desde la barra actualiza etiqueta', txt(bar.querySelector('[data-period-label]')) !== before, true);
eq('movimientos: resultados siguen en la página', Boolean(root.querySelector('[data-results]')), true);
bar.querySelector('[data-period-step="-1"]').click();

// Indicador de filtros activos.
const search = bar.querySelector('[data-search]');
search.value = 'man';
search.dispatchEvent({ type: 'input' });
eq('movimientos: contador de filtros activos', [bar.querySelector('[data-filter-count]').hidden, txt(bar.querySelector('[data-filter-count]'))], [false, '1 filtro activo']);

// Mismo nodo entre barra y página: sin listeners duplicados, estado y foco intactos.
const next = bar.querySelector('[data-period-step="1"]');
const listeners = next.listeners.click.length;
hc.placeHeaderControls(); hc.placeHeaderControls();
eq('recolocar sin cambio no duplica listeners', [next.listeners.click.length, hc.getHeaderControls() === bar], [listeners, true]);
search.focus();
wide(false); hc.placeHeaderControls();
eq('ancho medio: vuelve a la página en su lugar', [bar.parentElement === root, root.children.indexOf(bar) === root.children.indexOf(root.querySelector('.header-controls-home')) + 1, slot.hidden], [true, true, true]);
eq('ancho medio: búsqueda y foco conservados', [search.value, document.activeElement === search], ['man', true]);
more.click();
wide(true); hc.placeHeaderControls();
eq('ancho grande: vuelve a la barra, foco conservado', [bar.parentElement === slot, document.activeElement === search], [true, true]);
eq('al moverse se cierran los desplegables', more.getAttribute('aria-expanded'), 'false');
eq('mismo nodo, mismos listeners', next.listeners.click.length, listeners);
more.click();
bar.dispatchEvent(new Event(hc.DISMISS_EVENT));
eq('clic fuera / Escape cierra el panel', more.getAttribute('aria-expanded'), 'false');

// ---- Cambio de pestaña sin fugas ----
cleanupMovements();
host.remove();
eq('cleanup: barra vacía y oculta', [slot.children.length, slot.hidden, hc.getHeaderControls()], [0, true, null]);

const { renderWeeklyModule } = await import('./js/modules/weekly/weekly.module.js');
const host2 = document.createElement('div'); document.body.appendChild(host2);
renderWeeklyModule(host2);
eq('semana: selector de periodo en la barra', [slot.children.length, Boolean(slot.querySelector('.pv-head [data-period-label]')), Boolean(slot.querySelector('[data-period-caption]'))], [1, true, true]);
const toggle = slot.querySelector('[data-period-toggle]');
toggle.click();
eq('semana: selector abierto', slot.querySelector('[data-picker]').hidden, false);
slot.firstElementChild.dispatchEvent(new Event(hc.DISMISS_EVENT));
eq('semana: clic fuera cierra el selector', [slot.querySelector('[data-picker]').hidden, toggle.getAttribute('aria-expanded')], [true, 'false']);

// Otra vista registra sus controles: reemplaza, nunca acumula.
const host3 = document.createElement('div'); document.body.appendChild(host3);
const root3 = document.createElement('div'); host3.appendChild(root3);
const other = document.createElement('div'); other.className = 'other-controls'; root3.appendChild(other);
hc.setHeaderControls(other, { root: root3 });
eq('otra pestaña reemplaza los controles', [slot.children.length, slot.firstElementChild === other, Boolean(host2.querySelector('.pv-head'))], [1, true, false]);

// route:change sin cleanup del módulo: la vista desmontada pierde sus controles.
host3.remove();
hc.pruneHeaderControls();
eq('route:change: vista desmontada -> barra vacía', [slot.children.length, slot.hidden, hc.getHeaderControls()], [0, true, null]);

// Pestaña sin filtros: la barra queda vacía.
const host4 = document.createElement('div'); document.body.appendChild(host4);
const root4 = document.createElement('div'); host4.appendChild(root4);
hc.pruneHeaderControls();
eq('pestaña sin controles: nada en la barra', [slot.children.length, slot.hidden], [0, true]);

// Sin slot (pruebas de cada vista, o la barra aún no existe) los controles quedan en la página.
slot.remove();
const host5 = document.createElement('div'); document.body.appendChild(host5);
renderWeeklyModule(host5);
eq('sin slot: controles en la página', Boolean(host5.querySelector('.pv-head [data-period-label]')), true);

// Desplegables de la barra: un solo mecanismo (botón con aria-controls -> panel) los ancla bajo
// su botón y dentro de la ventana.
eq('semana: el botón del selector apunta a su panel', host5.querySelector('[data-period-toggle]').getAttribute('aria-controls') === host5.querySelector('[data-picker]').id, true);
const { renderMonthYearNav } = await import('./js/components/month-year-nav.js');
const mnav = renderMonthYearNav({ month: 11, year: 2026, onChange() {} });
eq('mes/año: el botón apunta a su panel', mnav.querySelector('.period-nav__label--action').getAttribute('aria-controls') === mnav.querySelector('.period-nav__jump').id, true);
const pos = (o) => hc.popoverLeft({ hostLeft: 400, viewportWidth: 1440, ...o });
eq('desplegable: alineado al borde izquierdo de su botón', pos({ anchorLeft: 571, anchorRight: 997, panelWidth: 303 }), 171);
eq('desplegable: sin espacio a la derecha, alineado al borde derecho', pos({ anchorLeft: 1300, anchorRight: 1390, panelWidth: 352 }), 1390 - 400 - 352);
eq('desplegable: nunca sale por la izquierda', pos({ anchorLeft: 2, anchorRight: 40, panelWidth: 300, hostLeft: 0, viewportWidth: 200 }), 8);
eq('desplegable: nunca sale por la derecha', pos({ anchorLeft: 1300, anchorRight: 1460, panelWidth: 300 }), 1440 - 8 - 300 - 400);

print(`RESULT pass=${pass} fail=${fail}`);
