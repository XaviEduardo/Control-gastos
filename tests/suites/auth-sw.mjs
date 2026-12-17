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

print(`RESULT pass=${pass} fail=${fail}`);
