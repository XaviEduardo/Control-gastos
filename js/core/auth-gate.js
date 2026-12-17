// Pantalla de login/recuperar contraseña — bloquea el montaje de la app (app.js) hasta que
// exista una sesión de Supabase "normal" (no de recuperación). Los registros públicos están
// cerrados: no existe alta de cuentas. Markup reutiliza .card, .form-grid, .btn (ver base.css) +
// el set de iconos compartido (js/components/icons.js), sin librerías ni patrones nuevos.

import {
  getSession, onAuthStateChange, signInWithPassword,
  sendPasswordReset, updatePassword,
} from './auth.js';
import { escapeHtml } from './validators.js';
import { iconMarkup } from '../components/icons.js';

const MIN_PASSWORD_LENGTH = 6; // mínimo que exige Supabase

// Mensajes crudos de Supabase (en inglés) traducidos a algo consistente con el resto de la app
// (100% en español). Si no hay traducción conocida, se muestra el mensaje original — nunca se
// oculta un error real por no tener traducción.
const ERROR_TRANSLATIONS = [
  [/invalid login credentials/i, 'Correo o contraseña incorrectos.'],
  [/password should be at least/i, 'La contraseña debe tener al menos 6 caracteres.'],
  [/email not confirmed/i, 'Debes confirmar tu correo antes de entrar — revisa tu bandeja de entrada.'],
  [/unable to validate email address/i, 'Ese correo no parece válido.'],
  [/rate limit/i, 'Demasiados intentos — espera un momento antes de volver a intentar.'],
  [/failed to fetch|network/i, 'No hay conexión. Revisa tu internet e inténtalo de nuevo.'],
];

function translateError(error) {
  const message = error?.message || 'No se pudo completar la operación.';
  const match = ERROR_TRANSLATIONS.find(([pattern]) => pattern.test(message));
  return match ? match[1] : message;
}

// Resuelve con la sesión activa en cuanto existe una — ya sea porque el usuario ya tenía sesión
// guardada, o porque acaba de iniciar/crear sesión desde el formulario. El evento especial
// 'PASSWORD_RECOVERY' (usuario llegó desde el link de "¿Olvidaste tu contraseña?") NO resuelve
// la promesa — primero se le pide fijar una contraseña nueva, y solo entonces se deja pasar.
export function waitForSession(authScreen, appShell) {
  return new Promise((resolve) => {
    let settled = false;
    let inRecovery = false;

    function settle(session) {
      if (settled || inRecovery) return;
      settled = true;
      authScreen.classList.add('hidden');
      authScreen.innerHTML = '';
      appShell.classList.remove('hidden');
      resolve(session);
    }

    function showAuthScreen() {
      appShell.classList.add('hidden');
      authScreen.classList.remove('hidden');
    }

    onAuthStateChange((session, event) => {
      if (event === 'PASSWORD_RECOVERY') {
        inRecovery = true;
        showAuthScreen();
        renderUpdatePasswordForm(authScreen, () => {
          inRecovery = false;
          settle(session);
        });
        return;
      }
      if (session) settle(session);
    });

    getSession().then((session) => {
      if (session) { settle(session); return; }
      showAuthScreen();
      renderAuthShell(authScreen, 'signIn');
    });
  });
}

// ---------- Helpers de UI ----------

const BENEFITS = [
  ['trending-up', 'Gastos e ingresos'],
  ['cart', 'Mandado y precios'],
  ['rotate-ccw', 'Sincronizado en la nube'],
];

// Mismo shell para todas las vistas: marca (+ beneficios en laptop) y tarjeta. `cardHtml` es
// markup ya escapado por quien lo arma.
function renderShell(container, cardHtml) {
  container.innerHTML = `
    <div class="auth-screen__layout">
      <aside class="auth-screen__aside">
        <div class="auth-screen__brand">
          <span class="auth-screen__logo" aria-hidden="true">${iconMarkup('wallet', { size: 26 })}</span>
          <p class="auth-screen__name">Control de Gastos</p>
          <p class="auth-screen__tagline">Tus finanzas y tu mandado</p>
        </div>
        <ul class="auth-screen__benefits">
          ${BENEFITS.map(([icon, text]) => `<li><span class="auth-screen__benefit-icon" aria-hidden="true">${iconMarkup(icon, { size: 18 })}</span>${text}</li>`).join('')}
        </ul>
      </aside>
      <main class="auth-screen__main">
        <div class="auth-screen__card card">${cardHtml}</div>
      </main>
    </div>
  `;
  return container.querySelector('.auth-screen__card');
}

function fieldWithIcon(icon, inputHtml) {
  return `<div class="input-group"><span class="input-group__icon">${iconMarkup(icon, { size: 18 })}</span>${inputHtml}</div>`;
}

function emailField(id, autocomplete) {
  return `
    <div>
      <label for="${id}">Correo</label>
      ${fieldWithIcon('mail', `<input type="email" id="${id}" name="email" class="input-group__input" required inputmode="email" autocomplete="${autocomplete}" autocapitalize="none" autocorrect="off" spellcheck="false">`)}
    </div>`;
}

