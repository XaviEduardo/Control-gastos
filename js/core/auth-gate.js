// Pantalla de login/recuperar contraseña — bloquea el montaje de la app (app.js) hasta que
// exista una sesión de Supabase "normal" (no de recuperación). Los registros públicos están
// cerrados: no existe alta de cuentas.
// T9 — identidad propia (estilos en css/auth.css): fondo "aurora" animado solo con
// transform/opacity, ilustración SVG original (monedero + tarjeta + monedas + carrito), panel
// de vista previa DECORATIVO (aria-hidden, sin cifras), logo que se dibuja, saludo según la
// hora y tarjeta translúcida. El shell se pinta una vez; al cambiar de vista solo se
// reemplaza el contenido de la tarjeta (transición suave, sin reiniciar animaciones).
// Respeta el modo/paleta del usuario: js/theme-boot.js los aplica antes de pintar.

import {
  getSession, onAuthStateChange, signInWithPassword,
  sendPasswordReset, updatePassword,
} from './auth.js';
import { escapeHtml } from './validators.js';
import { iconMarkup } from '../components/icons.js';
import { hideBootSplash } from './boot-splash.js';
import { isRecoveryUrl } from './auth-url.js';

export { isRecoveryUrl };

// URL capturada al evaluar el módulo: supabase-js limpia `location.hash` durante su
// inicialización asíncrona (después de esta evaluación síncrona del grafo de módulos).
const INITIAL_URL = typeof location === 'undefined'
  ? { hash: '', search: '' }
  : { hash: location.hash, search: location.search };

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
    let recoveryShown = false;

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
      hideBootSplash();
    }

    // Formulario de contraseña nueva (idempotente: la URL y el evento pueden pedirlo ambos).
    function startRecovery() {
      inRecovery = true;
      if (recoveryShown) return;
      recoveryShown = true;
      showAuthScreen();
      renderUpdatePasswordForm(authScreen, async () => {
        inRecovery = false;
        clearRecoveryParams();
        const current = await getSession().catch(() => null);
        if (current) { settle(current); return; }
        recoveryShown = false;
        renderAuthShell(authScreen, 'signIn');
      });
    }

    // Enlace de recuperación: se pide la contraseña nueva ANTES de que getSession()/
    // INITIAL_SESSION puedan dejar pasar a la app (PASSWORD_RECOVERY llega después).
    if (isRecoveryUrl(INITIAL_URL.hash, INITIAL_URL.search)) startRecovery();

    onAuthStateChange((session, event) => {
      if (event === 'PASSWORD_RECOVERY') {
        startRecovery();
        return;
      }
      if (session) settle(session);
    });

    getSession().then((session) => {
      if (session) { settle(session); return; }
      // Enlace caducado/inválido: sin sesión no se puede cambiar la contraseña → login normal.
      inRecovery = false;
      recoveryShown = false;
      showAuthScreen();
      renderAuthShell(authScreen, 'signIn');
    });
  });
}

// Al terminar la recuperación se quita `type=recovery` de la URL (supabase-js ya limpia el hash
// del flujo implícito); así recargar no vuelve a pedir contraseña.
function clearRecoveryParams() {
  if (typeof location === 'undefined' || typeof history === 'undefined') return;
  if (!isRecoveryUrl(location.hash, location.search)) return;
  history.replaceState(history.state, '', location.pathname);
}

// ---------- Helpers de UI ----------

const BENEFITS = [
  ['trending-up', 'Ingresos, gastos y presupuesto'],
  ['cart', 'Tu lista del mandado y precios'],
  ['rotate-ccw', 'Sincronizado en tus dispositivos'],
];

// Saludo contextual según la hora local del dispositivo.
export function greetingForHour(hour) {
  if (hour >= 5 && hour < 12) return 'Buenos días';
  if (hour >= 12 && hour < 19) return 'Buenas tardes';
  return 'Buenas noches';
}

// Logo: monedero que "se dibuja" al cargar (stroke-dashoffset con pathLength=1, ver auth.css).
const LOGO_SVG = `
  <svg class="auth-logo" viewBox="0 0 64 64" width="44" height="44" fill="none" aria-hidden="true">
    <rect class="auth-logo__bg" x="2" y="2" width="60" height="60" rx="18"/>
    <path class="auth-logo__stroke" pathLength="1" d="M15 23a5 5 0 0 1 5-5h22a5 5 0 0 1 5 5v18a5 5 0 0 1-5 5H20a5 5 0 0 1-5-5z"/>
    <path class="auth-logo__stroke auth-logo__stroke--late" pathLength="1" d="M47 28h-7a4 4 0 0 0 0 8h7"/>
    <circle class="auth-logo__dot" cx="40.5" cy="32" r="1.8"/>
  </svg>`;

