// Seed inicial derivado de docs/excel-analysis.md. Solo se usa si no existen datos guardados,
// o al restablecer explícitamente (ver docs/decisions.md). Todo aquí es editable/eliminable.

import { generateId } from '../core/id.js';
import { defaultUnits } from '../core/default-units.js';

const GROCERY_CATEGORY_DEFS = [
  { name: 'Frutas y Verduras', icon: '🥦' },
  { name: 'Carnes y Pescados', icon: '🍗' },
  { name: 'Lácteos y Huevo', icon: '🥛' },
  { name: 'Granos y Abarrotes', icon: '🌾' },
  { name: 'Pan y Tortillas', icon: '🫓' },
  { name: 'Productos de Limpieza', icon: '🧼' },
  { name: 'Higiene Personal', icon: '🧴' },
  { name: 'Otros Mandado', icon: '🛒' },
];

const EXPENSE_CATEGORY_DEFS = [
  { name: 'Coppel', icon: '💳' },
  { name: 'Diezmo', icon: '🙏' },
  { name: 'Renta', icon: '🏠' },
  { name: 'Fernando', icon: '👤' },
  { name: 'Internet', icon: '🌐' },
  { name: 'Mandado', icon: '🛒' },
  { name: 'Croquetas', icon: '🐾' },
  { name: 'Curso', icon: '🎓' },
  { name: 'Mochila', icon: '🎒' },
  { name: 'DiDi', icon: '🚕' },
  { name: 'Otros', icon: '📦' },
];

const INCOME_TYPE_DEFS = ['Sueldo', 'Extra', 'Otros'];

export function buildSeed() {
  const groceryCategories = GROCERY_CATEGORY_DEFS.map((c) => ({
    id: generateId(), name: c.name, icon: c.icon, status: 'active',
  }));
  const expenseCategories = EXPENSE_CATEGORY_DEFS.map((c) => ({
    id: generateId(), name: c.name, icon: c.icon, status: 'active',
  }));

  const incomeTypes = INCOME_TYPE_DEFS.map((name) => ({
    id: generateId(), name, status: 'active',
  }));

  return {
    settings: {
      currency: 'MXN',
      selectedWeek: null,
      selectedMonth: new Date().getMonth(),
      selectedYear: new Date().getFullYear(),
      sidebarCollapsed: false,
    },
    incomes: [],
    incomeTypes,
    expenses: [],
    expenseCategories,
    groceryCategories,
    groceryProducts: [],
    stores: [],
    prices: [],
    groceryLists: [],
    groceryListItems: [],
    budgets: [],
    units: defaultUnits(),
  };
}
