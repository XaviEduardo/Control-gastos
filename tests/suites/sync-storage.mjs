// Suite sync-storage: sincronización de js/core/storage.js con Supabase falso en memoria (casos A-H,
// pestaña desactualizada, clear fallido, depuración de copias de conflicto).
// run.sh genera storage_N.js (60 instancias aisladas) a partir de js/core/storage.js.
import { cloud } from './supabaseClient.js';

// ---- entorno falso ----
let timers = []; let tid = 0;
globalThis.setTimeout = (fn, ms) => { tid += 1; timers.push({ id: tid, fn, ms }); return tid; };
globalThis.clearTimeout = (id) => { timers = timers.filter((t) => t.id !== id); };
globalThis.navigator = { onLine: true };
globalThis.console = { error() {}, log: print };
async function settle() { for (let i = 0; i < 200; i += 1) await Promise.resolve(); }
async function runTimers() { await settle(); while (timers.length) { const t = timers.shift(); t.fn(); await settle(); } }

function makeLS() {
  const m = new Map();
  return {
    full: false, m,
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem(k, v) { if (this.full) throw new Error('QuotaExceededError'); m.set(k, String(v)); },
    removeItem: (k) => { m.delete(k); },
    key: (i) => [...m.keys()][i] ?? null,
    get length() { return m.size; },
  };
}
function makeTarget() { const l = {}; return { visibilityState: 'visible', addEventListener(e, f) { (l[e] ||= []).push(f); }, fire(e, ev) { (l[e] || []).forEach((f) => f(ev || {})); } }; }

globalThis.__ctx = {};
let instN = 0;
const devices = {};
function device(name) { return (devices[name] ||= { ls: makeLS() }); }
async function boot(devName, { init = true } = {}) {
  instN += 1;
  const dev = device(devName);
  const ctx = { ls: dev.ls, win: makeTarget(), doc: makeTarget() };
  globalThis.__ctx[instN] = ctx;
  const S = (await import(`./storage_${instN}.js`)).default;
  const ev = await import(`./events_${instN}.js`);
  const events = [];
  ['sync:conflict', 'sync:error', 'sync:auth', 'storage:local-error', 'sync:remote-changed', 'sync:stale'].forEach((t) => ev.on(t, (p) => events.push(t)));
  S.setUserId('u1');
  const seed = () => ({ incomes: [{ id: 's1', amount: 1 }], settings: { currency: 'MXN' } });
  if (init) await S.init(seed); else await S.load();
  await settle();
  return { S, ctx, events, dev };
}
const meta = (dev) => JSON.parse(dev.ls.getItem('control-gastos:meta:u1') || 'null');
const remoteIncomes = () => cloud.rows.get('u1')?.doc.incomes.map((i) => i.id).join(',');
let fails = 0; let passes = 0;
function check(label, cond) { if (cond) passes += 1; else { print(`FAIL ${label}`); fails += 1; } }
function writesIn(from) { return cloud.log.slice(from).filter((o) => o !== 'select').length; }
function reset() { cloud.rows.clear(); cloud.down = false; cloud.session = { user: { id: 'u1' } }; Object.keys(devices).forEach((k) => delete devices[k]); timers = []; }

// ---------- E: primer uso ----------
print('--- E primer uso');
{
  reset();
  const { S, dev } = await boot('laptop');
  await runTimers();
  check('E seed insertado en la nube', remoteIncomes() === 's1');
  check('E dirty=false y base = updated_at remoto', meta(dev).dirty === false && meta(dev).baseUpdatedAt === cloud.rows.get('u1').updated_at);
  check('E estado synced', S.getSyncStatus().state === 'synced');
}

// ---------- debounce ----------
print('--- Debounce');
{
  const { S } = await boot('laptop');
  const from = cloud.log.length;
  for (let i = 0; i < 5; i += 1) S.set('incomes', [...S.get('incomes'), { id: `d${i}` }]);
  check('debounce: estado syncing antes del timer', S.getSyncStatus().state === 'syncing');
  await runTimers();
  check('debounce: 5 cambios = 1 escritura', writesIn(from) === 1);
  check('debounce: sube el más reciente', remoteIncomes() === 's1,d0,d1,d2,d3,d4');
}

