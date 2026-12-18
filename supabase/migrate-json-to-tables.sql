-- =====================================================================================
-- Control de Gastos — Migración JSON -> TABLAS (public.app_data.doc  ->  tablas relacionales)
-- =====================================================================================
-- Equivale al botón "Migrar a tablas" de la app, pero se ejecuta a mano en el SQL Editor.
--
-- >>> FLUJO EN 5 PASOS (léelo completo antes de empezar) <<<
--   1. ENSAYO: deja  v_ensayo boolean := true;  (ya viene así, está unas líneas abajo) y pulsa Run.
--      En modo ensayo el script hace TODO el trabajo (inserta, siembra, verifica fila por fila)
--      y AL FINAL lanza a propósito un ERROR que revierte todo. No queda nada guardado.
--   2. LEE EL MENSAJE del resultado:
--        * "ENSAYO OK: todo coincide; nada se guardó. ..."  => perfecto, sigue al paso 3.
--        * Cualquier otro ERROR => NO sigas. Dice qué colección y qué diferencia hubo (o qué
--          te falta). Corrige lo indicado y repite el ensayo.
--   3. CAMBIA la línea  v_ensayo boolean := true;  por  v_ensayo boolean := false;
--   4. Pulsa Run otra vez. Ahora SÍ confirma los datos y escribe storage_meta (modo 'tables').
--      Al terminar verás una tabla con storage_mode = tables.
--   5. Ejecuta supabase/verify-tables-migration.sql: todo debe decir OK (ver ese archivo).
--      Luego recarga la app (Ctrl/Cmd+Shift+R). NO borres el JSON todavía.
--
-- CHECKLIST ANTES DE CORRER
--   [ ] Descargué el respaldo JSON desde la app (Configuración > respaldo/exportar). No te lo saltes.
--   [ ] Ya ejecuté supabase/schema-tables.sql (crea las tablas); si falta, el script lo dice.
--   [ ] Cerré la app en TODOS mis dispositivos/pestañas (que nadie escriba en app_data mientras corre).
--   [ ] Si puedo, lo probé primero en un proyecto de PRUEBAS de Supabase con mis datos exportados.
--   [ ] Estoy en el proyecto correcto (el nombre del proyecto aparece arriba a la izquierda).
--
-- CHECKLIST DESPUÉS DE CORRER (paso 4)
--   [ ] Resultado final: una fila con storage_mode = 'tables' y counts con el número de filas.
--   [ ] verify-tables-migration.sql sin ninguna fila "REVISAR".
--   [ ] Abro la app, recargo y veo mis movimientos, mandado y precios igual que antes.
--
-- CÓMO EJECUTAR
--   Supabase Dashboard > SQL Editor > New query > pega TODO este archivo > Run.
--   OJO: el SQL Editor NO siempre muestra los RAISE NOTICE (mensajes informativos); lo que SÍ
--   muestra siempre es el ERROR si algo falla y la tabla del SELECT final. Por eso el resumen
--   completo está en verify-tables-migration.sql y no hay que depender de los NOTICE.
--
-- QUÉ HACE
--   * Todo ocurre dentro de UN solo bloque DO (una transacción): o se migra todo, o nada.
--     (No crea funciones temporales: no depende de pg_temp ni de que la sesión se conserve.)
--   * Es IDEMPOTENTE y reintentable: usa "on conflict ... do update"; repetirlo no duplica filas.
--   * NO borra ni modifica public.app_data (queda como respaldo). Para borrarlo, más adelante,
--     usa supabase/drop-json-after-migration.sql (SEPARADO, destructivo).
--   * Resuelve al usuario con "select id from auth.users" (el SQL Editor no tiene auth.uid();
--     el user_id se pasa explícito en cada INSERT). ABORTA si no hay exactamente UN usuario o si
--     no existe su fila en app_data.
--   * ABORTA si storage_meta ya dice 'tables' (ya migraste; volver a correr con el JSON viejo
--     pisaría lo que editaste después en la app).
--   * Mapeo idéntico a toRow() de js/core/table-mapping.js: columnas tipadas, position = orden
--     del arreglo, createdAt/updatedAt -> item_created_at/item_updated_at, ausente vs null y
--     campos desconocidos en extra, y valores no representables en extra.__m.raw.
--   * Verifica ANTES de confirmar: (a) cada fila insertada se relee y se compara columna por
--     columna con lo esperado, (b) conteos por colección, (c) sumas de dinero en centavos.
--     Si algo difiere, lanza error (rollback) indicando colección, fila/columna y valores.
--   * Siembra units y payment_methods como seedCatalogs() de la app (mismos ids deterministas).
--
-- CASOS EN LOS QUE ABORTA A PROPÓSITO (en vez de migrar mal en silencio)
--   a) Ids que NO son UUID en minúsculas (la app los regenera de forma determinista; aquí no se
--      replica). Usa entonces el botón "Migrar a tablas" de la app.
--   b) Elementos sin id / ids repetidos / colección que no es una lista.
--   c) Dinero no representable (negativo, >= 1e9, más de 2 decimales, o que no sea número): la app
--      lo guarda redondeado en la columna y el original en extra.__m.raw; aquí no se replica el
--      redondeo de JavaScript (Math.round) y la suma ya no coincidiría con el JSON.
--   d) Referencias (loose o FK) que no son UUID (la app derivaría otro id).
--   e) Un campo desconocido llamado "__m" dentro de un elemento.
--   f) Filas ya existentes en las tablas (no borradas) que no están en el JSON: el conteo
--      no coincidiría. Revísalas o bórralas y reintenta.
--   Sí se replican (extra.__m): ausente/null, enum inválido, tipo inesperado, fecha con hora
--   (se recorta a 10 caracteres), timestamp no canónico, referencia colgante (queda NULL en la FK).
--
-- NO PROBADO contra un Postgres real al momento de escribirlo: pruébalo en el proyecto de pruebas.
-- =====================================================================================