function passwordField(id, label, autocomplete, describedBy = '') {
  return `
    <div>
      <label for="${id}">${label}</label>
      <div class="input-group input-group--password">
        <span class="input-group__icon">${iconMarkup('lock', { size: 18 })}</span>
        <input type="password" id="${id}" name="${id}" class="input-group__input" required minlength="${MIN_PASSWORD_LENGTH}" autocomplete="${autocomplete}" autocapitalize="none" spellcheck="false"${describedBy ? ` aria-describedby="${describedBy}"` : ''}>
        <button type="button" class="input-group__toggle" data-toggle-for="${id}" aria-pressed="false" aria-label="Mostrar contraseña">${iconMarkup('eye', { size: 16 })}</button>
      </div>
    </div>`;
}

// Slot de error SIEMPRE presente en el DOM (role=alert) para que los lectores de pantalla
// anuncien el texto al insertarse. Nunca toca los campos: el correo escrito se conserva.
const ERROR_SLOT = '<div class="auth-error-slot" role="alert" aria-live="assertive"></div>';

function showError(card, message) {
  const slot = card.querySelector('.auth-error-slot');
  slot.innerHTML = '';
  if (!message) return;
  const p = document.createElement('p');
  p.className = 'auth-error';
  p.textContent = message;
  slot.appendChild(p);
}

function wirePasswordToggles(card) {
  card.querySelectorAll('[data-toggle-for]').forEach((toggle) => {
    const input = card.querySelector(`#${toggle.dataset.toggleFor}`);
    toggle.addEventListener('click', () => {
      const show = input.type === 'password';
      input.type = show ? 'text' : 'password';
      toggle.innerHTML = iconMarkup(show ? 'eye-off' : 'eye', { size: 16 });
      toggle.setAttribute('aria-pressed', String(show));
      toggle.setAttribute('aria-label', show ? 'Ocultar contraseña' : 'Mostrar contraseña');
    });
  });
}

// Aviso "Bloq Mayús activado" bajo un campo de contraseña (elemento .auth-hint--warn).
function wireCapsLock(input, hintEl) {
  const update = (event) => {
    const on = !!event.getModifierState?.('CapsLock');
    hintEl.classList.toggle('hidden', !on);
  };
  input.addEventListener('keydown', update);
  input.addEventListener('keyup', update);
  input.addEventListener('blur', () => hintEl.classList.add('hidden'));
}

const CAPS_HINT = '<p class="auth-hint auth-hint--warn hidden" role="status">Bloq Mayús activado</p>';

function setBusy(button, busy, label) {
  button.disabled = busy;
  if (busy) button.setAttribute('aria-busy', 'true');
  else button.removeAttribute('aria-busy');
  button.textContent = label;
}

// Autofocus solo con puntero fino (laptop): en móvil abriría el teclado a la fuerza.
function focusIfFinePointer(el) {
  if (el && window.matchMedia?.('(pointer: fine)').matches) el.focus();
}

// ---------- Vistas ----------

function renderAuthShell(container, view, context) {
  if (view === 'signIn') renderSignInForm(container);
  else if (view === 'forgot') renderForgotPasswordForm(container);
  else if (view === 'forgotSent') renderForgotSentView(container, context);
}

function renderSignInForm(container) {
  const card = renderShell(container, `
    <h1 class="card-title">Bienvenido de nuevo</h1>
    <p class="text-secondary auth-lead mb-md">Inicia sesión para ver tus finanzas y tu mandado.</p>
    <form class="form-grid" id="authForm" novalidate>
      ${emailField('authEmail', 'username')}
      ${passwordField('authPassword', 'Contraseña', 'current-password')}
      ${CAPS_HINT}
      ${ERROR_SLOT}
      <button type="submit" class="btn btn--primary btn--lg btn--block">Entrar</button>
    </form>
    <p class="auth-screen__links"><a href="#" id="authForgotLink">¿Olvidaste tu contraseña?</a></p>
    <p class="auth-screen__note">El registro está cerrado.</p>
  `);

  const form = card.querySelector('#authForm');
  const submitBtn = form.querySelector('button[type="submit"]');
  const emailInput = card.querySelector('#authEmail');
  const passwordInput = card.querySelector('#authPassword');

  wirePasswordToggles(card);
  wireCapsLock(passwordInput, card.querySelector('.auth-hint--warn'));
  focusIfFinePointer(emailInput);

  card.querySelector('#authForgotLink').addEventListener('click', (event) => {
    event.preventDefault();
    renderAuthShell(container, 'forgot');
  });

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    showError(card, '');
    const email = emailInput.value.trim();
    const password = passwordInput.value;
    if (!email || !password) {
      showError(card, 'Escribe tu correo y tu contraseña.');
      (email ? passwordInput : emailInput).focus();
      return;
    }

    setBusy(submitBtn, true, 'Entrando…');
    try {
      await signInWithPassword(email, password);
      // onAuthStateChange (registrado en waitForSession) resuelve la promesa y monta la app
      // en cuanto Supabase confirme la sesión — no hace falta hacer nada más aquí.
    } catch (error) {
      showError(card, translateError(error));
    } finally {
      setBusy(submitBtn, false, 'Entrar');
    }
  });
}

