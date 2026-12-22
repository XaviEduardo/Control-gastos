// Flujo de "Cerrar sesión" compartido por la barra lateral y Configuración. Sin imports: recibe
// sus dependencias (confirmación, subida de pendientes, cierre de sesión, recarga) para poder
// probarse sin DOM ni red. El cableado real vive en components/sign-out-action.js.

const changesText = (n) => `${n} ${n === 1 ? 'cambio' : 'cambios'}`;

/** Texto del diálogo de confirmación. Si hay cambios sin subir, lo advierte antes de salir. */
export function signOutPrompt(pending = 0) {
  const count = Number(pending) || 0;
  const base = 'Saldrás de tu cuenta en este dispositivo.';
  return {
    title: 'Cerrar sesión',
    message: count > 0
      ? `Tienes ${changesText(count)} sin subir a la nube. ${base} Se intentará subirlos antes de salir; si no hay conexión, seguirán guardados en este dispositivo y se subirán cuando vuelvas a entrar.`
      : `${base} Tus datos ya están sincronizados.`,
    confirmText: 'Cerrar sesión',
    danger: count > 0,
  };
}

/** Pide confirmación, sube lo pendiente y cierra sesión.
 * Devuelve 'cancelled' | 'signed-out' | { status: 'error', error }. */
export async function runSignOut({ pending, confirm, flush, signOut, reload }) {
  const accepted = await confirm(signOutPrompt(pending()));
  if (!accepted) return 'cancelled';
  try {
    await flush();
    await signOut();
  } catch (error) {
    return { status: 'error', error };
  }
  reload();
  return 'signed-out';
}
