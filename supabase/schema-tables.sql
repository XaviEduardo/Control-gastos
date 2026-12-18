-- Control de Gastos — Esquema de TABLAS relacionales (Fase 1: de documento JSON a tablas).
-- Ejecutar en: Supabase Dashboard > SQL Editor > New query > Run. Es idempotente (se puede repetir).
--
-- Convive con supabase/schema.sql (tabla app_data, modo JSON): NO la modifica ni la borra. La app
-- sigue en modo JSON hasta que, desde Configuración > Almacenamiento, el usuario pulse
-- "Migrar a tablas" (que copia, verifica y recién entonces escribe storage_meta.storage_mode='tables').
--
-- Convenciones:
--   * id uuid (los ids del documento ya son UUID; los legados no-UUID se regeneran en la app de
--     forma determinista y el original queda en extra.__m.raw.id).
--   * user_id = auth.uid() por defecto; RLS con 4 políticas por tabla (solo la propia fila).
--   * created_at/updated_at los maneja el servidor (trigger set_updated_at): "última escritura gana"
--     por fila. Los createdAt/updatedAt del modelo viven en item_created_at/item_updated_at.
--   * deleted_at: borrado suave para que otros dispositivos sincronicen eliminaciones.
--   * position: orden del arreglo original (solo como pista de orden).
--   * extra jsonb: campos desconocidos/legados y valores que la columna no puede representar.
--   * Dinero numeric(12,2) con CHECK (>= 0); fechas date; estados con CHECK.
--   * Las claves foráneas son anulables a propósito: los datos legados pueden traer referencias
--     colgantes; la app las conserva en extra en vez de perder el dato.

create or replace function public.set_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- ---------- storage_meta: modo de almacenamiento por usuario ----------
create table if not exists public.storage_meta (
  user_id uuid primary key default auth.uid() references auth.users(id) on delete cascade,
  storage_mode text not null default 'json' check (storage_mode in ('json', 'tables')),
  migrated_at timestamptz,
  doc_version integer,
  counts jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
comment on table public.storage_meta is 'Modo de almacenamiento del usuario (json = app_data, tables = estas tablas) y datos de la migración.';
alter table public.storage_meta enable row level security;
drop policy if exists "select_own_storage_meta" on public.storage_meta;
create policy "select_own_storage_meta" on public.storage_meta for select
  using (auth.uid() = user_id);
drop policy if exists "insert_own_storage_meta" on public.storage_meta;
create policy "insert_own_storage_meta" on public.storage_meta for insert
  with check (auth.uid() = user_id);
drop policy if exists "update_own_storage_meta" on public.storage_meta;
create policy "update_own_storage_meta" on public.storage_meta for update
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);
drop policy if exists "delete_own_storage_meta" on public.storage_meta;
create policy "delete_own_storage_meta" on public.storage_meta for delete
  using (auth.uid() = user_id);
drop trigger if exists trg_storage_meta_updated_at on public.storage_meta;
create trigger trg_storage_meta_updated_at before insert or update on public.storage_meta
  for each row execute function public.set_updated_at();

-- ---------- income_types ----------
create table if not exists public.income_types (
  id uuid primary key,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name text not null default '',
  status text not null default 'active' check (status in ('active', 'inactive')),
  position integer not null default 0,
  extra jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
comment on table public.income_types is 'Tipos de ingreso (catálogo editable).';
create index if not exists idx_income_types_user on public.income_types (user_id, deleted_at);
alter table public.income_types enable row level security;
drop policy if exists "select_own_income_types" on public.income_types;
create policy "select_own_income_types" on public.income_types for select
  using (auth.uid() = user_id);
drop policy if exists "insert_own_income_types" on public.income_types;
create policy "insert_own_income_types" on public.income_types for insert
  with check (auth.uid() = user_id);
drop policy if exists "update_own_income_types" on public.income_types;
create policy "update_own_income_types" on public.income_types for update
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);
drop policy if exists "delete_own_income_types" on public.income_types;
create policy "delete_own_income_types" on public.income_types for delete
  using (auth.uid() = user_id);
drop trigger if exists trg_income_types_updated_at on public.income_types;
create trigger trg_income_types_updated_at before insert or update on public.income_types
  for each row execute function public.set_updated_at();

