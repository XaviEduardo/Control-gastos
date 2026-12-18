// Migración guiada (iniciada por el usuario desde Configuración > Almacenamiento) entre los dos
// modos de almacenamiento: documento JSON (app_data) ↔ tablas relacionales (schema-tables.sql).
// Todo ocurre en la sesión del propio usuario bajo RLS (nunca service_role) y es reintentable:
// las subidas son upserts idempotentes y los catálogos usan ids deterministas.
//
// Reglas de seguridad:
// - Exige respaldo descargado, tablas existentes y un estado consolidado (sin cambios sin subir,
//   conflictos ni pestaña desactualizada).
// - VERIFICA antes de cambiar nada: conteo por colección, sumas de montos y comparación completa
//   del documento reconstruido. Si algo no coincide NO cambia el modo y devuelve el detalle.
// - La fila JSON de app_data nunca se borra al migrar (queda como respaldo de solo lectura).
// `storage` es StorageService (se recibe por parámetro: la persistencia local es suya).

import { supabase } from './supabaseClient.js';
import * as TableBackend from './table-backend.js';
import { canonicalJson, COLLECTION_KEYS } from './table-mapping.js';

export const NO_TABLES_MESSAGE = 'Las tablas no existen. Ejecuta supabase/schema-tables.sql en el SQL Editor de Supabase y vuelve a intentar.';

const SWITCH_MESSAGES = {
  'no-user': 'No hay una sesión activa.',
  'no-doc': 'Todavía no se han cargado tus datos.',
  stale: 'Esta pestaña está desactualizada. Recarga la aplicación e inténtalo de nuevo.',
  conflict: 'Hay un conflicto de sincronización pendiente. Resuélvelo antes de cambiar el modo de almacenamiento.',
  auth: 'La sesión terminó. Vuelve a iniciar sesión e inténtalo de nuevo.',
  pending: 'Hay cambios sin subir a la nube. Conéctate a internet y espera a que se sincronicen.',
};

function fail(code, message, details = []) {
  return { ok: false, code, message, details };
}

function failFromError(error) {
  if (error?.isMissingRelation) return fail('no-tables', NO_TABLES_MESSAGE);
  if (error?.isAuthError) return fail('auth', SWITCH_MESSAGES.auth);
  return fail('error', `No se pudo completar la operación: ${error?.message || 'error desconocido'}.`);
}

/** Problemas que impedirían migrar: elementos sin id o ids repetidos dentro de una colección. */
export function findDocumentProblems(doc) {
  const problems = [];
  COLLECTION_KEYS.forEach((key) => {
    const items = doc?.[key];
    if (items === undefined) return;
    if (!Array.isArray(items)) { problems.push(`${key}: no es una lista.`); return; }
    const seen = new Set();
    items.forEach((item, index) => {
      if (!item || typeof item !== 'object' || item.id === undefined || item.id === null || item.id === '') {
        problems.push(`${key}[${index}]: elemento sin id.`);
      } else if (seen.has(String(item.id))) {
        problems.push(`${key}: id repetido (${item.id}).`);
      } else {
        seen.add(String(item.id));
      }
    });
  });
  return problems;
}

/** Compara conteos y sumas (centavos) esperados vs leídos, más el documento completo. */
export function verifyAgainstTables(doc, userId, loaded) {
  const expected = TableBackend.summarizeDocument(doc, userId);
  const actual = TableBackend.summarizeRows(loaded.rows);
  const problems = [];
  COLLECTION_KEYS.forEach((key) => {
    if (expected.counts[key] !== actual.counts[key]) {
      problems.push(`${key}: documento ${expected.counts[key]} filas, tablas ${actual.counts[key]}.`);
    }
    if (expected.cents[key] !== undefined && expected.cents[key] !== actual.cents[key]) {
      problems.push(`${key}: suma de montos documento ${(expected.cents[key] / 100).toFixed(2)}, tablas ${((actual.cents[key] || 0) / 100).toFixed(2)}.`);
    }
  });
  problems.push(...TableBackend.compareDocuments(doc, loaded.doc));
  return { problems, counts: expected.counts, cents: expected.cents };
}

