// Una cuenta vacía sigue siendo un documento válido. No se vuelve a sembrar al recargar.
export function emptyAccount({ version, settings, units }) {
  return {
    version, units,
    settings: { ...settings, mandadoCategoryId: null, selectedGroceryListId: null },
    incomes: [], incomeTypes: [], expenses: [], expensePayments: [], expenseCategories: [],
    movementTemplates: [], budgets: [], groceryCategories: [], groceryProducts: [],
    productVariants: [], groceryLists: [], groceryListItems: [], prices: [],
    storeBranches: [], storeChains: [], stores: [],
  };
}

export function canReplaceAccount(sync) {
  return sync.state === 'synced' && !sync.dirty && !sync.pendingChanges;
}

// Los ejemplos solo completan catálogos vacíos. Nunca sustituyen los del usuario.
export function emptyCatalogs(doc) {
  return ['incomeTypes', 'expenseCategories', 'groceryCategories'].filter(key => !doc[key]?.length);
}
