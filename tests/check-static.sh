#!/usr/bin/env bash
# tests/check-static.sh - chequeo estatico: imports relativos con nombres, sintaxis (jsc),
# consistencia del Service Worker y git diff --check. Funciona desde cualquier directorio.
# Imprime "RESULT pass=N fail=M" y sale con 1 si hay algun fallo.
set -uo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
cd "$ROOT"
JSC="${JSC:-/System/Library/Frameworks/JavaScriptCore.framework/Versions/A/Helpers/jsc}"
[ -x "$JSC" ] || JSC="$(command -v jsc || true)"
PASS=0; FAIL=0
ok() { PASS=$((PASS + 1)); echo "OK   $1"; }
bad() { FAIL=$((FAIL + 1)); echo "FAIL $1"; }

# 1) Imports relativos: el archivo existe y exporta los nombres importados.
out="$(python3 -I - <<'PY'
import re,os
files=[os.path.join(d,f) for d,_,fs in os.walk('js') for f in fs if f.endswith('.js') and 'vendor' not in d]
src={f:open(f,encoding='utf-8').read() for f in files}; ex={}
for f,s in src.items():
    n=set(re.findall(r'export\s+(?:async\s+)?(?:function|const|let|class)\s+(\w+)',s))
    for m in re.finditer(r'export\s*\{([^}]*)\}',s):
        for x in m.group(1).split(','):
            x=x.strip().split(' as ')[-1].strip()
            if x:n.add(x)
    if re.search(r'export\s+default',s):n.add('default')
    ex[f]=n
bad=[]
for f,s in src.items():
    for m in re.finditer(r"import\s+([^;]*?)\s+from\s+'(\.[^']+)'",s,re.S):
        sp,p=m.group(1),m.group(2); t=os.path.normpath(os.path.join(os.path.dirname(f),p))
        if t not in src: bad.append(f"{f}: no existe {p}");continue
        d=re.match(r'^(\w+)\s*(?:,|$)',sp.strip())
        if d and 'default' not in ex[t]: bad.append(f"{f}: {t} sin default")
        nm=re.search(r'\{([^}]*)\}',sp)
        if nm:
            for x in nm.group(1).split(','):
                x=x.strip().split(' as ')[0].strip()
                if x and x not in ex[t]: bad.append(f"{f}: '{x}' no exportado por {t}")
print("\n".join(bad))
print(f"::count {len(files)}")
PY
)"
count="$(printf '%s\n' "$out" | sed -n 's/^::count //p')"
problems="$(printf '%s\n' "$out" | grep -v '^::count' | sed '/^$/d' || true)"
[ "${count:-0}" -gt 0 ] || problems="no se encontraron archivos js"
if [ -z "$problems" ]; then ok "imports relativos ($count archivos)"; else bad "imports:"; printf '%s\n' "$problems" | sed 's/^/     /'; fi

# 2) Sintaxis de modulos con jsc (theme-boot.js y sw-register.js son scripts clasicos).
if [ -n "$JSC" ] && [ -x "$JSC" ]; then
  TMPF="$(mktemp "${TMPDIR:-/tmp}/cg-syntax.XXXXXX")"; trap 'rm -f "$TMPF"' EXIT
  while IFS= read -r f; do
    printf "try{checkModuleSyntax(read('%s'))}catch(e){print('SYNTAX ERR %s => '+e)}\n" "$f" "$f"
  done < <(find js -name '*.js' -not -path 'js/vendor/*' -not -name 'theme-boot.js' -not -name 'sw-register.js' | sort) > "$TMPF"
  printf "try{checkModuleSyntax(read('sw.js'))}catch(e){print('SYNTAX ERR sw.js => '+e)}\n" >> "$TMPF"
  printf "try{new Function(read('js/theme-boot.js'))}catch(e){print('SYNTAX ERR js/theme-boot.js => '+e)}\n" >> "$TMPF"
  synt="$("$JSC" "$TMPF" 2>&1 || true)"
  if [ -z "$synt" ]; then ok "sintaxis (jsc)"; else bad "sintaxis:"; printf '%s\n' "$synt" | sed 's/^/     /'; fi
else
  bad "sintaxis: jsc no disponible"
fi

# 3) Service Worker: cada ruta de APP_SHELL existe y cada .js/.css de js/ y css/ esta listado.
sw_bad=""
while IFS= read -r f; do [ -e "$f" ] || sw_bad="$sw_bad
     SW referencia archivo inexistente: $f"; done < <(grep -o "'\./[^']*'" sw.js | tr -d "'")
while IFS= read -r f; do grep -q "'\./$f'" sw.js || sw_bad="$sw_bad
     fuera de APP_SHELL: $f"; done < <(find js css \( -name '*.js' -o -name '*.css' \) -not -path 'js/vendor/*' | sort)
grep -q "CACHE_NAME *=" sw.js || sw_bad="$sw_bad
     sw.js sin CACHE_NAME"
if [ -z "$sw_bad" ]; then ok "service worker consistente ($(grep -m1 'CACHE_NAME *=' sw.js | tr -s ' '))"; else bad "service worker:$sw_bad"; fi

# 3b) Zoom accesible: el viewport no debe bloquear el zoom.
if grep -qiE 'user-scalable *= *(no|0)|maximum-scale' index.html; then bad "viewport bloquea zoom (user-scalable/maximum-scale)"; else ok "viewport sin bloqueo de zoom"; fi

# 4) Espacios en blanco / marcadores de conflicto en cambios sin commitear.
if dif="$(git diff --check 2>&1)"; then ok "git diff --check"; else bad "git diff --check:"; printf '%s\n' "$dif" | head -15 | sed 's/^/     /'; fi

echo "RESULT pass=$PASS fail=$FAIL"
[ "$FAIL" -eq 0 ]