function renderForgotPasswordForm(container) {
  const card = renderShell(container, `
    <h1 class="card-title">Recuperar contraseña</h1>
    <p class="text-secondary auth-lead mb-md">Te mandamos un correo con un link para elegir una contraseña nueva.</p>
    <form class="form-grid" id="forgotForm" novalidate>
      ${emailField('forgotEmail', 'email')}
      ${ERROR_SLOT}
      <button type="submit" class="btn btn--primary btn--lg btn--block">Enviar correo</button>
    </form>
    <p class="auth-screen__links"><a href="#" id="backToSignIn">Volver a iniciar sesión</a></p>
  `);

  card.querySelector('#backToSignIn').addEventListener('click', (event) => {
    event.preventDefault();
    renderAuthShell(container, 'signIn');
  });

  const form = card.querySelector('#forgotForm');
  const submitBtn = form.querySelector('button[type="submit"]');
  const emailInput = card.querySelector('#forgotEmail');
  focusIfFinePointer(emailInput);

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    showError(card, '');
    const email = emailInput.value.trim();
    if (!email) {
      showError(card, 'Escribe tu correo.');
      emailInput.focus();
      return;
    }
    setBusy(submitBtn, true, 'Enviando…');
    try {
      await sendPasswordReset(email);
      renderAuthShell(container, 'forgotSent', { email });
    } catch (error) {
      showError(card, translateError(error));
      setBusy(submitBtn, false, 'Enviar correo');
    }
  });
}

function renderForgotSentView(container, { email } = {}) {
  const card = renderShell(container, `
    <h1 class="card-title">Revisa tu correo</h1>
    <p class="text-secondary auth-lead mb-md">
      Mandamos un link de recuperación a <strong>${email ? escapeHtml(email) : 'tu correo'}</strong>. Ábrelo para elegir una contraseña nueva.
    </p>
    <button type="button" class="btn btn--secondary btn--lg btn--block" id="backToSignIn">Volver a iniciar sesión</button>
  `);
  card.querySelector('#backToSignIn').addEventListener('click', () => renderAuthShell(container, 'signIn'));
}

// Vista especial: el usuario llegó desde el link del correo de recuperación. Supabase ya le dio
// una sesión válida (necesaria para poder llamar updateUser) pero NO se le deja entrar a la app
// todavía — primero debe fijar una contraseña nueva. onDone() es lo que hace que
// waitForSession() finalmente resuelva y monte la app.
function renderUpdatePasswordForm(authScreen, onDone) {
  const card = renderShell(authScreen, `
    <h1 class="card-title">Elige una contraseña nueva</h1>
    <p class="text-secondary auth-lead mb-md">Esto reemplaza tu contraseña anterior.</p>
    <form class="form-grid" id="updatePasswordForm" novalidate>
      ${passwordField('newPassword', 'Contraseña nueva', 'new-password', 'newPasswordHint')}
      <p class="auth-hint" id="newPasswordHint">Mínimo ${MIN_PASSWORD_LENGTH} caracteres.</p>
      ${passwordField('confirmPassword', 'Confirmar contraseña', 'new-password')}
      ${CAPS_HINT}
      ${ERROR_SLOT}
      <button type="submit" class="btn btn--primary btn--lg btn--block">Guardar contraseña</button>
    </form>
  `);

  const form = card.querySelector('#updatePasswordForm');
  const submitBtn = form.querySelector('button[type="submit"]');
  const passwordInput = card.querySelector('#newPassword');
  const confirmInput = card.querySelector('#confirmPassword');
  const lengthHint = card.querySelector('#newPasswordHint');
  const capsHint = card.querySelector('.auth-hint--warn');

  wirePasswordToggles(card);
  wireCapsLock(passwordInput, capsHint);
  wireCapsLock(confirmInput, capsHint);
  focusIfFinePointer(passwordInput);

  passwordInput.addEventListener('input', () => {
    const ok = passwordInput.value.length >= MIN_PASSWORD_LENGTH;
    lengthHint.classList.toggle('auth-hint--ok', ok);
    lengthHint.textContent = ok
      ? `Longitud correcta (${passwordInput.value.length} caracteres).`
      : `Mínimo ${MIN_PASSWORD_LENGTH} caracteres (llevas ${passwordInput.value.length}).`;
  });

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    showError(card, '');
    const password = passwordInput.value;
    if (password.length < MIN_PASSWORD_LENGTH) {
      showError(card, `La contraseña debe tener al menos ${MIN_PASSWORD_LENGTH} caracteres.`);
      passwordInput.focus();
      return;
    }
    if (password !== confirmInput.value) {
      showError(card, 'Las contraseñas no coinciden.');
      confirmInput.focus();
      return;
    }
    setBusy(submitBtn, true, 'Guardando…');
    try {
      await updatePassword(password);
      onDone();
    } catch (error) {
      showError(card, translateError(error));
      setBusy(submitBtn, false, 'Guardar contraseña');
    }
  });
}
