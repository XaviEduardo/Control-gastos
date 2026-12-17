import { escapeHtml } from '../core/validators.js';
import { iconMarkup } from './icons.js';

// `iconMarkup`: nombre de un icono de icons.js (SVG, aria-hidden). `icon`: emoji heredado, se
// conserva por compatibilidad. `action: { label, onClick | href }` es la acción primaria
// opcional; `actionLabel`/`onAction` siguen funcionando.
export function renderEmptyState({ icon = '📋', iconMarkup: iconName, title, message, actionLabel, onAction, action }) {
  const wrapper = document.createElement('div');
  wrapper.className = 'empty-state';
  const iconHtml = iconName ? iconMarkup(iconName, { size: 40 }) : icon;
  wrapper.innerHTML = `
    <div class="empty-state__icon" aria-hidden="true">${iconHtml}</div>
    <h3 class="empty-state__title">${escapeHtml(title || '')}</h3>
    ${message ? `<p class="empty-state__message">${escapeHtml(message)}</p>` : ''}
  `;

  const primary = action || (actionLabel && onAction ? { label: actionLabel, onClick: onAction } : null);
  if (primary?.label && (primary.href || primary.onClick)) {
    let control;
    if (primary.href) {
      control = document.createElement('a');
      control.href = primary.href;
    } else {
      control = document.createElement('button');
      control.type = 'button';
      control.addEventListener('click', primary.onClick);
    }
    control.className = 'btn btn--primary mt-md';
    control.textContent = primary.label;
    wrapper.appendChild(control);
  }

  return wrapper;
}
