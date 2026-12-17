// Reemplazo en memoria de js/core/state.js (run.sh lo copia sobre js/core/state.js del directorio temporal).
let state = { settings: {} };
function reset(s) { state = { settings: {}, ...s }; }
function getState() { return state; }
function getCollection(n) { return state[n] || []; }
function setCollection(n, d) { state[n] = d; }
function getSettings() { return state.settings; }
function setSettings(p) { state.settings = { ...state.settings, ...p }; }
export default { reset, getState, getCollection, setCollection, getSettings, setSettings };