// ---------- A: editar offline -> recargar online ----------
print('--- A offline -> recarga online');
{
  reset();
  let { S, dev } = await boot('movil'); await runTimers();
  cloud.down = true;
  S.set('incomes', [...S.get('incomes'), { id: 'off1' }]);
  await runTimers();
  check('A estado offline tras fallo', S.getSyncStatus().state === 'offline');
  check('A dirty persistido', meta(dev).dirty === true);
  check('A nube sin el cambio', remoteIncomes() === 's1');
  cloud.down = false;
  ({ S } = await boot('movil'));
  await runTimers();
  check('A se conserva el cambio local', S.get('incomes').some((i) => i.id === 'off1'));
  check('A se subió a la nube', remoteIncomes() === 's1,off1');
  check('A dirty=false', meta(dev).dirty === false);
}

// ---------- A2: reintento al evento online ----------
print('--- A2 reintento en online');
{
  reset();
  const { S, ctx, dev } = await boot('movil'); await runTimers();
  cloud.down = true;
  S.set('incomes', [...S.get('incomes'), { id: 'off2' }]);
  await runTimers();
  cloud.down = false;
  ctx.win.fire('online');
  await runTimers();
  check('A2 subido tras online', remoteIncomes() === 's1,off2' && meta(dev).dirty === false);
}

// ---------- B: conflicto real en load ----------
print('--- B conflicto (móvil offline, laptop escribe)');
for (const choice of ['local', 'cloud']) {
  reset();
  const lap = await boot('laptop'); await runTimers();
  let mov = await boot('movil'); await runTimers();
  cloud.down = true;
  mov.S.set('incomes', [...mov.S.get('incomes'), { id: 'mov' }]);
  await runTimers();
  cloud.down = false;
  lap.S.set('incomes', [...lap.S.get('incomes'), { id: 'lap' }]);
  await runTimers();
  check(`B(${choice}) laptop subió`, remoteIncomes() === 's1,lap');
  mov = await boot('movil'); await runTimers();
  const c = mov.S.getConflict();
  check(`B(${choice}) conflicto detectado`, mov.S.getSyncStatus().state === 'conflict' && !!c);
  check(`B(${choice}) nube intacta`, remoteIncomes() === 's1,lap');
  const copy = JSON.parse(mov.dev.ls.getItem(c.copyKey));
  check(`B(${choice}) copia local guardada`, copy.doc.incomes.some((i) => i.id === 'mov'));
  check(`B(${choice}) getConflict trae ambas`, c.remoteDoc.incomes.some((i) => i.id === 'lap') && c.localDoc.incomes.some((i) => i.id === 'mov'));
  // durante conflicto: escribir solo local
  const from = cloud.log.length;
  mov.S.set('incomes', [...mov.S.get('incomes'), { id: 'mov2' }]);
  await runTimers();
  check(`B(${choice}) en conflicto no sube`, writesIn(from) === 0 && meta(mov.dev).dirty === true);
  const r = await mov.S.resolveConflict(choice);
  await runTimers();
  if (choice === 'local') {
    check('B(local) nube = dispositivo', remoteIncomes() === 's1,mov,mov2' && r.ok);
    check('B(local) copia guarda versión nube', JSON.parse(mov.dev.ls.getItem(c.copyKey)).doc.incomes.some((i) => i.id === 'lap'));
    check('B(local) dirty=false', meta(mov.dev).dirty === false);
  } else {
    check('B(cloud) pide recarga', r.reload === true);
    check('B(cloud) copia conserva lo local más reciente', JSON.parse(mov.dev.ls.getItem(c.copyKey)).doc.incomes.some((i) => i.id === 'mov2'));
    const after = await boot('movil'); await runTimers();
    check('B(cloud) tras recarga usa nube, sin conflicto', after.S.get('incomes').map((i) => i.id).join(',') === 's1,lap' && after.S.getSyncStatus().state === 'synced');
  }
}

// ---------- B2: conflicto al escribir (ambos online) ----------
print('--- B2 conflicto en escritura');
{
  reset();
  const lap = await boot('laptop'); await runTimers();
  const mov = await boot('movil'); await runTimers();
  lap.S.set('incomes', [...lap.S.get('incomes'), { id: 'lap' }]); await runTimers();
  mov.S.set('incomes', [...mov.S.get('incomes'), { id: 'mov' }]); await runTimers();
  check('B2 conflicto emitido', mov.events.includes('sync:conflict') && mov.S.getSyncStatus().state === 'conflict');
  check('B2 nube conserva laptop', remoteIncomes() === 's1,lap');
}

