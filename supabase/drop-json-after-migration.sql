-- =====================================================================================
-- Control de Gastos — ELIMINAR el JSON (public.app_data) DESPUÉS de migrar a tablas
-- =====================================================================================
--   ############################################################################
--   ##  ATENCIÓN: SCRIPT DESTRUCTIVO. BORRA LA FILA JSON DE public.app_data.  ##
--   ##  Solo ejecútalo cuando la app lleve unos días funcionando bien en      ##
--   ##  modo tablas y tengas un respaldo JSON descargado.                     ##
--   ############################################################################
--
-- FLUJO (igual que la migración): 1) corre con v_ensayo := true (viene así) y lee el mensaje;
--   2) si dice "ENSAYO OK", cambia a v_ensayo := false; 3) corre otra vez. En ensayo se hace todo
--   (verificaciones y respaldo) y al final se lanza un error a propósito: NO se borra nada.
--   El SQL Editor puede pedirte confirmar por contener la palabra "delete": es normal en este script.
--
-- CHECKLIST ANTES DE CORRER
--   [ ] La app lleva varios días funcionando bien en modo tablas (Configuración > Almacenamiento).
--   [ ] Descargué un respaldo JSON reciente desde la app.
--   [ ] verify-tables-migration.sql no muestra ningún "REVISAR" (salvo diferencias explicadas por uso posterior).
--   [ ] Dejé v_respaldar := true (la copia public.app_data_backup_AAAAMMDD se conserva).
-- CHECKLIST DESPUÉS DE CORRER
--   [ ] La app sigue abriendo y mostrando mis datos (recarga). 
--   [ ] Existe la tabla de respaldo (select count(*) from public.app_data_backup_AAAAMMDD;).
--
-- NO BORRA NADA si: storage_meta no dice 'tables', hay más de un usuario, algún conteo/suma no
-- coincide, o el respaldo no contiene tu fila. Todo ocurre en una transacción: si algo falla, se revierte.
--
-- Requisitos (el script los comprueba y ABORTA con error si no se cumplen):
--   1. Haber ejecutado supabase/migrate-json-to-tables.sql (o el botón de la app) con éxito:
--      storage_meta.storage_mode = 'tables'.
--   2. Que conteos y sumas en centavos de las tablas sigan coincidiendo con el JSON.
--      Si ya usaste la app en modo tablas después de migrar, el JSON quedó desactualizado y es
--      NORMAL que no coincida: en ese caso pon v_ignorar_cambios_posteriores := true (abajo);
--      entonces solo se exige que ninguna tabla esté vacía si el JSON tenía filas.
--
-- Qué hace:
--   * Crea un respaldo public.app_data_backup_AAAAMMDD (copia exacta de app_data, con RLS activado
--     y SIN políticas, es decir inaccesible desde la API pública; solo se ve desde el SQL Editor).
--     Desactívalo con v_respaldar := false (no recomendado).
--   * Borra SOLO tu fila: delete from public.app_data where user_id = <tu usuario>.
--   * NO borra la tabla public.app_data (el paso opcional está comentado al final).
--
-- Consecuencias en la app:
--   * Modo tablas funciona SIN fila en app_data (solo lee/escribe las tablas).
--   * "Volver al modo JSON" (Configuración > Almacenamiento) recrea la fila desde las tablas con un
--     upsert, así que sigue funcionando mientras la TABLA public.app_data exista. Si haces el
--     "drop table" opcional, esa opción dejará de funcionar (fallará sin cambiar nada).
--   * Un dispositivo que siga en modo json (caché antigua) debe abrirse en línea y recargar.
--
-- Cómo borrar el respaldo más adelante (cuando estés seguro):
--   drop table public.app_data_backup_AAAAMMDD;     -- con la fecha real de su nombre
--   -- ver cuáles hay:  select tablename from pg_tables where tablename like 'app_data_backup_%';
--
-- Sin pruebas contra un Postgres real al momento de escribirlo: pruébalo en un proyecto de pruebas.
-- =====================================================================================

do $drop$
declare
  v_ensayo boolean := true;                         -- true = ensayo: verifica y NO borra (error final a propósito)
  v_respaldar boolean := true;                      -- false = NO crear la tabla de respaldo
  v_ignorar_cambios_posteriores boolean := false;   -- true si ya editaste datos en modo tablas
  v_keys constant text[] := array['incomeTypes','expenseCategories','groceryCategories','storeChains','stores',
    'storeBranches','groceryProducts','productVariants','incomes','expenses','expensePayments',
    'movementTemplates','groceryLists','groceryListItems','prices','budgets'];
  v_tables constant text[] := array['income_types','expense_categories','grocery_categories','store_chains','legacy_stores',
    'store_branches','grocery_products','product_variants','incomes','expenses','expense_payments',
    'movement_templates','grocery_lists','grocery_list_items','prices','budgets'];
  -- {clave del JSON, columna} de los montos a comparar
  v_sums constant text[][] := array[['incomes','incomes','amount','amount'],['expenses','expenses','amount','amount'],
    ['prices','prices','price','price'],['groceryListItems','grocery_list_items','estimatedPrice','estimated_price'],
    ['groceryListItems','grocery_list_items','actualPrice','actual_price']];
  v_user uuid;
  v_n bigint;
  v_doc jsonb;
  v_mode text;
  v_i integer;
  v_expected bigint;
  v_actual bigint;
  v_je numeric;
  v_te numeric;
  v_backup text;
  v_deleted bigint;