do $mig$
declare
  -- ===== CONFIGURACIÓN: la ÚNICA línea que debes cambiar =====
  -- true  = ENSAYO: hace todo, verifica y al final lanza un error a propósito (nada se guarda).
  -- false = MIGRACIÓN REAL: confirma los datos y activa el modo tablas.
  v_ensayo boolean := true;
  -- ===========================================================
  c_uuid_re constant text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
  c_date_re constant text := '^[0-9]{4}-[0-9]{2}-[0-9]{2}$';
  c_ts_re constant text := '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{3}Z$';
  -- Definición de colecciones/columnas (espejo de COLLECTIONS y SETTINGS en table-mapping.js).
  -- k = campo del documento, c = columna, t = tipo, n = admite NULL, a = vacío por defecto "ausente".
  v_specs jsonb := $spec$
  [{"key":"incomeTypes","table":"income_types","cols":[{"k":"name","c":"name","t":"text","n":false,"a":false},{"k":"status","c":"status","t":"enum","n":false,"a":false,"v":["active","inactive"]}]}
  ,{"key":"expenseCategories","table":"expense_categories","cols":[{"k":"name","c":"name","t":"text","n":false,"a":false},{"k":"icon","c":"icon","t":"text","n":false,"a":false},{"k":"status","c":"status","t":"enum","n":false,"a":false,"v":["active","inactive"]}]}
  ,{"key":"groceryCategories","table":"grocery_categories","cols":[{"k":"name","c":"name","t":"text","n":false,"a":false},{"k":"icon","c":"icon","t":"text","n":false,"a":false},{"k":"status","c":"status","t":"enum","n":false,"a":false,"v":["active","inactive"]}]}
  ,{"key":"storeChains","table":"store_chains","cols":[{"k":"name","c":"name","t":"text","n":false,"a":false},{"k":"notes","c":"notes","t":"text","n":false,"a":false},{"k":"status","c":"status","t":"enum","n":false,"a":false,"v":["active","inactive"]}]}
  ,{"key":"stores","table":"legacy_stores","cols":[{"k":"name","c":"name","t":"text","n":false,"a":false},{"k":"location","c":"location","t":"text","n":false,"a":false},{"k":"notes","c":"notes","t":"text","n":false,"a":false},{"k":"status","c":"status","t":"enum","n":false,"a":false,"v":["active","inactive"]}]}
  ,{"key":"storeBranches","table":"store_branches","cols":[{"k":"chainId","c":"chain_id","t":"ref","n":true,"a":false,"ref":"storeChains"},{"k":"name","c":"name","t":"text","n":false,"a":false},{"k":"location","c":"location","t":"text","n":false,"a":false},{"k":"notes","c":"notes","t":"text","n":false,"a":false},{"k":"status","c":"status","t":"enum","n":false,"a":false,"v":["active","inactive"]}]}
  ,{"key":"groceryProducts","table":"grocery_products","cols":[{"k":"name","c":"name","t":"text","n":false,"a":false},{"k":"categoryId","c":"category_id","t":"ref","n":true,"a":false,"ref":"groceryCategories"},{"k":"preferredUnit","c":"preferred_unit","t":"text","n":false,"a":false},{"k":"notes","c":"notes","t":"text","n":false,"a":false},{"k":"status","c":"status","t":"enum","n":false,"a":false,"v":["active","inactive"]}]}
  ,{"key":"productVariants","table":"product_variants","cols":[{"k":"productId","c":"product_id","t":"ref","n":true,"a":false,"ref":"groceryProducts"},{"k":"brand","c":"brand","t":"text","n":true,"a":false},{"k":"name","c":"name","t":"text","n":true,"a":false},{"k":"presentationAmount","c":"presentation_amount","t":"num","n":true,"a":false},{"k":"presentationUnit","c":"presentation_unit","t":"text","n":true,"a":false},{"k":"purchaseUnit","c":"purchase_unit","t":"text","n":false,"a":false},{"k":"notes","c":"notes","t":"text","n":false,"a":false},{"k":"preferredBranchId","c":"preferred_branch_id","t":"ref","n":true,"a":false,"ref":"storeBranches"},{"k":"defaultPrice","c":"default_price","t":"money","n":true,"a":false},{"k":"status","c":"status","t":"enum","n":false,"a":false,"v":["active","inactive"]}]}
  ,{"key":"incomes","table":"incomes","cols":[{"k":"description","c":"description","t":"text","n":false,"a":false},{"k":"incomeTypeId","c":"income_type_id","t":"ref","n":true,"a":false,"ref":"incomeTypes"},{"k":"amount","c":"amount","t":"money","n":false,"a":false},{"k":"date","c":"date","t":"date","n":false,"a":false},{"k":"frequency","c":"frequency","t":"text","n":false,"a":false},{"k":"customRule","c":"custom_rule","t":"json","n":true,"a":true},{"k":"dueDay","c":"due_day","t":"int","n":true,"a":true},{"k":"endDate","c":"end_date","t":"date","n":true,"a":true},{"k":"notes","c":"notes","t":"text","n":false,"a":false},{"k":"createdAt","c":"item_created_at","t":"ts","n":true,"a":false},{"k":"updatedAt","c":"item_updated_at","t":"ts","n":true,"a":false}],"sums":[{"k":"amount","c":"amount"}]}
  ,{"key":"expenses","table":"expenses","cols":[{"k":"description","c":"description","t":"text","n":false,"a":false},{"k":"categoryId","c":"category_id","t":"ref","n":true,"a":false,"ref":"expenseCategories"},{"k":"amount","c":"amount","t":"money","n":false,"a":false},{"k":"date","c":"date","t":"date","n":false,"a":false},{"k":"frequency","c":"frequency","t":"text","n":false,"a":false},{"k":"customRule","c":"custom_rule","t":"json","n":true,"a":true},{"k":"dueDay","c":"due_day","t":"int","n":true,"a":true},{"k":"endDate","c":"end_date","t":"date","n":true,"a":true},{"k":"paymentMethod","c":"payment_method","t":"text","n":false,"a":false},{"k":"notes","c":"notes","t":"text","n":false,"a":false},{"k":"createdAt","c":"item_created_at","t":"ts","n":true,"a":false},{"k":"updatedAt","c":"item_updated_at","t":"ts","n":true,"a":false}],"sums":[{"k":"amount","c":"amount"}]}
  ,{"key":"expensePayments","table":"expense_payments","cols":[{"k":"expenseId","c":"expense_id","t":"ref","n":true,"a":false,"ref":"expenses"},{"k":"occurrenceDate","c":"occurrence_date","t":"date","n":false,"a":false},{"k":"paidDate","c":"paid_date","t":"date","n":true,"a":false},{"k":"createdAt","c":"item_created_at","t":"ts","n":true,"a":false}]}
  ,{"key":"movementTemplates","table":"movement_templates","cols":[{"k":"type","c":"type","t":"enum","n":false,"a":false,"v":["income","expense"]},{"k":"name","c":"name","t":"text","n":false,"a":false},{"k":"description","c":"description","t":"text","n":false,"a":false},{"k":"amount","c":"amount","t":"money","n":true,"a":false},{"k":"incomeTypeId","c":"income_type_id","t":"ref","n":true,"a":false,"ref":"incomeTypes"},{"k":"categoryId","c":"category_id","t":"ref","n":true,"a":false,"ref":"expenseCategories"},{"k":"frequency","c":"frequency","t":"text","n":false,"a":false},{"k":"weekday","c":"weekday","t":"int","n":true,"a":false},{"k":"dueDay","c":"due_day","t":"int","n":true,"a":false},{"k":"intervalDays","c":"interval_days","t":"int","n":true,"a":false},{"k":"paymentMethod","c":"payment_method","t":"text","n":false,"a":false},{"k":"notes","c":"notes","t":"text","n":false,"a":false},{"k":"createdAt","c":"item_created_at","t":"ts","n":true,"a":false},{"k":"updatedAt","c":"item_updated_at","t":"ts","n":true,"a":false}]}
  ,{"key":"groceryLists","table":"grocery_lists","cols":[{"k":"name","c":"name","t":"text","n":false,"a":false},{"k":"startDate","c":"start_date","t":"date","n":false,"a":false},{"k":"weekNumber","c":"week_number","t":"int","n":true,"a":false},{"k":"status","c":"status","t":"text","n":false,"a":false},{"k":"budget","c":"budget","t":"money","n":true,"a":false},{"k":"notes","c":"notes","t":"text","n":false,"a":false},{"k":"linkedExpenseId","c":"linked_expense_id","t":"ref","n":true,"a":false,"ref":"expenses"},{"k":"activeBranchId","c":"active_branch_id","t":"ref","n":true,"a":false,"ref":"storeBranches"},{"k":"createdAt","c":"item_created_at","t":"ts","n":true,"a":false},{"k":"updatedAt","c":"item_updated_at","t":"ts","n":true,"a":false}]}
  ,{"key":"groceryListItems","table":"grocery_list_items","cols":[{"k":"groceryListId","c":"grocery_list_id","t":"ref","n":true,"a":false,"ref":"groceryLists"},{"k":"productId","c":"product_id","t":"ref","n":true,"a":false,"ref":"groceryProducts"},{"k":"productVariantId","c":"product_variant_id","t":"ref","n":true,"a":false,"ref":"productVariants"},{"k":"categoryId","c":"category_id","t":"ref","n":true,"a":false,"ref":"groceryCategories"},{"k":"quantity","c":"quantity","t":"num","n":false,"a":false},{"k":"unit","c":"unit","t":"text","n":false,"a":false},{"k":"selectedStoreId","c":"selected_store_id","t":"loose","n":true,"a":false},{"k":"selectedBranchId","c":"selected_branch_id","t":"ref","n":true,"a":false,"ref":"storeBranches"},{"k":"estimatedPrice","c":"estimated_price","t":"money","n":true,"a":false},{"k":"actualPrice","c":"actual_price","t":"money","n":true,"a":false},{"k":"purchased","c":"purchased","t":"bool","n":false,"a":false},{"k":"notes","c":"notes","t":"text","n":false,"a":false}],"sums":[{"k":"estimatedPrice","c":"estimated_price"},{"k":"actualPrice","c":"actual_price"}]}
  ,{"key":"prices","table":"prices","cols":[{"k":"productId","c":"product_id","t":"ref","n":true,"a":false,"ref":"groceryProducts"},{"k":"productVariantId","c":"product_variant_id","t":"ref","n":true,"a":false,"ref":"productVariants"},{"k":"storeId","c":"store_id","t":"loose","n":true,"a":false},{"k":"branchId","c":"branch_id","t":"ref","n":true,"a":false,"ref":"storeBranches"},{"k":"price","c":"price","t":"money","n":false,"a":false},{"k":"unit","c":"unit","t":"text","n":false,"a":false},{"k":"quantity","c":"quantity","t":"num","n":false,"a":false},{"k":"date","c":"date","t":"date","n":false,"a":false},{"k":"notes","c":"notes","t":"text","n":false,"a":false},{"k":"source","c":"source","t":"enum","n":false,"a":false,"v":["purchase","manual","external"]},{"k":"groceryListItemId","c":"grocery_list_item_id","t":"ref","n":true,"a":false,"ref":"groceryListItems"},{"k":"createdAt","c":"item_created_at","t":"ts","n":true,"a":false}],"sums":[{"k":"price","c":"price"}]}
  ,{"key":"budgets","table":"budgets","cols":[{"k":"scope","c":"scope","t":"enum","n":false,"a":false,"v":["weekly","monthly","grocery","category"]},{"k":"categoryId","c":"category_id","t":"ref","n":true,"a":false,"ref":"expenseCategories"},{"k":"amount","c":"amount","t":"money","n":false,"a":false},{"k":"createdAt","c":"item_created_at","t":"ts","n":true,"a":false},{"k":"updatedAt","c":"item_updated_at","t":"ts","n":true,"a":false}]}
  ,{"key":"settings","table":"user_settings","cols":[{"k":"currency","c":"currency","t":"text","n":true,"a":true},{"k":"mode","c":"mode","t":"enum","n":true,"a":true,"v":["system","light","dark"]},{"k":"palette","c":"palette","t":"text","n":true,"a":true},{"k":"theme","c":"theme","t":"text","n":true,"a":true},{"k":"mandadoCategoryId","c":"mandado_category_id","t":"ref","n":true,"a":false,"ref":"expenseCategories"},{"k":"remindersDaysAhead","c":"reminders_days","t":"int","n":true,"a":true},{"k":"selectedWeek","c":"selected_week","t":"int","n":true,"a":true},{"k":"selectedMonth","c":"selected_month","t":"int","n":true,"a":true},{"k":"selectedYear","c":"selected_year","t":"int","n":true,"a":true},{"k":"selectedWeekDate","c":"selected_week_date","t":"text","n":true,"a":true},{"k":"selectedGroceryListId","c":"selected_grocery_list_id","t":"loose","n":true,"a":true},{"k":"sidebarCollapsed","c":"sidebar_collapsed","t":"bool","n":true,"a":true}],"single":true}
  ]
  $spec$::jsonb;
  v_user uuid;
  v_n bigint;
  v_doc jsonb;
  v_ids jsonb := '{}'::jsonb;
  v_problems text := '';
  v_spec jsonb;
  v_col jsonb;
  v_key text;
  v_table text;
  v_single boolean;
  v_arr jsonb;
  v_item jsonb;
  v_ord bigint;
  v_row jsonb;
  v_rows jsonb;
  v_raw jsonb;
  v_abs jsonb;
  v_nul jsonb;
  v_m jsonb;
  v_extra jsonb;
  v_known text[];
  v_k text;
  v_c text;
  v_t text;
  v_nn boolean;
  v_aa boolean;
  v_fb jsonb;
  v_val jsonb;
  v_v jsonb;
  v_s text;
  v_x numeric;
  v_bad text;
  v_cnt bigint;
  v_colnames text[];
  v_collist text;
  v_upd text;
  v_target text;
  v_counts jsonb := '{}'::jsonb;
  v_expected bigint;
  v_actual bigint;
  v_je numeric;
  v_te numeric;
  v_sum jsonb;
  v_nrows bigint := 0;
  v_version integer;
  -- semillas de units / payment_methods
  v_seeds jsonb;
  v_seed jsonb;
  v_text text;
  v_i integer;
  v_cp integer;
  v_units integer[];
  v_u integer;
  h1 bigint; h2 bigint; h3 bigint; h4 bigint;
  v_hex text;
  v_seed_id uuid;
  v_nunits integer := 0;
  v_npm integer := 0;
  v_mode text;
  v_oks boolean[];
  v_back jsonb;
  v_backv jsonb;
  v_same boolean;
  v_tscols text[];
