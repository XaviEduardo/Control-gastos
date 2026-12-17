// Apariencia (T9): modo claro/oscuro + paleta de color. Ver css/variables.css (mecanismo de
// modo + paleta Índigo por defecto) y css/themes.css (resto de paletas).
//
// Modelo: { mode: 'system'|'light'|'dark', palette: id de PALETTES }.
// - mode 'system' = no fijar data-theme en <html> y dejar que decida
//   @media (prefers-color-scheme) en CSS; 'light'/'dark' fijan el atributo explícito.
// - palette se refleja en <html data-palette="id">.
//
// Persistencia: la fuente de verdad son los settings del documento del usuario
// (State.setSettings → StorageService → Supabase), en `settings.mode` + `settings.palette`.
// `settings.theme` se sigue escribiendo con el mismo valor que `mode` para que versiones
// anteriores de la app (otro dispositivo con caché vieja) lean la preferencia; al leer, un
// documento que solo tenga `theme` (antes de T9) se migra sin perder la elección.
//
// EXCEPCIÓN DOCUMENTADA Y APROBADA POR EL DUEÑO a la regla "nunca localStorage directo fuera de
// StorageService": un ESPEJO solo de apariencia en localStorage, clave `cg:appearance` =
// { mode, palette }, escrito ÚNICAMENTE desde este archivo (writeMirror). Lo lee js/theme-boot.js
// (script clásico en <head>) para pintar el login y la pantalla de arranque con el tema correcto
// ANTES de autenticar, sin parpadeo. No contiene datos del usuario, solo dos strings. Al iniciar
// sesión, si el documento difiere del espejo, el documento manda y el espejo se actualiza.

import State from './state.js';
import { emit } from './events.js';

export const MIRROR_KEY = 'cg:appearance';
export const MODES = ['system', 'light', 'dark'];
export const DEFAULT_MODE = 'system';
export const DEFAULT_PALETTE = 'indigo';

// Muestras para las tarjetas de vista previa de Configuración. Deben coincidir con
// css/variables.css (Índigo) y css/themes.css (resto).
export const PALETTES = [
  { id: 'indigo', name: 'Índigo', light: { primary: '#4F46E5', accent: '#0891B2', bg: '#F6F7FB', surface: '#FFFFFF', text: '#15161F', strong: '#1E1B4B' }, dark: { primary: '#818CF8', accent: '#22D3EE', bg: '#0F1016', surface: '#181A23', text: '#F1F2F8', strong: '#312C85' } },
  { id: 'esmeralda', name: 'Esmeralda', light: { primary: '#047857', accent: '#B45309', bg: '#F4F8F6', surface: '#FFFFFF', text: '#0F1A15', strong: '#053B2C' }, dark: { primary: '#34D399', accent: '#FBBF24', bg: '#0B1210', surface: '#121C18', text: '#ECF5F0', strong: '#064E3B' } },
  { id: 'oceano', name: 'Océano', light: { primary: '#0369A1', accent: '#0F766E', bg: '#F3F7FA', surface: '#FFFFFF', text: '#0E1822', strong: '#0C2D48' }, dark: { primary: '#38BDF8', accent: '#2DD4BF', bg: '#0A1118', surface: '#111B24', text: '#EAF3FA', strong: '#0C3B5E' } },
  { id: 'atardecer', name: 'Atardecer', light: { primary: '#C2410C', accent: '#BE185D', bg: '#FBF7F4', surface: '#FFFFFF', text: '#1C1410', strong: '#431407' }, dark: { primary: '#FB923C', accent: '#F472B6', bg: '#14100D', surface: '#1E1814', text: '#F8F0EA', strong: '#7C2D12' } },
  { id: 'violeta', name: 'Violeta', light: { primary: '#7C3AED', accent: '#BE185D', bg: '#F8F6FC', surface: '#FFFFFF', text: '#18131F', strong: '#2E1065' }, dark: { primary: '#A78BFA', accent: '#F472B6', bg: '#100D16', surface: '#18141F', text: '#F3EFFA', strong: '#4C1D95' } },
  { id: 'grafito', name: 'Grafito', light: { primary: '#334155', accent: '#B45309', bg: '#F5F6F7', surface: '#FFFFFF', text: '#111418', strong: '#0F172A' }, dark: { primary: '#CBD5E1', accent: '#FBBF24', bg: '#0B0D10', surface: '#15181C', text: '#F1F3F5', strong: '#1E293B' } },
];

const PALETTE_IDS = new Set(PALETTES.map((p) => p.id));
const TRANSITION_MS = 320;
let transitionTimer = null;
let systemListenerReady = false;

export function normalizeAppearance(value = {}) {
  const mode = MODES.includes(value?.mode) ? value.mode : DEFAULT_MODE;
  const palette = PALETTE_IDS.has(value?.palette) ? value.palette : DEFAULT_PALETTE;
  return { mode, palette };
}

// Lee la apariencia del documento del usuario. `mode` tiene prioridad; si no existe se migra
// desde `theme` (campo anterior a T9, mismos valores 'system'|'light'|'dark').
export function appearanceFromSettings(settings = {}) {
  return normalizeAppearance({
    mode: settings.mode ?? settings.theme,
    palette: settings.palette,
  });
}

// ---------- Espejo local (única escritura de localStorage permitida aquí, ver cabecera) ----------