begin
  select count(*) into v_n from auth.users;
  if v_n <> 1 then
    raise exception 'Se esperaba EXACTAMENTE 1 usuario en auth.users y hay %. Aborto sin borrar nada.', v_n;
  end if;
  select id into v_user from auth.users;

  select storage_mode into v_mode from public.storage_meta where user_id = v_user;
  if v_mode is distinct from 'tables' then
    raise exception 'storage_meta.storage_mode es % (se requiere ''tables''). Migra primero a tablas. Aborto sin borrar nada.', coalesce(v_mode, '(sin fila)');
  end if;

  select doc into v_doc from public.app_data where user_id = v_user;
  if v_doc is null then
    raise notice 'No hay fila en public.app_data para el usuario: no hay nada que borrar.';
    return;
  end if;

  -- Verificación: tablas vs JSON
  for v_i in 1..array_length(v_keys, 1) loop
    v_expected := case when jsonb_typeof(v_doc->v_keys[v_i]) = 'array' then jsonb_array_length(v_doc->v_keys[v_i]) else 0 end;
    execute format('select count(*) from public.%I where user_id = $1 and deleted_at is null', v_tables[v_i])
      into v_actual using v_user;
    if v_ignorar_cambios_posteriores then
      if v_expected > 0 and v_actual = 0 then
        raise exception 'La tabla % está VACÍA pero el JSON tiene % filas de %. Aborto sin borrar nada.', v_tables[v_i], v_expected, v_keys[v_i];
      end if;
    elsif v_expected <> v_actual then
      raise exception 'Conteo distinto en %: JSON % filas, tabla % filas. Si ya editaste datos en modo tablas, pon v_ignorar_cambios_posteriores := true. Aborto sin borrar nada.',
        v_keys[v_i], v_expected, v_actual;
    end if;
  end loop;
  if not v_ignorar_cambios_posteriores then
    for v_i in 1..array_length(v_sums, 1) loop
      select coalesce(sum(round((e->>v_sums[v_i][3])::numeric * 100)), 0) into v_je
        from jsonb_array_elements(coalesce(v_doc->v_sums[v_i][1], '[]'::jsonb)) e
        where jsonb_typeof(e->v_sums[v_i][3]) = 'number';
      execute format('select coalesce(sum(round(%I * 100)), 0) from public.%I where user_id = $1 and deleted_at is null',
        v_sums[v_i][4], v_sums[v_i][2]) into v_te using v_user;
      if v_je <> v_te then
        raise exception 'Suma en centavos distinta en %.%: JSON %, tabla %. Aborto sin borrar nada.',
          v_sums[v_i][1], v_sums[v_i][4], v_je, v_te;
      end if;
    end loop;
  end if;

  -- Respaldo previo
  if v_respaldar then
    v_backup := 'app_data_backup_' || to_char(now(), 'YYYYMMDD');
    if to_regclass(format('public.%I', v_backup)) is not null then
      execute format('select count(*) from public.%I where user_id = $1', v_backup) into v_n using v_user;
      if v_n < 1 then
        raise exception 'Ya existe public.% pero NO contiene tu fila de app_data. Renómbrala o bórrala a mano y repite. Aborto sin borrar nada.', v_backup;
      end if;
      raise notice 'Ya existe public.% (se conserva sin tocar); no se crea otro respaldo hoy.', v_backup;
    else
      execute format('create table public.%I as select * from public.app_data', v_backup);
      execute format('alter table public.%I enable row level security', v_backup);  -- sin políticas: privado
      execute format('select count(*) from public.%I where user_id = $1', v_backup) into v_n using v_user;
      if v_n <> 1 then
        raise exception 'El respaldo public.% no quedó con tu fila (hay % filas). Aborto sin borrar nada.', v_backup, v_n;
      end if;
      raise notice 'Respaldo creado: public.%', v_backup;
    end if;
  else
    raise notice 'v_respaldar = false: NO se creó respaldo.';
  end if;

  if v_ensayo then
    raise exception 'ENSAYO OK: todo coincide y el respaldo es válido; nada se borró. Cambia v_ensayo a false para borrar de verdad.';
  end if;

  -- BORRADO de la fila JSON (solo del usuario)
  delete from public.app_data where user_id = v_user;
  get diagnostics v_deleted = row_count;
  raise notice 'Filas borradas de public.app_data: %. La app sigue en modo tablas.', v_deleted;
end
$drop$;

-- ---------- PASO OPCIONAL (déjalo comentado salvo que estés 100 % seguro) ----------
-- Elimina por completo la TABLA public.app_data. Después "Volver al modo JSON" de la app dejará de
-- funcionar hasta que vuelvas a ejecutar supabase/schema.sql.
-- drop table public.app_data;