// ---------- C: red intermitente al arrancar ----------
print('--- C red falla al arrancar');
{
  reset();
  const lap = await boot('laptop'); await runTimers();
  const mov = await boot('movil'); await runTimers();
  lap.S.set('incomes', [...lap.S.get('incomes'), { id: 'lap' }]); await runTimers();
  cloud.down = true;
  const from = cloud.log.length;
  const m2 = await boot('movil'); await runTimers();
  check('C no sube nada', writesIn(from) === 0);
  check('C usa caché', m2.S.get('incomes').map((i) => i.id).join(',') === 's1');
  check('C estado offline', m2.S.getSyncStatus().state === 'offline');
  check('C nube intacta', remoteIncomes() === 's1,lap');
  cloud.down = false;
  m2.ctx.win.fire('online'); await runTimers();
  check('C aviso de cambios remotos al volver', m2.events.includes('sync:remote-changed'));
}

// ---------- D: dos pestañas mismo navegador ----------
print('--- D dos pestañas');
{
  reset();
  const t1 = await boot('laptop'); await runTimers();
  const t2 = await boot('laptop'); await runTimers();
  t1.S.set('incomes', [...t1.S.get('incomes'), { id: 't1' }]); await runTimers();
  t2.S.set('incomes', [...t2.S.get('incomes'), { id: 't2' }]); await runTimers();
  check('D pestaña vieja -> conflicto, no pisa', t2.S.getSyncStatus().state === 'conflict' && remoteIncomes() === 's1,t1');
  const c = t2.S.getConflict();
  check('D ambas versiones recuperables', c.remoteDoc.incomes.some((i) => i.id === 't1') && JSON.parse(t2.dev.ls.getItem(c.copyKey)).doc.incomes.some((i) => i.id === 't2'));
}

// ---------- E2: primer uso offline en equipo nuevo, nube con datos ----------
print('--- E2 seed offline no pisa nube');
{
  reset();
  const lap = await boot('laptop'); await runTimers();
  lap.S.set('incomes', [{ id: 'real' }]); await runTimers();
  cloud.down = true;
  const from = cloud.log.length;
  const nuevo = await boot('nuevo'); await runTimers();
  check('E2 seed local sin subir', writesIn(from) === 0 && meta(nuevo.dev).seedOnly === true);
  cloud.down = false;
  const n2 = await boot('nuevo'); await runTimers();
  check('E2 al recargar online usa la nube sin conflicto', n2.S.get('incomes')[0].id === 'real' && n2.S.getSyncStatus().state === 'synced');
}

// ---------- F: reset y re-seed ----------
print('--- F reset');
{
  reset();
  const a = await boot('laptop'); await runTimers();
  a.S.set('incomes', [{ id: 'x' }]); await runTimers();
  const ok = await a.S.clear();
  check('F clear true, fila borrada', ok && !cloud.rows.has('u1'));
  check('F meta y caché borradas', !a.dev.ls.getItem('control-gastos:meta:u1') && !a.dev.ls.getItem('control-gastos:data:u1'));
  a.S.set('incomes', [{ id: 'tarde' }]); await runTimers();
  check('F escritura tras clear ignorada (congelado)', !cloud.rows.has('u1'));
  const b = await boot('laptop'); await runTimers();
  check('F re-seed tras recarga', remoteIncomes() === 's1' && b.S.get('incomes')[0].id === 's1');
  // otro dispositivo con caché sincronizada ve la fila borrada -> conflicto (no re-sube a ciegas)
  const mov = await boot('movil'); await runTimers();
  await b.S.clear();
  const m2 = await boot('movil'); await runTimers();
  check('F otro dispositivo: nube restablecida -> conflicto', m2.S.getSyncStatus().state === 'conflict' && m2.S.getConflict().remoteDoc === null);
  const r = await m2.S.resolveConflict('cloud');
  const m3 = await boot('movil'); await runTimers();
  check('F elegir nube restablecida -> re-seed', r.reload && remoteIncomes() === 's1');
}

// ---------- G: sesión expirada ----------
print('--- G sesión expirada');
{
  reset();
  const a = await boot('laptop'); await runTimers();
  cloud.session = null;
  a.S.set('incomes', [{ id: 'g' }]); await runTimers();
  check('G estado auth, evento sync:auth, sin sync:error', a.S.getSyncStatus().state === 'auth' && a.events.includes('sync:auth') && !a.events.includes('sync:error'));
  const from = cloud.log.length;
  a.S.set('incomes', [{ id: 'g2' }]); await runTimers();
  check('G no intenta subir más', cloud.log.length === from && meta(a.dev).dirty === true);
  cloud.session = { user: { id: 'u1' } };
  const b = await boot('laptop'); await runTimers();
  check('G tras re-login sube lo pendiente', remoteIncomes() === 'g2');
  // handleSessionEnded (SIGNED_OUT)
  b.S.handleSessionEnded();
  check('G handleSessionEnded -> auth', b.S.getSyncStatus().state === 'auth');
}

