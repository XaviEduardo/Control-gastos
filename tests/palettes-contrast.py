#!/usr/bin/env python3
"""Contraste AA de las paletas de color, leyendo css/variables.css (Indigo, defecto) y
css/themes.css (resto). Verifica texto >= 4.5:1, boton >= 4.5:1, graficas/foco >= 3:1 y que los
dos bloques oscuros de cada paleta (media query + data-theme="dark") sean identicos. Tambien
comprueba que js/theme-boot.js (THEME_COLORS) coincida con primary claro / bg oscuro del CSS.
Uso: python3 tests/palettes-contrast.py [raiz-del-repo]   (sale con 1 si algo falla)
"""
import os
import re
import sys

ROOT = sys.argv[1] if len(sys.argv) > 1 else os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
ROOT = os.path.abspath(ROOT)


def read(rel):
    with open(os.path.join(ROOT, rel), encoding='utf-8') as fh:
        return fh.read()


def rules(css):
    """[(selector, {--var: valor})] de todas las reglas planas (incluye las anidadas en @media)."""
    css = re.sub(r'/\*.*?\*/', '', css, flags=re.S)
    out = []
    for m in re.finditer(r'([^{}]+)\{([^{}]*)\}', css):
        sel = ' '.join(m.group(1).split())
        decls = dict((k.strip(), v.strip()) for k, v in re.findall(r'(--[\w-]+)\s*:\s*([^;]+);', m.group(2)))
        out.append((sel, decls))
    return out


def merged(rs, selector):
    res = {}
    for sel, decls in rs:
        if sel == selector:
            res.update(decls)
    return res


def resolve(tokens, name, depth=0):
    v = tokens.get(name)
    if v is None:
        return None
    m = re.fullmatch(r'var\((--[\w-]+)\)', v)
    if m and depth < 5:
        return resolve(tokens, m.group(1), depth + 1)
    return v


def parse(c, under=None):
    c = c.strip()
    if c.startswith('#'):
        if len(c) == 4:
            c = '#' + ''.join(ch * 2 for ch in c[1:])
        return tuple(int(c[i:i + 2], 16) for i in (1, 3, 5))
    if c.startswith('rgba'):
        r, g, b, a = [float(x) for x in c[c.index('(') + 1:c.rindex(')')].split(',')]
        base = parse(under)
        return tuple(round(a * v + (1 - a) * u) for v, u in zip((r, g, b), base))
    raise ValueError('color no soportado: ' + c)


def lum(rgb):
    def ch(v):
        v /= 255
        return v / 12.92 if v <= 0.03928 else ((v + 0.055) / 1.055) ** 2.4
    r, g, b = (ch(v) for v in rgb)
    return 0.2126 * r + 0.7152 * g + 0.0722 * b


def ratio(a, b):
    la, lb = lum(a), lum(b)
    return (max(la, lb) + 0.05) / (min(la, lb) + 0.05)


FIELDS = dict(primary='--color-primary', hover='--color-primary-hover', soft='--color-primary-soft',
              strong='--color-primary-strong', on='--color-on-primary', focus='--color-focus', accent='--color-accent',
              bg='--color-bg', surface='--color-surface', elevated='--color-surface-elevated',
              secondary='--color-surface-secondary', border='--color-border', text='--color-text',
              text2='--color-text-secondary', muted='--color-text-muted', c5='--chart-5', c6='--chart-6',
              c7='--chart-7', c8='--chart-8', success='--color-success', warning='--color-warning',
              danger='--color-danger')

variables = rules(read('css/variables.css'))
themes = rules(read('css/themes.css'))
errors = []
checked = 0

base_light = merged(variables, ':root')
base_dark_media = merged(variables, ':root:not([data-theme="light"])')
base_dark_explicit = merged(variables, ':root[data-theme="dark"]')

palettes = {'indigo': (base_light, base_dark_media, base_dark_explicit)}
ids = sorted(set(re.findall(r':root\[data-palette="([\w-]+)"\]', ' '.join(s for s, _ in themes))))
for pid in ids:
    sel = ':root[data-palette="%s"]' % pid
    palettes[pid] = (merged(themes, sel), merged(themes, sel + ':not([data-theme="light"])'),
                     merged(themes, sel + '[data-theme="dark"]'))
if len(palettes) != 6:
    errors.append('se esperaban 6 paletas (indigo + 5), hay %d: %s' % (len(palettes), sorted(palettes)))