-- ---------- expense_categories ----------
create table if not exists public.expense_categories (
  id uuid primary key,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name text not null default '',
  icon text not null default '',
  status text not null default 'active' check (status in ('active', 'inactive')),
  position integer not null default 0,
  extra jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
comment on table public.expense_categories is 'Categorías de gasto (catálogo editable).';
create index if not exists idx_expense_categories_user on public.expense_categories (user_id, deleted_at);
alter table public.expense_categories enable row level security;
drop policy if exists "select_own_expense_categories" on public.expense_categories;
create policy "select_own_expense_categories" on public.expense_categories for select
  using (auth.uid() = user_id);
drop policy if exists "insert_own_expense_categories" on public.expense_categories;
create policy "insert_own_expense_categories" on public.expense_categories for insert
  with check (auth.uid() = user_id);
drop policy if exists "update_own_expense_categories" on public.expense_categories;
create policy "update_own_expense_categories" on public.expense_categories for update
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);
drop policy if exists "delete_own_expense_categories" on public.expense_categories;
create policy "delete_own_expense_categories" on public.expense_categories for delete
  using (auth.uid() = user_id);
drop trigger if exists trg_expense_categories_updated_at on public.expense_categories;
create trigger trg_expense_categories_updated_at before insert or update on public.expense_categories
  for each row execute function public.set_updated_at();

-- ---------- grocery_categories ----------
create table if not exists public.grocery_categories (
  id uuid primary key,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name text not null default '',
  icon text not null default '',
  status text not null default 'active' check (status in ('active', 'inactive')),
  position integer not null default 0,
  extra jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
comment on table public.grocery_categories is 'Categorías de mandado (catálogo editable).';
create index if not exists idx_grocery_categories_user on public.grocery_categories (user_id, deleted_at);
alter table public.grocery_categories enable row level security;
drop policy if exists "select_own_grocery_categories" on public.grocery_categories;
create policy "select_own_grocery_categories" on public.grocery_categories for select
  using (auth.uid() = user_id);
drop policy if exists "insert_own_grocery_categories" on public.grocery_categories;
create policy "insert_own_grocery_categories" on public.grocery_categories for insert
  with check (auth.uid() = user_id);
drop policy if exists "update_own_grocery_categories" on public.grocery_categories;
create policy "update_own_grocery_categories" on public.grocery_categories for update
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);
drop policy if exists "delete_own_grocery_categories" on public.grocery_categories;
create policy "delete_own_grocery_categories" on public.grocery_categories for delete
  using (auth.uid() = user_id);
drop trigger if exists trg_grocery_categories_updated_at on public.grocery_categories;
create trigger trg_grocery_categories_updated_at before insert or update on public.grocery_categories
  for each row execute function public.set_updated_at();

-- ---------- store_chains ----------
create table if not exists public.store_chains (
  id uuid primary key,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name text not null default '',
  notes text not null default '',
  status text not null default 'active' check (status in ('active', 'inactive')),
  position integer not null default 0,
  extra jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
comment on table public.store_chains is 'Cadenas de tiendas.';
create index if not exists idx_store_chains_user on public.store_chains (user_id, deleted_at);
alter table public.store_chains enable row level security;
drop policy if exists "select_own_store_chains" on public.store_chains;
create policy "select_own_store_chains" on public.store_chains for select
  using (auth.uid() = user_id);
drop policy if exists "insert_own_store_chains" on public.store_chains;
create policy "insert_own_store_chains" on public.store_chains for insert
  with check (auth.uid() = user_id);
drop policy if exists "update_own_store_chains" on public.store_chains;
create policy "update_own_store_chains" on public.store_chains for update
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);
drop policy if exists "delete_own_store_chains" on public.store_chains;
create policy "delete_own_store_chains" on public.store_chains for delete
  using (auth.uid() = user_id);
drop trigger if exists trg_store_chains_updated_at on public.store_chains;
create trigger trg_store_chains_updated_at before insert or update on public.store_chains
  for each row execute function public.set_updated_at();

