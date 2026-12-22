#!/usr/bin/env bash
# tests/run.sh - runner unico de pruebas de Control de Gastos (macOS, sin Node).
#
# Uso:
#   bash tests/run.sh              # todas las suites
#   bash tests/run.sh <suite>...   # una o varias (ver lista abajo)
#   bash tests/run.sh --list       # lista las suites
# Se puede invocar desde cualquier directorio. Sale con codigo != 0 si algo falla.
#
# Como funciona: crea un directorio temporal (mktemp), copia ahi js/ (sin vendor/), reemplaza
# js/core/state.js por un mock en memoria (tests/mocks/state.mock.js), extrae migrateV7ToV8 de
# storage.js, genera las 60 instancias aisladas de storage.js para la suite de sincronizacion
# (como el antiguo gen.sh) y ejecuta cada suite con JavaScriptCore (jsc -m). Nada se escribe en
# el repo ni en localStorage real; el directorio temporal se borra al terminar.
# Cada suite imprime una linea "RESULT pass=N fail=M"; el runner exige RESULT y exit code 0.
#
# Suites: finance-recurrence (TZ: America/New_York, America/Mexico_City, UTC, Australia/Sydney),
#   movement-series (mismas TZ), movements-view (mismas TZ), migration-v8, settings-units-products, import-document, grocery-catalog, grocery-builder-shopping,
#   grocery-builder-shopping-ui, ui-components, period-views (Mexico_City, UTC), header-controls, budget-plan (Mexico_City, UTC), theme, sync-storage, table-mapping, table-backend,
#   table-storage, migrate-to-tables, auth-sw,
#   palettes-contrast (python3, lee css/), check-static (tests/check-static.sh).
# Variables: JSC=<ruta de jsc> para sobreescribir; VERBOSE=1 imprime la salida completa de cada suite.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
JSC="${JSC:-/System/Library/Frameworks/JavaScriptCore.framework/Versions/A/Helpers/jsc}"
[ -x "$JSC" ] || JSC="$(command -v jsc || true)"
TZS="America/New_York America/Mexico_City UTC Australia/Sydney"

# nombre | directorio de trabajo (relativo al temporal) | archivo | zonas horarias ("-" = una sola)
SUITES="
finance-recurrence|.|finance-recurrence.mjs|$TZS
movement-series|.|movement-series.mjs|$TZS
movements-view|.|movements-view.mjs|$TZS
chart-summary|.|chart-summary.mjs|-
migration-v8|.|migration-v8.mjs|-
settings-units-products|.|settings-units-products.mjs|-
import-document|.|import-document.mjs|-
grocery-catalog|.|grocery-catalog.mjs|-
comparison-ui|.|comparison-ui.mjs|-
price-history|.|price-history.mjs|-
grocery-builder-shopping|.|grocery-builder-shopping.mjs|-
grocery-builder-shopping-ui|.|grocery-builder-shopping-ui.mjs|-
ui-components|.|ui-components.mjs|-
period-views|.|period-views.mjs|America/Mexico_City UTC
header-controls|.|header-controls.mjs|-
calendar-payments|.|calendar-payments.mjs|-
budget-plan|.|budget-plan.mjs|America/Mexico_City UTC
theme|theme|theme.mjs|-
sync-storage|sync|sync-storage.mjs|-
table-mapping|.|table-mapping.mjs|-
table-backend|sync|table-backend.mjs|-
table-storage|sync|table-storage.mjs|-
migrate-to-tables|sync|migrate-to-tables.mjs|-
auth-sw|.|auth-sw.mjs|-
"
EXTRA="palettes-contrast check-static"

if [ "${1:-}" = "--list" ]; then
  echo "$SUITES" | awk -F'|' 'NF>1{print $1}'; for e in $EXTRA; do echo "$e"; done; exit 0