// ---------- H: localStorage lleno ----------
print('--- H localStorage lleno');
{
  reset();
  const a = await boot('laptop'); await runTimers();
  a.dev.ls.full = true;
  const ok = a.S.set('incomes', [{ id: 'h' }]);
  a.S.set('incomes', [{ id: 'h2' }]);
  await runTimers();
  const n = a.events.filter((e) => e === 'storage:local-error').length;
  check('H set devuelve false y avisa una vez', ok === false && n === 1);
  check('H aun así sube a la nube', remoteIncomes() === 'h2');
}

// ---------- Respuesta perdida (escritura aplicada, red cae) ----------
print('--- Respuesta perdida');
{
  reset();
  const a = await boot('laptop'); await runTimers();
  cloud.loseResponse = true;
  a.S.set('incomes', [{ id: 'l1' }]); await runTimers();
  check('lost: queda dirty/offline', meta(a.dev).dirty === true && a.S.getSyncStatus().state === 'offline');
  a.S.set('incomes', [{ id: 'l2' }]); await runTimers();
  check('lost: siguiente subida sin falso conflicto', a.S.getSyncStatus().state === 'synced' && remoteIncomes() === 'l2');
  // variante: recarga tras respuesta perdida
  cloud.loseResponse = true;
  a.S.set('incomes', [{ id: 'l3' }]); await runTimers();
  const b = await boot('laptop'); await runTimers();
  check('lost+recarga: sin conflicto, nube = l3', b.S.getSyncStatus().state === 'synced' && remoteIncomes() === 'l3');
}

// ---------- importData forzado ----------
print('--- importData');
{
  reset();
  const lap = await boot('laptop'); await runTimers();
  const mov = await boot('movil'); await runTimers();
  lap.S.set('incomes', [{ id: 'lap' }]); await runTimers();
  const backup = { ...mov.S.exportData(), incomes: [{ id: 'bk' }] };
  mov.S.importData(backup);
  const ok = await mov.S.flush();
  check('import sobrescribe la nube sin conflicto', ok && remoteIncomes() === 'bk' && mov.S.getSyncStatus().state === 'synced');
  // import offline + recarga online -> forceNext persistido
  cloud.down = true;
  mov.S.importData({ ...backup, incomes: [{ id: 'bk2' }] });
  const ok2 = await mov.S.flush();
  lap.S.set('incomes', [{ id: 'lap2' }]); // laptop no puede (down)
  await runTimers();
  cloud.down = false;
  cloud.serverWrite('u1', { ...backup, incomes: [{ id: 'otro' }] });
  const m2 = await boot('movil'); await runTimers();
  check('import offline: flush false; tras recarga se fuerza', ok2 === false && remoteIncomes() === 'bk2' && m2.S.getSyncStatus().state === 'synced');
}

// ---------- Visible: cambios remotos ----------
print('--- visibilitychange');
{
  reset();
  const lap = await boot('laptop'); await runTimers();
  const mov = await boot('movil'); await runTimers();
  lap.S.set('incomes', [{ id: 'v' }]); await runTimers();
  mov.ctx.doc.visibilityState = 'visible';
  mov.ctx.doc.fire('visibilitychange'); await runTimers();
  check('visible: aviso cambios de otro dispositivo', mov.events.includes('sync:remote-changed'));
  // hidden fuerza flush sin esperar debounce
  const from = cloud.log.length;
  lap.S.set('incomes', [{ id: 'v2' }]);
  lap.ctx.doc.visibilityState = 'hidden';
  lap.ctx.doc.fire('visibilitychange');
  await settle();
  check('hidden: flush inmediato', writesIn(from) === 1 && remoteIncomes() === 'v2');
}