-- ---------- legacy_stores ----------
create table if not exists public.legacy_stores (
  id uuid primary key,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name text not null default '',
  location text not null default '',
  notes text not null default '',
  status text not null default 'active' check (status in ('active', 'inactive')),
  position integer not null default 0,
  extra jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
comment on table public.legacy_stores is 'Tiendas planas heredadas (v1/v2); se conservan por compatibilidad.';
create index if not exists idx_legacy_stores_user on public.legacy_stores (user_id, deleted_at);
alter table public.legacy_stores enable row level security;
drop policy if exists "select_own_legacy_stores" on public.legacy_stores;
create policy "select_own_legacy_stores" on public.legacy_stores for select
  using (auth.uid() = user_id);
drop policy if exists "insert_own_legacy_stores" on public.legacy_stores;
create policy "insert_own_legacy_stores" on public.legacy_stores for insert
  with check (auth.uid() = user_id);
drop policy if exists "update_own_legacy_stores" on public.legacy_stores;
create policy "update_own_legacy_stores" on public.legacy_stores for update
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);
drop policy if exists "delete_own_legacy_stores" on public.legacy_stores;
create policy "delete_own_legacy_stores" on public.legacy_stores for delete
  using (auth.uid() = user_id);
drop trigger if exists trg_legacy_stores_updated_at on public.legacy_stores;
create trigger trg_legacy_stores_updated_at before insert or update on public.legacy_stores
  for each row execute function public.set_updated_at();

-- ---------- store_branches ----------
create table if not exists public.store_branches (
  id uuid primary key,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  chain_id uuid references public.store_chains(id) on delete restrict,
  name text not null default '',
  location text not null default '',
  notes text not null default '',
  status text not null default 'active' check (status in ('active', 'inactive')),
  position integer not null default 0,
  extra jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
comment on table public.store_branches is 'Sucursales de una cadena de tiendas.';
create index if not exists idx_store_branches_user on public.store_branches (user_id, deleted_at);
create index if not exists idx_store_branches_chain_id on public.store_branches (chain_id);
alter table public.store_branches enable row level security;
drop policy if exists "select_own_store_branches" on public.store_branches;
create policy "select_own_store_branches" on public.store_branches for select
  using (auth.uid() = user_id);
drop policy if exists "insert_own_store_branches" on public.store_branches;
create policy "insert_own_store_branches" on public.store_branches for insert
  with check (auth.uid() = user_id);
drop policy if exists "update_own_store_branches" on public.store_branches;
create policy "update_own_store_branches" on public.store_branches for update
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);
drop policy if exists "delete_own_store_branches" on public.store_branches;
create policy "delete_own_store_branches" on public.store_branches for delete
  using (auth.uid() = user_id);
drop trigger if exists trg_store_branches_updated_at on public.store_branches;
create trigger trg_store_branches_updated_at before insert or update on public.store_branches
  for each row execute function public.set_updated_at();

-- ---------- grocery_products ----------
create table if not exists public.grocery_products (
  id uuid primary key,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name text not null default '',
  category_id uuid references public.grocery_categories(id) on delete restrict,
  preferred_unit text not null default '',
  notes text not null default '',
  status text not null default 'active' check (status in ('active', 'inactive')),
  position integer not null default 0,
  extra jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
comment on table public.grocery_products is 'Productos de mandado (concepto, sin marca ni presentación).';
create index if not exists idx_grocery_products_user on public.grocery_products (user_id, deleted_at);
create index if not exists idx_grocery_products_category_id on public.grocery_products (category_id);
alter table public.grocery_products enable row level security;
drop policy if exists "select_own_grocery_products" on public.grocery_products;
create policy "select_own_grocery_products" on public.grocery_products for select
  using (auth.uid() = user_id);
drop policy if exists "insert_own_grocery_products" on public.grocery_products;
create policy "insert_own_grocery_products" on public.grocery_products for insert
  with check (auth.uid() = user_id);
drop policy if exists "update_own_grocery_products" on public.grocery_products;
create policy "update_own_grocery_products" on public.grocery_products for update
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);
drop policy if exists "delete_own_grocery_products" on public.grocery_products;
create policy "delete_own_grocery_products" on public.grocery_products for delete
  using (auth.uid() = user_id);
drop trigger if exists trg_grocery_products_updated_at on public.grocery_products;
create trigger trg_grocery_products_updated_at before insert or update on public.grocery_products
  for each row execute function public.set_updated_at();