THEME_BOOT = {}
boot = read('js/theme-boot.js')
for pid, a, b in re.findall(r"(\w+):\s*\['(#[0-9A-Fa-f]{6})',\s*'(#[0-9A-Fa-f]{6})'\]", boot):
    THEME_BOOT[pid] = (a.upper(), b.upper())


def tokens_for(pid, mode):
    light, dmedia, dexp = palettes[pid]
    if mode == 'light':
        t = dict(base_light)
        t.update(light if pid != 'indigo' else {})
    else:
        t = dict(base_light)
        t.update(base_dark_explicit)
        if pid != 'indigo':
            t.update(light)
            t.update(dexp)
    return t


def checks(t):
    g = lambda k: resolve(t, FIELDS[k])
    for k in FIELDS:
        if g(k) is None:
            raise KeyError('falta token ' + FIELDS[k])
    S, B, S2, E = (parse(g(k)) for k in ('surface', 'bg', 'secondary', 'elevated'))
    soft = parse(g('soft'), g('surface'))
    c = lambda k: parse(g(k))
    out = []
    for k in ('text', 'text2', 'muted'):
        for nm, bgc in (('bg', B), ('surface', S), ('secondary', S2), ('elevated', E)):
            out.append((f'{k}/{nm}', ratio(c(k), bgc), 4.5))
    out += [('on/primary', ratio(c('on'), c('primary')), 4.5), ('on/hover', ratio(c('on'), c('hover')), 4.5),
            ('primary/surface', ratio(c('primary'), S), 4.5), ('primary/bg', ratio(c('primary'), B), 4.5),
            ('primary/soft', ratio(c('primary'), soft), 4.5), ('text/soft', ratio(c('text'), soft), 4.5),
            ('white/strong', ratio((255, 255, 255), c('strong')), 4.5), ('focus/surface', ratio(c('focus'), S), 3.0),
            ('on/danger', ratio(c('on'), c('danger')), 4.5), ('on/success', ratio(c('on'), c('success')), 4.5),
            ('bg/text(toast)', ratio(B, c('text')), 4.5)]
    for k in ('success', 'warning', 'danger'):
        out.append((f'{k}/surface', ratio(c(k), S), 4.5))
        out.append((f'{k}/bg', ratio(c(k), B), 4.5))
    for k in ('primary', 'success', 'warning', 'danger', 'c5', 'c6', 'c7', 'c8', 'accent'):
        out.append((f'chart {k}/surface', ratio(c(k), S), 3.0))
    return out


for pid, (light, dmedia, dexp) in palettes.items():
    # Los dos bloques oscuros deben ser identicos (drift entre media query y data-theme="dark").
    if dmedia != dexp:
        diff = sorted(k for k in set(dmedia) | set(dexp) if dmedia.get(k) != dexp.get(k))
        errors.append(f'{pid}: bloques oscuros (media vs data-theme) difieren en {diff}')
    for mode in ('light', 'dark'):
        try:
            res = checks(tokens_for(pid, mode))
        except KeyError as exc:
            errors.append(f'{pid} {mode}: {exc}')
            continue
        for name, got, need in res:
            checked += 1
            if got < need:
                errors.append(f'{pid} {mode} {name}: {got:.2f} < {need}')
        print(f'{pid:10s} {mode:5s} minTexto {min(r[1] for r in res if r[2] == 4.5):.2f} '
              f'minGrafico {min(r[1] for r in res if r[2] == 3.0):.2f}')
    # theme-boot.js: color de barra del navegador = primary claro / bg oscuro.
    if pid not in THEME_BOOT:
        errors.append(f'{pid}: ausente en THEME_COLORS de js/theme-boot.js')
    else:
        want = (resolve(tokens_for(pid, 'light'), '--color-primary').upper(),
                resolve(tokens_for(pid, 'dark'), '--color-bg').upper())
        checked += 1
        if THEME_BOOT[pid] != want:
            errors.append(f'{pid}: theme-boot {THEME_BOOT[pid]} != css {want}')
for pid in THEME_BOOT:
    if pid not in palettes:
        errors.append(f'{pid}: en theme-boot.js pero sin CSS')

for e in errors:
    print('FAIL', e)
fails = len(errors)
print(f'RESULT pass={checked - fails if checked >= fails else 0} fail={fails}')
sys.exit(1 if fails else 0)
