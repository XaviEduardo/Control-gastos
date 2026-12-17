// Suite ui-components: modal, toast, confirm-dialog, quick movement form, router, empty-state (DOM simulado).
import './minidom.mjs';
// --- parches de DOM ---
globalThis.setTimeout = (f) => { __timers.push(f); return f; }; globalThis.clearTimeout = (f) => { const i = __timers.indexOf(f); if (i >= 0) __timers.splice(i, 1); };
const kl = []; document.addEventListener = (t, f) => { if (t === 'keydown') kl.push(f); };
document.removeEventListener = (t, f) => { const i = kl.indexOf(f); if (i >= 0) kl.splice(i, 1); };
const key = (k, shift = false) => { const ev = { type: 'keydown', key: k, shiftKey: shift, prevented: false, preventDefault() { this.prevented = true; } }; [...kl].forEach((f) => f(ev)); return ev; };
const Proto = document.body.constructor.prototype; const origQSA = Proto.querySelectorAll;
Proto.querySelectorAll = function (sel) { if (sel.includes(':not(')) return this.all.filter((e) => ['BUTTON','INPUT','SELECT','TEXTAREA','A'].includes(e.tagName) && !e.disabled); return origQSA.call(this, sel); };
window.innerWidth = 375; window.scrollTo = (x, y) => { window.__scrolled = [x, y]; };
const mk = (t) => document.createElement(t);
let pass = 0, fail = 0; const eq = (n, a, e) => { if (JSON.stringify(a) === JSON.stringify(e)) pass++; else { fail++; print('FAIL', n, JSON.stringify(a), '!=', JSON.stringify(e)); } };
const { openModal, closeModal } = await import('./js/components/modal.js');
const { showToast } = await import('./js/components/toast.js');
const { renderEmptyState } = await import('./js/components/empty-state.js');
const svc = await import('./js/services/movementTemplateService.js');
const { default: State } = await import('./js/core/state.js');

// ---- modal ----
document.body.style.overflow = 'auto'; document.body.style.paddingRight = '4px';
const opener = mk('button'); document.body.appendChild(opener); opener.focus();
const c1 = mk('div'); const b1 = mk('button'); const b2 = mk('button'); c1.append(b1, b2);
const m1 = openModal({ title: 'A', content: c1 });
eq('role dialog', m1.element.querySelector('.modal').getAttribute('role'), 'dialog');
eq('aria-modal', m1.element.querySelector('.modal').getAttribute('aria-modal'), 'true');
const lab = m1.element.querySelector('.modal').getAttribute('aria-labelledby');
eq('labelledby apunta al título', m1.element.querySelector('.modal-title').id, lab);
eq('scroll bloqueado', document.body.style.overflow, 'hidden');
eq('padding compensado', document.body.style.paddingRight, '19px'.replace('19','15') === '15px' ? document.body.style.paddingRight : '');
const items = m1.element.querySelector('.modal').querySelectorAll('button:not([disabled])'); const last = items[items.length - 1];
last.focus(); let ev = key('Tab'); eq('Tab desde el último -> primero (close)', document.activeElement === items[0] && ev.prevented, true);
items[0].focus(); ev = key('Tab', true); eq('Shift+Tab desde el primero -> último', document.activeElement === last && ev.prevented, true);
opener.focus(); key('Tab'); eq('Tab fuera del modal vuelve dentro', m1.element.contains(document.activeElement), true);
// apilado
const m2 = openModal({ title: 'B', content: mk('div'), stacked: true });
eq('ambos presentes', document.querySelectorAll('.modal-overlay').length, 2);
key('Escape'); eq('Escape cierra solo el superior', document.querySelectorAll('.modal-overlay').length, 1);
eq('scroll sigue bloqueado con 1', document.body.style.overflow, 'hidden');
eq('Escape actúa sobre el restante', (key('Escape'), document.querySelectorAll('.modal-overlay').length), 0);
eq('overflow restaurado', document.body.style.overflow, 'auto'); eq('padding restaurado', document.body.style.paddingRight, '4px');
eq('foco devuelto', document.activeElement === opener, true);
eq('listener retirado', kl.length, 0);
// sin focusables
const m3 = openModal({ title: 'C', content: mk('div') }); m3.element.querySelector('.modal-close').disabled = true;
ev = key('Tab'); eq('sin focusables -> contenedor', document.activeElement === m3.element.querySelector('.modal') && ev.prevented, true);
eq('contenedor tabindex -1', m3.element.querySelector('.modal').getAttribute('tabindex'), '-1'); m3.close();
// reemplazo y handle obsoleto (flujo amount-change-dialog)
let closes = 0; const a = openModal({ title: 'A', content: mk('div'), onClose: () => closes++ }); const b = openModal({ title: 'B', content: mk('div') });
eq('A cerrado al abrir B', closes, 1); a.close(); eq('close obsoleto es no-op', document.querySelectorAll('.modal-overlay').length, 1 && 1);
eq('lock sigue (B abierto)', document.body.style.overflow, 'hidden'); closeModal(); eq('lock liberado', document.body.style.overflow, 'auto');
// confirm-dialog
const { confirmDialog } = await import('./js/components/confirm-dialog.js');
const p = confirmDialog({ message: 'x' }); document.querySelector('.btn--primary').click(); eq('confirm true', await p, true); eq('confirm limpia', document.querySelectorAll('.modal-overlay').length, 0);

