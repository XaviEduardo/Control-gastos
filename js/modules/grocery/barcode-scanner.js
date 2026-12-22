import { iconMarkup } from '../../components/icons.js';
import { showToast } from '../../components/toast.js';
import { isBarcode } from '../../services/groceryListBuilderService.js';

export function addScanner(container, input, { compact = false } = {}) {
  if (typeof BarcodeDetector !== 'function' || typeof createImageBitmap !== 'function') return;
  const file = document.createElement('input');
  file.type = 'file';
  file.hidden = true;
  file.accept = 'image/*';
  file.setAttribute('capture', 'environment');
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'btn btn--secondary';
  button.title = 'Escanear código de barras';
  button.innerHTML = compact ? iconMarkup('barcode', { size: 23 }) : 'Escanear';
  button.setAttribute('aria-label', 'Leer código de barras desde una foto en este dispositivo');
  button.addEventListener('click', () => file.click());
  file.addEventListener('change', async () => {
    const photo = file.files?.[0];
    if (!photo) return;
    file.value = '';
    const initial = input.value;
    button.disabled = true;
    button.setAttribute('aria-busy', 'true');
    let bitmap;
    try {
      bitmap = await createImageBitmap(photo);
      const results = await new BarcodeDetector().detect(bitmap);
      const codes = new Set(results.filter(r => ['ean_8', 'ean_13', 'upc_a', 'itf'].includes(r.format))
        .map(r => r.rawValue).filter(isBarcode));
      if (!input.isConnected || input.value !== initial) return;
      if (codes.size !== 1) {
        showToast(codes.size ? 'Hay varios códigos. Enfoca solo uno.' : 'No se pudo leer el código. Escríbelo o intenta otra foto.', { type: 'error' });
        return;
      }
      input.value = [...codes][0];
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.focus();
    } catch {
      showToast('No se pudo leer la foto. Escribe el código manualmente.', { type: 'error' });
    } finally {
      bitmap?.close();
      button.disabled = false;
      button.removeAttribute('aria-busy');
    }
  });
  container.append(button, file);
}
