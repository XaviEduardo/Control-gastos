import State from '../../core/state.js';
import BudgetRepository from './budget.repository.js';
import { createCategoryRepository } from '../shared/category-repository.js';
import { periodEntryDate } from '../../services/periodViewService.js';
import { sortByUsage, budgetProgress, countBudgetStatuses, budgetTotals } from '../../services/budgetService.js';
import { monthOutlook, simulatePurchase, planIncome, suggestFromHistory, splitByPercent, percentTotal, planTotals, budgetEditorRows } from '../../services/budgetPlanService.js';
import { openMovementForm } from '../shared/movement-form.js';
import { renderBudgetMeter, renderBudgetPlaceholder } from '../../components/budget-meter.js';
import { iconMarkup } from '../../components/icons.js';
import { setHeaderControls } from '../../components/header-controls.js';
import { formatMoney } from '../../core/currency.js';
import { renderEmptyState } from '../../components/empty-state.js';
import { openModal } from '../../components/modal.js';
import { confirmDialog } from '../../components/confirm-dialog.js';
import { showToast } from '../../components/toast.js';
import { parseFlexibleDate, formatDateShort, startOfWeek, endOfWeek, MONTH_NAMES } from '../../core/dates.js';
import { isRequired, isNonNegativeNumber, validate, escapeHtml } from '../../core/validators.js';

const expenseCategoryRepo = createCategoryRepository('expenseCategories');

