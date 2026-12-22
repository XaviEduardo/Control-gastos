const VOID = new Set(['input','br','img','hr','meta','link']);
const kebab = (s) => s.replace(/[A-Z]/g, (m) => '-' + m.toLowerCase());
class El {
  constructor(tag) { this.tagName = tag.toUpperCase(); this.children = []; this.parentElement = null; this.attrs = {}; this._text = ''; this.listeners = {}; this.style = {}; this.checked = false; this.disabled = false; this.hidden = false; this.value = ''; this.open = false;
    const self = this;
    this.dataset = new Proxy({}, { get: (_, k) => self.attrs['data-' + kebab(String(k))], set: (_, k, v) => { self.attrs['data-' + kebab(String(k))] = String(v); return true; }, deleteProperty: (_, k) => { delete self.attrs['data-' + kebab(String(k))]; return true; } });
    this.classList = { add: (...c) => c.forEach((x) => { const s = this._cls(); s.add(x); this._setCls(s); }), remove: (...c) => c.forEach((x) => { const s = this._cls(); s.delete(x); this._setCls(s); }), toggle: (x, on) => { const s = this._cls(); const v = on === undefined ? !s.has(x) : on; v ? s.add(x) : s.delete(x); this._setCls(s); return v; }, contains: (x) => this._cls().has(x) };
  }
  _cls() { return new Set((this.attrs.class || '').split(/\s+/).filter(Boolean)); }
  _setCls(s) { this.attrs.class = [...s].join(' '); }
  get className() { return this.attrs.class || ''; } set className(v) { this.attrs.class = v; }
  get id() { return this.attrs.id || ''; } set id(v) { this.attrs.id = v; }
  set type(v) { this.attrs.type = v; } get type() { return this.attrs.type; }
  set href(v) { this.attrs.href = v; }
  setAttribute(k, v) { this.attrs[k] = String(v); if (k === 'value') this.value = String(v); }
  getAttribute(k) { return this.attrs[k] ?? null; }
  removeAttribute(k) { delete this.attrs[k]; }
  hasAttribute(k) { return k in this.attrs; }
  get firstElementChild() { return this.children[0] || null; }
  _detach() { if (this.parentElement) { const p = this.parentElement; p.children.splice(p.children.indexOf(this), 1); this.parentElement = null; } }
  appendChild(c) { if (typeof c === 'string') { const t = new El('#text'); t._text = c; c = t; } c._detach(); c.parentElement = this; this.children.push(c); return c; }
  append(...cs) { cs.forEach((c) => this.appendChild(c)); }
  prepend(c) { c._detach(); c.parentElement = this; this.children.unshift(c); }
  replaceChildren(...cs) { this.children = []; cs.forEach((c) => this.appendChild(c)); }
  remove() { this._detach(); }
  before(n) { const p = this.parentElement; if (!p) return; n._detach(); p.children.splice(p.children.indexOf(this), 0, n); n.parentElement = p; }
  after(n) { const p = this.parentElement; if (!p) return; n._detach(); p.children.splice(p.children.indexOf(this) + 1, 0, n); n.parentElement = p; }
  replaceWith(n) { const p = this.parentElement; if (!p) return; n._detach(); const i = p.children.indexOf(this); p.children[i] = n; n.parentElement = p; this.parentElement = null; }
  get isConnected() { let n = this; while (n.parentElement) n = n.parentElement; return n === globalThis.document.body; }
  contains(n) { while (n) { if (n === this) return true; n = n.parentElement; } return false; }
  get textContent() { return this.tagName === '#TEXT' ? this._text : this.children.map((c) => c.textContent).join(''); }
  set textContent(v) { this.children = []; if (v !== '' && v != null) { const t = new El('#text'); t._text = String(v); this.appendChild(t); } }
  set innerHTML(html) { this.children = []; parseInto(this, String(html)); }
  get innerHTML() { return '[html]'; }
  insertAdjacentHTML(_, html) { parseInto(this, html); }
  addEventListener(t, fn) { (this.listeners[t] ||= []).push(fn); }
  dispatchEvent(ev) { ev.target ||= this; let n = this; do { (n.listeners[ev.type] || []).forEach((fn) => fn(ev)); n = ev.bubbles ? n.parentElement : null; } while (n); return true; }
  click() { if (this.tagName === 'INPUT' && this.attrs.type === 'checkbox') { this.checked = !this.checked; this.dispatchEvent({ type: 'click', bubbles: true, preventDefault() {} }); this.dispatchEvent({ type: 'change', bubbles: true }); return; } this.dispatchEvent({ type: 'click', bubbles: true, preventDefault() {}, stopPropagation() {} }); }
  focus() { globalThis.document.activeElement = this; }
  get all() { const out = []; const walk = (n) => n.children.forEach((c) => { if (c.tagName !== '#TEXT') { out.push(c); walk(c); } }); walk(this); return out; }
  querySelectorAll(sel) { return this.all.filter((e) => sel.split(',').some((s) => matches(e, s.trim(), this))); }
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
  closest(sel) { let n = this; while (n && n.tagName) { if (matches(n, sel, null)) return n; n = n.parentElement; } return null; }
  getBoundingClientRect() { return { top: 0, bottom: 0, left: 0, right: 0 }; }
}
function parseCompound(c) {
  const m = { tag: null, classes: [], attrs: [], id: null };
  c = c.replace(/#([\w-]+)/, (_, i) => { m.id = i; return ''; });
  c.replace(/^([a-zA-Z]+)/, (_, t) => { m.tag = t.toUpperCase(); return ''; })
   .replace(/\.([\w-]+)/g, (_, x) => { m.classes.push(x); return ''; })
   .replace(/\[([\w-]+)(?:="([^"]*)")?\]/g, (_, k, v) => { m.attrs.push([k, v]); return ''; });
  return m;
}
function matchOne(e, m) { if (m.id && e.attrs.id !== m.id) return false; if (m.tag && e.tagName !== m.tag) return false; const cl = e._cls(); if (!m.classes.every((c) => cl.has(c))) return false; return m.attrs.every(([k, v]) => (v === undefined ? k in e.attrs : e.attrs[k] === v)); }
function matches(e, sel, scope) {
  const parts = sel.trim().split(/\s+/).map(parseCompound);
  if (!matchOne(e, parts[parts.length - 1])) return false;
  let n = e.parentElement;
  for (let i = parts.length - 2; i >= 0; i--) { while (n && n !== scope && !matchOne(n, parts[i])) n = n.parentElement; if (!n || n === scope) return false; n = n.parentElement; }
  return true;
}
function parseInto(root, html) {
  const re = /<!--[\s\S]*?-->|<\/([a-zA-Z0-9]+)\s*>|<([a-zA-Z0-9]+)((?:\s+[\w-:]+(?:="[^"]*")?)*)\s*(\/?)>|([^<]+)/g;
  let cur = root, m;
  while ((m = re.exec(html))) {
    if (m[1]) { if (cur !== root) cur = cur.parentElement; }
    else if (m[2]) { const el = new El(m[2]); (m[3] || '').replace(/([\w-:]+)(?:="([^"]*)")?/g, (_, k, v) => { el.attrs[k] = v ?? ''; if (k === 'selected' ) el.selected = true; if (k === 'value') el.value = v; return ''; }); cur.appendChild(el); if (!m[4] && !VOID.has(m[2].toLowerCase())) cur = el; }
    else if (m[5] && m[5].trim()) { const t = new El('#text'); t._text = m[5]; cur.appendChild(t); }
  }
}
const body = new El('body');
globalThis.document = { body, activeElement: null, documentElement: { clientWidth: 360, clientHeight: 640 }, createElement: (t) => new El(t), addEventListener() {}, removeEventListener() {}, querySelectorAll: (s) => body.querySelectorAll(s), querySelector: (s) => body.querySelector(s), getElementById: (id) => body.all.find((e) => e.id === id) || null };
globalThis.window = globalThis; globalThis.HTMLElement = El; globalThis.Event = class { constructor(t) { this.type = t; } };
globalThis.CSS = { escape: (s) => s }; globalThis.requestAnimationFrame = (f) => f(); globalThis.localStorage = { getItem() { return null; }, setItem() {} };
globalThis.__timers = []; globalThis.setTimeout = (f) => { __timers.push(f); return 0; };
if (typeof clearTimeout === "undefined") globalThis.clearTimeout = () => {};
globalThis.location = { hash: '' };
globalThis.addEventListener=()=>{}; globalThis.FormData=class{constructor(f){this.f=f;} get(n){return this.f.querySelector('[name="'+n+'"]')?.value??null;}};