fi
WANT=("$@")
wanted() { [ ${#WANT[@]} -eq 0 ] && return 0; local w; for w in "${WANT[@]}"; do [ "$w" = "$1" ] && return 0; done; return 1; }

# Valida nombres pedidos.
if [ ${#WANT[@]} -gt 0 ]; then
  for w in "${WANT[@]}"; do
    echo "$SUITES $EXTRA" | tr '|' '\n' | tr ' ' '\n' | grep -qx -- "$w" || { echo "suite desconocida: $w (usa --list)"; exit 2; }
  done
fi

TMP="$(mktemp -d "${TMPDIR:-/tmp}/cg-tests.XXXXXX")"
trap 'rm -rf "$TMP"' EXIT
W="$TMP/w"
mkdir -p "$W"

prepare() {
  # js/ sin vendor + mock de State
  cp -R "$ROOT/js" "$W/js"
  cp "$ROOT/sw.js" "$W/sw.js"
  rm -rf "$W/js/vendor"
  cp "$SCRIPT_DIR/mocks/state.mock.js" "$W/js/core/state.js"
  cp "$SCRIPT_DIR/mocks/minidom.mjs" "$SCRIPT_DIR/mocks/theme-dom.js" "$SCRIPT_DIR/mocks/rich-doc.mjs" "$W/"
  cp "$SCRIPT_DIR"/suites/*.mjs "$W/"
  # migrateV7ToV8 y migrateV8ToV9 extraidas tal cual de storage.js
  { echo "import { defaultUnits } from './js/core/default-units.js';"
    awk '/^function migrateV7ToV8\(doc\) \{/,/^}/' "$ROOT/js/core/storage.js"
    awk '/^function migrateV8ToV9\(doc\) \{/,/^}/' "$ROOT/js/core/storage.js"
    echo 'export { migrateV7ToV8, migrateV8ToV9 };'; } > "$W/migration.mjs"
  # theme: theme.js/events.js reales + State falso + theme-boot.js clasico
  mkdir -p "$W/theme/core"
  cp "$ROOT/js/core/theme.js" "$ROOT/js/core/events.js" "$W/theme/core/"
  cp "$SCRIPT_DIR/mocks/theme-state.mock.js" "$W/theme/core/state.js"
  cp "$ROOT/js/theme-boot.js" "$SCRIPT_DIR/mocks/theme-dom.js" "$W/theme/"
  cp "$SCRIPT_DIR/suites/theme.mjs" "$W/theme/"
  # sync: 60 copias aisladas de storage.js con localStorage/window/document inyectados
  mkdir -p "$W/sync"
  cp "$ROOT/js/core/id.js" "$ROOT/js/core/default-units.js" "$W/sync/"
  cp "$SCRIPT_DIR/mocks/supabase-fake.js" "$W/sync/supabaseClient.js"
  cp "$SCRIPT_DIR/suites/sync-storage.mjs" "$SCRIPT_DIR/suites/table-backend.mjs" "$SCRIPT_DIR/suites/table-storage.mjs" "$SCRIPT_DIR/suites/migrate-to-tables.mjs" "$SCRIPT_DIR/mocks/rich-doc.mjs" "$W/sync/"
  cp "$ROOT/js/core/table-mapping.js" "$ROOT/js/core/table-backend.js" "$ROOT/js/core/migrate-to-tables.js" "$W/sync/"
  cp "$ROOT/supabase/schema-tables.sql" "$W/schema-tables.sql"
  local n
  for n in $(seq 1 60); do
    { echo "const __ctx = globalThis.__ctx[$n]; const __ls = __ctx.ls; const __win = __ctx.win; const __doc = __ctx.doc;"
      sed -e "s#'./events.js'#'./events_$n.js'#" \
        -e "s/localStorage/__ls/g" \
        -e "s/typeof window/typeof __win/g; s/typeof document/typeof __doc/g" \
        -e "s/window\./__win./g; s/document\.addEventListener/__doc.addEventListener/g; s/document\.visibilityState/__doc.visibilityState/g" \
        "$ROOT/js/core/storage.js"; } > "$W/sync/storage_$n.js"
    cp "$ROOT/js/core/events.js" "$W/sync/events_$n.js"
  done
}

TOTAL_FAIL=0
LINES=""
record() { # $1 etiqueta, $2 pass, $3 fail, $4 estado
  LINES="${LINES}$(printf '%-34s %-5s pass=%-5s fail=%s' "$1" "$4" "$2" "$3")
"
  [ "$4" = "OK" ] || TOTAL_FAIL=$((TOTAL_FAIL + 1))
}

run_jsc() { # $1 etiqueta, $2 cwd, $3 archivo, $4 TZ ("-" = por defecto)
  local out rc=0 res p f
  if [ "$4" = "-" ]; then
    out="$(cd "$2" && "$JSC" -m "$3" 2>&1)" || rc=$?
  else
    out="$(cd "$2" && TZ="$4" "$JSC" -m "$3" 2>&1)" || rc=$?
  fi
  res="$(printf '%s\n' "$out" | grep -E '^RESULT pass=[0-9]+ fail=[0-9]+$' | tail -1 || true)"
  if [ -z "$res" ]; then
    record "$1" 0 "?" "FAIL"; printf '%s\n' "$out" | tail -20 | sed 's/^/    | /'; return
  fi
  p="$(printf '%s' "$res" | sed -E 's/.*pass=([0-9]+).*/\1/')"; f="$(printf '%s' "$res" | sed -E 's/.*fail=([0-9]+).*/\1/')"
  if [ "$rc" -ne 0 ] || [ "$f" -ne 0 ]; then
    record "$1" "$p" "$f" "FAIL"; printf '%s\n' "$out" | grep -v '^--- ' | tail -30 | sed 's/^/    | /'
  else
    record "$1" "$p" "$f" "OK"
    [ "${VERBOSE:-0}" = "1" ] && printf '%s\n' "$out" | sed 's/^/    | /'
  fi
  return 0
}

# Preparar solo si hay alguna suite jsc pedida.
NEED_JSC=0
while IFS='|' read -r name _; do [ -n "$name" ] && wanted "$name" && NEED_JSC=1; done <<< "$SUITES"
if [ "$NEED_JSC" = 1 ]; then
  [ -n "$JSC" ] && [ -x "$JSC" ] || { echo "No se encontro jsc (define JSC=...)"; exit 2; }
  prepare
fi

echo "Control de Gastos - pruebas (raiz: $ROOT)"
while IFS='|' read -r name dir file tzs; do
  [ -n "$name" ] || continue
  wanted "$name" || continue
  for tz in $tzs; do
    label="$name"; [ "$tz" = "-" ] || label="$name [$tz]"
    run_jsc "$label" "$W/$dir" "$file" "$tz"
  done
done <<< "$SUITES"

if wanted palettes-contrast; then
  out="$(python3 -I "$SCRIPT_DIR/palettes-contrast.py" "$ROOT" 2>&1)" && rc=0 || rc=$?
  res="$(printf '%s\n' "$out" | grep -E '^RESULT pass=' | tail -1 || true)"
  p="$(printf '%s' "$res" | sed -E 's/.*pass=([0-9]+).*/\1/')"; f="$(printf '%s' "$res" | sed -E 's/.*fail=([0-9]+).*/\1/')"
  if [ "$rc" -eq 0 ] && [ -n "$res" ]; then record palettes-contrast "$p" "$f" OK
  else record palettes-contrast "${p:-0}" "${f:-?}" FAIL; printf '%s\n' "$out" | grep FAIL | head -20 | sed 's/^/    | /'; fi
fi

if wanted check-static; then
  out="$(bash "$SCRIPT_DIR/check-static.sh" 2>&1)" && rc=0 || rc=$?
  res="$(printf '%s\n' "$out" | grep -E '^RESULT pass=' | tail -1 || true)"
  p="$(printf '%s' "$res" | sed -E 's/.*pass=([0-9]+).*/\1/')"; f="$(printf '%s' "$res" | sed -E 's/.*fail=([0-9]+).*/\1/')"
  if [ "$rc" -eq 0 ] && [ -n "$res" ]; then record check-static "$p" "$f" OK
  else record check-static "${p:-0}" "${f:-?}" FAIL; printf '%s\n' "$out" | tail -25 | sed 's/^/    | /'; fi
fi

echo
echo "================ RESUMEN ================"
printf '%s' "$LINES"
echo "========================================="
if [ "$TOTAL_FAIL" -eq 0 ]; then echo "TODO OK"; else echo "$TOTAL_FAIL suite(s) con fallos"; exit 1; fi
