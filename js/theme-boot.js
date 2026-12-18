/* Arranque de apariencia + vigilante de la pantalla de carga (T9).
 *
 * Script CLÁSICO (no módulo), externo (no inline, compatible con una CSP futura) y cargado en
 * <head> sin defer, después de las hojas de estilo: se ejecuta antes del primer pintado.
 *
 * 1) Lee el espejo de apariencia `cg:appearance` = {mode, palette} que escribe ÚNICAMENTE
 *    js/core/theme.js (excepción documentada y aprobada a la regla de StorageService: solo
 *    apariencia, nunca datos) y fija data-theme / data-palette / color-scheme / theme-color en
 *    <html>, para que el login y #bootSplash se pinten ya con el tema del usuario.
 *    Tras iniciar sesión, theme.js reaplica desde el documento del usuario (que manda).
 * 2) Vigilante de #bootSplash: si tras ~12 s sigue visible (falló la red, un módulo no cargó,
 *    etc.) muestra "No se pudo cargar. Reintentar". Vive aquí, y no en app.js, porque debe
 *    funcionar incluso si los módulos ES no llegan a ejecutarse. js/core/boot-splash.js usa
 *    window.CGBoot para re-armarlo/desarmarlo.
 */
(function () {
  'use strict';

  var KEY = 'cg:appearance';
  var MODES = ['system', 'light', 'dark'];
  // [primario claro, fondo oscuro] por paleta, para <meta name="theme-color">. Mismos valores
  // que PALETTES en js/core/theme.js.
  var THEME_COLORS = {
    indigo: ['#4F46E5', '#0F1016'],
    esmeralda: ['#047857', '#0B1210'],
    oceano: ['#0369A1', '#0A1118'],
    atardecer: ['#C2410C', '#14100D'],
    violeta: ['#7C3AED', '#100D16'],
    grafito: ['#674837', '#0B0D10']
  };

  var root = document.documentElement;
  var mode = 'system';
  var palette = 'indigo';
  try {
    var saved = JSON.parse(window.localStorage.getItem(KEY) || 'null');
    if (saved && MODES.indexOf(saved.mode) !== -1) mode = saved.mode;
    if (saved && Object.prototype.hasOwnProperty.call(THEME_COLORS, saved.palette)) palette = saved.palette;
  } catch (e) { /* almacenamiento bloqueado o JSON inválido: valores por defecto */ }

  if (mode === 'light' || mode === 'dark') root.setAttribute('data-theme', mode);
  else root.removeAttribute('data-theme');
  root.setAttribute('data-palette', palette);
  root.style.colorScheme = mode === 'system' ? 'light dark' : mode;

  var metas = document.querySelectorAll('meta[name="theme-color"]');
  for (var i = 0; i < metas.length; i += 1) {
    var isDarkMeta = mode === 'dark' || (mode === 'system' && (metas[i].getAttribute('media') || '').indexOf('dark') !== -1);
    metas[i].setAttribute('content', THEME_COLORS[palette][isDarkMeta ? 1 : 0]);
  }

  // ---------- Vigilante de la pantalla de carga ----------
  var TIMEOUT_MS = 12000;
  var generation = 0;

  function splash() { return document.getElementById('bootSplash'); }

  function isShowing(el) {
    return !!el && !el.hidden && !el.classList.contains('boot-splash--out');
  }

  function fail(message) {
    var el = splash();
    if (!el) return;
    generation += 1;
    el.hidden = false;
    el.classList.remove('boot-splash--out');
    el.classList.add('boot-splash--error');
    el.removeAttribute('aria-busy');
    var text = el.querySelector('[data-boot-message]');
    if (text) text.textContent = message || 'No se pudo cargar.';
    var retry = el.querySelector('[data-boot-retry]');
    if (retry) {
      if (!retry.getAttribute('data-wired')) {
        retry.setAttribute('data-wired', 'true');
        retry.addEventListener('click', function () { window.location.reload(); });
      }
      retry.focus();
    }
  }

  function arm(ms) {
    generation += 1;
    var mine = generation;
    window.setTimeout(function () {
      if (mine === generation && isShowing(splash())) fail();
    }, ms || TIMEOUT_MS);
  }

  function disarm() { generation += 1; }

  window.CGBoot = { arm: arm, disarm: disarm, fail: fail };
  arm(TIMEOUT_MS);
}());
