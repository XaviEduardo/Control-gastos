// Registro del service worker + aviso de nueva versión (ver sw.js). Best-effort: nunca
// bloquea la app si falla. El SW nuevo queda en "waiting" hasta que el usuario pulsa
// "Recargar"; así no se mezclan versiones de archivos en una sesión abierta.

const IS_DEV = ['localhost', '127.0.0.1', '[::1]'].includes(window.location.hostname);

function showUpdateBanner(worker) {
  // En localhost no hay aviso: la versión nueva se activa sola (y la página se recarga una vez).
  if (IS_DEV) { worker.postMessage({ type: 'SKIP_WAITING' }); return; }
  if (document.getElementById('swUpdateBanner')) return;

  const banner = document.createElement('div');
  banner.id = 'swUpdateBanner';
  banner.setAttribute('role', 'status');
  banner.style.cssText = [
    'position:fixed', 'left:50%', 'transform:translateX(-50%)',
    'bottom:calc(env(safe-area-inset-bottom, 0px) + 80px)', 'z-index:2000',
    'display:flex', 'align-items:center', 'gap:12px', 'max-width:calc(100vw - 24px)',
    'padding:10px 14px', 'border-radius:10px', 'font-size:14px',
    'background:var(--color-surface-elevated, #20222D)', 'color:var(--color-text, #F1F2F8)',
    'border:1px solid var(--color-border, #2B2E3B)', 'box-shadow:0 4px 16px rgba(0,0,0,.25)',
  ].join(';');

  const text = document.createElement('span');
  text.textContent = 'Hay una nueva versión disponible.';

  const reload = document.createElement('button');
  reload.type = 'button';
  reload.textContent = 'Recargar';
  reload.style.cssText = 'padding:6px 12px;border:0;border-radius:8px;cursor:pointer;font-weight:600;'
    + 'background:var(--color-primary, #4F46E5);color:var(--color-on-primary, #fff)';
  reload.addEventListener('click', () => {
    reload.disabled = true;
    worker.postMessage({ type: 'SKIP_WAITING' });
  });

  banner.append(text, reload);
  document.body.appendChild(banner);
}

if ('serviceWorker' in navigator) {
  // Recarga una sola vez cuando el SW nuevo toma el control (evita bucles). Solo si la página
  // ya estaba controlada al cargar: en la primera instalación, clients.claim() también dispara
  // `controllerchange` y no hay versión vieja que reemplazar (recargar ahí interrumpía el login).
  const hadController = Boolean(navigator.serviceWorker.controller);
  let reloading = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (reloading || !hadController) return;
    reloading = true;
    window.location.reload();
  });

  navigator.serviceWorker.register('sw.js').then((registration) => {
    // Busca versión nueva al volver a la pestaña (si no, el navegador puede tardar horas en revisar).
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') registration.update().catch(() => {});
    });
    if (registration.waiting && navigator.serviceWorker.controller) {
      showUpdateBanner(registration.waiting);
    }
    registration.addEventListener('updatefound', () => {
      const installing = registration.installing;
      if (!installing) return;
      installing.addEventListener('statechange', () => {
        if (installing.state === 'installed' && navigator.serviceWorker.controller) {
          showUpdateBanner(installing);
        }
      });
    });
  }).catch((error) => {
    console.error('No se pudo registrar el service worker', error);
  });
}