-- ---------- product_variants ----------
create table if not exists public.product_variants (
  id uuid primary key,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  product_id uuid references public.grocery_products(id) on delete restrict,
  brand text,
  name text,
  presentation_amount numeric,
  presentation_unit text,
  purchase_unit text not null default '',
  notes text not null default '',
  preferred_branch_id uuid references public.store_branches(id) on delete set null,
  default_price numeric(12,2) check (default_price >= 0),
  status text not null default 'active' check (status in ('active', 'inactive')),
  position integer not null default 0,
  extra jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
comment on table public.product_variants is 'Variantes (SKU) de un producto: marca, presentación y unidad de compra.';
create index if not exists idx_product_variants_user on public.product_variants (user_id, deleted_at);
create index if not exists idx_product_variants_product_id on public.product_variants (product_id);
create index if not exists idx_product_variants_preferred_branch_id on public.product_variants (preferred_branch_id);
alter table public.product_variants enable row level security;
drop policy if exists "select_own_product_variants" on public.product_variants;
create policy "select_own_product_variants" on public.product_variants for select
  using (auth.uid() = user_id);
drop policy if exists "insert_own_product_variants" on public.product_variants;
create policy "insert_own_product_variants" on public.product_variants for insert
  with check (auth.uid() = user_id);
drop policy if exists "update_own_product_variants" on public.product_variants;
create policy "update_own_product_variants" on public.product_variants for update
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);
drop policy if exists "delete_own_product_variants" on public.product_variants;
create policy "delete_own_product_variants" on public.product_variants for delete
  using (auth.uid() = user_id);
drop trigger if exists trg_product_variants_updated_at on public.product_variants;
create trigger trg_product_variants_updated_at before insert or update on public.product_variants
  for each row execute function public.set_updated_at();

-- ---------- incomes ----------
create table if not exists public.incomes (
  id uuid primary key,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  description text not null default '',
  income_type_id uuid references public.income_types(id) on delete restrict,
  amount numeric(12,2) not null default 0 check (amount >= 0),
  date date not null,
  frequency text not null default '',
  custom_rule jsonb,
  due_day integer,
  end_date date,
  notes text not null default '',
  item_created_at timestamptz,
  item_updated_at timestamptz,
  position integer not null default 0,
  extra jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
comment on table public.incomes is 'Ingresos (únicos o recurrentes).';
create index if not exists idx_incomes_user on public.incomes (user_id, deleted_at);
create index if not exists idx_incomes_income_type_id on public.incomes (income_type_id);
create index if not exists idx_incomes_user_date on public.incomes (user_id, date);
alter table public.incomes enable row level security;
drop policy if exists "select_own_incomes" on public.incomes;
create policy "select_own_incomes" on public.incomes for select
  using (auth.uid() = user_id);
drop policy if exists "insert_own_incomes" on public.incomes;
create policy "insert_own_incomes" on public.incomes for insert
  with check (auth.uid() = user_id);
drop policy if exists "update_own_incomes" on public.incomes;
create policy "update_own_incomes" on public.incomes for update
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);
drop policy if exists "delete_own_incomes" on public.incomes;
create policy "delete_own_incomes" on public.incomes for delete
  using (auth.uid() = user_id);
drop trigger if exists trg_incomes_updated_at on public.incomes;
create trigger trg_incomes_updated_at before insert or update on public.incomes
  for each row execute function public.set_updated_at();

-- ---------- expenses ----------
create table if not exists public.expenses (
  id uuid primary key,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  description text not null default '',
  category_id uuid references public.expense_categories(id) on delete restrict,
  amount numeric(12,2) not null default 0 check (amount >= 0),
  date date not null,
  frequency text not null default '',
  custom_rule jsonb,
  due_day integer,
  end_date date,
  payment_method text not null default '',
  notes text not null default '',
  item_created_at timestamptz,
  item_updated_at timestamptz,
  position integer not null default 0,
  extra jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
comment on table public.expenses is 'Gastos (únicos o recurrentes).';
create index if not exists idx_expenses_user on public.expenses (user_id, deleted_at);
create index if not exists idx_expenses_category_id on public.expenses (category_id);
create index if not exists idx_expenses_user_date on public.expenses (user_id, date);
alter table public.expenses enable row level security;
drop policy if exists "select_own_expenses" on public.expenses;
create policy "select_own_expenses" on public.expenses for select
  using (auth.uid() = user_id);
drop policy if exists "insert_own_expenses" on public.expenses;
create policy "insert_own_expenses" on public.expenses for insert
  with check (auth.uid() = user_id);
drop policy if exists "update_own_expenses" on public.expenses;
create policy "update_own_expenses" on public.expenses for update
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);
drop policy if exists "delete_own_expenses" on public.expenses;
create policy "delete_own_expenses" on public.expenses for delete
  using (auth.uid() = user_id);
