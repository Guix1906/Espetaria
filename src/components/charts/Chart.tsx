import { Suspense } from 'react';
import type { ApexOptions } from 'apexcharts';

// ApexCharts é pesado: só carrega quando uma tela com gráfico abre
import { lazyWithReload } from '../../lib/lazyWithReload';
import { BRAND } from '../../lib/brand';
const ReactApexChart = lazyWithReload(() => import('react-apexcharts'));

const isSanduba = BRAND.id === 'pontox';
const chartFont = isSanduba ? 'Urbanist, sans-serif' : 'Jost, sans-serif';

/** Cores do financeiro e relatórios, adaptadas à identidade da marca. */
export const CHART_COLORS = {
  inflow: isSanduba ? '#2E9E62' : '#3F7A4E',
  outflow: isSanduba ? '#D7141E' : '#9B2C2C',
  inflowForecast: '#B6D2BD',
  outflowForecast: '#E3AEAE',
  balance: isSanduba ? '#141012' : '#2B211C',
  brand: isSanduba ? '#D7141E' : '#B5502E',
  brandLight: isSanduba ? '#E8B64A' : '#E08A63',
  accent: isSanduba ? '#2F6FD6' : '#C98A1B',
  palette: isSanduba
    ? ['#D7141E', '#141012', '#2E9E62', '#E8B64A', '#2F6FD6', '#7A4FD6', '#D97706', '#64748B']
    : ['#B5502E', '#2B211C', '#3F7A4E', '#C98A1B', '#E08A63', '#6B5D53', '#9B2C2C', '#A89A8C'],
};

const brl = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 });
export const brlFull = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

/** Base visual comum (fonte Jost, grade discreta, moeda em reais). */
export function baseOptions(extra: ApexOptions = {}, money = true): ApexOptions {
  return {
    chart: { fontFamily: chartFont, toolbar: { show: false }, zoom: { enabled: false }, animations: { speed: 350 }, background: 'transparent', ...extra.chart },
    grid: { borderColor: isSanduba ? '#E5E7EB' : '#E4DACB', strokeDashArray: 3, padding: { left: 6, right: 12 }, ...extra.grid },
    dataLabels: { enabled: false, ...extra.dataLabels },
    legend: { position: 'top', horizontalAlign: 'left', fontSize: '13px', markers: { size: 6 }, itemMargin: { horizontal: 10 }, ...extra.legend },
    tooltip: {
      theme: 'light',
      y: { formatter: (v: number) => (money ? brlFull(v) : String(Math.round(v))) },
      ...extra.tooltip,
    },
    xaxis: { labels: { style: { colors: '#6B5D53', fontSize: '11px' } }, axisBorder: { color: '#E5E7EB' }, axisTicks: { color: '#E5E7EB' }, ...extra.xaxis },
    yaxis: { labels: { style: { colors: '#6B5D53', fontSize: '11px' }, formatter: (v: number) => (money ? brl(v) : String(Math.round(v))) }, ...(extra.yaxis as object) },
    ...Object.fromEntries(Object.entries(extra).filter(([k]) => !['chart', 'grid', 'dataLabels', 'legend', 'tooltip', 'xaxis', 'yaxis'].includes(k))),
  };
}

/** Gráfico de rosca interativo com total centralizado. */
export function donutOptions(labels: string[], totalLabel = 'Total', money = true, colors = CHART_COLORS.palette): ApexOptions {
  return {
    chart: { fontFamily: chartFont, toolbar: { show: false }, animations: { speed: 350 }, background: 'transparent' },
    labels,
    colors,
    stroke: { width: 2, colors: ['#ffffff'] },
    dataLabels: { enabled: true, formatter: (val: number) => (val >= 7 ? `${Math.round(val)}%` : ''), style: { fontSize: '12px', fontWeight: 700 } },
    legend: { position: 'bottom', horizontalAlign: 'center', fontSize: '13px', markers: { size: 6 }, itemMargin: { horizontal: 10, vertical: 4 } },
    plotOptions: {
      pie: {
        donut: {
          size: '64%',
          labels: {
            show: true,
            name: { show: true, fontSize: '12px', color: '#6B5D53', offsetY: -4 },
            value: {
              show: true,
              fontSize: '18px',
              fontWeight: 700,
              color: '#141012',
              offsetY: 4,
              formatter: (val: string) => (money ? brl(Number(val)) : String(Math.round(Number(val)))),
            },
            total: {
              show: true,
              label: totalLabel,
              fontSize: '12px',
              color: '#6B5D53',
              formatter: (w) => {
                const sum = (w.globals.seriesTotals as number[]).reduce((a, b) => a + b, 0);
                return money ? brl(sum) : String(Math.round(sum));
              },
            },
          },
        },
      },
    },
    tooltip: { y: { formatter: (v: number) => (money ? brlFull(v) : String(Math.round(v))) } },
  };
}

/** Barras horizontais com valor formatado direto na barra (ideal para rankings). */
export function hbarOptions(categories: string[], colors: string[], money = true, stacked = false): ApexOptions {
  return baseOptions({
    colors,
    chart: { type: 'bar', stacked },
    plotOptions: {
      bar: {
        horizontal: true,
        borderRadius: 4,
        borderRadiusApplication: 'end',
        barHeight: '64%',
        dataLabels: { position: stacked ? 'center' : 'top' },
      },
    },
    dataLabels: {
      enabled: !stacked,
      offsetX: 6,
      style: { fontSize: '11px', fontWeight: 700, colors: ['#141012'] },
      formatter: (v: number) => (v > 0 ? (money ? brl(v) : String(Math.round(v))) : ''),
    },
    xaxis: {
      categories,
      labels: { formatter: (v: string) => (money ? brl(Number(v)) : String(Math.round(Number(v)))) },
    },
    yaxis: { labels: { maxWidth: 180, style: { colors: '#141012', fontSize: '12px', fontWeight: 600 } } },
  }, money);
}

/** Medidor radial (ex.: margem de lucro %). */
export function radialGaugeOptions(label: string, color: string): ApexOptions {
  return {
    chart: { fontFamily: chartFont, toolbar: { show: false }, background: 'transparent' },
    colors: [color],
    plotOptions: {
      radialBar: {
        startAngle: -115,
        endAngle: 115,
        hollow: { size: '64%' },
        track: { background: '#EFECE8', strokeWidth: '100%' },
        dataLabels: {
          name: { show: true, fontSize: '13px', color: '#6B5D53', offsetY: 22 },
          value: { show: true, fontSize: '26px', fontWeight: 700, color: '#141012', offsetY: -12, formatter: (v: number) => `${Math.round(v)}%` },
        },
      },
    },
    labels: [label],
  };
}

interface ChartProps {
  type: 'bar' | 'line' | 'area' | 'donut' | 'pie' | 'heatmap' | 'radialBar' | 'treemap';
  series: ApexOptions['series'];
  options: ApexOptions;
  height?: number;
}

export function Chart({ type, series, options, height = 300 }: ChartProps) {
  return (
    <Suspense fallback={<div className="animate-none rounded bg-surface-muted" style={{ height }} aria-label="Carregando gráfico" />}>
      <ReactApexChart type={type} series={series} options={options} height={height} width="100%" />
    </Suspense>
  );
}
