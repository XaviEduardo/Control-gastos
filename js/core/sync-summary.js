// Texto y tono del estado de sincronización (encabezado de la app y Configuración). Función pura:
// recibe lo que devuelve StorageService.getSyncStatus() y no lee nada por su cuenta.
// tone: 'ok' (todo en la nube o sin cambios por subir), 'pending' (hay cambios que aún solo viven en
// este dispositivo) o 'problem' (requiere atención: conflicto, sesión, pestaña vieja, error).

const changesText = (n) => `${n} ${n === 1 ? 'cambio' : 'cambios'}`;

export function describeSync(sync = {}, { lastUpdatedText = '' } = {}) {
  const pending = Number(sync.pendingChanges) || 0;
  switch (sync.state) {
    case 'syncing':
      return { text: pending > 1 ? `Guardando ${changesText(pending)}…` : 'Guardando…', tone: 'pending' };
    case 'conflict':
      return { text: 'Conflicto de sincronización', tone: 'problem' };
    case 'offline':
      return pending > 0
        ? { text: `Sin conexión · ${changesText(pending)} sin subir`, tone: 'pending' }
        : { text: 'Sin conexión', tone: 'ok' };
    case 'auth':
      return { text: pending > 0 ? `Sesión terminada · ${changesText(pending)} sin subir` : 'Sesión terminada', tone: 'problem' };
    case 'stale':
      return { text: 'Pestaña desactualizada · recarga', tone: 'problem' };
    case 'error':
      return { text: pending > 0 ? `${changesText(pending)} sin subir · se reintentará` : 'Pendiente de nube', tone: 'problem' };
    default:
      if (pending > 0) return { text: `${changesText(pending)} sin subir`, tone: 'pending' };
      return { text: lastUpdatedText ? `Sincronizado ${lastUpdatedText}` : '', tone: 'ok' };
  }
}
