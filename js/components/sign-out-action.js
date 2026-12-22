// Cableado real del cierre de sesión (confirmación + StorageService + Supabase Auth). La lógica
// del flujo está en core/sign-out.js; aquí solo se conectan sus dependencias.

import StorageService from '../core/storage.js';
import { signOut } from '../core/auth.js';
import { runSignOut } from '../core/sign-out.js';
import { confirmDialog } from './confirm-dialog.js';
import { showToast } from './toast.js';

export async function requestSignOut() {
  const result = await runSignOut({
    pending: () => StorageService.getPendingChanges(),
    confirm: confirmDialog,
    // Sube lo pendiente antes de salir; sin red, los cambios siguen marcados como pendientes.
    flush: () => StorageService.flush(),
    signOut,
    reload: () => window.location.reload(),
  });
  if (result?.status === 'error') showToast('No se pudo cerrar la sesión. Inténtalo de nuevo.', { type: 'error' });
  return result;
}