// ---------- Pestaña desactualizada (A1): otra pestaña editó offline y se cerró ----------
const tick = (ms = 3) => { const t = Date.now(); while (Date.now() - t < ms) { /* espera */ } };
const cacheIncomes = (dev) => JSON.parse(dev.ls.getItem('control-gastos:data:u1')).incomes.map((i) => i.id).join(',');
const conflictCopies = (dev) => [...dev.ls.m.keys()].filter((k) => k.startsWith('control-gastos:conflict:u1:'));
for (const via of ['evento', 'defensa']) {
  print(`--- Stale (${via})`);
  reset();
  const first = await boot('laptop'); await runTimers();
  const tabB = await boot('laptop'); await runTimers();
  const tabA = await boot('laptop'); await runTimers();
  tick();
  cloud.down = true;
  tabA.S.set('incomes', [...tabA.S.get('incomes'), { id: 'A' }]); await runTimers();
  check(`stale(${via}) A quedó en caché sin subir`, cacheIncomes(tabA.dev) === 's1,A' && meta(tabA.dev).dirty === true);
  const metaBefore = tabA.dev.ls.getItem('control-gastos:meta:u1');
  if (via === 'evento') {
    tabB.ctx.win.fire('storage', { key: 'control-gastos:data:u1' });
    check('stale(evento) B marcada desactualizada', tabB.S.getSyncStatus().state === 'stale' && tabB.events.includes('sync:stale'));
  }
  tabB.S.set('incomes', [...tabB.S.get('incomes'), { id: 'B' }]); await runTimers();
  check(`stale(${via}) B no pisa la caché de A`, cacheIncomes(tabB.dev) === 's1,A');
  check(`stale(${via}) B no pisa la meta de A`, tabB.dev.ls.getItem('control-gastos:meta:u1') === metaBefore);
  check(`stale(${via}) estado stale + aviso`, tabB.S.getSyncStatus().state === 'stale' && tabB.events.includes('sync:stale'));
  const copy = conflictCopies(tabB.dev).map((k) => JSON.parse(tabB.dev.ls.getItem(k)));
  check(`stale(${via}) cambio de B recuperable en copia`, copy.some((c) => c.doc.incomes.some((i) => i.id === 'B')));
  cloud.down = false;
  const from = cloud.log.length;
  tabB.ctx.win.fire('online'); tabB.S.save(); await tabB.S.flush(); await runTimers();
  check(`stale(${via}) B no sube nada`, writesIn(from) === 0);
  const tabC = await boot('laptop'); await runTimers();
  check(`stale(${via}) tras recargar, los cambios de A llegan a la nube`, remoteIncomes() === 's1,A' && tabC.S.getSyncStatus().state === 'synced');
  void first;
}

// ---------- B5: clear() con fallo remoto deja todo intacto ----------
print('--- clear fallido');
{
  reset();
  const a = await boot('laptop'); await runTimers();
  a.S.set('incomes', [{ id: 'keep' }]); await runTimers();
  const metaBefore = a.dev.ls.getItem('control-gastos:meta:u1');
  cloud.down = true;
  const ok = await a.S.clear();
  check('clear fallido devuelve false', ok === false);
  check('clear fallido conserva caché y meta', cacheIncomes(a.dev) === 'keep' && a.dev.ls.getItem('control-gastos:meta:u1') === metaBefore);
  check('clear fallido conserva documento en memoria', a.S.get('incomes').map((i) => i.id).join(',') === 'keep');
  check('clear fallido conserva la nube', remoteIncomes() === 'keep');
  cloud.down = false;
  a.S.set('incomes', [{ id: 'keep' }, { id: 'after' }]); await runTimers();
  check('clear fallido: se puede seguir sincronizando', remoteIncomes() === 'keep,after');
}

// ---------- B1: solo se conservan las 2 copias de conflicto más recientes ----------
print('--- depuración de copias de conflicto');
{
  reset();
  const lap = await boot('laptop'); await runTimers();
  const mov = await boot('movil'); await runTimers();
  ['1000', '2000', '3000'].forEach((ts) => mov.dev.ls.setItem(`control-gastos:conflict:u1:${ts}`, JSON.stringify({ doc: {} })));
  mov.dev.ls.setItem('control-gastos:conflict:otro:1000', '{}');
  lap.S.set('incomes', [{ id: 'lap' }]); await runTimers();
  mov.S.set('incomes', [{ id: 'mov' }]); await runTimers();
  const c = mov.S.getConflict();
  const keys = conflictCopies(mov.dev);
  check('copias: quedan 2 del usuario', keys.length === 2);
  check('copias: se conserva la nueva y la más reciente anterior', keys.includes(c.copyKey) && keys.includes('control-gastos:conflict:u1:3000'));
  check('copias: no toca las de otro usuario', mov.dev.ls.getItem('control-gastos:conflict:otro:1000') === '{}');
}

print(`RESULT pass=${passes} fail=${fails}`);
