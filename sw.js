// Service worker del "app shell" (PWA básica). Cache-first SOLO para assets same-origin
// precacheados aquí abajo. Las peticiones cross-origin (Supabase)
// se dejan pasar intactas sin pasar por 'respondWith' en absoluto — esta app sincroniza datos
// reales en vivo con Supabase, así que esas peticiones NUNCA deben servirse desde caché.

const CACHE_NAME = 'control-gastos-shell-v37';

const APP_SHELL = [
  './',
  './index.html',
  './manifest.json',
  './icons/icon.svg',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
  './icons/apple-touch-icon.png',
  './js/vendor/chart.umd.min.js',
  './js/vendor/supabase.umd.js',
  './js/sw-register.js',
  './js/theme-boot.js',
  './css/variables.css',
  './css/themes.css',
  './css/base.css',
  './css/layout.css',
  './css/components.css',
  './css/utilities.css',
  './css/responsive.css',
  './css/overview.css',
  './css/movements.css',
  './css/calendar.css',
  './css/reports.css',
  './css/periods.css',
  './css/prices.css',
  './css/comparison.css',
  './css/auth.css',
  './css/loading.css',
  './js/app.js',
  './js/core/dates.js',
  './js/core/events.js',
  './js/core/id.js',
  './js/core/router.js',
  './js/core/validators.js',
  './js/core/currency.js',
  './js/core/state.js',
  './js/core/storage.js',
  './js/core/default-units.js',
  './js/core/sync-summary.js',
  './js/core/sign-out.js',
  './js/core/table-mapping.js',
  './js/core/table-backend.js',
  './js/core/migrate-to-tables.js',
  './js/core/auth.js',
  './js/core/auth-gate.js',
  './js/core/auth-url.js',
  './js/core/supabaseClient.js',
  './js/core/theme.js',
  './js/core/chart-theme.js',
  './js/core/boot-splash.js',
  './js/core/app-refresh.js',
  './js/data/seed.js',
  './js/components/action-menu.js',
  './js/components/period-header.js',
  './js/components/period-summary.js',
  './js/components/budget-meter.js',
  './js/components/period-quick.js',
  './js/components/quick-add.js',
  './js/components/header-controls.js',
  './js/components/sign-out-action.js',
  './js/components/confirm-dialog.js',
  './js/components/empty-state.js',
  './js/components/modal.js',
  './js/components/toast.js',
  './js/components/category-manager.js',
  './js/components/month-year-nav.js',
  './js/components/progress-card.js',
  './js/components/stat-card.js',
  './js/components/table.js',
  './js/components/icons.js',
  './js/components/reminder-banner.js',
  './js/components/sync-conflict-dialog.js',
  './js/components/skeleton.js',
  './js/components/route-progress.js',
  './js/modules/budget/budget.repository.js',
  './js/modules/budget/budget.module.js',
  './js/modules/dashboard/dashboard.module.js',
  './js/modules/calendar/calendar.module.js',
  './js/modules/monthly/monthly.module.js',
  './js/modules/weekly/weekly.module.js',
  './js/modules/movements/movements.module.js',
  './js/modules/income/income.repository.js',
  './js/modules/income/income.module.js',
  './js/modules/expenses/expense.repository.js',
  './js/modules/expenses/expense.module.js',
  './js/modules/expenses/expense-payment.repository.js',
  './js/modules/shared/category-repository.js',
  './js/modules/shared/movement-form.js',
  './js/modules/shared/amount-change-dialog.js',
  './js/modules/shared/movement-template.repository.js',
  './js/modules/settings/settings.module.js',
  './js/modules/settings/movement-templates-section.js',
  './js/modules/settings/units-section.js',
  './js/modules/grocery/product.repository.js',
  './js/modules/grocery/units.js',
  './js/modules/grocery/categories.module.js',
  './js/modules/grocery/grocery-branch-section.js',
  './js/modules/grocery/grocery-home.js',
  './js/modules/grocery/grocery-builder.module.js',
  './js/modules/grocery/grocery-item-groups.js',
  './js/modules/grocery/grocery-item-row.js',
  './js/modules/grocery/barcode-scanner.js',
  './js/modules/grocery/grocery-list-item-form.js',
  './js/modules/grocery/grocery-list-item.repository.js',
  './js/modules/grocery/grocery-list.module.js',
  './js/modules/grocery/grocery-list.repository.js',
  './js/modules/grocery/product-import.js',
  './js/modules/grocery/product-import-file.js',
  './js/modules/grocery/product-variant.repository.js',
  './js/modules/grocery/products.module.js',
  './js/modules/grocery/shopping-item-sheet.js',
  './js/modules/grocery/variant-format.js',
  './js/modules/price-comparison/comparison-level-one.js',
  './js/modules/price-comparison/comparison-level-two.js',
  './js/modules/price-comparison/comparison.module.js',
  './js/modules/price-comparison/comparison-format.js',
  './js/modules/prices/price-form.js',
  './js/modules/prices/price-history.module.js',
  './js/modules/prices/price.repository.js',
  './js/modules/reports/reports-charts.js',
  './js/modules/reports/reports-grocery-insights.js',
  './js/modules/reports/reports.module.js',
  './js/modules/stores/store-branch.repository.js',
  './js/modules/stores/store-chain.repository.js',
  './js/modules/stores/store.repository.js',
  './js/modules/stores/stores.module.js',
  './js/services/comparisonService.js',
  './js/services/chartSummaryService.js',
  './js/services/calendarPaymentsService.js',
  './js/services/periodViewService.js',
  './js/services/budgetPlanService.js',
  './js/services/accountDataService.js',
  './js/services/unitService.js',
  './js/services/groceryListBuilderService.js',
  './js/services/groceryService.js',
  './js/services/importDocumentService.js',
  './js/services/movementTemplateService.js',
  './js/services/movementSeriesService.js',
  './js/services/priceService.js',
  './js/services/remindersService.js',
  './js/services/purchaseObservationService.js',
  './js/services/budgetService.js',
  './js/services/movementsViewService.js',
  './js/services/financeService.js',
  './js/services/recurrenceService.js',
];

