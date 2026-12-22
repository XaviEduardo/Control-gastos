// Alta rápida de movimientos desde la barra global ("+ Gasto"/"+ Ingreso" y el "+" móvil).
// Las vistas con periodo (Semana, Mes, Movimientos) registran un contexto al renderizar para
// que el formulario herede la fecha del periodo visible y refresque esa vista al guardar. El
// contexto queda ligado al nodo raíz de la vista: si la vista sale del DOM (cambio de ruta o
// re-render) deja de aplicarse y se descarta.

import { openMovementForm } from '../modules/shared/movement-form.js';

let context = null;

/** ctx: { root: HTMLElement, defaultDate?: () => string (ISO), onSaved?: (type) => void } */
export function setQuickAddContext(ctx) {
  context = ctx || null;
}

/** Contexto vigente o null si su vista ya no está montada. */
export function getQuickAddContext() {
  if (context?.root && !context.root.isConnected) context = null;
  return context;
}

/** Limpieza de la vista dueña (cleanup del router): solo borra el contexto si sigue siendo suyo. */
export function clearQuickAddContext(root) {
  if (!root || context?.root === root) context = null;
}

/** Se llama en cada `route:change`: descarta el contexto de la vista anterior. */
export function pruneQuickAddContext() {
  getQuickAddContext();
}

/** Abre el formulario rápido; `fallbackOnSaved` se usa cuando ninguna vista registró contexto. */
export function openQuickAdd(type = 'expense', fallbackOnSaved) {
  const ctx = getQuickAddContext();
  openMovementForm({
    type,
    quick: true,
    defaultDate: ctx?.defaultDate ? ctx.defaultDate() : undefined,
    onSaved: () => (ctx ? ctx.onSaved?.(type) : fallbackOnSaved?.(type)),
  });
}