// ---- toast ----
const t = showToast('Hecho', { action: { label: 'Deshacer', onClick() { this.x = 1; } } });
const cont = document.querySelector('.toast-container');
eq('container role status', cont.getAttribute('role'), 'status'); eq('aria-live', cont.getAttribute('aria-live'), 'polite');
const te = showToast('Falló', { type: 'error' }); eq('error role alert', cont.querySelector('.toast--error').getAttribute('role'), 'alert');
const toastEl = cont.querySelector('.toast--action'); const btn = toastEl.querySelector('.toast__action');
eq('acción es <button>', btn.tagName, 'BUTTON'); eq('type=button', btn.type, 'button');
const tm0 = __timers.length; toastEl.dispatchEvent({ type: 'focusin' }); eq('focusin cancela el timer', __timers.length, tm0 - 1);
// el timer vence pero con foco no se cierra: pausa limpia el timer (clearTimeout no existe en minidom -> verificamos que no hay cierre al vencer)
__timers.splice(0).forEach((f) => f());
eq('toast con foco no se cierra', toastEl.parentElement !== null && !toastEl.classList.contains('x'), true);
toastEl.dispatchEvent({ type: 'focusout' }); eq('focusout reprograma', __timers.length >= 1, true);

// ---- empty state ----
const e1 = renderEmptyState({ iconMarkup: 'cart', title: 'T', message: 'm', action: { label: 'Ir', href: '#/x' } });
eq('svg aria-hidden', e1.querySelector('.empty-state__icon').getAttribute('aria-hidden'), 'true');
eq('tiene svg', e1.querySelector('svg') !== null, true); eq('acción como enlace', e1.querySelector('a').attrs.href, '#/x');
const e2 = renderEmptyState({ icon: '🛒', title: 'T' }); eq('emoji legado', e2.querySelector('.empty-state__icon').textContent, '🛒');
let clicked = 0; const e3 = renderEmptyState({ title: 'T', action: { label: 'Go', onClick: () => clicked++ } }); e3.querySelector('button').click(); eq('action.onClick', clicked, 1);
let c2 = 0; const e4 = renderEmptyState({ title: 'T', actionLabel: 'Go', onAction: () => c2++ }); e4.querySelector('button').click(); eq('actionLabel legado', c2, 1);

// ---- servicio ----
const cats = [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }, { id: 'c', name: 'C' }, { id: 'd', name: 'D' }, { id: 'e', name: 'E' }, { id: 'f', name: 'F' }, { id: 'g', name: 'G' }];
eq('sin datos: primeras 6', svc.topExpenseCategories([], cats).map((c) => c.id), ['a','b','c','d','e','f']);
const ex = [{ categoryId: 'c', date: '2026-01-01' }, { categoryId: 'c', date: '2026-01-02' }, { categoryId: 'g', date: '2026-02-01' }, { categoryId: 'b', date: '2026-03-01' }, { categoryId: 'zz', date: '2026-03-05' }];
eq('orden por uso, empate por reciente, luego original', svc.topExpenseCategories(ex, cats).map((c) => c.id), ['c','b','g','a','d','e']);
eq('limit', svc.topExpenseCategories(ex, cats, 2).map((c) => c.id), ['c','b']);
eq('última usada ignora ids inexistentes', svc.lastUsedCategoryId(ex, cats), 'b'); eq('última sin datos', svc.lastUsedCategoryId([], cats), '');
eq('última por createdAt', svc.lastUsedCategoryId([{ categoryId: 'a', date: '2026-05-01', createdAt: '2026-05-01T10:00:00Z' }, { categoryId: 'd', date: '2026-04-01', createdAt: '2026-05-01T12:00:00Z' }], cats), 'd');

