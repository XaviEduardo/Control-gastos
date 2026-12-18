// Unidades de medida para los formularios: lectura de la colección editable `units`
// (ver services/unitService.js). Antes eran valores fijos en este archivo.
import { getUnitOptions, getUnitLabel } from '../../services/unitService.js';
import { escapeHtml } from '../../core/validators.js';

export const unitLabel = getUnitLabel;

/** <option>s (escapados) de las unidades activas. `selected` queda marcada y se conserva aunque ya
 * esté inactiva; `include` agrega otras unidades que el formulario puede asignar por código. */
export function unitOptionsHtml(selected, include = []) {
  return getUnitOptions({ include: [selected, include].flat() })
    .map((u) => `<option value="${escapeHtml(u.value)}"${u.value === selected ? ' selected' : ''}>${escapeHtml(u.label)}</option>`)
    .join('');
}
