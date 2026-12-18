// Documento "rico" de prueba (versión 9) con TODAS las colecciones, ids UUID válidos y casos
// borde: campos legados, ausente vs null, regla personalizada, referencias a registros eliminados.
export const uid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const T0 = '2026-03-01T10:00:00.000Z';
const T1 = '2026-03-02T11:30:15.250Z';

export function makeRichDoc() {
  return {
    version: 9,
    lastUpdated: T1,
    settings: {
      currency: 'MXN',
      selectedWeek: null,
      selectedMonth: 2,
      selectedYear: 2026,
      sidebarCollapsed: false,
      mode: 'dark',
      palette: 'ocean',
      mandadoCategoryId: uid(11),
      remindersDaysAhead: 7,
      selectedWeekDate: '2026-03-02',
      selectedGroceryListId: uid(70),
      reportsMonth: 3,
      reportsPeriodType: 'month',
    },
    incomeTypes: [
      { id: uid(1), name: 'Sueldo', status: 'active' },
      { id: uid(2), name: 'Extra', status: 'inactive' },
    ],
    expenseCategories: [
      { id: uid(10), name: 'Renta', icon: '🏠', status: 'active' },
      { id: uid(11), name: 'Mandado', icon: '🛒', status: 'active' },
    ],
    groceryCategories: [
      { id: uid(20), name: 'Frutas y Verduras', icon: '🥦', status: 'active' },
      { id: uid(21), name: 'Lácteos', icon: '🥛', status: 'active' },
    ],
    storeChains: [{ id: uid(30), name: 'Súper Norte', notes: '', status: 'active' }],
    stores: [{ id: uid(31), name: 'Súper Norte', location: 'Centro', notes: '', status: 'active' }],
    storeBranches: [
      { id: uid(31), chainId: uid(30), name: 'Súper Norte', location: 'Centro', notes: 'abre 8am', status: 'active' },
      { id: uid(32), chainId: uid(30), name: 'Súper Norte Sur', location: '', notes: '', status: 'inactive' },
    ],
    groceryProducts: [
      { id: uid(40), name: 'Tomate', categoryId: uid(20), preferredUnit: 'kg', notes: '', status: 'active' },
      { id: uid(41), name: 'Leche', categoryId: uid(21), preferredUnit: 'l', notes: 'entera', status: 'active' },
    ],
    productVariants: [
      {
        id: uid(50), productId: uid(40), brand: '', name: '', presentationAmount: null, presentationUnit: null,
        purchaseUnit: 'kg', notes: '', preferredBranchId: uid(31), defaultPrice: 18.5, status: 'active',
      },
      {
        id: uid(51), productId: uid(41), brand: 'Lala', name: 'Entera', presentationAmount: 1, presentationUnit: 'l',
        purchaseUnit: 'pza', notes: '', preferredBranchId: null, defaultPrice: null, status: 'active',
      },
      // variante antigua: sin defaultPrice (ausente), con campo legado
      { id: uid(52), productId: uid(41), brand: null, name: null, presentationAmount: 0.5, presentationUnit: 'l', purchaseUnit: 'pza', notes: '', preferredBranchId: null, status: 'inactive', legacyTag: 'v1' },
    ],
    incomes: [
      {
        id: uid(60), description: 'Quincena', incomeTypeId: uid(1), amount: 12500.5, date: '2026-03-01', frequency: 'custom',
        customRule: { intervalDays: 15 }, dueDay: 15, endDate: '2026-12-31', notes: 'nómina', createdAt: T0, updatedAt: T1,
      },
      { id: uid(61), description: 'Venta', incomeTypeId: uid(2), amount: 300, date: '2026-03-05', frequency: 'once', notes: '', createdAt: T0, updatedAt: T0 },
    ],
    expenses: [
      {
        id: uid(62), description: 'Renta marzo', categoryId: uid(10), amount: 6500, date: '2026-03-01', frequency: 'monthly',
        dueDay: 5, paymentMethod: 'Transferencia', notes: '', createdAt: T0, updatedAt: T0,
      },
      {
        id: uid(63), description: 'Mandado semanal', categoryId: uid(11), amount: 842.35, date: '2026-03-03', frequency: 'once',
        paymentMethod: ' efectivo ', notes: 'con cupón', createdAt: T0, updatedAt: T1, migratedFrom: 'excel',
      },
      { id: uid(64), description: 'Sin método', categoryId: uid(11), amount: 99.99, date: '2026-03-04', frequency: 'once', paymentMethod: '', notes: '', createdAt: T0, updatedAt: T0 },
    ],
    expensePayments: [
      { id: uid(65), expenseId: uid(62), occurrenceDate: '2026-03-05', paidDate: '2026-03-04', createdAt: T1 },
    ],
    movementTemplates: [
      {
        id: uid(66), type: 'expense', name: 'Renta', description: 'Renta mensual', amount: 6500, incomeTypeId: null, categoryId: uid(10),
        frequency: 'monthly', weekday: null, dueDay: 5, intervalDays: null, paymentMethod: 'Transferencia', notes: '', createdAt: T0, updatedAt: T0,
      },
      {
        id: uid(67), type: 'income', name: 'Sueldo', description: 'Quincena', amount: null, incomeTypeId: uid(1), categoryId: null,
        frequency: 'once', weekday: 3, dueDay: null, intervalDays: 14, paymentMethod: '', notes: '', createdAt: T0, updatedAt: T0,
      },
    ],
    groceryLists: [
      {
        id: uid(70), name: 'Semana 10', startDate: '2026-03-02', weekNumber: 10, status: 'open', budget: 900, notes: '',
        linkedExpenseId: uid(63), activeBranchId: uid(31), createdAt: T0, updatedAt: T1,
      },
      { id: uid(71), name: 'Vieja', startDate: '2026-01-05', weekNumber: null, status: 'closed', budget: null, notes: '', linkedExpenseId: null, activeBranchId: null, createdAt: T0, updatedAt: T0 },
    ],
    groceryListItems: [
      {
        id: uid(80), groceryListId: uid(70), productId: uid(40), productVariantId: uid(50), categoryId: uid(20), quantity: 2.5, unit: 'kg',
        selectedStoreId: uid(31), selectedBranchId: uid(31), estimatedPrice: 18.5, actualPrice: 19.25, purchased: true, notes: '',
      },
      {
        id: uid(81), groceryListId: uid(70), productId: uid(41), productVariantId: null, categoryId: uid(21), quantity: 4, unit: 'l',
        selectedStoreId: null, selectedBranchId: null, estimatedPrice: null, actualPrice: null, purchased: false, notes: 'la de siempre',
      },
    ],
    prices: [
      {
        id: uid(90), productId: uid(40), productVariantId: uid(50), storeId: uid(31), branchId: uid(31), price: 19.25, unit: 'kg', quantity: 1,
        date: '2026-03-03', notes: '', source: 'purchase', groceryListItemId: uid(80), createdAt: T1,
      },
      // precio manual con referencia a una sucursal eliminada (colgante) y cantidad fraccionaria
      {
        id: uid(91), productId: uid(41), productVariantId: null, storeId: uid(99), branchId: uid(99), price: 24, unit: 'ml', quantity: 500,
        date: '2026-02-20', notes: 'oferta', source: 'manual', groceryListItemId: null, createdAt: T0,
      },
    ],
    units: [
      { id: 'unit|kg', code: 'kg', name: 'Kilogramo', label: 'kg', dimension: 'mass', toBaseFactor: 1, baseLabel: 'kg', status: 'active' },
      { id: 'unit|g', code: 'g', name: 'Gramo', label: 'g', dimension: 'mass', toBaseFactor: 0.001, baseLabel: 'kg', status: 'active' },
      { id: 'unit|l', code: 'l', name: 'Litro', label: 'L', dimension: 'volume', toBaseFactor: 1, baseLabel: 'L', status: 'active' },
      { id: 'unit|ml', code: 'ml', name: 'Mililitro', label: 'ml', dimension: 'volume', toBaseFactor: 0.001, baseLabel: 'L', status: 'active' },
      { id: 'unit|pza', code: 'pza', name: 'Pieza', label: 'pza', dimension: 'piece', toBaseFactor: 1, baseLabel: 'pza', status: 'active' },
      { id: 'unit|paquete', code: 'paquete', name: 'Paquete', label: 'paquete', dimension: 'pack', toBaseFactor: 1, baseLabel: 'paquete', status: 'active' },
      { id: uid(120), code: 'lb', name: 'Libra', label: 'lb', dimension: 'mass', toBaseFactor: 0.4536, baseLabel: 'kg', status: 'inactive' },
    ],
    budgets: [
      { id: uid(95), scope: 'monthly', categoryId: null, amount: 15000, createdAt: T0, updatedAt: T0 },
      { id: uid(96), scope: 'category', categoryId: uid(11), amount: 3500.75, createdAt: T0, updatedAt: T1 },
    ],
  };
}

/** Documento grande (para paginación): `n` gastos de una sola categoría. */
export function makeBigDoc(n) {
  const doc = makeRichDoc();
  doc.expenses = [];
  for (let i = 0; i < n; i += 1) {
    doc.expenses.push({
      id: uid(10000 + i), description: `Gasto ${i}`, categoryId: uid(11), amount: (i % 500) + 0.5, date: '2026-03-01',
      frequency: 'once', paymentMethod: 'Efectivo', notes: '', createdAt: T0, updatedAt: T0,
    });
  }
  doc.expensePayments = [];
  doc.groceryLists[0].linkedExpenseId = null;
  return doc;
}
