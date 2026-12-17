// Suite theme: js/theme-boot.js (script clásico) y js/core/theme.js con DOM/localStorage simulados.
import './theme-dom.js';
let pass = 0, fail = 0;
function eq(name, got, exp) {
  const g = JSON.stringify(got), e = JSON.stringify(exp);
  if (g === e) pass++; else { fail++; print('FAIL ' + name + ': got ' + g + ' expected ' + e); }
}
const root = () => document.documentElement;

// ---- theme-boot.js (script clásico) ----
function runBoot() { __resetDom(); (0, eval)(read('./theme-boot.js')); }
runBoot();
eq('boot sin espejo: sin data-theme', root().getAttribute('data-theme'), null);
eq('boot sin espejo: indigo', root().getAttribute('data-palette'), 'indigo');
eq('boot sin espejo: color-scheme', root().style.colorScheme, 'light dark');
eq('boot metas system', __metas.map((m) => m.attrs.content), ['#4F46E5', '#0F1016']);
__store['cg:appearance'] = JSON.stringify({ mode: 'dark', palette: 'oceano' });
runBoot();
eq('boot espejo dark/oceano', [root().getAttribute('data-theme'), root().getAttribute('data-palette'), root().style.colorScheme], ['dark', 'oceano', 'dark']);
eq('boot metas dark', __metas.map((m) => m.attrs.content), ['#0A1118', '#0A1118']);
__store['cg:appearance'] = '{roto';
runBoot();
eq('boot JSON inválido → defecto', [root().getAttribute('data-theme'), root().getAttribute('data-palette')], [null, 'indigo']);
__store['cg:appearance'] = JSON.stringify({ mode: 'neon', palette: 'xx' });
runBoot();
eq('boot valores inválidos → defecto', [root().getAttribute('data-theme'), root().getAttribute('data-palette')], [null, 'indigo']);
eq('boot expone CGBoot', typeof window.CGBoot.arm, 'function');

// ---- theme.js ----
const State = (await import('./core/state.js')).default;
const theme = await import('./core/theme.js');
const { on } = await import('./core/events.js');
const events = [];
on('theme:change', (p) => events.push(p));

eq('normalize defecto', theme.normalizeAppearance({}), { mode: 'system', palette: 'indigo' });
eq('normalize inválido', theme.normalizeAppearance({ mode: 'x', palette: 'y' }), { mode: 'system', palette: 'indigo' });
eq('migración theme→mode', theme.appearanceFromSettings({ theme: 'dark' }), { mode: 'dark', palette: 'indigo' });
eq('mode gana a theme', theme.appearanceFromSettings({ theme: 'dark', mode: 'light', palette: 'violeta' }), { mode: 'light', palette: 'violeta' });

// Bootstrap: documento (previo a T9, solo theme) manda sobre el espejo y lo actualiza, sin escribir el documento.
__resetDom(); __store['cg:appearance'] = JSON.stringify({ mode: 'light', palette: 'grafito' });
State.__reset({ theme: 'dark' });
const applied = theme.applyTheme();
eq('applyTheme devuelve doc', applied, { mode: 'dark', palette: 'indigo' });
eq('applyTheme atributos', [root().getAttribute('data-theme'), root().getAttribute('data-palette'), root().style.colorScheme], ['dark', 'indigo', 'dark']);
eq('applyTheme actualiza espejo', JSON.parse(__store['cg:appearance']), { mode: 'dark', palette: 'indigo' });
eq('applyTheme no escribe documento', State.__writes.length, 0);
eq('applyTheme emite theme:change', events.at(-1), { mode: 'dark', palette: 'indigo', resolved: 'dark' });

// Documento igual al espejo: no reescribe el espejo.
__store['cg:appearance'] = JSON.stringify({ palette: 'indigo', mode: 'dark' });
const before = __store['cg:appearance'];
theme.applyTheme();
eq('espejo igual no se reescribe', __store['cg:appearance'], before);