export function readMirror() {
  try {
    const raw = window.localStorage.getItem(MIRROR_KEY);
    return raw ? normalizeAppearance(JSON.parse(raw)) : null;
  } catch {
    return null;
  }
}

function writeMirror(appearance) {
  try {
    window.localStorage.setItem(MIRROR_KEY, JSON.stringify(normalizeAppearance(appearance)));
  } catch {
    // Almacenamiento bloqueado/lleno: el tema sigue aplicado; solo el login usará el defecto.
  }
}

function sameAppearance(a, b) {
  return !!a && !!b && a.mode === b.mode && a.palette === b.palette;
}

// ---------- Aplicación al DOM ----------

function resolvedMode(mode) {
  if (mode === 'light' || mode === 'dark') return mode;
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

// Color de la barra del navegador/PWA: primario en claro, fondo en oscuro (igual que el
// <meta name="theme-color"> original de index.html).
function themeColorFor(paletteId, mode) {
  const palette = PALETTES.find((p) => p.id === paletteId) || PALETTES[0];
  return mode === 'dark' ? palette.dark.bg : palette.light.primary;
}

function updateThemeColorMeta(appearance) {
  const metas = document.querySelectorAll('meta[name="theme-color"]');
  metas.forEach((meta) => {
    const media = meta.getAttribute('media') || '';
    let mode;
    if (appearance.mode !== 'system') mode = appearance.mode;
    else mode = media.includes('dark') ? 'dark' : 'light';
    meta.setAttribute('content', themeColorFor(appearance.palette, mode));
  });
}

function applyToDocument(appearance, { animate = false } = {}) {
  const root = document.documentElement;
  if (animate) {
    // Transición suave de colores solo durante el cambio (no permanente: evitaría animar cada
    // hover). La regla global de prefers-reduced-motion en base.css la anula.
    root.classList.add('theme-transition');
    clearTimeout(transitionTimer);
    transitionTimer = setTimeout(() => root.classList.remove('theme-transition'), TRANSITION_MS);
  }
  if (appearance.mode === 'light' || appearance.mode === 'dark') root.setAttribute('data-theme', appearance.mode);
  else root.removeAttribute('data-theme');
  root.setAttribute('data-palette', appearance.palette);
  root.style.colorScheme = appearance.mode === 'system' ? 'light dark' : appearance.mode;
  updateThemeColorMeta(appearance);
  emit('theme:change', { ...appearance, resolved: resolvedMode(appearance.mode) });
}

// En modo 'system', si el SO cambia de claro a oscuro con la app abierta, avisa para que las
// gráficas (que leen tokens al crearse) se vuelvan a dibujar.
function ensureSystemListener() {
  if (systemListenerReady || !window.matchMedia) return;
  systemListenerReady = true;
  const query = window.matchMedia('(prefers-color-scheme: dark)');
  const handler = () => {
    const current = getAppearance();
    if (current.mode === 'system') emit('theme:change', { ...current, resolved: resolvedMode('system') });
  };
  if (query.addEventListener) query.addEventListener('change', handler);
  else if (query.addListener) query.addListener(handler);
}

// ---------- API pública ----------

export function getAppearance() {
  const settings = State.getSettings();
  if (!hasStoredAppearance(settings)) {
    const mirror = readMirror();
    if (mirror) return mirror;
  }
  return appearanceFromSettings(settings);
}

export function setAppearance(partial) {
  const next = normalizeAppearance({ ...getAppearance(), ...partial });
  State.setSettings({ mode: next.mode, theme: next.mode, palette: next.palette });
  writeMirror(next);
  applyToDocument(next, { animate: true });
  return next;
}

export function setMode(mode) { return setAppearance({ mode }); }
export function setPalette(palette) { return setAppearance({ palette }); }

// Compatibilidad con el selector anterior (solo modo).
export function getTheme() { return getAppearance().mode; }
export function setTheme(mode) { return setMode(mode); }

/** ¿El documento guarda alguna preferencia de apariencia? Un documento recién sembrado (usuario
 * nuevo o "Restablecer datos") no trae `mode`/`theme`/`palette`. */
export function hasStoredAppearance(settings = {}) {
  return ['mode', 'theme', 'palette'].some((key) => settings?.[key] !== undefined && settings?.[key] !== null && settings?.[key] !== '');
}

// Bootstrap tras State.init(): si el documento guarda apariencia, manda; si el espejo local
// difiere (otro usuario en este dispositivo, o cambio hecho en otro dispositivo), se actualiza.
// Si el documento NO guarda apariencia (seed nuevo, p. ej. tras "Restablecer datos"), se conserva
// la del espejo de este dispositivo: antes el seed sin preferencias volvía a Índigo/Sistema y
// pisaba el espejo, y tras un restablecimiento la app parecía "el diseño viejo".
// Nunca escribe en el documento: solo lee lo guardado (un documento previo a T9 sigue
// leyéndose vía `theme`); el documento recibe la apariencia la próxima vez que el usuario la
// cambie en Configuración.
export function applyTheme() {
  const mirror = readMirror();
  const appearance = getAppearance();
  if (!sameAppearance(mirror, appearance)) writeMirror(appearance);
  applyToDocument(appearance);
  ensureSystemListener();
  return appearance;
}
