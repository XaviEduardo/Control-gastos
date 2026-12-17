let settings = {};
const writes = [];
export default {
  getSettings: () => settings,
  setSettings: (partial) => { settings = { ...settings, ...partial }; writes.push(partial); },
  __reset: (s) => { settings = s; writes.length = 0; },
  __writes: writes,
};