export function renderBudgetModule(container) {
  const root = document.createElement('div');
  root.className = 'module-view pv';
  container.appendChild(root);

  let mode = BudgetRepository.list().length ? 'track' : 'plan';
  let modesEl = null;

  function currentPeriods() {
    const settings = State.getSettings();
    const now = new Date();
    const monthDate = new Date(settings.selectedYear ?? now.getFullYear(), settings.selectedMonth ?? now.getMonth(), 1);
    const weekDate = settings.selectedWeekDate ? parseFlexibleDate(settings.selectedWeekDate) : now;
    return {
      month: { type: 'month', date: monthDate },
      week: { type: 'week', date: weekDate },
    };
  }

  function render() {
    root.innerHTML = '';
    const { month, week } = currentPeriods();

    const totals = [
      { title: 'Mensual total', budget: BudgetRepository.find('monthly'), period: month, scope: 'monthly', emptyMessage: 'Define tu límite mensual de gastos.' },
      { title: 'Semanal total', budget: BudgetRepository.find('weekly'), period: week, scope: 'weekly', emptyMessage: 'Define tu límite semanal de gastos.' },
      { title: 'Mandado (mensual)', budget: BudgetRepository.find('grocery'), period: month, scope: 'grocery', emptyMessage: 'Define cuánto quieres destinar al mandado cada mes.' },
    ];
    const allocated = allEntries(month, week);

    root.appendChild(renderHeader(month, week));
    const modes = document.createElement('div');
    modes.className = 'filter-switch pv-switch';
    modes.setAttribute('role', 'group');
    modes.setAttribute('aria-label', 'Vista del presupuesto');
    for (const [id, label] of [['track', 'Seguimiento'], ['plan', 'Planificar']]) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'filter-switch__button';
      button.dataset.budgetMode = id;
      button.textContent = label;
      button.setAttribute('aria-pressed', String(mode === id));
      button.addEventListener('click', () => {
        mode = id;
        render();
        modesEl?.querySelector(`[data-budget-mode="${id}"]`)?.focus({ preventScroll: true });
      });
      modes.appendChild(button);
    }
    root.appendChild(modes);
    // Seguimiento/Planificar sube a la barra global cuando hay espacio (header-controls.js).
    modesEl = modes;
    setHeaderControls(modes, { root });
    if (mode === 'plan') {
      if (!allocated.length) root.appendChild(renderWelcome(month));
      root.appendChild(renderCategoryBudgets(month));
    } else {
      const outlook = monthOutlook(month);
      if (outlook) root.appendChild(renderOutlook(outlook, allocated));
      root.appendChild(renderOverview(allocated));
    }

    const totalsSection = document.createElement('section');
    totalsSection.setAttribute('aria-labelledby', 'budget-totals-title');
    totalsSection.innerHTML = '<h3 class="pv-section-title" id="budget-totals-title">Límites generales</h3>';
    const grid = document.createElement('div');
    grid.className = 'pv-budgets';
    totals.forEach((cfg) => grid.appendChild(renderBudgetCard(cfg)));
    totalsSection.appendChild(grid);
    root.appendChild(totalsSection);
    if (mode !== 'track') return;
    const entries = sortByUsage(allocated.filter(entry => entry.budget.scope === 'category'));
    if (!entries.length) {
      root.appendChild(toolButton('plus', 'Planificar por categoría', () => modes.querySelector('[data-budget-mode="plan"]').click()));
      return;
    }
    const section = document.createElement('section');
    section.innerHTML = '<h3 class="pv-section-title">Categorías por porcentaje utilizado</h3>';
    const cards = document.createElement('div');
    cards.className = 'pv-budgets';
    const names = new Map(expenseCategoryRepo.list().map(category => [category.id, category.name]));
    entries.forEach(({ budget }) => cards.appendChild(renderBudgetCard({
      title: names.get(budget.categoryId) || 'Categoría anterior', scope: 'category',
      budget, categoryId: budget.categoryId, period: month,
    })));
    section.appendChild(cards);
    root.appendChild(section);
  }

  // Sin presupuestos: guía corta en vez de una pantalla vacía (ingreso -> categorías -> listo).
  function renderWelcome(period) {
    const income = planIncome(period);
    const card = document.createElement('section');
    card.className = 'card pv-card pv-welcome';
    card.setAttribute('aria-label', 'Cómo empezar tu presupuesto');
    card.innerHTML = `
      <h3 class="pv-card__title">Arma tu presupuesto en 3 pasos</h3>
      <ol class="pv-welcome__steps">
        <li><strong>Tu ingreso.</strong> ${income.amount > 0 ? `Cuentas con ${formatMoney(income.amount)}${income.source === 'previous' ? ' (del mes anterior)' : ' este mes'}.` : 'Aún no registras ingresos.'}</li>
        <li><strong>Tus categorías.</strong> Escribe un monto en cada una abajo, o usa "Sugerir según mis gastos" / "Repartir por porcentaje".</li>
        <li><strong>Listo.</strong> Se guarda solo y se repite cada mes.</li>
      </ol>`;
    if (!(income.amount > 0)) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn btn--primary';
      btn.innerHTML = `${iconMarkup('plus', { size: 16 })}Registrar mi ingreso`;
      btn.addEventListener('click', () => openMovementForm({ type: 'income', quick: true, defaultDate: periodEntryDate(period), onSaved: render }));
      card.appendChild(btn);
    }
    return card;
  }

  // Progresos de TODOS los presupuestos configurados (para el resumen superior).
  function allEntries(month, week) {
    return BudgetRepository.list().map((budget) => ({
      budget,
      progress: budgetProgress(budget, budget.scope === 'weekly' ? week : month),
    }));
  }

  function renderHeader(month, week) {
    const wrap = document.createElement('section');
    wrap.className = 'pv-head';
    wrap.innerHTML = `
      <h2 class="dashboard-header__title visually-hidden">Presupuesto</h2>
      <nav class="pv-periodlinks" aria-label="Periodos que se están midiendo">
        <a class="chip" href="#/mes">${iconMarkup('calendar', { size: 14 })}Mes · ${MONTH_NAMES[month.date.getMonth()]} ${month.date.getFullYear()}</a>
        <a class="chip" href="#/semana">${iconMarkup('calendar', { size: 14 })}Semana · ${formatDateShort(startOfWeek(week.date))} – ${formatDateShort(endOfWeek(week.date))}</a>
      </nav>`;
    return wrap;
  }

  function renderOutlook(outlook, entries) {
    const { balance, atLimit, margin, daily } = outlook;
    const card = document.createElement('section');
    card.className = 'card pv-card pv-outlook';
    const note = margin === null ? 'Define un límite mensual para calcular cuánto puedes gastar al día.'
      : margin < 0 ? `Superas el límite mensual por ${formatMoney(-margin)}.`
      : margin === 0 ? 'Ya alcanzaste el límite mensual.'
      : `Margen del presupuesto · ${formatMoney(daily)} al día para el resto del mes.`;
    card.innerHTML = `
      <div><h3 class="pv-card__title">Saldo previsto al cierre</h3>
        ${balance === null ? '<p>Agrega los ingresos del mes para calcular el saldo.</p>' : `
          <strong class="pv-outlook__value">${formatMoney(balance)}</strong>
          <p class="text-secondary">Incluye los movimientos programados del mes.</p>`}
      </div>
      <div>${atLimit !== null ? `<p>Si gastas hasta tu límite, cerrarías con <strong>${formatMoney(atLimit)}</strong>.</p>` : ''}
        <p class="text-secondary">${note}</p></div>`;
    card.appendChild(renderSimulator(outlook, entries));
    return card;
  }

  function renderSimulator(outlook, entries) {
    const box = document.createElement('details');
    box.className = 'pv-simulator';
    const categories = expenseCategoryRepo.list({ includeInactive: false });
    box.innerHTML = `
      <summary>Simular una compra</summary>
      <p class="text-secondary">Calcula el impacto de un gasto adicional sin registrarlo.</p>
      <div class="pv-simulator__fields">
        <label>Monto de la compra
          <input type="number" min="0.01" step="0.01" inputmode="decimal" placeholder="0.00">
        </label>
        ${categories.length ? `<label>Categoría (opcional)
          <select><option value="">Solo el mes</option>
            ${categories.map(c => `<option value="${escapeHtml(c.id)}">${escapeHtml(c.name)}</option>`).join('')}
          </select></label>` : ''}
      </div>
      <div class="pv-simulator__result" role="status" aria-atomic="true"></div>`;
    const input = box.querySelector('input');
    const category = box.querySelector('select');
    const result = box.querySelector('[role="status"]');
    function update() {
      result.replaceChildren();
      if (!input.value && !input.validity?.badInput) {
        input.removeAttribute('aria-invalid');
        return;
      }
      const simulation = simulatePurchase(outlook, input.value, entries, category?.value);
      input.setAttribute('aria-invalid', String(!simulation));
      if (!simulation) {
        result.textContent = 'Ingresa un monto positivo con hasta dos decimales.';
        return;
      }
      const line = (label, value, alert) => {
        const row = document.createElement('p');
        row.innerHTML = `<span>${escapeHtml(label)}</span><strong${alert ? ' class="pv-simulator__alert"' : ''}>${escapeHtml(value)}</strong>`;
        result.appendChild(row);
      };
      if (simulation.balance !== null) line('Saldo al cierre', formatMoney(simulation.balance), simulation.balance < 0);
      for (const { label, remaining } of simulation.limits) {
        line(label, remaining < 0 ? `Excedido por ${formatMoney(-remaining)}` : `Quedarían ${formatMoney(remaining)}`, remaining < 0);
      }
      if (simulation.balance === null && !simulation.limits.length) {
        result.textContent = 'Registra ingresos o define un límite mensual para ver el impacto.';
      }
    }
    input.addEventListener('input', update);
    category?.addEventListener('change', update);
    return box;
  }

  function renderOverview(entries) {
    const card = document.createElement('section');
    card.className = 'card pv-card pv-overview';
    card.setAttribute('aria-label', 'Resumen de presupuestos');
    if (!entries.length) {
      card.innerHTML = '<h3 class="pv-card__title">Resumen</h3><p class="text-secondary">Aún no configuras presupuestos. Empieza con un límite mensual o por categoría.</p>';
      return card;
    }
    const counts = countBudgetStatuses(entries.map((e) => e.progress));
    const category = budgetTotals(entries.filter((e) => e.budget.scope === 'category').map((e) => e.progress));
    card.innerHTML = `
      <h3 class="pv-card__title">Resumen</h3>
      <div class="pv-overview__badges">
        <span class="pv-badge pv-badge--ok">${iconMarkup('check', { size: 14 })}${counts.ok} dentro del límite</span>
        <span class="pv-badge pv-badge--warning">${iconMarkup('alert-triangle', { size: 14 })}${counts.warning} cerca del límite</span>
        <span class="pv-badge pv-badge--over">${iconMarkup('alert-triangle', { size: 14 })}${counts.over} ${counts.over === 1 ? 'excedido' : 'excedidos'}</span>
      </div>
      ${category.amount > 0 ? `<p class="text-secondary">En categorías llevas gastado ${formatMoney(category.spent)} de ${formatMoney(category.amount)} presupuestados.</p>` : ''}`;
    return card;
  }

  // Icono puramente decorativo por scope — no afecta ningún cálculo.
  function scopeIcon(scope) {
    if (scope === 'weekly') return 'calendar';
    if (scope === 'grocery') return 'cart';
    if (scope === 'category') return 'tag';
    return 'target';
  }

  function renderBudgetCard({ title, budget, period, scope, categoryId, emptyMessage }) {
    const actions = document.createElement('div');

    const editBtn = document.createElement('button');
    editBtn.type = 'button';
    editBtn.className = 'btn btn--secondary';
    editBtn.textContent = budget ? 'Editar' : 'Configurar';
    editBtn.setAttribute('aria-label', `${budget ? 'Editar' : 'Configurar'} presupuesto: ${title}`);
    editBtn.addEventListener('click', () => openBudgetAmountForm({
      title,
      currentAmount: budget ? budget.amount : '',
      onSave: (value) => {
        BudgetRepository.upsert(scope, value, categoryId);
        showToast('Presupuesto guardado');
        render();
      },
    }));
    actions.appendChild(editBtn);

    if (budget) {
      const removeBtn = document.createElement('button');
      removeBtn.type = 'button';
      removeBtn.className = 'btn btn--ghost';
      removeBtn.textContent = 'Quitar';
      removeBtn.setAttribute('aria-label', `Quitar presupuesto: ${title}`);
      removeBtn.addEventListener('click', async () => {
        const confirmed = await confirmDialog({
          title: 'Quitar presupuesto',
          message: `¿Quitar el presupuesto de "${escapeHtml(title)}"?`,
          confirmText: 'Quitar',
          danger: true,
        });
        if (confirmed) {
          BudgetRepository.remove(budget.id);
          showToast('Presupuesto eliminado');
          render();
        }
      });
      actions.appendChild(removeBtn);
    }

    if (!budget) {
      return renderBudgetPlaceholder({
        title, icon: scopeIcon(scope), actions,
        message: emptyMessage || 'Todavía no configuras un presupuesto para este rubro.',
      });
    }
    return renderBudgetMeter({ title, icon: scopeIcon(scope), progress: budgetProgress(budget, period), actions });
  }

  // ---------- Editor masivo: TODAS las categorías activas, autoguardado al salir del campo ----------
  function renderCategoryBudgets(period) {
    const categories = expenseCategoryRepo.list({ includeInactive: false });
    const wrap = document.createElement('section');
    wrap.className = 'card pv-card pv-plan';
    wrap.setAttribute('aria-labelledby', 'budget-cats-title');
    wrap.innerHTML = `
      <div class="pv-card__head">
        <h3 class="pv-section-title" id="budget-cats-title">Presupuesto por categoría (cada mes)</h3>
      </div>
      <p class="text-secondary pv-plan__help">Escribe cuánto quieres gastar al mes en cada categoría. Se guarda solo y se repite todos los meses hasta que lo cambies.</p>`;

    if (!categories.length) {
      wrap.appendChild(renderEmptyState({
        iconMarkup: 'tag',
        title: 'Aún no tienes categorías de gasto',
        message: 'Crea tus categorías en Gastos y vuelve para repartir tu presupuesto.',
        actionLabel: 'Ir a Gastos',
        onAction: () => { window.location.hash = '#/gastos'; },
      }));
      return wrap;
    }

    const income = planIncome(period);
    const rows = budgetEditorRows(categories, period);

    const totals = document.createElement('div');
    totals.className = 'pv-plan__totals';
    totals.setAttribute('aria-live', 'polite');
    const bar = document.createElement('div');
    bar.className = 'progress-bar';
    bar.setAttribute('role', 'progressbar');
    bar.setAttribute('aria-label', 'Parte de tu ingreso ya repartida');
    bar.setAttribute('aria-valuemin', '0');
    bar.setAttribute('aria-valuemax', '100');
    bar.innerHTML = '<div class="progress-bar__fill"></div>';

    const tools = document.createElement('div');
    tools.className = 'pv-plan__tools';
    tools.append(
      toolButton('history', 'Sugerir según mis gastos', () => openPlanDialog('history', categories, period, income)),
      toolButton('scale', 'Repartir por porcentaje', () => openPlanDialog('percent', categories, period, income)),
      toolButton('plus', 'Registrar ingreso', () => openMovementForm({ type: 'income', quick: true, defaultDate: periodEntryDate(period), onSaved: render })),
    );

    const list = document.createElement('ul');
    list.className = 'pv-plan__rows';
    rows.forEach((row) => list.appendChild(renderPlanRow(row)));

    function currentAmounts() {
      const amounts = {};
      list.querySelectorAll('input[data-category-id]').forEach((input) => { amounts[input.dataset.categoryId] = input.value; });
      return amounts;
    }

    function refreshTotals() {
      const t = planTotals(income.amount, currentAmounts());
      const incomeNote = income.source === 'previous' ? ' (del mes anterior)' : '';
      const left = income.amount > 0
        ? (t.over ? `Te pasaste ${formatMoney(Math.abs(t.remaining))} de tu ingreso` : `Te faltan por repartir ${formatMoney(t.remaining)}`)
        : 'Registra un ingreso para ver cuánto te queda por repartir';
      totals.innerHTML = `
        <div class="pv-plan__figures">
          <div><span class="pv-plan__label">Ingreso del mes${incomeNote}</span><strong>${formatMoney(income.amount)}</strong></div>
          <div><span class="pv-plan__label">Presupuestado</span><strong>${formatMoney(t.assigned)}</strong></div>
        </div>
        <p class="pv-plan__left${t.over ? ' pv-plan__left--over' : ''}">${t.over ? iconMarkup('alert-triangle', { size: 16 }) : ''}${escapeHtml(left)}</p>`;
      const pct = t.ratio === null ? 0 : Math.min(100, Math.round(t.ratio * 100));
      bar.setAttribute('aria-valuenow', String(pct));
      bar.setAttribute('aria-valuetext', t.ratio === null ? 'Sin ingreso para comparar' : `${Math.round(t.ratio * 100)}% de tu ingreso repartido`);
      const fill = bar.firstElementChild;
      fill.style.width = `${pct}%`;
      fill.classList.toggle('progress-bar__fill--over', t.over);
    }

    // Autoguardado: al salir del campo (change) o con Enter. Vacío = sin presupuesto en esa categoría.
    list.addEventListener('change', (event) => {
      const input = event.target.closest('input[data-category-id]');
      if (!input) return;
      const value = input.value.trim();
      if (value !== '' && !isNonNegativeNumber(value)) {
        input.setAttribute('aria-invalid', 'true');
        showToast('El monto debe ser 0 o mayor.', { type: 'error' });
        return;
      }
      input.removeAttribute('aria-invalid');
      BudgetRepository.applyCategoryAmounts({ [input.dataset.categoryId]: value });
      input.closest('.pv-plan__row').classList.add('pv-plan__row--saved');
      refreshTotals();
    });
    list.addEventListener('input', refreshTotals);
    list.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' || !event.target.matches('input[data-category-id]')) return;
      event.preventDefault();
      const inputs = [...list.querySelectorAll('input[data-category-id]')];
      const next = inputs[inputs.indexOf(event.target) + 1];
      event.target.dispatchEvent(new Event('change', { bubbles: true }));
      if (next) { next.focus(); next.select?.(); } else event.target.blur();
    });

    refreshTotals();
    wrap.append(totals, bar, tools, list);
    return wrap;
  }

  function toolButton(icon, label, onClick) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn btn--secondary';
    btn.innerHTML = `${iconMarkup(icon, { size: 16 })}${escapeHtml(label)}`;
    btn.addEventListener('click', onClick);
    return btn;
  }

  function renderPlanRow(row) {
    const li = document.createElement('li');
    li.className = 'pv-plan__row';
    const inputId = `plan-${row.id}`;
    li.innerHTML = `
      <label class="pv-plan__name" for="${escapeHtml(inputId)}">
        <span class="pv-plan__icon" aria-hidden="true">${escapeHtml(row.icon || '•')}</span>
        <span class="pv-plan__text"><strong>${escapeHtml(row.name)}</strong><small>Gastado en el mes · ${formatMoney(row.spent)}</small></span>
      </label>
      <input type="number" inputmode="decimal" enterkeyhint="next" min="0" step="0.01" id="${escapeHtml(inputId)}" data-category-id="${escapeHtml(row.id)}" placeholder="Sin límite" value="${escapeHtml(row.amount)}">`;
    return li;
  }

  // Vista previa editable de "Sugerir" y "Repartir por %" — nada se guarda hasta confirmar,
  // y se puede deshacer desde el aviso.
  function openPlanDialog(mode, categories, period, income) {
    const isPercent = mode === 'percent';
    if (isPercent && !(income.amount > 0)) {
      showToast('Primero registra un ingreso para repartirlo por porcentaje.', {
        type: 'error',
        action: { label: 'Registrar ingreso', onClick: () => openMovementForm({ type: 'income', quick: true, defaultDate: periodEntryDate(period), onSaved: render }) },
      });
      return;
    }
    const ids = categories.map((c) => c.id);
    const history = isPercent ? null : suggestFromHistory(ids, period, 3);
    if (!isPercent && !history.monthsUsed) {
      showToast('Aún no hay gastos de meses anteriores para sugerir. Usa "Repartir por porcentaje" o escribe los montos.', { type: 'error' });
      return;
    }
    const existing = Object.fromEntries(budgetEditorRows(categories, period).map((r) => [r.id, r.amount]));
    const initial = (id) => {
      if (!isPercent) return history.amounts[id] > 0 ? history.amounts[id] : '';
      return existing[id] !== '' && existing[id] > 0 ? Math.round((existing[id] / income.amount) * 1000) / 10 : '';
    };

    const formId = `plan-dialog-${Date.now()}`;
    const form = document.createElement('form');
    form.id = formId;
    form.className = 'form-grid pv-dialog';
    form.innerHTML = `
      <p class="text-secondary">${isPercent
        ? `Escribe qué porcentaje de tu ingreso (${formatMoney(income.amount)}) quieres para cada categoría. Déjalo vacío para no cambiarla.`
        : `Promedio de lo que gastaste en ${history.monthsUsed === 1 ? 'el último mes con gastos' : `los últimos ${history.monthsUsed} meses con gastos`}, redondeado. Puedes ajustar cada monto antes de aplicar. Lo vacío no se cambia.`}</p>
      <ul class="pv-plan__rows">${categories.map((c) => `
        <li class="pv-plan__row">
          <label class="pv-plan__name" for="${formId}-${escapeHtml(c.id)}"><span class="pv-plan__icon" aria-hidden="true">${escapeHtml(c.icon || '•')}</span><span class="pv-plan__text"><strong>${escapeHtml(c.name)}</strong><small data-preview="${escapeHtml(c.id)}"></small></span></label>
          <input type="number" inputmode="decimal" enterkeyhint="next" min="0" step="${isPercent ? '0.1' : '0.01'}" id="${formId}-${escapeHtml(c.id)}" data-id="${escapeHtml(c.id)}" aria-label="${isPercent ? 'Porcentaje' : 'Monto'} para ${escapeHtml(c.name)}" value="${escapeHtml(initial(c.id))}">
        </li>`).join('')}</ul>
      <p class="pv-plan__left" data-dialog-total aria-live="polite"></p>`;
    const inputs = [...form.querySelectorAll('input[data-id]')];
    const totalEl = form.querySelector('[data-dialog-total]');

    function proposed() {
      if (!isPercent) return Object.fromEntries(inputs.map((i) => [i.dataset.id, i.value === '' ? 0 : Number(i.value)]));
      return splitByPercent(income.amount, Object.fromEntries(inputs.map((i) => [i.dataset.id, i.value])));
    }
    function refresh() {
      const amounts = proposed();
      inputs.forEach((input) => {
        const preview = form.querySelector(`[data-preview="${input.dataset.id}"]`);
        preview.textContent = isPercent ? (amounts[input.dataset.id] > 0 ? `= ${formatMoney(amounts[input.dataset.id])}` : '') : '';
      });
      // Los campos en blanco se conservan al aplicar. Inclúyelos también en la vista previa.
      const finalAmounts = { ...existing };
      Object.entries(amounts).forEach(([id, value]) => { if (value > 0) finalAmounts[id] = value; });
      const t = planTotals(income.amount, finalAmounts);
      const pctSum = percentTotal(Object.fromEntries(inputs.map((i) => [i.dataset.id, i.value])));
      totalEl.classList.toggle('pv-plan__left--over', t.over || (isPercent && pctSum > 100));
      totalEl.textContent = isPercent
        ? `Asignación final ${formatMoney(t.assigned)} · ${(t.ratio * 100).toFixed(1)}% del ingreso${t.over ? ` · Exceso de ${formatMoney(-t.remaining)}` : ''}`
        : `Total propuesto ${formatMoney(t.assigned)}${income.amount > 0 ? (t.over ? `: supera tu ingreso por ${formatMoney(Math.abs(t.remaining))}` : `, te quedarían ${formatMoney(t.remaining)} por repartir`) : ''}`;
    }
    form.addEventListener('input', refresh);
    form.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' || !event.target.matches('input[data-id]')) return;
      event.preventDefault();
      const next = inputs[inputs.indexOf(event.target) + 1];
      if (next) { next.focus(); next.select?.(); }
    });
    refresh();

    const footer = document.createElement('div');
    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'btn btn--ghost';
    cancelBtn.textContent = 'Cancelar';
    const applyBtn = document.createElement('button');
    applyBtn.type = 'submit';
    applyBtn.className = 'btn btn--primary';
    applyBtn.setAttribute('form', formId);
    applyBtn.textContent = 'Aplicar a mi presupuesto';
    footer.append(cancelBtn, applyBtn);

    const modal = openModal({ title: isPercent ? 'Repartir por porcentaje' : 'Sugerencia según tus gastos', content: form, footer });
    cancelBtn.addEventListener('click', () => modal.close());
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      const amounts = proposed();
      const changes = {};
      Object.keys(amounts).forEach((id) => { if (amounts[id] > 0) changes[id] = amounts[id]; });
      const snapshot = State.getCollection('budgets');
      const changed = BudgetRepository.applyCategoryAmounts(changes);
      modal.close();
      render();
      showToast(changed ? `Presupuesto actualizado en ${changed} ${changed === 1 ? 'categoría' : 'categorías'}` : 'No hubo cambios que aplicar', changed ? {
        action: { label: 'Deshacer', onClick: () => { State.setCollection('budgets', snapshot); if (root.isConnected) render(); } },
      } : {});
    });
  }

  function openBudgetAmountForm({ title, currentAmount, onSave }) {
    const formId = `budget-amount-form-${Date.now()}`;
    const form = document.createElement('form');
    form.id = formId;
    form.className = 'form-grid';
    form.innerHTML = `
      <div>
        <label for="${formId}-amount">Monto (${escapeHtml(title)})</label>
        <input type="number" inputmode="decimal" id="${formId}-amount" name="amount" min="0" step="0.01" required value="${currentAmount ?? ''}">
      </div>
      <p class="form-error hidden"></p>
    `;

    const footer = document.createElement('div');
    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'btn btn--ghost';
    cancelBtn.textContent = 'Cancelar';
    const saveBtn = document.createElement('button');
    saveBtn.type = 'submit';
    saveBtn.className = 'btn btn--primary';
    saveBtn.setAttribute('form', formId);
    saveBtn.textContent = 'Guardar';
    footer.append(cancelBtn, saveBtn);

    const modal = openModal({ title: `Presupuesto — ${title}`, content: form, footer });
    cancelBtn.addEventListener('click', () => modal.close());

    form.addEventListener('submit', (event) => {
      event.preventDefault();
      const data = new FormData(form);
      const amount = data.get('amount');

      const { valid, errors } = validate([
        { valid: isNonNegativeNumber(amount), message: 'El monto debe ser 0 o mayor.' },
      ]);
      const errorEl = form.querySelector('.form-error');
      if (!valid) {
        errorEl.textContent = errors.join(' ');
        errorEl.classList.remove('hidden');
        return;
      }

      modal.close();
      onSave(Number(amount));
    });
  }

  render();
}
