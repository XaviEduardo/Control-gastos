// Suite auth-sw: detección de enlace de recuperación (js/core/auth-url.js) y recarga del
// Service Worker solo en actualizaciones (js/sw-register.js, script clásico, con navigator falso).
import { isRecoveryUrl } from './js/core/auth-url.js';
let pass = 0; let fail = 0;
function eq(name, actual, expected) {
  const a = JSON.stringify(actual); const e = JSON.stringify(expected);
  if (a === e) pass += 1; else { fail += 1; print(`FAIL ${name} | got ${a} | exp ${e}`); }
}

// ---- isRecoveryUrl ----
eq('hash implícito con type=recovery', isRecoveryUrl('#access_token=abc&expires_in=3600&refresh_token=r&token_type=bearer&type=recovery', ''), true);
eq('hash con type antes', isRecoveryUrl('#type=recovery&access_token=abc', ''), true);
eq('query ?type=recovery', isRecoveryUrl('', '?type=recovery&token_hash=x'), true);
eq('query sin ?', isRecoveryUrl('', 'type=recovery'), true);
eq('login normal (magic link/signup)', isRecoveryUrl('#access_token=abc&type=signup', ''), false);
eq('sin parámetros', isRecoveryUrl('', ''), false);
eq('ruta de la app', isRecoveryUrl('#/gastos', ''), false);
eq('enlace caducado (error)', isRecoveryUrl('#error=access_denied&error_code=otp_expired&type=recovery', ''), false);
eq('PKCE ?code= sin type', isRecoveryUrl('', '?code=123'), false);
eq('valor parecido no cuenta', isRecoveryUrl('#type=recoveryX', ''), false);
eq('codificado', isRecoveryUrl('#access_token=a%2Bb&type=recovery', ''), true);
eq('undefined', isRecoveryUrl(undefined, undefined), false);

// ---- sw-register.js: controllerchange ----
function runSwRegister(initialController) {
  const listeners = {};
  let reloads = 0;
  globalThis.navigator = {
    serviceWorker: {
      controller: initialController,
      addEventListener(type, fn) { (listeners[type] ||= []).push(fn); },
      register() { return { then() { return { catch() {} }; } }; },
    },
  };
  globalThis.window = { location: { reload() { reloads += 1; } } };
  globalThis.document = { getElementById: () => null };
  new Function(read('./js/sw-register.js'))();
  const fire = () => (listeners.controllerchange || []).forEach((fn) => fn());
  return { fire, reloads: () => reloads, setController(c) { globalThis.navigator.serviceWorker.controller = c; } };
}
{
  const first = runSwRegister(null); // primera instalación: clients.claim() dispara controllerchange
  first.setController({});
  first.fire();
  eq('primera instalación no recarga', first.reloads(), 0);
}
{
  const update = runSwRegister({}); // página ya controlada: SW nuevo toma el control
  update.fire();
  update.fire();
  eq('actualización recarga una sola vez', update.reloads(), 1);
}

// ---- app-refresh.js: recarga tras Restablecer datos / Importar trae la versión más reciente ----
{
  globalThis.setTimeout = (fn) => 0; globalThis.clearTimeout = () => {};
  const { refreshAppShell } = await import('./js/core/app-refresh.js');
  globalThis.navigator = {};
  eq('sin SW: unsupported', await refreshAppShell(), 'unsupported');
  const posted = [];
  const waiting = { postMessage: (m) => posted.push(['waiting', m]) };
  let updates = 0;
  globalThis.navigator = { serviceWorker: { getRegistration: async () => ({ update: async () => { updates += 1; }, waiting, installing: null, active: null }) } };
  eq('SW en espera: se activa', await refreshAppShell(), 'activated');
  eq('update() llamado', updates, 1);
  eq('SKIP_WAITING enviado', posted, [['waiting', { type: 'SKIP_WAITING' }]]);
  // Sin versión nueva: el SW activo vuelve a descargar el app shell.
  globalThis.MessageChannel = class { constructor() { this.port1 = {}; this.port2 = { postMessage: (d) => this.port1.onmessage({ data: d }) }; } };
  const active = { postMessage: (m, ports) => { posted.push(['active', m]); ports[0].postMessage({ ok: true }); } };
  globalThis.navigator = { serviceWorker: { getRegistration: async () => ({ update: async () => {}, waiting: null, installing: null, active }) } };
  eq('sin versión nueva: refresca caché', await refreshAppShell(), 'refreshed');
  eq('REFRESH_SHELL enviado', posted.at(-1), ['active', { type: 'REFRESH_SHELL' }]);
  globalThis.navigator = { serviceWorker: { getRegistration: async () => { throw new Error('x'); } } };
  eq('error no lanza', await refreshAppShell(), 'none');
}

// ---- sw.js: mensaje REFRESH_SHELL vuelve a cachear el app shell y responde ----
{
  const handlers = {};
  const cached = [];
  let opened = null;
  globalThis.self = { addEventListener: (t, f) => { handlers[t] = f; }, skipWaiting() {}, location: { origin: 'x' }, clients: { claim() {} } };
  globalThis.caches = { open: async (name) => { opened = name; return { addAll: async (reqs) => { cached.push(...reqs); } }; } };
  globalThis.Request = class { constructor(url, init) { this.url = url; this.cache = init?.cache; } };
  new Function(read('./sw.js'))();
  let reply = null; let waited = null;
  handlers.message({ data: { type: 'REFRESH_SHELL' }, ports: [{ postMessage: (d) => { reply = d; } }], waitUntil: (p) => { waited = p; } });
  await waited;
  eq('REFRESH_SHELL responde ok', reply, { ok: true });
  eq('cachea con la versión actual', /^control-gastos-shell-v\d+$/.test(opened), true);
  eq('cachea el app shell sin caché HTTP', [cached.length > 50, cached.every((r) => r.cache === 'reload')], [true, true]);
  eq('incluye app-refresh.js', cached.some((r) => r.url === './js/core/app-refresh.js'), true);
}

print(`RESULT pass=${pass} fail=${fail}`);