drop trigger if exists trg_expenses_updated_at on public.expenses;
create trigger trg_expenses_updated_at before insert or update on public.expenses
  for each row execute function public.set_updated_at();

-- ---------- expense_payments ----------
create table if not exists public.expense_payments (
  id uuid primary key,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  expense_id uuid references public.expenses(id) on delete restrict,
  occurrence_date date not null,
  paid_date date,
  item_created_at timestamptz,
  position integer not null default 0,
  extra jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
comment on table public.expense_payments is 'Ocurrencias de gastos marcadas como pagadas.';
create index if not exists idx_expense_payments_user on public.expense_payments (user_id, deleted_at);
create index if not exists idx_expense_payments_expense_id on public.expense_payments (expense_id);
create index if not exists idx_expense_payments_user_occurrence_date on public.expense_payments (user_id, occurrence_date);
alter table public.expense_payments enable row level security;
drop policy if exists "select_own_expense_payments" on public.expense_payments;
create policy "select_own_expense_payments" on public.expense_payments for select
  using (auth.uid() = user_id);
drop policy if exists "insert_own_expense_payments" on public.expense_payments;
create policy "insert_own_expense_payments" on public.expense_payments for insert
  with check (auth.uid() = user_id);
drop policy if exists "update_own_expense_payments" on public.expense_payments;
create policy "update_own_expense_payments" on public.expense_payments for update
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);
drop policy if exists "delete_own_expense_payments" on public.expense_payments;
create policy "delete_own_expense_payments" on public.expense_payments for delete
  using (auth.uid() = user_id);
drop trigger if exists trg_expense_payments_updated_at on public.expense_payments;
create trigger trg_expense_payments_updated_at before insert or update on public.expense_payments
  for each row execute function public.set_updated_at();

-- ---------- movement_templates ----------
create table if not exists public.movement_templates (
  id uuid primary key,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  type text not null default 'income' check (type in ('income', 'expense')),
  name text not null default '',
  description text not null default '',
  amount numeric(12,2) check (amount >= 0),
  income_type_id uuid references public.income_types(id) on delete set null,
  category_id uuid references public.expense_categories(id) on delete set null,
  frequency text not null default '',
  weekday integer,
  due_day integer,
  interval_days integer,
  payment_method text not null default '',
  notes text not null default '',
  item_created_at timestamptz,
  item_updated_at timestamptz,
  position integer not null default 0,
  extra jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
comment on table public.movement_templates is 'Plantillas para registrar movimientos rápido.';
create index if not exists idx_movement_templates_user on public.movement_templates (user_id, deleted_at);
create index if not exists idx_movement_templates_income_type_id on public.movement_templates (income_type_id);
create index if not exists idx_movement_templates_category_id on public.movement_templates (category_id);
alter table public.movement_templates enable row level security;
drop policy if exists "select_own_movement_templates" on public.movement_templates;
create policy "select_own_movement_templates" on public.movement_templates for select
  using (auth.uid() = user_id);
drop policy if exists "insert_own_movement_templates" on public.movement_templates;
create policy "insert_own_movement_templates" on public.movement_templates for insert
  with check (auth.uid() = user_id);
drop policy if exists "update_own_movement_templates" on public.movement_templates;
create policy "update_own_movement_templates" on public.movement_templates for update
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);
drop policy if exists "delete_own_movement_templates" on public.movement_templates;
create policy "delete_own_movement_templates" on public.movement_templates for delete
  using (auth.uid() = user_id);
drop trigger if exists trg_movement_templates_updated_at on public.movement_templates;
create trigger trg_movement_templates_updated_at before insert or update on public.movement_templates
  for each row execute function public.set_updated_at();