// Ilustración original: tarjeta + monedero al frente + monedas apiladas + carrito con bolsa.
// Colores por clases (auth.css) para seguir la paleta activa. Decorativa.
const ART_SVG = `
  <svg class="auth-art" viewBox="0 0 320 220" fill="none" aria-hidden="true" focusable="false">
    <ellipse class="auth-art__shadow" cx="150" cy="204" rx="118" ry="10"/>
    <g class="auth-art__float auth-art__float--card">
      <rect class="auth-art__card" x="70" y="30" width="150" height="92" rx="14" transform="rotate(-9 145 76)"/>
      <rect class="auth-art__card-chip" x="88" y="56" width="24" height="18" rx="4" transform="rotate(-9 145 76)"/>
      <rect class="auth-art__card-line" x="88" y="92" width="86" height="7" rx="3.5" transform="rotate(-9 145 76)"/>
    </g>
    <g class="auth-art__float auth-art__float--wallet">
      <rect class="auth-art__wallet" x="52" y="82" width="176" height="112" rx="20"/>
      <path class="auth-art__wallet-flap" d="M52 110c0-15.5 12.5-28 28-28h120c15.5 0 28 12.5 28 28v4H52z"/>
      <rect class="auth-art__clasp" x="184" y="122" width="58" height="38" rx="12"/>
      <circle class="auth-art__clasp-dot" cx="204" cy="141" r="6"/>
      <rect class="auth-art__stitch" x="70" y="170" width="90" height="6" rx="3"/>
    </g>
    <g class="auth-art__float auth-art__float--coins">
      <ellipse class="auth-art__coin-side" cx="270" cy="182" rx="26" ry="9"/>
      <rect class="auth-art__coin-side" x="244" y="166" width="52" height="16"/>
      <ellipse class="auth-art__coin" cx="270" cy="166" rx="26" ry="9"/>
      <rect class="auth-art__coin-side" x="250" y="150" width="52" height="16"/>
      <ellipse class="auth-art__coin" cx="276" cy="150" rx="26" ry="9"/>
    </g>
    <g class="auth-art__float auth-art__float--cart">
      <path class="auth-art__cart" d="M246 40h10l9 44h40l8-30h-52"/>
      <circle class="auth-art__cart-wheel" cx="272" cy="96" r="5"/>
      <circle class="auth-art__cart-wheel" cx="300" cy="96" r="5"/>
      <path class="auth-art__leaf" d="M282 50c0-12 9-20 22-20 0 13-9 21-22 20z"/>
      <path class="auth-art__leaf-vein" d="M283 49c5-5 10-10 17-15"/>
    </g>
    <circle class="auth-art__spark auth-art__spark--a" cx="40" cy="60" r="4"/>
    <circle class="auth-art__spark auth-art__spark--b" cx="236" cy="18" r="3"/>
    <circle class="auth-art__spark auth-art__spark--c" cx="30" cy="150" r="2.5"/>
  </svg>`;

// Panel de vista previa — DECORATIVO (aria-hidden): solo formas, sin cifras que parezcan
// datos reales del usuario.
const PREVIEW_HTML = `
  <div class="auth-preview" aria-hidden="true">
    <div class="auth-preview__card auth-preview__card--ring">
      <svg class="auth-preview__ring" viewBox="0 0 44 44">
        <circle class="auth-preview__ring-track" cx="22" cy="22" r="17"/>
        <circle class="auth-preview__ring-value" cx="22" cy="22" r="17" pathLength="100"/>
      </svg>
      <div class="auth-preview__text">
        <span class="auth-preview__label">Presupuesto</span>
        <span class="auth-preview__line"></span>
      </div>
    </div>
    <div class="auth-preview__card auth-preview__card--bars">
      <span class="auth-preview__label">Semana</span>
      <div class="auth-preview__bars"><i></i><i></i><i></i><i></i><i></i><i></i><i></i></div>
    </div>
    <div class="auth-preview__card auth-preview__card--list">
      <span class="auth-preview__label">Mandado</span>
      <ul class="auth-preview__list">
        <li class="is-done"><span class="auth-preview__check"></span><span class="auth-preview__line"></span></li>
        <li class="is-done"><span class="auth-preview__check"></span><span class="auth-preview__line auth-preview__line--short"></span></li>
        <li><span class="auth-preview__check"></span><span class="auth-preview__line"></span></li>
      </ul>
    </div>
  </div>`;

