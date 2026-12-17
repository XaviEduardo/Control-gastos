// Detección PURA (sin DOM ni Supabase) de un enlace de "restablecer contraseña". supabase-js
// (flujo implícito, el predeterminado del cliente vendorizado) vuelve con
// `#access_token=...&type=recovery` y emite PASSWORD_RECOVERY en un setTimeout(0), DESPUÉS de
// que getSession()/INITIAL_SESSION ya resolvieron con la sesión: sin esta detección previa, la
// app entraría sin pedir la contraseña nueva. También acepta `?type=recovery` en la query.
// Un enlace con error (caducado/inválido) no cuenta: no hay sesión con la cual cambiarla.

function parseParams(raw) {
  const params = {};
  String(raw || '').replace(/^[#?]/, '').split('&').forEach((pair) => {
    if (!pair) return;
    const index = pair.indexOf('=');
    const key = index === -1 ? pair : pair.slice(0, index);
    const value = index === -1 ? '' : pair.slice(index + 1);
    try {
      params[decodeURIComponent(key.replace(/\+/g, ' '))] = decodeURIComponent(value.replace(/\+/g, ' '));
    } catch {
      params[key] = value;
    }
  });
  return params;
}

/** true si `hash` o `search` (ej. location.hash / location.search) traen `type=recovery` sin error. */
export function isRecoveryUrl(hash = '', search = '') {
  return [hash, search].some((raw) => {
    const params = parseParams(raw);
    return params.type === 'recovery' && !params.error && !params.error_code;
  });
}