-- ---------- grocery_lists ----------
create table if not exists public.grocery_lists (
  id uuid primary key,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name text not null default '',
  start_date date not null,
  week_number integer,
  status text not null default '',
  budget numeric(12,2) check (budget >= 0),
  notes text not null default '',
  linked_expense_id uuid references public.expenses(id) on delete set null,
  active_branch_id uuid references public.store_branches(id) on delete set null,
  item_created_at timestamptz,
  item_updated_at timestamptz,
  position integer not null default 0,
  extra jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
comment on table public.grocery_lists is 'Listas de mandado.';
create index if not exists idx_grocery_lists_user on public.grocery_lists (user_id, deleted_at);
create index if not exists idx_grocery_lists_linked_expense_id on public.grocery_lists (linked_expense_id);
create index if not exists idx_grocery_lists_active_branch_id on public.grocery_lists (active_branch_id);
create index if not exists idx_grocery_lists_user_start_date on public.grocery_lists (user_id, start_date);
alter table public.grocery_lists enable row level security;
drop policy if exists "select_own_grocery_lists" on public.grocery_lists;
create policy "select_own_grocery_lists" on public.grocery_lists for select
  using (auth.uid() = user_id);
drop policy if exists "insert_own_grocery_lists" on public.grocery_lists;
create policy "insert_own_grocery_lists" on public.grocery_lists for insert
  with check (auth.uid() = user_id);
drop policy if exists "update_own_grocery_lists" on public.grocery_lists;
create policy "update_own_grocery_lists" on public.grocery_lists for update
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);
drop policy if exists "delete_own_grocery_lists" on public.grocery_lists;
create policy "delete_own_grocery_lists" on public.grocery_lists for delete
  using (auth.uid() = user_id);
drop trigger if exists trg_grocery_lists_updated_at on public.grocery_lists;
create trigger trg_grocery_lists_updated_at before insert or update on public.grocery_lists
  for each row execute function public.set_updated_at();

-- ---------- grocery_list_items ----------
create table if not exists public.grocery_list_items (
  id uuid primary key,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  grocery_list_id uuid references public.grocery_lists(id) on delete restrict,
  product_id uuid references public.grocery_products(id) on delete restrict,
  product_variant_id uuid references public.product_variants(id) on delete set null,
  category_id uuid references public.grocery_categories(id) on delete set null,
  quantity numeric not null default 0,
  unit text not null default '',
  selected_store_id uuid,
  selected_branch_id uuid references public.store_branches(id) on delete set null,
  estimated_price numeric(12,2) check (estimated_price >= 0),
  actual_price numeric(12,2) check (actual_price >= 0),
  purchased boolean not null default false,
  notes text not null default '',
  position integer not null default 0,
  extra jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
comment on table public.grocery_list_items is 'Productos dentro de una lista de mandado.';
create index if not exists idx_grocery_list_items_user on public.grocery_list_items (user_id, deleted_at);
create index if not exists idx_grocery_list_items_grocery_list_id on public.grocery_list_items (grocery_list_id);
create index if not exists idx_grocery_list_items_product_id on public.grocery_list_items (product_id);
create index if not exists idx_grocery_list_items_product_variant_id on public.grocery_list_items (product_variant_id);
create index if not exists idx_grocery_list_items_category_id on public.grocery_list_items (category_id);
create index if not exists idx_grocery_list_items_selected_branch_id on public.grocery_list_items (selected_branch_id);
alter table public.grocery_list_items enable row level security;
drop policy if exists "select_own_grocery_list_items" on public.grocery_list_items;
create policy "select_own_grocery_list_items" on public.grocery_list_items for select
  using (auth.uid() = user_id);
drop policy if exists "insert_own_grocery_list_items" on public.grocery_list_items;
create policy "insert_own_grocery_list_items" on public.grocery_list_items for insert
  with check (auth.uid() = user_id);
drop policy if exists "update_own_grocery_list_items" on public.grocery_list_items;
create policy "update_own_grocery_list_items" on public.grocery_list_items for update
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);
drop policy if exists "delete_own_grocery_list_items" on public.grocery_list_items;
create policy "delete_own_grocery_list_items" on public.grocery_list_items for delete
  using (auth.uid() = user_id);