function brandHtml() {
  const greeting = greetingForHour(new Date().getHours());
  return `
    <section class="auth__brand" aria-labelledby="authBrandName">
      <div class="auth__wordmark">
        ${LOGO_SVG}
        <span class="auth__name" id="authBrandName">Control de Gastos</span>
      </div>
      <div class="auth__intro">
        <p class="auth__greeting">${greeting}</p>
        <p class="auth__headline">Tu dinero y tu mandado, <span class="auth__headline-accent">en orden.</span></p>
        <p class="auth__value">Registra gastos, cuida tu presupuesto y arma la lista del súper en un solo lugar.</p>
      </div>
      <div class="auth__art">
        ${ART_SVG}
        ${PREVIEW_HTML}
      </div>
      <ul class="auth__benefits">
        ${BENEFITS.map(([icon, text]) => `<li><span class="auth__benefit-icon" aria-hidden="true">${iconMarkup(icon, { size: 18 })}</span>${text}</li>`).join('')}
      </ul>
    </section>`;
}

// Mismo shell para todas las vistas. La primera vez pinta todo (fondo, marca, tarjeta); en
// cambios de vista posteriores solo reemplaza el contenido de la tarjeta con una transición y
// mueve el foco al título nuevo (lectores de pantalla). `cardHtml` es markup ya escapado por
// quien lo arma.
function renderShell(container, cardHtml) {
  let card = container.querySelector('.auth__card');
  const isSwap = !!card;
  if (!isSwap) {
    container.innerHTML = `
      <div class="auth">
        <div class="auth__aurora" aria-hidden="true">
          <span class="auth__orb auth__orb--a"></span>
          <span class="auth__orb auth__orb--b"></span>
          <span class="auth__orb auth__orb--c"></span>
        </div>
        <div class="auth__layout">
          ${brandHtml()}
          <main class="auth__main">
            <div class="auth__card"></div>
          </main>
        </div>
      </div>
    `;
    card = container.querySelector('.auth__card');
  }
  card.innerHTML = `<div class="auth__view${isSwap ? ' auth__view--enter' : ''}">${cardHtml}</div>`;
  if (isSwap) card.querySelector('.auth__title')?.focus({ preventScroll: true });
  return card;
}

function fieldWithIcon(icon, inputHtml) {
  return `<div class="input-group"><span class="input-group__icon">${iconMarkup(icon, { size: 18 })}</span>${inputHtml}</div>`;
}

function emailField(id, autocomplete) {
  return `
    <div class="auth-field">
      <label for="${id}">Correo electrónico</label>
      ${fieldWithIcon('mail', `<input type="email" id="${id}" name="email" class="input-group__input" required inputmode="email" autocomplete="${autocomplete}" autocapitalize="none" autocorrect="off" spellcheck="false">`)}
    </div>`;
}