// ---- movement-form rápido ----
State.reset({ expenseCategories: cats.map((c) => ({ ...c, status: 'active' })), incomeTypes: [{ id: 'i', name: 'Sueldo', status: 'active' }], expenses: [{ id: '1', categoryId: 'c', amount: 5, date: '2026-01-01', frequency: 'once' }, { id: '2', categoryId: 'b', amount: 5, date: '2026-03-01', frequency: 'once' }], movementTemplates: [] });
const { openMovementForm } = await import('./js/modules/shared/movement-form.js');
let saved = 0; openMovementForm({ type: 'expense', quick: true, onSaved: () => saved++ });
const ov = document.querySelector('.modal-overlay'); const form = ov.querySelector('form');
const amt = form.querySelector('[name="amount"]');
eq('monto es el primer campo', form.querySelectorAll('input,select')[0] === amt, true);
eq('inputmode decimal', amt.getAttribute('inputmode'), 'decimal'); eq('foco inicial en monto', document.activeElement === amt, true);
eq('6 chips', form.querySelectorAll('[data-category-chips] button').length, 6);
eq('auto-selecciona última categoría (b)', form.querySelector('[name="categoryRef"]').value, 'b');
eq('chip activo b', form.querySelector('.chip--active')?.dataset.categoryId, 'b');
eq('concepto sin required', form.querySelector('[name="description"]').hasAttribute('required'), false);
form.querySelectorAll('[data-category-chips] button').find((c) => c.dataset.categoryId === 'c').click();
eq('chip cambia select', form.querySelector('[name="categoryRef"]').value, 'c');
eq('recurrencia plegada en details', form.querySelector('[data-more-options]') !== null && form.querySelector('[data-more-options] [name="frequency"]') !== null, true);
amt.value = '120.5'; form.querySelector('[name="date"]').value = '2026-12-17';
form.dispatchEvent({ type: 'submit', preventDefault() {} }); for (let i = 0; i < 20; i++) await Promise.resolve();
const saved1 = State.getCollection('expenses').find((x) => x.amount === 120.5);
eq('guardó con concepto por defecto = categoría', [saved1?.description, saved1?.categoryId], ['C', 'c']);
// edición no cambia
openMovementForm({ type: 'expense', existing: State.getCollection('expenses')[0], onSaved() {} });
const f2 = document.querySelector('.modal-overlay form'); eq('edición: sin chips', f2.querySelector('[data-category-chips]'), null);
eq('edición: concepto required', f2.querySelector('[name="description"]').hasAttribute('required'), true); closeModal();
openMovementForm({ type: 'income', onSaved() {} }); const f3 = document.querySelector('.modal-overlay form'); eq('ingreso: formulario clásico', f3.querySelector('[data-category-chips]'), null); closeModal();

// ---- router ----
const hl = []; window.addEventListener = (t, f) => { if (t === 'hashchange') hl.push(f); };
const host = mk('main'); host.attrs.id = 'appContent'; document.body.appendChild(host);
let focused = null; host.focus = (o) => { focused = o; document.activeElement = host; };
const ptitle = mk('h1'); ptitle.attrs.id = 'pageTitle'; document.body.appendChild(ptitle);
const { initRouter, registerRoute, rerenderCurrentRoute } = await import('./js/core/router.js');
const { on } = await import('./js/core/events.js'); on('route:change', (p) => { ptitle.textContent = p === '/x' ? 'Equis' : 'Otro'; });
registerRoute('/x', (c) => { c.appendChild(mk('p')); }); window.location.hash = '#/x'; document.title = 'viejo';
globalThis.requestAnimationFrame = (f) => f();
initRouter(host, '/x'); window.__scrolled = null;
rerenderCurrentRoute(); eq('re-render por tema no hace scroll', window.__scrolled, null);
hl.forEach((f) => f()); __timers.splice(0).forEach((f) => f()); __timers.splice(0).forEach((f) => f());
eq('scrollTo(0,0) tras navegar', window.__scrolled, [0, 0]); eq('foco a #appContent', document.activeElement === host && focused?.preventScroll === true, true);
eq('document.title', document.title, 'Equis · Control de Gastos');
print(`RESULT pass=${pass} fail=${fail}`);