drop trigger if exists trg_grocery_list_items_updated_at on public.grocery_list_items;
create trigger trg_grocery_list_items_updated_at before insert or update on public.grocery_list_items
  for each row execute function public.set_updated_at();

-- ---------- prices ----------
create table if not exists public.prices (
  id uuid primary key,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  product_id uuid references public.grocery_products(id) on delete restrict,
  product_variant_id uuid references public.product_variants(id) on delete set null,
  store_id uuid,
  branch_id uuid references public.store_branches(id) on delete set null,
  price numeric(12,2) not null default 0 check (price >= 0),
  unit text not null default '',
  quantity numeric not null default 0,
  date date not null,
  notes text not null default '',
  source text not null default 'purchase' check (source in ('purchase', 'manual', 'external')),
  grocery_list_item_id uuid references public.grocery_list_items(id) on delete set null,
  item_created_at timestamptz,
  position integer not null default 0,
  extra jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
comment on table public.prices is 'Precios observados de productos en sucursales.';
create index if not exists idx_prices_user on public.prices (user_id, deleted_at);
create index if not exists idx_prices_product_id on public.prices (product_id);
create index if not exists idx_prices_product_variant_id on public.prices (product_variant_id);
create index if not exists idx_prices_branch_id on public.prices (branch_id);
create index if not exists idx_prices_grocery_list_item_id on public.prices (grocery_list_item_id);
create index if not exists idx_prices_user_date on public.prices (user_id, date);
alter table public.prices enable row level security;
drop policy if exists "select_own_prices" on public.prices;
create policy "select_own_prices" on public.prices for select
  using (auth.uid() = user_id);
drop policy if exists "insert_own_prices" on public.prices;
create policy "insert_own_prices" on public.prices for insert
  with check (auth.uid() = user_id);
drop policy if exists "update_own_prices" on public.prices;
create policy "update_own_prices" on public.prices for update
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);
drop policy if exists "delete_own_prices" on public.prices;
create policy "delete_own_prices" on public.prices for delete
  using (auth.uid() = user_id);
drop trigger if exists trg_prices_updated_at on public.prices;
create trigger trg_prices_updated_at before insert or update on public.prices
  for each row execute function public.set_updated_at();

-- ---------- budgets ----------
create table if not exists public.budgets (
  id uuid primary key,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  scope text not null default 'weekly' check (scope in ('weekly', 'monthly', 'grocery', 'category')),
  category_id uuid references public.expense_categories(id) on delete set null,
  amount numeric(12,2) not null default 0 check (amount >= 0),
  item_created_at timestamptz,
  item_updated_at timestamptz,
  position integer not null default 0,
  extra jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
comment on table public.budgets is 'Presupuestos (semanal, mensual, mandado o por categoría).';
create index if not exists idx_budgets_user on public.budgets (user_id, deleted_at);
create index if not exists idx_budgets_category_id on public.budgets (category_id);
alter table public.budgets enable row level security;
drop policy if exists "select_own_budgets" on public.budgets;
create policy "select_own_budgets" on public.budgets for select
  using (auth.uid() = user_id);
drop policy if exists "insert_own_budgets" on public.budgets;
create policy "insert_own_budgets" on public.budgets for insert
  with check (auth.uid() = user_id);
drop policy if exists "update_own_budgets" on public.budgets;
create policy "update_own_budgets" on public.budgets for update
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);
drop policy if exists "delete_own_budgets" on public.budgets;
create policy "delete_own_budgets" on public.budgets for delete
  using (auth.uid() = user_id);
drop trigger if exists trg_budgets_updated_at on public.budgets;
create trigger trg_budgets_updated_at before insert or update on public.budgets
  for each row execute function public.set_updated_at();