// Descarga el app shell saltando la caché HTTP. addAll es atómico: si una petición falla, la
// caché anterior queda intacta.
function cacheShell() {
  return caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_SHELL.map((path) => new Request(path, { cache: 'reload' }))));
}

// Desarrollo local (localhost): siempre se ve la última versión. Red primero (caché solo sin conexión)
// y el SW nuevo se activa solo. En producción se mantiene cache-first + aviso "Recargar".
const IS_DEV = ['localhost', '127.0.0.1', '[::1]'].includes(self.location.hostname);

self.addEventListener('install', (event) => {
  // En producción NO hay skipWaiting automático: el SW nuevo espera a que el usuario acepte (SKIP_WAITING).
  if (IS_DEV) self.skipWaiting();
  event.waitUntil(cacheShell());
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') self.skipWaiting();
  // Recarga explícita (Restablecer datos / Importar respaldo, ver js/core/app-refresh.js): vuelve
  // a descargar el app shell para que la recarga no sirva archivos de una versión anterior.
  if (event.data && event.data.type === 'REFRESH_SHELL') {
    const port = event.ports && event.ports[0];
    const reply = (ok) => { if (port) port.postMessage({ ok }); };
    event.waitUntil(cacheShell().then(() => reply(true), () => reply(false)));
  }
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const requestUrl = new URL(event.request.url);
  // Regla innegociable: cualquier petición que no sea de este mismo origen (Supabase) se deja pasar sin tocar — nunca se cachea ni se sirve desde caché.
  if (requestUrl.origin !== self.location.origin) return;

  if (IS_DEV) {
    event.respondWith(
      fetch(event.request, { cache: 'no-store' }).catch(() => caches.match(event.request, { cacheName: CACHE_NAME })),
    );
    return;
  }

  event.respondWith(
    caches.match(event.request, { cacheName: CACHE_NAME }).then((cached) => cached || fetch(event.request)),
  );
});