function passwordField(id, label, autocomplete, describedBy = '') {
  return `
    <div class="auth-field">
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
  if (view === 'signIn') renderSignInForm(container, context);
  else if (view === 'forgot') renderForgotPasswordForm(container, context);
  else if (view === 'forgotSent') renderForgotSentView(container, context);
}

function renderSignInForm(container, { email = '' } = {}) {
  const card = renderShell(container, `
    <h1 class="auth__title" tabindex="-1">Inicia sesión</h1>
    <p class="auth__lead">Accede con el correo de tu cuenta.</p>
    <form class="form-grid" id="authForm" novalidate>
      ${emailField('authEmail', 'username')}
      ${passwordField('authPassword', 'Contraseña', 'current-password')}
      ${CAPS_HINT}
      ${ERROR_SLOT}
      <button type="submit" class="btn btn--primary btn--lg btn--block auth__submit">Entrar</button>
    </form>
    <p class="auth__links"><a href="#" id="authForgotLink">¿Olvidaste tu contraseña?</a></p>
  `);

  const form = card.querySelector('#authForm');
  const submitBtn = form.querySelector('button[type="submit"]');
  const emailInput = card.querySelector('#authEmail');
  const passwordInput = card.querySelector('#authPassword');

  emailInput.value = email;
  wirePasswordToggles(card);
  wireCapsLock(passwordInput, card.querySelector('.auth-hint--warn'));
  focusIfFinePointer(emailInput);

  card.querySelector('#authForgotLink').addEventListener('click', (event) => {
    event.preventDefault();
    renderAuthShell(container, 'forgot', { email: emailInput.value });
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

    if (!emailInput.validity.valid) {
      showError(card, 'Revisa el formato del correo electrónico.');
      emailInput.focus();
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

function renderForgotPasswordForm(container, { email = '' } = {}) {
  const card = renderShell(container, `
    <span class="auth__badge" aria-hidden="true">${iconMarkup('rotate-ccw', { size: 22 })}</span>
    <h1 class="auth__title" tabindex="-1">Recuperar contraseña</h1>
    <p class="auth__lead">Te enviaremos un enlace para elegir una contraseña nueva.</p>
    <form class="form-grid" id="forgotForm" novalidate>
      ${emailField('forgotEmail', 'email')}
      ${ERROR_SLOT}
      <button type="submit" class="btn btn--primary btn--lg btn--block auth__submit">Enviar correo</button>
    </form>
    <p class="auth__links"><a href="#" id="backToSignIn">Volver a iniciar sesión</a></p>
  `);

  card.querySelector('#backToSignIn').addEventListener('click', (event) => {
    event.preventDefault();
    renderAuthShell(container, 'signIn', { email: emailInput.value });
  });

  const form = card.querySelector('#forgotForm');
  const submitBtn = form.querySelector('button[type="submit"]');
  const emailInput = card.querySelector('#forgotEmail');
  emailInput.value = email;
  focusIfFinePointer(emailInput);

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    showError(card, '');
    const email = emailInput.value.trim();
    if (!emailInput.validity.valid) {
      showError(card, email ? 'Revisa el formato del correo electrónico.' : 'Escribe tu correo.');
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
    <span class="auth__badge auth__badge--sent" aria-hidden="true">${iconMarkup('mail', { size: 24 })}<span class="auth__badge-check">${iconMarkup('check', { size: 12 })}</span></span>
    <h1 class="auth__title" tabindex="-1">Revisa tu correo</h1>
    <p class="auth__lead">
      Enviamos un enlace de recuperación a <strong class="auth__email">${email ? escapeHtml(email) : 'tu correo'}</strong>. Ábrelo para elegir una contraseña nueva.
    </p>
    <p class="auth__hint-box">¿No llega? Revisa la carpeta de spam o espera un par de minutos.</p>
    <button type="button" class="btn btn--secondary btn--lg btn--block" id="backToSignIn">Volver a iniciar sesión</button>
  `);
  card.querySelector('#backToSignIn').addEventListener('click', () => renderAuthShell(container, 'signIn', { email }));
}

// Vista especial: el usuario llegó desde el link del correo de recuperación. Supabase ya le dio
// una sesión válida (necesaria para poder llamar updateUser) pero NO se le deja entrar a la app
// todavía — primero debe fijar una contraseña nueva. onDone() es lo que hace que
// waitForSession() finalmente resuelva y monte la app.
function renderUpdatePasswordForm(authScreen, onDone) {
  const card = renderShell(authScreen, `
    <span class="auth__badge" aria-hidden="true">${iconMarkup('lock', { size: 22 })}</span>
    <h1 class="auth__title" tabindex="-1">Elige una contraseña nueva</h1>
    <p class="auth__lead">Esto reemplaza tu contraseña anterior.</p>
    <form class="form-grid" id="updatePasswordForm" novalidate>
      ${passwordField('newPassword', 'Contraseña nueva', 'new-password', 'newPasswordHint')}
      <p class="auth-hint" id="newPasswordHint">Mínimo ${MIN_PASSWORD_LENGTH} caracteres.</p>
      ${passwordField('confirmPassword', 'Confirmar contraseña', 'new-password')}
      ${CAPS_HINT}
      ${ERROR_SLOT}
      <button type="submit" class="btn btn--primary btn--lg btn--block auth__submit">Guardar contraseña</button>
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
