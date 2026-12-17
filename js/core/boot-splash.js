// Control de la pantalla de arranque #bootSplash (index.html + css/loading.css). El vigilante
// de 12 s y el mensaje "No se pudo cargar. Reintentar" viven en js/theme-boot.js
// (window.CGBoot) para funcionar aunque los módulos ES no lleguen a ejecutarse.

const FADE_MS = 360;

function splashEl() {
  return document.getElementById('bootSplash');
}

export function showBootSplash() {
  const el = splashEl();
  if (!el) return;
  el.hidden = false;
  el.classList.remove('boot-splash--out', 'boot-splash--error');
  el.setAttribute('aria-busy', 'true');
  window.CGBoot?.arm();
}

export function hideBootSplash() {
  const el = splashEl();
  if (!el || el.hidden || el.classList.contains('boot-splash--out')) return;
  window.CGBoot?.disarm();
  el.removeAttribute('aria-busy');
  el.classList.add('boot-splash--out');
  setTimeout(() => {
    if (el.classList.contains('boot-splash--out')) el.hidden = true;
  }, FADE_MS);
}

export function failBootSplash(message) {
  if (window.CGBoot) { window.CGBoot.fail(message); return; }
  const el = splashEl();
  if (!el) return;
  el.hidden = false;
  el.classList.remove('boot-splash--out');
  el.classList.add('boot-splash--error');
}