begin
  -- ---------- Comprobación previa: las tablas deben existir ----------
  for v_table in select unnest(array['storage_meta','units','payment_methods','app_data']) loop
    if to_regclass('public.' || v_table) is null then
      raise exception 'Falta la tabla public.%. Ejecuta primero supabase/schema-tables.sql (y supabase/schema.sql para app_data) y repite.', v_table;
    end if;
  end loop;
  for v_spec in select value from jsonb_array_elements(v_specs) loop
    if to_regclass('public.' || (v_spec->>'table')) is null then
      raise exception 'Falta la tabla public.%. Ejecuta primero supabase/schema-tables.sql y repite.', v_spec->>'table';
    end if;
  end loop;

  -- ---------- 0. Usuario y documento ----------
  select count(*) into v_n from auth.users;
  if v_n <> 1 then
    raise exception 'Se esperaba EXACTAMENTE 1 usuario en auth.users y hay %. Este script es solo para proyectos de un único usuario; usa el botón de migración de la app.', v_n;
  end if;
  select id into v_user from auth.users;

  select count(*) into v_n from public.app_data;
  if v_n <> 1 then
    raise exception 'Se esperaba EXACTAMENTE 1 fila en public.app_data y hay %.', v_n;
  end if;
  select storage_mode into v_mode from public.storage_meta where user_id = v_user;
  if v_mode = 'tables' then
    raise exception 'storage_meta.storage_mode ya es ''tables'': los datos ya se migraron. Volver a correr este script con el JSON viejo pisaría lo que editaste después. Aborto sin cambiar nada.';
  end if;

  select doc into v_doc from public.app_data where user_id = v_user;
  if v_doc is null then
    raise exception 'No existe fila en public.app_data para el usuario (la única fila pertenece a otro user_id). Nada que migrar.';
  end if;
  if jsonb_typeof(v_doc) <> 'object' then
    raise exception 'public.app_data.doc no es un objeto JSON.';
  end if;

  -- ---------- 1. Validación previa (ids, formas) y conjunto de ids por colección ----------
  for v_spec in select value from jsonb_array_elements(v_specs) loop
    v_key := v_spec->>'key';
    if coalesce((v_spec->>'single')::boolean, false) then
      if jsonb_exists(v_doc, v_key) and jsonb_typeof(v_doc->v_key) not in ('object', 'null') then
        v_problems := v_problems || format(E'\n- %s: no es un objeto.', v_key);
      end if;
      continue;
    end if;
    v_arr := case when jsonb_exists(v_doc, v_key) then v_doc->v_key else '[]'::jsonb end;
    if jsonb_typeof(v_arr) <> 'array' then
      v_problems := v_problems || format(E'\n- %s: no es una lista.', v_key);
      v_ids := v_ids || jsonb_build_object(v_key, '[]'::jsonb);
      continue;
    end if;
    select count(*) into v_cnt from jsonb_array_elements(v_arr) e
      where jsonb_typeof(e) <> 'object' or jsonb_typeof(e->'id') is distinct from 'string' or e->>'id' = '';
    if v_cnt > 0 then
      v_problems := v_problems || format(E'\n- %s: %s elemento(s) sin id de texto (o que no son objetos).', v_key, v_cnt);
    end if;
    select string_agg(x, ', ') into v_bad from (
      select left(e->>'id', 40) as x from jsonb_array_elements(v_arr) e
      where jsonb_typeof(e) = 'object' and jsonb_typeof(e->'id') = 'string' and e->>'id' <> ''
        and e->>'id' !~ c_uuid_re limit 15) s;
    if v_bad is not null then
      v_problems := v_problems || format(E'\n- %s: ids que NO son UUID en minúsculas (hasta 15): %s', v_key, v_bad);
    end if;
    select count(*) - count(distinct e->>'id') into v_cnt from jsonb_array_elements(v_arr) e
      where jsonb_typeof(e) = 'object' and jsonb_typeof(e->'id') = 'string';
    if v_cnt > 0 then
      v_problems := v_problems || format(E'\n- %s: %s id(s) repetido(s).', v_key, v_cnt);
    end if;
    v_ids := v_ids || jsonb_build_object(v_key,
      (select coalesce(jsonb_agg(e->'id'), '[]'::jsonb) from jsonb_array_elements(v_arr) e where jsonb_typeof(e) = 'object'));
  end loop;
  if v_problems <> '' then
    raise exception E'El documento tiene elementos que este script NO migra:%\nSi hay ids no UUID, usa el botón "Migrar a tablas" de la app (los regenera de forma determinista).', v_problems;
  end if;

  -- ---------- 2. Inserción en orden de dependencias (padres antes que hijos) ----------
  for v_spec in select value from jsonb_array_elements(v_specs) loop
    v_key := v_spec->>'key';
    v_table := v_spec->>'table';
    v_single := coalesce((v_spec->>'single')::boolean, false);
    if v_single then
      v_arr := case when jsonb_typeof(v_doc->v_key) = 'object' then jsonb_build_array(v_doc->v_key) else '[]'::jsonb end;
    else
      v_arr := case when jsonb_exists(v_doc, v_key) then v_doc->v_key else '[]'::jsonb end;
    end if;
    v_known := array(select x->>'k' from jsonb_array_elements(v_spec->'cols') x);
    if not v_single then v_known := v_known || 'id'::text; end if;
    v_rows := '[]'::jsonb;

    for v_item, v_ord in select e, o from jsonb_array_elements(v_arr) with ordinality as t(e, o) loop
      v_row := jsonb_build_object('user_id', v_user);
      if not v_single then
        v_row := v_row || jsonb_build_object('id', v_item->'id', 'position', v_ord - 1, 'deleted_at', null);
      end if;
      v_raw := '{}'::jsonb; v_abs := '[]'::jsonb; v_nul := '[]'::jsonb;

      for v_col in select value from jsonb_array_elements(v_spec->'cols') loop
        v_k := v_col->>'k'; v_c := v_col->>'c'; v_t := v_col->>'t';
        v_nn := (v_col->>'n')::boolean; v_aa := (v_col->>'a')::boolean;
        -- fallbackValue() de table-mapping.js
        if v_t = 'date' then
          v_fb := case when v_nn then 'null'::jsonb else '"1970-01-01"'::jsonb end;
        elsif v_nn then
          v_fb := 'null'::jsonb;
        elsif v_t = 'text' then v_fb := '""'::jsonb;
        elsif v_t in ('money', 'num', 'int') then v_fb := '0'::jsonb;
        elsif v_t = 'bool' then v_fb := 'false'::jsonb;
        elsif v_t = 'enum' then v_fb := (v_col->'v')->0;
        elsif v_t = 'json' then v_fb := '{}'::jsonb;
        else v_fb := 'null'::jsonb;
        end if;

        if not jsonb_exists(v_item, v_k) then
          -- ausente
          if not v_aa then v_abs := v_abs || to_jsonb(v_k); end if;
          v_val := v_fb;
        else
          v_v := v_item->v_k;
          if jsonb_typeof(v_v) = 'null' then
            if v_nn then
              if v_aa then v_nul := v_nul || to_jsonb(v_k); end if;
              v_val := 'null'::jsonb;
            else
              v_raw := v_raw || jsonb_build_object(v_k, v_v);
              v_val := v_fb;
            end if;
          else
            v_s := case when jsonb_typeof(v_v) = 'string' then v_v #>> '{}' end;
            v_x := case when jsonb_typeof(v_v) = 'number' then (v_v #>> '{}')::numeric end;
            if v_t in ('ref', 'loose') then
              if v_s is null or v_s = '' then
                v_raw := v_raw || jsonb_build_object(v_k, v_v); v_val := 'null'::jsonb;
              elsif v_t = 'ref' and not jsonb_exists(v_ids->(v_col->>'ref'), v_s) then
                v_raw := v_raw || jsonb_build_object(v_k, v_v); v_val := 'null'::jsonb;   -- referencia colgante
              elsif v_s !~ c_uuid_re then
                raise exception '%/%: el campo % referencia un id que no es UUID (%). Usa el botón de la app.', v_key, v_item->>'id', v_k, left(v_s, 40);
              else
                v_val := v_v;
              end if;
            elsif v_t = 'money' then
              if v_x is null or v_x < 0 or v_x >= 1000000000 or v_x <> round(v_x, 2) then
                raise exception '%/%: el monto % tiene un valor no representable (%). Este script no lo redondea; corrígelo o usa el botón de la app.', v_key, v_item->>'id', v_k, left(v_v::text, 40);
              end if;
              v_val := v_v;
            elsif v_t = 'num' then
              if v_x is not null and abs(v_x) < 1e15 then v_val := v_v;
              else v_raw := v_raw || jsonb_build_object(v_k, v_v); v_val := v_fb; end if;
            elsif v_t = 'int' then
              if v_x is not null and v_x = trunc(v_x) and abs(v_x) < 2147483648 then v_val := to_jsonb(v_x::bigint);
              else v_raw := v_raw || jsonb_build_object(v_k, v_v); v_val := v_fb; end if;
            elsif v_t = 'text' then
              if v_s is not null then v_val := v_v;
              else v_raw := v_raw || jsonb_build_object(v_k, v_v); v_val := v_fb; end if;
            elsif v_t = 'bool' then
              if jsonb_typeof(v_v) = 'boolean' then v_val := v_v;
              else v_raw := v_raw || jsonb_build_object(v_k, v_v); v_val := v_fb; end if;
            elsif v_t in ('date', 'ts') then
              -- v_oks[1] = el texto completo es válido; v_oks[2] = sus primeros 10 caracteres son
              -- una fecha válida. Validación aritmética (sin casts que puedan fallar): mes 1-12,
              -- día según mes/bisiesto, año >= 100 (como Date.UTC de JavaScript), hora/min/seg.
              select array_agg(coalesce(case
                  when x !~ (case when v_t = 'date' then c_date_re else c_ts_re end) then false
                  else d_ok and (v_t = 'date' or (substr(x, 12, 2)::int <= 23 and substr(x, 15, 2)::int <= 59 and substr(x, 18, 2)::int <= 59))
                end, false) order by ord)
                into v_oks
                from (select ord, x, case when left(x, 10) ~ c_date_re then
                        (substr(x, 1, 4)::int >= 100 and substr(x, 6, 2)::int between 1 and 12 and substr(x, 9, 2)::int between 1 and
                         (case substr(x, 6, 2)::int
                            when 2 then (case when (substr(x, 1, 4)::int % 4 = 0 and substr(x, 1, 4)::int % 100 <> 0) or substr(x, 1, 4)::int % 400 = 0 then 29 else 28 end)
                            when 4 then 30 when 6 then 30 when 9 then 30 when 11 then 30 else 31 end))
                      else false end as d_ok
                      from unnest(array[v_s, left(v_s, 10)]) with ordinality as q(x, ord)) z;
              if v_oks[1] then
                v_val := v_v;
              elsif v_t = 'date' then
                v_raw := v_raw || jsonb_build_object(v_k, v_v);
                v_val := case when v_oks[2] then to_jsonb(left(v_s, 10)) else v_fb end;
              else
                v_raw := v_raw || jsonb_build_object(v_k, v_v); v_val := v_fb;
              end if;
            elsif v_t = 'json' then
              v_val := v_v;
            elsif v_t = 'enum' then
              if v_s is not null and jsonb_exists(v_col->'v', v_s) then v_val := v_v;
              else v_raw := v_raw || jsonb_build_object(v_k, v_v); v_val := v_fb; end if;
            else
              raise exception 'Tipo de columna desconocido en la definición: %', v_t;
            end if;
          end if;
        end if;
        v_row := v_row || jsonb_build_object(v_c, v_val);
      end loop;

      -- campos desconocidos -> extra
      select coalesce(jsonb_object_agg(key, value), '{}'::jsonb) into v_extra
        from jsonb_each(v_item) where key <> all (v_known);
      if jsonb_exists(v_extra, '__m') then
        raise exception '%/%: el elemento ya trae un campo "__m" (reservado). Usa el botón de la app.', v_key, v_item->>'id';
      end if;
      v_m := '{}'::jsonb;
      if v_raw <> '{}'::jsonb then v_m := v_m || jsonb_build_object('raw', v_raw); end if;
      if jsonb_array_length(v_abs) > 0 then v_m := v_m || jsonb_build_object('abs', v_abs); end if;
      if jsonb_array_length(v_nul) > 0 then v_m := v_m || jsonb_build_object('nul', v_nul); end if;
      if v_m <> '{}'::jsonb then v_extra := v_extra || jsonb_build_object('__m', v_m); end if;
      v_row := v_row || jsonb_build_object('extra', v_extra);
      v_rows := v_rows || jsonb_build_array(v_row);
    end loop;

    if jsonb_array_length(v_rows) > 0 then
      v_colnames := array(select x->>'c' from jsonb_array_elements(v_spec->'cols') x);
      if v_single then
        v_colnames := array['user_id'] || v_colnames || array['extra'];
        v_target := 'user_id';
      else
        v_colnames := array['id', 'user_id'] || v_colnames || array['position', 'deleted_at', 'extra'];
        v_target := 'id';
      end if;
      select string_agg(quote_ident(n), ', ') into v_collist from unnest(v_colnames) n;
      select string_agg(format('%1$I = excluded.%1$I', n), ', ') into v_upd
        from unnest(v_colnames) n where n <> v_target;
      execute format(
        'insert into public.%I (%s) select %s from jsonb_populate_recordset(null::public.%I, $1) on conflict (%s) do update set %s',
        v_table, v_collist, v_collist, v_table, v_target, v_upd) using v_rows;
      v_nrows := v_nrows + jsonb_array_length(v_rows);

      -- Verificación fila por fila: se relee cada fila de la tabla y se compara, columna por
      -- columna, con lo que se quiso escribir (detecta redondeos, casts o triggers que alteren datos).
      v_tscols := array(select x->>'c' from jsonb_array_elements(v_spec->'cols') x where x->>'t' = 'ts');
      for v_row in select value from jsonb_array_elements(v_rows) loop
        if v_single then
          execute format('select to_jsonb(t) from public.%I t where t.user_id = $1', v_table) into v_back using v_user;
        else
          execute format('select to_jsonb(t) from public.%I t where t.user_id = $1 and t.id = $2', v_table)
            into v_back using v_user, (v_row->>'id')::uuid;
        end if;
        if v_back is null then
          raise exception 'VERIFICACIÓN FALLÓ en % (tabla %): la fila % no quedó en la tabla. Se revierte todo.', v_key, v_table, coalesce(v_row->>'id', 'de ajustes');
        end if;
        for v_k, v_v in select key, value from jsonb_each(v_row) loop
          v_backv := v_back->v_k;
          if v_k = any (v_tscols) and jsonb_typeof(v_v) = 'string' and jsonb_typeof(v_backv) = 'string' then
            v_same := (v_v #>> '{}')::timestamptz = (v_backv #>> '{}')::timestamptz;
          else
            v_same := v_v = v_backv;   -- jsonb compara los números por valor (12.5 = 12.50)
          end if;
          if not coalesce(v_same, false) then
            raise exception 'VERIFICACIÓN FALLÓ en % (tabla %), fila %, columna %: se esperaba % y la tabla tiene %. Se revierte todo.',
              v_key, v_table, coalesce(v_row->>'id', 'de ajustes'), v_k, left(v_v::text, 80), left(coalesce(v_backv::text, '(no existe la columna)'), 80);
          end if;
        end loop;
      end loop;
    end if;
  end loop;

  -- ---------- 3. Catálogos units / payment_methods (como seedCatalogs de la app) ----------
  -- El id es un UUID determinista calculado con el MISMO hash (cyrb128) que derivedUuid() de
  -- js/core/table-mapping.js, para que si la app vuelve a sembrar no haya duplicados.
  v_seeds := jsonb_build_array(
    jsonb_build_object('kind', 'unit', 'seed', v_user::text || '|unit|kg', 'code', 'kg', 'label', 'kg', 'dimension', 'mass', 'factor', 1, 'base', 'kg'),
    jsonb_build_object('kind', 'unit', 'seed', v_user::text || '|unit|g', 'code', 'g', 'label', 'g', 'dimension', 'mass', 'factor', 0.001, 'base', 'kg'),
    jsonb_build_object('kind', 'unit', 'seed', v_user::text || '|unit|l', 'code', 'l', 'label', 'L', 'dimension', 'volume', 'factor', 1, 'base', 'L'),
    jsonb_build_object('kind', 'unit', 'seed', v_user::text || '|unit|ml', 'code', 'ml', 'label', 'ml', 'dimension', 'volume', 'factor', 0.001, 'base', 'L'),
    jsonb_build_object('kind', 'unit', 'seed', v_user::text || '|unit|pza', 'code', 'pza', 'label', 'pza', 'dimension', 'piece', 'factor', 1, 'base', 'pza'),
    jsonb_build_object('kind', 'unit', 'seed', v_user::text || '|unit|paquete', 'code', 'paquete', 'label', 'paquete', 'dimension', 'pack', 'factor', 1, 'base', 'paquete'));
  -- Métodos de pago distintos (sin distinguir mayúsculas; gana la primera aparición) de gastos y plantillas.
  v_seeds := v_seeds || coalesce((
    with src as (
      select 1 as s, o, e from jsonb_array_elements(coalesce(v_doc->'expenses', '[]'::jsonb)) with ordinality as t(e, o)
      union all
      select 2 as s, o, e from jsonb_array_elements(coalesce(v_doc->'movementTemplates', '[]'::jsonb)) with ordinality as t(e, o)
    ), names as (
      select regexp_replace(e->>'paymentMethod', '^\s+|\s+$', '', 'g') as nm, s, o from src
      where jsonb_typeof(e->'paymentMethod') = 'string'
    ), firsts as (
      select distinct on (lower(nm)) nm, s, o from names where nm <> '' order by lower(nm), s, o
    )
    select jsonb_agg(jsonb_build_object('kind', 'pm', 'seed', v_user::text || '|pm|' || lower(nm), 'name', nm) order by s, o) from firsts
  ), '[]'::jsonb);

  for v_seed in select value from jsonb_array_elements(v_seeds) loop
    -- cyrb128 con aritmética de 32 bits sin signo (imul = producto módulo 2^32)
    h1 := 1779033703; h2 := 3144134277; h3 := 1013904242; h4 := 2773480762;
    v_text := v_seed->>'seed';
    for v_i in 1..char_length(v_text) loop
      v_cp := ascii(substr(v_text, v_i, 1));
      if v_cp > 65535 then
        v_units := array[55296 + (v_cp - 65536) / 1024, 56320 + (v_cp - 65536) % 1024];
      else
        v_units := array[v_cp];
      end if;
      foreach v_u in array v_units loop
        h1 := h2 # (((h1 # v_u)::numeric * 597399067) % 4294967296)::bigint;
        h2 := h3 # (((h2 # v_u)::numeric * 2869860233) % 4294967296)::bigint;
        h3 := h4 # (((h3 # v_u)::numeric * 951274213) % 4294967296)::bigint;
        h4 := h1 # (((h4 # v_u)::numeric * 2716044179) % 4294967296)::bigint;
      end loop;
    end loop;
    h1 := (((h3 # (h1 >> 18))::numeric * 597399067) % 4294967296)::bigint;
    h2 := (((h4 # (h2 >> 22))::numeric * 2869860233) % 4294967296)::bigint;
    h3 := (((h1 # (h3 >> 17))::numeric * 951274213) % 4294967296)::bigint;
    h4 := (((h2 # (h4 >> 19))::numeric * 2716044179) % 4294967296)::bigint;
    h1 := h1 # (h2 # h3 # h4);
    h2 := h2 # h1;
    h3 := h3 # h1;
    h4 := h4 # h1;
    v_hex := lpad(to_hex(h1), 8, '0') || lpad(to_hex(h2), 8, '0') || lpad(to_hex(h3), 8, '0') || lpad(to_hex(h4), 8, '0');
    v_seed_id := (substr(v_hex, 1, 8) || '-' || substr(v_hex, 9, 4) || '-5' || substr(v_hex, 14, 3) || '-'
      || substr('89ab', ((strpos('0123456789abcdef', substr(v_hex, 17, 1)) - 1) % 4) + 1, 1) || substr(v_hex, 18, 3)
      || '-' || substr(v_hex, 21, 12))::uuid;

    if v_seed->>'kind' = 'unit' then
      insert into public.units (id, user_id, code, label, dimension, to_base_factor, base_label, status, extra, deleted_at)
      values (v_seed_id, v_user, v_seed->>'code', v_seed->>'label', v_seed->>'dimension',
              (v_seed->>'factor')::numeric, v_seed->>'base', 'active', '{}'::jsonb, null)
      on conflict do nothing;   -- si ya existe (mismo id o mismo código activo) se conserva
      get diagnostics v_cnt = row_count;
      v_nunits := v_nunits + v_cnt;
    else
      insert into public.payment_methods (id, user_id, name, status, extra, deleted_at)
      values (v_seed_id, v_user, v_seed->>'name', 'active', '{}'::jsonb, null)
      on conflict do nothing;
      get diagnostics v_cnt = row_count;
      v_npm := v_npm + v_cnt;
    end if;
  end loop;

  -- ---------- 4. VERIFICACIÓN (antes de confirmar) ----------
  raise notice '=== Resumen de la migración (usuario %) ===', v_user;
  for v_spec in select value from jsonb_array_elements(v_specs) loop
    v_key := v_spec->>'key';
    v_table := v_spec->>'table';
    v_single := coalesce((v_spec->>'single')::boolean, false);
    if v_single then
      v_expected := case when jsonb_typeof(v_doc->v_key) = 'object' then 1 else 0 end;
      select count(*) into v_actual from public.user_settings where user_id = v_user;
    else
      v_arr := case when jsonb_exists(v_doc, v_key) then v_doc->v_key else '[]'::jsonb end;
      v_expected := jsonb_array_length(v_arr);
      execute format('select count(*) from public.%I where user_id = $1 and deleted_at is null', v_table)
        into v_actual using v_user;
      v_counts := v_counts || jsonb_build_object(v_key, v_expected);
    end if;
    if v_expected <> v_actual then
      raise exception 'VERIFICACIÓN FALLÓ en %: JSON tiene % filas y la tabla % tiene % (quizá hay filas previas en la tabla que no están en el JSON). Se revierte todo.',
        v_key, v_expected, v_table, v_actual;
    end if;
    for v_sum in select value from jsonb_array_elements(coalesce(v_spec->'sums', '[]'::jsonb)) loop
      select coalesce(sum(round((e->>(v_sum->>'k'))::numeric * 100)), 0) into v_je
        from jsonb_array_elements(v_arr) e where jsonb_typeof(e->(v_sum->>'k')) = 'number';
      execute format('select coalesce(sum(round(%I * 100)), 0) from public.%I where user_id = $1 and deleted_at is null',
        v_sum->>'c', v_table) into v_te using v_user;
      if v_je <> v_te then
        raise exception 'VERIFICACIÓN FALLÓ en %.%: suma en centavos JSON = %, tabla = %. Se revierte todo.',
          v_key, v_sum->>'c', v_je, v_te;
      end if;
      raise notice '  %.% suma = % centavos (JSON = tabla)', v_key, v_sum->>'c', v_te;
    end loop;
    raise notice '  % -> %: % filas (JSON = tabla)', v_key, v_table, v_actual;
  end loop;
  raise notice '  units sembradas: %, payment_methods sembrados: % (los ya existentes se conservan)', v_nunits, v_npm;

  -- ---------- 5. Solo si todo coincide: activar el modo tablas (como completeModeSwitch) ----------
  v_version := case when jsonb_typeof(v_doc->'version') = 'number' then (v_doc->>'version')::integer end;
  insert into public.storage_meta (user_id, storage_mode, migrated_at, doc_version, counts)
  values (v_user, 'tables', now(), v_version, v_counts)
  on conflict (user_id) do update set
    storage_mode = excluded.storage_mode,
    migrated_at = excluded.migrated_at,
    doc_version = excluded.doc_version,
    counts = excluded.counts;

  -- ---------- 6. Ensayo o migración real ----------
  if v_ensayo then
    raise exception 'ENSAYO OK: todo coincide; nada se guardó. Cambia v_ensayo a false para migrar de verdad.'
      using detail = 'Filas que se migrarían: ' || v_nrows || '. Conteos por colección: ' || v_counts::text;
  end if;
  raise notice 'LISTO: % filas migradas; storage_meta.storage_mode = tables (doc_version %). Recarga la app.', v_nrows, v_version;
end
$mig$;

-- Resultado visible (solo se llega aquí si la migración REAL terminó bien; en ensayo el script
-- ya se detuvo con el mensaje "ENSAYO OK"). Debe mostrar storage_mode = tables.
select storage_mode, migrated_at, doc_version, counts from public.storage_meta;
