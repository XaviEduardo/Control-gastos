function makeEl(attrs = {}) {
  const a = { ...attrs };
  const classes = new Set();
  return {
    attrs: a, style: {},
    setAttribute(k, v) { a[k] = String(v); }, getAttribute(k) { return k in a ? a[k] : null; },
    removeAttribute(k) { delete a[k]; }, hasAttribute(k) { return k in a; },
    classList: { add: (c) => classes.add(c), remove: (c) => classes.delete(c), contains: (c) => classes.has(c) },
  };
}
globalThis.__store = {};
globalThis.__darkOS = false;
globalThis.__metas = [makeEl({ name: 'theme-color', media: '(prefers-color-scheme: light)' }), makeEl({ name: 'theme-color', media: '(prefers-color-scheme: dark)' })];
globalThis.window = globalThis;
globalThis.localStorage = {
  getItem: (k) => (k in __store ? __store[k] : null),
  setItem: (k, v) => { __store[k] = String(v); },
  removeItem: (k) => { delete __store[k]; },
};
globalThis.matchMedia = (q) => ({ matches: q.includes('dark') ? __darkOS : false, addEventListener() {} });
globalThis.document = {
  documentElement: makeEl(),
  querySelectorAll: (sel) => (sel.includes('theme-color') ? __metas : []),
  getElementById: () => null,
};
globalThis.setTimeout = (fn) => 0;
globalThis.clearTimeout = () => {};
globalThis.__resetDom = () => { document.documentElement = makeEl(); __metas.forEach((m) => delete m.attrs.content); };