-- ---------- user_settings: preferencias (1 fila por usuario) ----------
create table if not exists public.user_settings (
  user_id uuid primary key default auth.uid() references auth.users(id) on delete cascade,
  currency text,
  mode text check (mode is null or mode in ('system', 'light', 'dark')),
  palette text,
  theme text,
  mandado_category_id uuid references public.expense_categories(id) on delete set null,
  reminders_days integer,
  selected_week integer,
  selected_month integer,
  selected_year integer,
  selected_week_date text,
  selected_grocery_list_id uuid,
  sidebar_collapsed boolean,
  extra jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
comment on table public.user_settings is 'Preferencias del usuario (1 fila por usuario); lo no mapeado queda en extra.';
create index if not exists idx_user_settings_mandado_category_id on public.user_settings (mandado_category_id);

alter table public.user_settings enable row level security;
drop policy if exists "select_own_user_settings" on public.user_settings;
create policy "select_own_user_settings" on public.user_settings for select
  using (auth.uid() = user_id);
drop policy if exists "insert_own_user_settings" on public.user_settings;
create policy "insert_own_user_settings" on public.user_settings for insert
  with check (auth.uid() = user_id);
drop policy if exists "update_own_user_settings" on public.user_settings;
create policy "update_own_user_settings" on public.user_settings for update
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);
drop policy if exists "delete_own_user_settings" on public.user_settings;
create policy "delete_own_user_settings" on public.user_settings for delete
  using (auth.uid() = user_id);
drop trigger if exists trg_user_settings_updated_at on public.user_settings;
create trigger trg_user_settings_updated_at before insert or update on public.user_settings
  for each row execute function public.set_updated_at();

-- ---------- units: unidades de medida del usuario (colección editable en Configuración > Mandado) ----------
create table if not exists public.units (
  id uuid primary key,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  code text not null,
  label text not null,
  dimension text not null check (dimension in ('mass', 'volume', 'piece', 'pack')),
  to_base_factor numeric not null check (to_base_factor > 0),
  base_label text not null,
  status text not null default 'active' check (status in ('active', 'inactive')),
  extra jsonb not null default '{}'::jsonb,
  position integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
-- Unidades editables: `units` pasó a ser una colección del documento (orden por `position`).
-- Para bases ya creadas antes de este cambio (aditivo e idempotente):
alter table public.units add column if not exists position integer not null default 0;
comment on table public.units is 'Unidades de medida del usuario: factor para convertir a la unidad base de su dimensión.';
create unique index if not exists uq_units_user_code on public.units (user_id, code) where deleted_at is null;
alter table public.units enable row level security;
drop policy if exists "select_own_units" on public.units;
create policy "select_own_units" on public.units for select
  using (auth.uid() = user_id);
drop policy if exists "insert_own_units" on public.units;
create policy "insert_own_units" on public.units for insert
  with check (auth.uid() = user_id);
drop policy if exists "update_own_units" on public.units;
create policy "update_own_units" on public.units for update
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);
drop policy if exists "delete_own_units" on public.units;
create policy "delete_own_units" on public.units for delete
  using (auth.uid() = user_id);
drop trigger if exists trg_units_updated_at on public.units;
create trigger trg_units_updated_at before insert or update on public.units
  for each row execute function public.set_updated_at();

-- ---------- payment_methods: métodos de pago por usuario (UI editable en la Fase 2) ----------
create table if not exists public.payment_methods (
  id uuid primary key,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name text not null,
  status text not null default 'active' check (status in ('active', 'inactive')),
  extra jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
comment on table public.payment_methods is 'Métodos de pago del usuario (hoy el gasto guarda el nombre en texto libre).';
create unique index if not exists uq_payment_methods_user_name on public.payment_methods (user_id, lower(name)) where deleted_at is null;
alter table public.payment_methods enable row level security;
drop policy if exists "select_own_payment_methods" on public.payment_methods;
create policy "select_own_payment_methods" on public.payment_methods for select
  using (auth.uid() = user_id);
drop policy if exists "insert_own_payment_methods" on public.payment_methods;
create policy "insert_own_payment_methods" on public.payment_methods for insert
  with check (auth.uid() = user_id);
drop policy if exists "update_own_payment_methods" on public.payment_methods;
create policy "update_own_payment_methods" on public.payment_methods for update
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);
drop policy if exists "delete_own_payment_methods" on public.payment_methods;
create policy "delete_own_payment_methods" on public.payment_methods for delete
  using (auth.uid() = user_id);
drop trigger if exists trg_payment_methods_updated_at on public.payment_methods;
create trigger trg_payment_methods_updated_at before insert or update on public.payment_methods
  for each row execute function public.set_updated_at();
