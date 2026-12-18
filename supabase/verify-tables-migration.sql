-- =====================================================================================
-- Control de Gastos — Verificación (SOLO LECTURA) de la migración JSON -> tablas
-- =====================================================================================
-- Ejecuta en: SQL Editor > New query > Run. No modifica nada.
-- Devuelve UNA tabla con todas las comprobaciones (el SQL Editor solo muestra el último
-- resultado, por eso va todo en un único SELECT). Columna "estado": OK / REVISAR / INFO.
--   * seccion 'conteo'      : filas en el JSON (jsonb_array_length) vs filas vivas en la tabla.
--   * seccion 'suma'        : suma de montos en CENTAVOS del JSON vs la tabla.
--   * seccion 'borradas'    : filas con deleted_at (borrado suave); normalmente 0 tras migrar.
--   * seccion 'extra'       : filas con datos preservados en extra.__m (valores no representables).
--   * seccion 'catalogo'    : units / payment_methods / user_settings.
--   * seccion 'storage_meta': modo de almacenamiento y datos de la migración.
-- Si ya usaste la app en modo tablas después de migrar, es NORMAL que JSON y tablas difieran
-- (el JSON queda congelado como respaldo): compara contra storage_meta.counts.
-- Requiere que siga existiendo public.app_data con su fila.
--
-- QUÉ DEBE VERSE TRAS MIGRAR (CHECKLIST)
--   [ ] Fila 'storage_meta': dice "tables | migrado <fecha> | doc_version N" (si dice "sin fila",
--       la migración NO se confirmó: sigue en modo JSON).
--   [ ] Todas las filas de 'conteo' y 'suma' con estado OK (json = tablas).
--   [ ] 'borradas' en 0; 'extra' puede ser > 0 (datos legados preservados; es normal).
--   [ ] 'catalogo': units = 6 (o más) y user_settings con estado OK.
--   Cualquier "REVISAR": no borres el JSON; revisa esa colección (o re-ejecuta la migración si
--   storage_meta aún dice json).
--   Si da "relation does not exist": falta correr supabase/schema-tables.sql.
--   Si hay más de un usuario en auth.users, este script toma uno cualquiera (limit 1): está
--   pensado para un solo usuario; con varios, los números pueden no corresponder a tu cuenta.
-- =====================================================================================

with u as (select id from auth.users limit 1),
d as (select doc from public.app_data where user_id = (select id from u)),
cols(clave, tabla) as (values
  ('incomeTypes','income_types'),('expenseCategories','expense_categories'),
  ('groceryCategories','grocery_categories'),('storeChains','store_chains'),
  ('stores','legacy_stores'),('storeBranches','store_branches'),
  ('groceryProducts','grocery_products'),('productVariants','product_variants'),
  ('incomes','incomes'),('expenses','expenses'),('expensePayments','expense_payments'),
  ('movementTemplates','movement_templates'),('groceryLists','grocery_lists'),
  ('groceryListItems','grocery_list_items'),('prices','prices'),('budgets','budgets')),
conteos as (
  select 'conteo'::text as seccion, c.clave || ' -> ' || c.tabla as nombre,
    coalesce(jsonb_array_length((select doc from d) -> c.clave), 0)::numeric as json_,
    (xpath('/row/n/text()', query_to_xml(format(
      'select count(*) as n from public.%I where user_id = %L and deleted_at is null', c.tabla, (select id from u)),
      false, true, '')))[1]::text::numeric as tablas
  from cols c),
sumas(clave, tabla, campo, columna) as (values
  ('incomes','incomes','amount','amount'),('expenses','expenses','amount','amount'),
  ('prices','prices','price','price'),
  ('groceryListItems','grocery_list_items','estimatedPrice','estimated_price'),
  ('groceryListItems','grocery_list_items','actualPrice','actual_price')),
tot as (
  select 'suma'::text as seccion, s.clave || '.' || s.columna as nombre,
    (select coalesce(sum(round((e->>s.campo)::numeric * 100)), 0)
       from jsonb_array_elements(coalesce((select doc from d) -> s.clave, '[]'::jsonb)) e
       where jsonb_typeof(e->s.campo) = 'number') as json_,
    (xpath('/row/n/text()', query_to_xml(format(
      'select coalesce(sum(round(%I * 100)), 0) as n from public.%I where user_id = %L and deleted_at is null',
      s.columna, s.tabla, (select id from u)), false, true, '')))[1]::text::numeric as tablas
  from sumas s),
borradas as (
  select 'borradas'::text as seccion, c.tabla as nombre, 0::numeric as json_,
    (xpath('/row/n/text()', query_to_xml(format(
      'select count(*) as n from public.%I where user_id = %L and deleted_at is not null', c.tabla, (select id from u)),
      false, true, '')))[1]::text::numeric as tablas
  from cols c),
extras as (
  select 'extra'::text as seccion, c.tabla as nombre, 0::numeric as json_,
    (xpath('/row/n/text()', query_to_xml(format(
      'select count(*) as n from public.%I where user_id = %L and deleted_at is null and jsonb_exists(extra, ''__m'')',
      c.tabla, (select id from u)), false, true, '')))[1]::text::numeric as tablas
  from cols c),
otros as (
  select 'catalogo'::text, 'units', null::numeric,
    (select count(*) from public.units where user_id = (select id from u) and deleted_at is null)::numeric
  union all select 'catalogo', 'payment_methods', null,
    (select count(*) from public.payment_methods where user_id = (select id from u) and deleted_at is null)::numeric
  union all select 'catalogo', 'user_settings (esperado 1 si el JSON trae settings)',
    case when jsonb_typeof((select doc from d) -> 'settings') = 'object' then 1 else 0 end::numeric,
    (select count(*) from public.user_settings where user_id = (select id from u))::numeric
  union all select 'storage_meta',
    coalesce((select storage_mode || ' | migrado ' || coalesce(migrated_at::text, '-') || ' | doc_version ' || coalesce(doc_version::text, '-')
              from public.storage_meta where user_id = (select id from u)), '(sin fila: modo json)'),
    null, null)
select seccion, nombre, json_ as json, tablas,
  case
    when seccion in ('conteo', 'suma') then case when json_ = tablas then 'OK' else 'REVISAR' end
    when seccion = 'borradas' then case when tablas = 0 then 'OK' else 'INFO' end
    when seccion = 'catalogo' and nombre like 'user_settings%' then case when json_ = tablas then 'OK' else 'REVISAR' end
    else 'INFO'
  end as estado
from (
  select * from conteos
  union all select * from tot
  union all select * from borradas
  union all select * from extras
  union all select * from otros
) r
order by case seccion when 'storage_meta' then 0 when 'conteo' then 1 when 'suma' then 2 when 'catalogo' then 3 when 'borradas' then 4 else 5 end, nombre;

-- Detalle opcional (ejecútalo por separado): contenido de storage_meta
-- select * from public.storage_meta;
