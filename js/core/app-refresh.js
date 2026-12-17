// Antes de una recarga explícita (Restablecer datos, Importar respaldo) se pide al Service Worker
// la versión más reciente de la app. Sin esto, `location.reload()` seguía bajo el SW activo, que
// sirve CSS/JS desde su caché (cache-first, ver sw.js): si había un SW nuevo en "waiting" o la
// caché era de una versión anterior, la app volvía a pintarse con la interfaz vieja.
//
// 1) registration.update() busca un sw.js nuevo.
// 2) Si hay uno esperando (o termina de instalarse a tiempo), se activa (SKIP_WAITING); el
//    `controllerchange` de js/sw-register.js recarga la página.
// 3) Si no hay versión nueva, se pide al SW activo que vuelva a descargar el app shell
//    (REFRESH_SHELL, cache.addAll atómico: si falla, la caché anterior queda intacta).
// Best-effort con tiempo límite: nunca bloquea la recarga ni lanza errores.

const DEFAULT_TIMEOUT_MS = 4000;

function withTimeout(promise, ms, fallback = null) {
  return new Promise((resolve) => {
    let settled = false;
    const timer = setTimeout(() => { if (!settled) { settled = true; resolve(fallback); } }, ms);
    Promise.resolve(promise).then((value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(value);
    }, () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(fallback);
    });
  });
}

function waitInstalled(worker, ms) {
  if (!worker || worker.state === 'installed' || worker.state === 'activated') return Promise.resolve(worker);
  return withTimeout(new Promise((resolve) => {
    worker.addEventListener('statechange', () => {
      if (worker.state === 'installed' || worker.state === 'activated' || worker.state === 'redundant') resolve(worker);
    });
  }), ms);
}

function requestShellRefresh(worker, ms) {
  if (!worker || typeof MessageChannel === 'undefined') return Promise.resolve(false);
  return withTimeout(new Promise((resolve) => {
    const channel = new MessageChannel();
    channel.port1.onmessage = (event) => resolve(Boolean(event.data?.ok));
    worker.postMessage({ type: 'REFRESH_SHELL' }, [channel.port2]);
  }), ms, false);
}

/** @returns {Promise<'unsupported'|'none'|'activated'|'refreshed'|'stale'>} */
export async function refreshAppShell({ timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
  const sw = globalThis.navigator?.serviceWorker;
  if (!sw?.getRegistration) return 'unsupported';
  try {
    const registration = await withTimeout(sw.getRegistration(), timeoutMs);
    if (!registration) return 'none';
    await withTimeout(registration.update?.(), timeoutMs);
    if (registration.installing) await waitInstalled(registration.installing, timeoutMs);
    if (registration.waiting) {
      registration.waiting.postMessage({ type: 'SKIP_WAITING' });
      return 'activated';
    }
    const active = registration.active || sw.controller;
    return (await requestShellRefresh(active, timeoutMs)) ? 'refreshed' : 'stale';
  } catch {
    return 'none';
  }
}