// setPalette / setMode: guardan en documento (mode + theme + palette), espejo y DOM.
theme.setPalette('esmeralda');
eq('setPalette documento', State.getSettings(), { theme: 'dark', mode: 'dark', palette: 'esmeralda' });
eq('setPalette espejo', JSON.parse(__store['cg:appearance']), { mode: 'dark', palette: 'esmeralda' });
eq('setPalette DOM', root().getAttribute('data-palette'), 'esmeralda');
eq('transición activada', root().classList.contains('theme-transition'), true);
theme.setMode('system');
eq('setMode system quita data-theme', root().getAttribute('data-theme'), null);
eq('setMode system color-scheme', root().style.colorScheme, 'light dark');
eq('setMode documento', [State.getSettings().mode, State.getSettings().theme], ['system', 'system']);
eq('metas system esmeralda', __metas.map((m) => m.attrs.content), ['#047857', '#0B1210']);
__darkOS = true;
theme.setMode('system');
eq('resolved sigue al SO', events.at(-1).resolved, 'dark');
theme.setMode('light');
eq('metas light', __metas.map((m) => m.attrs.content), ['#047857', '#047857']);
theme.setPalette('no-existe');
eq('paleta inválida → indigo', State.getSettings().palette, 'indigo');
eq('compat getTheme', theme.getTheme(), 'light');
theme.setTheme('dark');
eq('compat setTheme', [State.getSettings().mode, root().getAttribute('data-theme')], ['dark', 'dark']);

// Regresión "Restablecer datos vuelve al diseño viejo": un documento sin apariencia (seed nuevo
// tras el reset) conserva la del espejo de este dispositivo y no escribe el documento.
State.__reset({ currency: 'MXN', sidebarCollapsed: false });
__store['cg:appearance'] = JSON.stringify({ mode: 'dark', palette: 'violeta' });
__resetDom();
eq('seed sin apariencia conserva espejo', theme.applyTheme(), { mode: 'dark', palette: 'violeta' });
eq('seed: DOM con espejo', [root().getAttribute('data-theme'), root().getAttribute('data-palette')], ['dark', 'violeta']);
eq('seed: espejo intacto', JSON.parse(__store['cg:appearance']), { mode: 'dark', palette: 'violeta' });
eq('seed: no escribe documento', State.__writes.length, 0);
eq('seed: getAppearance usa espejo', theme.getAppearance(), { mode: 'dark', palette: 'violeta' });
theme.setPalette('oceano');
eq('seed: cambiar paleta conserva modo del espejo', State.getSettings(), { currency: 'MXN', sidebarCollapsed: false, mode: 'dark', theme: 'dark', palette: 'oceano' });
eq('hasStoredAppearance', [theme.hasStoredAppearance({}), theme.hasStoredAppearance({ palette: 'oceano' }), theme.hasStoredAppearance({ theme: 'light' })], [false, true, true]);
// Documento sin apariencia y sin espejo: defecto (system/indigo).
State.__reset({});
delete __store['cg:appearance'];
eq('doc vacío sin espejo → defecto', theme.applyTheme(), { mode: 'system', palette: 'indigo' });
eq('doc vacío sin espejo escribe espejo defecto', JSON.parse(__store['cg:appearance']), { mode: 'system', palette: 'indigo' });
// Documento con apariencia manda sobre el espejo.
State.__reset({ palette: 'grafito' });
__store['cg:appearance'] = JSON.stringify({ mode: 'dark', palette: 'violeta' });
eq('doc con paleta manda', theme.applyTheme(), { mode: 'system', palette: 'grafito' });

// Espejo bloqueado: no lanza.
const saved = globalThis.localStorage;
globalThis.localStorage = { getItem() { throw new Error('bloqueado'); }, setItem() { throw new Error('bloqueado'); } };
let threw = false; try { theme.setPalette('oceano'); theme.applyTheme(); } catch { threw = true; }
eq('localStorage bloqueado no rompe', threw, false);
globalThis.localStorage = saved;

// Paletas: ids esperados y coherencia con theme-boot.
eq('ids de paletas', theme.PALETTES.map((p) => p.id), ['indigo', 'esmeralda', 'oceano', 'atardecer', 'violeta', 'grafito']);
print(`RESULT pass=${pass} fail=${fail}`);
