// Configuración visual compartida por Chart.js. Lee los tokens CSS en tiempo de render para
// respetar el tema y la paleta elegidos en Configuración sin duplicar colores en cada módulo
// (T9: --chart-1..8 los define cada paleta, ver css/variables.css y css/themes.css). Las
// gráficas se crean al montar la ruta; al cambiar de tema, app.js vuelve a montar la ruta
// activa si tiene gráficas (los módulos destruyen las anteriores en su limpieza).

const FALLBACKS = {
  chart: ['#4F46E5', '#15803D', '#A16207', '#C62828', '#0891B2', '#9333EA', '#EA580C', '#64748B'],
  text: '#4B4F63',
  textMuted: '#666A80',
  border: '#E5E7F0',
};

function cssToken(styles, name, fallback) {
  return styles.getPropertyValue(name).trim() || fallback;
}

// Orden estable que ya usan los módulos: 0 primario, 1 éxito (ingresos), 2 alerta,
// 3 peligro (gastos), 4–7 series extra de la paleta.
export function getChartPalette() {
  const styles = getComputedStyle(document.documentElement);
  return FALLBACKS.chart.map((fallback, index) => cssToken(styles, `--chart-${index + 1}`, fallback));
}

// Quita el esqueleto del contenedor (.chart-wrapper, ver css/loading.css) en cuanto Chart.js
// dibuja su primer cuadro. Se registra una sola vez como plugin global.
const READY_PLUGIN = {
  id: 'cgChartReady',
  afterRender(chart) {
    chart.canvas?.parentElement?.classList.add('is-ready');
  },
};
if (typeof window !== 'undefined' && window.Chart?.register) window.Chart.register(READY_PLUGIN);

export function getChartOptions({ yBeginAtZero = false, yTitle = '', legend = true } = {}) {
  const styles = getComputedStyle(document.documentElement);
  const text = cssToken(styles, '--color-text-secondary', FALLBACKS.text);
  const muted = cssToken(styles, '--color-text-muted', FALLBACKS.textMuted);
  const border = cssToken(styles, '--color-border', FALLBACKS.border);

  return {
    responsive: true,
    maintainAspectRatio: false,
    color: text,
    // Separadores de dona/pastel del color de la tarjeta (Chart.js usa blanco fijo por defecto,
    // que en modo oscuro se veía como un aro brillante).
    elements: { arc: { borderColor: cssToken(styles, '--color-surface', '#ffffff') } },
    plugins: {
      legend: {
        display: legend,
        labels: { color: text, usePointStyle: true, padding: 16 },
      },
      tooltip: {
        titleColor: text,
        bodyColor: text,
        borderColor: border,
        borderWidth: 1,
        backgroundColor: cssToken(styles, '--color-surface-elevated', '#ffffff'),
      },
    },
    scales: {
      x: {
        ticks: { color: muted },
        grid: { color: border },
      },
      y: {
        beginAtZero: yBeginAtZero,
        ticks: { color: muted },
        grid: { color: border },
        title: yTitle ? { display: true, text: yTitle, color: muted } : { display: false },
      },
    },
  };
}