/** JSON → tablas. Devuelve { ok, counts } o { ok:false, code, message, details }. */
export async function migrateToTables({ storage, userId, backupDownloaded, onProgress = () => {} }) {
  if (!backupDownloaded) {
    return fail('backup', 'Descarga primero un respaldo de tus datos; sin respaldo no se puede migrar.');
  }
  if (storage.getStorageMode() === 'tables') return fail('already', 'Tus datos ya están en tablas.');
  try {
    onProgress('Comprobando que las tablas existan…');
    const check = await TableBackend.checkTables(userId);
    if (!check.ok) return fail('no-tables', NO_TABLES_MESSAGE, check.missing);

    onProgress('Sincronizando el último estado…');
    const prep = await storage.prepareModeSwitch();
    if (!prep.ok) return fail(prep.code, SWITCH_MESSAGES[prep.code] || 'No se puede migrar en este momento.');
    const doc = prep.doc;
    const docProblems = findDocumentProblems(doc);
    if (docProblems.length) return fail('invalid-doc', 'Tus datos tienen elementos que no se pueden migrar.', docProblems);

    onProgress('Subiendo datos a las tablas…');
    // Parte de lo que ya hubiera en las tablas (intento previo): solo se suben diferencias.
    const existing = await TableBackend.loadAll(userId);
    await TableBackend.pushDiff(userId, existing.doc, doc);
    await TableBackend.seedCatalogs(userId, doc);

    onProgress('Verificando conteos y sumas…');
    const loaded = await TableBackend.loadAll(userId);
    const verification = verifyAgainstTables(doc, userId, loaded);
    if (verification.problems.length) {
      return fail('verify', 'La verificación no coincidió. No se cambió el modo; tus datos siguen intactos.', verification.problems);
    }
    // Si hubo ediciones durante la migración, no se cambia el modo (se podría perder esa edición).
    const current = storage.exportData();
    if (canonicalJson(current) !== canonicalJson(doc)) {
      return fail('changed', 'Hubo cambios mientras se migraba. No se cambió el modo; vuelve a intentarlo sin editar datos.');
    }

    onProgress('Activando el modo tablas…');
    await TableBackend.writeMeta(userId, {
      storage_mode: 'tables',
      migrated_at: new Date().toISOString(),
      doc_version: doc.version,
      counts: verification.counts,
    });
    storage.completeModeSwitch('tables');
    return { ok: true, counts: verification.counts, cents: verification.cents };
  } catch (error) {
    console.error('migrateToTables: falló', error);
    return failFromError(error);
  }
}

/** Tablas → JSON: reconstruye el documento desde las tablas, lo verifica, lo escribe en app_data
 * (que se conservó) y solo entonces cambia storage_mode a 'json'. */
export async function revertToJson({ storage, userId, onProgress = () => {} }) {
  if (storage.getStorageMode() !== 'tables') return fail('not-tables', 'Tus datos ya están en modo JSON.');
  try {
    onProgress('Sincronizando el último estado…');
    const prep = await storage.prepareModeSwitch();
    if (!prep.ok) return fail(prep.code, SWITCH_MESSAGES[prep.code] || 'No se puede cambiar en este momento.');

    onProgress('Reconstruyendo el documento desde las tablas…');
    const loaded = await TableBackend.loadAll(userId);
    if (loaded.empty) return fail('verify', 'Las tablas están vacías; no se cambió el modo.');
    const rebuilt = { ...loaded.doc, version: prep.doc.version, lastUpdated: new Date().toISOString() };
    const problems = TableBackend.compareDocuments(prep.doc, rebuilt);
    if (problems.length) {
      return fail('verify', 'El documento reconstruido no coincide con tus datos. No se cambió el modo.', problems);
    }

    onProgress('Guardando el documento JSON…');
    const { error: writeError, status } = await supabase.from('app_data')
      .upsert({ user_id: userId, doc: rebuilt, updated_at: new Date().toISOString() }, { onConflict: 'user_id' });
    if (writeError) throw Object.assign(new Error(writeError.message), writeError, { status });
    const { data, error: readError } = await supabase.from('app_data').select('doc').eq('user_id', userId).maybeSingle();
    if (readError) throw new Error(readError.message);
    const stored = TableBackend.compareDocuments(prep.doc, data?.doc || {});
    if (!data || stored.length) {
      return fail('verify', 'El documento JSON guardado no coincide. No se cambió el modo.', stored);
    }

    onProgress('Activando el modo JSON…');
    await TableBackend.writeMeta(userId, { storage_mode: 'json' });
    storage.completeModeSwitch('json');
    return { ok: true };
  } catch (error) {
    console.error('revertToJson: falló', error);
    return failFromError(error);
  }
}
