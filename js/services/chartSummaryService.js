// Resúmenes de gráficas (puros): porcentajes de reparto y descripciones textuales para
// lectores de pantalla. No leen estado ni DOM; el formateo de importes lo inyecta quien llama.

/** Reparto de mayor a menor con porcentaje entero ("<1%" si es positivo pero menor a 1). */
export function shareOfTotal(rows) {
  const clean = rows
    .map((row) => ({ ...row, total: Number(row.total) || 0 }))
    .filter((row) => row.total > 0)
    .sort((a, b) => b.total - a.total);
  const sum = clean.reduce((acc, row) => acc + row.total, 0);
  return clean.map((row) => {
    const raw = sum > 0 ? (row.total / sum) * 100 : 0;
    const tiny = raw > 0 && raw < 1;
    return { ...row, percent: tiny ? 0 : Math.round(raw), percentLabel: tiny ? '<1%' : `${Math.round(raw)}%` };
  });
}

/** "Gastos por categoría. Comida $50 (34%); ..." */
export function describeDistribution(title, rows, formatValue) {
  const shares = shareOfTotal(rows);
  if (!shares.length) return `${title}: sin datos.`;
  const parts = shares.map((r) => `${r.name} ${formatValue(r.total)} (${r.percentLabel})`);
  return `${title}. ${parts.join('; ')}.`;
}

/** Descripción de una gráfica de series: último, máximo y mínimo por serie. */
export function describeSeries(title, labels, datasets, formatValue) {
  const parts = datasets.map((series) => {
    const points = labels
      .map((label, i) => ({ label, value: series.data[i] }))
      .filter((p) => p.value !== null && p.value !== undefined && Number.isFinite(Number(p.value)));
    if (!points.length) return `${series.label}: sin datos`;
    const max = points.reduce((a, b) => (Number(b.value) > Number(a.value) ? b : a));
    const min = points.reduce((a, b) => (Number(b.value) < Number(a.value) ? b : a));
    const last = points[points.length - 1];
    return `${series.label}: último ${formatValue(last.value)} (${last.label}), máximo ${formatValue(max.value)} (${max.label}), mínimo ${formatValue(min.value)} (${min.label})`;
  });
  return `${title}. ${labels.length} puntos, de ${labels[0]} a ${labels[labels.length - 1]}. ${parts.join('. ')}.`;
}
