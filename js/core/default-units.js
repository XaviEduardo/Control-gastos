// Unidades de medida iniciales (semilla editable). Sin imports: lo usan storage.js (migración
// v8→v9), table-backend.js, seed.js y unitService.js.
//
// Una unidad se referencia SIEMPRE por su `code` (inmutable): es lo que guardan precios, listas,
// productos y variantes (valores históricos 'kg', 'l', 'pza'...). `label` es la abreviatura que se
// muestra y sí es editable. Los ids `unit|<code>` derivan (vía dbId) a los mismos UUID que ya se
// sembraron en la tabla `units`, así no se duplican filas ni se rompe uq_units_user_code.

export const UNIT_DIMENSIONS = [
  { value: 'mass', label: 'Peso' },
  { value: 'volume', label: 'Volumen' },
  { value: 'piece', label: 'Pieza' },
  { value: 'pack', label: 'Paquete' },
];

export const DEFAULT_UNITS = [
  { id: 'unit|kg', code: 'kg', name: 'Kilogramo', label: 'kg', dimension: 'mass', toBaseFactor: 1, baseLabel: 'kg', status: 'active' },
  { id: 'unit|g', code: 'g', name: 'Gramo', label: 'g', dimension: 'mass', toBaseFactor: 0.001, baseLabel: 'kg', status: 'active' },
  { id: 'unit|l', code: 'l', name: 'Litro', label: 'L', dimension: 'volume', toBaseFactor: 1, baseLabel: 'L', status: 'active' },
  { id: 'unit|ml', code: 'ml', name: 'Mililitro', label: 'ml', dimension: 'volume', toBaseFactor: 0.001, baseLabel: 'L', status: 'active' },
  { id: 'unit|pza', code: 'pza', name: 'Pieza', label: 'pza', dimension: 'piece', toBaseFactor: 1, baseLabel: 'pza', status: 'active' },
  { id: 'unit|paquete', code: 'paquete', name: 'Paquete', label: 'paquete', dimension: 'pack', toBaseFactor: 1, baseLabel: 'paquete', status: 'active' },
];

export function defaultUnits() {
  return DEFAULT_UNITS.map((unit) => ({ ...unit }));
}
