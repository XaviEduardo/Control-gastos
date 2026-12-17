// Diálogo de resolución de conflictos de sincronización (Tanda 3) + aviso no intrusivo con
// acción (mismo patrón visual que el banner de js/sw-register.js, porque showToast no admite
// botones). Solo UI: toda la lógica vive en StorageService (resolveConflict/getConflict).

import StorageService from '../core/storage.js';
import { openModal } from './modal.js';
import { showToast } from './toast.js';
import { escapeHtml } from '../core/validators.js';
import { formatDateTime, toISODate } from '../core/dates.js';

function readableDate(value) {
  if (!value) return 'fecha desconocida';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 'fecha desconocida' : formatDateTime(date);
}

function downloadJson(data, filename) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function downloadVersions(info, { cloud = true, local = true } = {}) {
  const stamp = `${toISODate(new Date())}-${Date.now()}`;
  if (cloud && info.remoteDoc) downloadJson(info.remoteDoc, `control-gastos-nube-${stamp}.json`);
  if (local && info.localDoc) downloadJson(info.localDoc, `control-gastos-dispositivo-${stamp}.json`);
}

function makeButton(text, className) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = className;
  button.textContent = text;
  return button;
}

let dialogOpen = false;

export function openSyncConflictDialog() {
  const info = StorageService.getConflict();
  if (!info || dialogOpen) return;
  dialogOpen = true;

  const cloudText = info.remoteDoc
    ? `Último cambio guardado en la nube: <strong>${escapeHtml(readableDate(info.remoteUpdatedAt || info.remoteLastUpdated))}</strong>`
    : '<strong>Sin datos</strong> (los datos de la nube se restablecieron desde otro dispositivo)';
  const localText = `Último cambio en este dispositivo: <strong>${escapeHtml(readableDate(info.localLastUpdated))}</strong>`;
  const copyText = info.copySaved
    ? 'Se guardó una copia de seguridad de la versión de este dispositivo.'
    : 'No se pudo guardar una copia local (almacenamiento lleno): si eliges la nube se descargará primero la versión de este dispositivo.';

  const content = `
    <p>Tus datos cambiaron en otro dispositivo o pestaña mientras este tenía cambios sin subir. Elige qué versión conservar:</p>
    <ul class="breakdown-list mt-md">
      <li><span>Nube</span><span>${cloudText}</span></li>
      <li><span>Este dispositivo</span><span>${localText}</span></li>
    </ul>
    <p class="text-secondary text-xs mt-md">${escapeHtml(copyText)} Mientras no decidas, tus cambios se guardan solo en este dispositivo.</p>
  `;

  const footer = document.createElement('div');
  footer.className = 'confirm-actions';
  footer.style.flexWrap = 'wrap';
  const laterBtn = makeButton('Descargar ambas (JSON) y decidir después', 'btn btn--ghost');
  const cloudBtn = makeButton('Usar la versión de la nube', 'btn btn--secondary');
  const localBtn = makeButton('Usar la de este dispositivo', 'btn btn--primary');
  footer.append(laterBtn, cloudBtn, localBtn);

  const modal = openModal({
    title: 'Conflicto de sincronización',
    content,
    footer,
    variant: 'compact',
    onClose: () => { dialogOpen = false; },
  });

  function setBusy(busy) {
    [laterBtn, cloudBtn, localBtn].forEach((button) => { button.disabled = busy; });
  }

  laterBtn.addEventListener('click', () => {
    downloadVersions(StorageService.getConflict() || info);
    showToast('Se descargaron ambas versiones. La sincronización queda en pausa hasta que decidas.');
    modal.close();
  });

  cloudBtn.addEventListener('click', async () => {
    setBusy(true);
    const current = StorageService.getConflict() || info;
    if (!current.copySaved) downloadVersions(current, { cloud: false, local: true });
    const result = await StorageService.resolveConflict('cloud');
    if (result.copySaved === false && current.copySaved) {
      downloadVersions(current, { cloud: false, local: true });
    }
    modal.close();
    showToast('Se usará la versión de la nube. Recargando…');
    setTimeout(() => window.location.reload(), 700);
  });

  localBtn.addEventListener('click', async () => {
    setBusy(true);
    const result = await StorageService.resolveConflict('local');
    modal.close();
    if (result.ok) showToast('La versión de este dispositivo se guardó en la nube.');
    else if (StorageService.getConflict()) showToast('Hubo otro cambio en la nube mientras tanto; revisa de nuevo.', { type: 'error' });
    else showToast('Se subirá la versión de este dispositivo en cuanto haya conexión.', { type: 'error' });
  });
}

/** Aviso fijo con una acción (ej. "Recargar"). Idempotente por id. */
export function showSyncNotice({ id, message, actionText = 'Recargar', onAction = () => window.location.reload(), dismissible = true }) {
  const existing = document.getElementById(id);
  if (existing) {
    existing.querySelector('[data-notice-text]').textContent = message;
    return;
  }

  const banner = document.createElement('div');
  banner.id = id;
  banner.setAttribute('role', 'status');
  banner.style.cssText = [
    'position:fixed', 'left:50%', 'transform:translateX(-50%)',
    'top:calc(env(safe-area-inset-top, 0px) + 12px)', 'z-index:2000',
    'display:flex', 'align-items:center', 'gap:12px', 'max-width:calc(100vw - 24px)',
    'padding:10px 14px', 'border-radius:10px', 'font-size:14px',
    'background:var(--color-surface-elevated, #20222D)', 'color:var(--color-text, #F1F2F8)',
    'border:1px solid var(--color-border, #2B2E3B)', 'box-shadow:0 4px 16px rgba(0,0,0,.25)',
  ].join(';');

  const text = document.createElement('span');
  text.dataset.noticeText = 'true';
  text.textContent = message;

  const action = document.createElement('button');
  action.type = 'button';
  action.textContent = actionText;
  action.style.cssText = 'padding:6px 12px;border:0;border-radius:8px;cursor:pointer;font-weight:600;'
    + 'background:var(--color-primary, #4F46E5);color:var(--color-on-primary, #fff)';
  action.addEventListener('click', () => {
    action.disabled = true;
    onAction();
  });

  banner.append(text, action);

  if (dismissible) {
    const close = document.createElement('button');
    close.type = 'button';
    close.setAttribute('aria-label', 'Cerrar aviso');
    close.textContent = '×';
    close.style.cssText = 'border:0;background:transparent;color:inherit;font-size:18px;cursor:pointer;padding:0 4px';
    close.addEventListener('click', () => banner.remove());
    banner.appendChild(close);
  }

  document.body.appendChild(banner);
}
