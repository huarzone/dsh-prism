/**
 * 使用分析的手写 SVG / CSS 图表。createCharts 注入宿主 React；统计与几何复用 usage-data。
 * 图表交互只保存在组件内，分桶、分组与原始调用均不修改；不依赖图表库或外部素材。
 */
import type * as React from 'react';

import type { Drill } from './requests.cjs';
import type { UsageCall, UsageSession } from './contracts.js';
import type { MatrixGroup, ModelGroup, PerformanceProfile, TimeWindow, UsageStats } from './data.cjs';
import {
  MIN, TOKEN_PARTS, bucketCacheRate, cacheRate, percentile, trend, smoothPath, ribbonLayout, speedComparison, sessionMatrix,
  formatCount, formatRate, formatPercent, formatMs, formatTime,
} from './data.cjs';

type Plot = typeof DEFAULT_PLOT;
type Point = readonly number[];
type Bucket = UsageStats['series'][number];
type Model = UsageStats['models'][number];
type Kpi = UsageStats['kpi'];
type ModelGroups = readonly ModelGroup[];
type Series = readonly Bucket[];
type BucketLabel = (bucket: Bucket, index: number) => string[];
type ValueFormat = (value: number) => string;
type LatencyPoint = UsageStats['points'][number] & { ok?: boolean };

export interface Timeline {
  series: Series;
  step: number;
  kpi: Kpi;
  onBucket?: (bucket: Bucket) => void;
}

interface AxisOptions {
  plot: Plot;
  series?: Series;
  step?: number;
  max?: number;
  left?: string;
  leftFormat?: ValueFormat;
}

interface LegendItem {
  label: string;
  color: string;
  dashed?: boolean;
  value?: string;
}

interface Sector {
  key: string;
  label: string;
  color: string;
  light?: string;
  total: number;
}

const DEFAULT_PLOT = { width: 640, height: 260, left: 62, right: 578, top: 30, bottom: 214 };
const BLUE = 'var(--prism-blue)';
const ORANGE = 'var(--prism-ochre)';
const SUCCESS = '#22a06b';
const FAILURE = '#e15d64';
const INK = 'var(--prism-usage-muted)';
const GRID = 'var(--prism-usage-line)';
const SURFACE = 'var(--prism-usage-surface)';
const positive = (value: number | undefined) => value !== undefined && Number.isFinite(value) && value > 0 ? value : 0;
const sum = (values: readonly number[]) => values.reduce((total, value) => total + value, 0);
const maxValue = (values: readonly (number | undefined)[]) => values.reduce<number>((max, value) => Math.max(max, positive(value)), 0);
const xy = (point: Point) => `${point[0].toFixed(2)} ${point[1].toFixed(2)}`;
const plotX = (plot: Plot, index: number, count: number) => plot.left + (index + 0.5) * (plot.right - plot.left) / Math.max(1, count);
const tokens = (bucket: Bucket) => sum(TOKEN_PARTS.map(part => positive(bucket[part.key])));
const modelKey = (model: Model) => model.key ?? `${model.provider}/${model.model}`;
const rate = (value: number, bucket: { span?: number }, step: number) => positive(bucket.span ?? step) ? positive(value) * MIN / (bucket.span ?? step) : 0;
const rateLabel = (value: number) => value > 0 && value < 0.1 ? (value < 0.001 ? value.toExponential(1) : String(Number(value.toPrecision(2)))) : formatRate(value);
const trendLabel = (value: number | undefined) => value === undefined ? '无可比基线' : `${value >= 0 ? '+' : '−'}${formatPercent(Math.abs(value))}`;

/** 四个等距区间使用整数步长，避免小样本时刻度重复、大样本时出现过多尾数。 */
function countCeiling(high: number) {
  const step = Math.max(1, high / 4);
  const scale = 10 ** Math.floor(Math.log10(step));
  const rounded = [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].find(value => value * scale >= step) ?? 10;
  const ceiling = 4 * Math.ceil(rounded * scale);
  return Number.isFinite(ceiling) ? ceiling : high;
}

// 每层边界共享同一 smoothstep 插值权重，层间厚度是端点厚度的凸组合，不会穿层或产生负面积。
function sharedCurve(points: readonly Point[]) {
  if (!points.length) return '';
  let path = `M${xy(points[0])}`;
  for (let index = 1; index < points.length; index++) {
    const a = points[index - 1];
    const b = points[index];
    const third = (b[0] - a[0]) / 3;
    path += ` C${xy([a[0] + third, a[1]])} ${xy([b[0] - third, b[1]])} ${xy(b)}`;
  }
  return path;
}

function areaPath(top: readonly Point[], bottom: readonly Point[], plot: Plot) {
  if (top.length === 1) {
    const x = top[0][0];
    const half = (plot.right - plot.left) / 4;
    return `M${xy([x - half, top[0][1]])} L${xy([x + half, top[0][1]])} L${xy([x + half, bottom[0][1]])} L${xy([x - half, bottom[0][1]])} Z`;
  }
  return `${sharedCurve(top)} ${sharedCurve([...bottom].reverse()).replace(/^M/, 'L')} Z`;
}

function sectorPath(start: number, end: number, outer = 82, inner = 61) {
  const gap = Math.min(0.035, (end - start) / 5);
  const a = start + gap / 2;
  const b = end - gap / 2;
  const corner = Math.min(3, (b - a) * inner / 4);
  const outStep = corner / outer;
  const inStep = corner / inner;
  const point = (radius: number, angle: number) => xy([110 + Math.cos(angle) * radius, 110 + Math.sin(angle) * radius]);
  const large = b - a - 2 * outStep > Math.PI ? 1 : 0;
  const innerLarge = b - a - 2 * inStep > Math.PI ? 1 : 0;
  return `M${point(outer, a + outStep)} A${outer} ${outer} 0 ${large} 1 ${point(outer, b - outStep)}`
    + ` Q${point(outer, b)} ${point(outer - corner, b)} L${point(inner + corner, b)}`
    + ` Q${point(inner, b)} ${point(inner, b - inStep)} A${inner} ${inner} 0 ${innerLarge} 0 ${point(inner, a + inStep)}`
    + ` Q${point(inner, a)} ${point(inner + corner, a)} L${point(outer - corner, a)} Q${point(outer, a)} ${point(outer, a + outStep)} Z`;
}

export function createCharts(React: typeof import('react')) {
  const h = React.createElement;
  const { useId, useMemo, useState, useEffect } = React;

  /** 按 HTML 图表容器的实际视口重算坐标，轴边距和字号不随卡片宽度缩放。 */
  function usePlot() {
    const [element, setElement] = useState<Element | null>(null);
    const [plot, setPlot] = useState(DEFAULT_PLOT);
    useEffect(() => {
      if (!element) return;
      let disposed = false;
      const measure = (box: Pick<DOMRectReadOnly, 'width' | 'height'>) => {
        const { width, height } = box;
        if (disposed || !Number.isFinite(width) || !Number.isFinite(height) || width <= 124 || height <= 76) return;
        setPlot(previous => previous.width === width && previous.height === height ? previous : {
          width, height, left: 62, right: width - 62, top: 30, bottom: height - 46,
        });
      };
      const resize = () => measure(element.getBoundingClientRect());
      resize();
      if (typeof ResizeObserver !== 'function') {
        globalThis.addEventListener?.('resize', resize);
        return () => globalThis.removeEventListener?.('resize', resize);
      }
      const observer = new ResizeObserver(entries => { if (entries.length) measure(entries[0].contentRect); });
      observer.observe(element);
      return () => { disposed = true; observer.disconnect(); };
    }, [element]);
    return {
      plot, ref: setElement,
      xAt: (index: number, count: number) => plotX(plot, index, count),
      yAt: (value: number, max: number) => plot.bottom - positive(value) / (max || 1) * (plot.bottom - plot.top),
    };
  }
  const uid = (prefix: string) => `${prefix}-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const empty = (message?: string) => h('div', { className: 'prism-usage-empty' }, message ?? '该时间范围内没有模型调用');
  const note = (value?: string) => value ? h('p', { className: 'prism-usage-note' }, value) : null;
  const swatch = (color: string, dashed = false) => h('i', { className: `prism-usage-swatch${dashed ? ' prism-usage-swatch-line' : ''}`, style: { '--c': color }, 'aria-hidden': true });
  const card = (title: string, subtitle: string, body: React.ReactNode | readonly React.ReactNode[], summary?: string) => h('section', { className: 'prism-usage-card' },
    h('h2', null, title, subtitle ? h('small', null, subtitle) : null), ...(Array.isArray(body) ? body : [body]), note(summary));
  const svg = (label: string, children: readonly React.ReactNode[], { plot, ref }: Pick<ReturnType<typeof usePlot>, 'plot' | 'ref'>) => h('div', { className: 'prism-usage-chart-frame', ref },
    h('svg', { className: 'prism-usage-chart', viewBox: `0 0 ${plot.width} ${plot.height}`, role: 'group', 'aria-label': label }, h('title', null, label), ...children));
  const legend = (items: readonly LegendItem[]) => h('div', { className: 'prism-usage-legend' }, items.map(item => h('span', { key: item.label },
    swatch(item.color, item.dashed), item.label, item.value === undefined ? null : h('b', null, ` ${item.value}`))));
  const gradient = (id: string, color: string, light = color, opacity = 1) => h('linearGradient', { id, key: id, x1: '0', y1: '0', x2: '0', y2: '1' },
    h('stop', { offset: '0%', stopColor: light, stopOpacity: opacity }), h('stop', { offset: '100%', stopColor: color, stopOpacity: opacity * 0.64 }));

  function axes({ plot, series = [], step, max = 1, left = 'Tokens', leftFormat = formatCount }: AxisOptions) {
    const count = series.length;
    const labels = Math.min(count, Math.max(1, Math.floor((plot.right - plot.left) / 102) + 1));
    const indices = Array.from({ length: labels }, (_, i) => Math.round(i * (count - 1) / Math.max(1, labels - 1)));
    return h('g', { className: 'prism-usage-chart-axis', fill: INK, fontSize: 11 },
      [0, 0.25, 0.5, 0.75, 1].map(fraction => {
        const y = plot.bottom - fraction * (plot.bottom - plot.top);
        return h('g', { key: fraction },
          h('line', { className: 'prism-usage-chart-grid', x1: plot.left, y1: y, x2: plot.right, y2: y, stroke: GRID, strokeWidth: 0.65, strokeDasharray: fraction ? '3 5' : undefined }),
          h('text', { x: plot.left - 9, y: y + 4, textAnchor: 'end' }, leftFormat(max * fraction)));
      }),
      h('text', { x: plot.left, y: 14 }, left),
      indices.map(index => h('text', { key: index, x: plotX(plot, index, count), y: plot.bottom + 22, textAnchor: 'middle' }, formatTime(series[index].time, step))));
  }

  function tooltip(lines: readonly string[], x: number, y: number, width: number) {
    const height = lines.length * 17 + 16;
    return h('g', { className: 'prism-usage-chart-tooltip', pointerEvents: 'none', 'aria-hidden': true },
      h('rect', { x, y, width, height, rx: 7, fill: SURFACE, stroke: GRID }),
      h('foreignObject', { x: x + 8, y: y + 8, width: width - 16, height: height - 16 },
        h('div', { style: { fontSize: 11, lineHeight: '17px', color: INK } }, lines.map((line, index) =>
          h('div', { key: index, style: { whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' } }, line)))));
  }

  function traverse(event: KeyboardEvent, index: number, count: number, attribute: string, choose: () => void) {
    if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); choose(); return; }
    const step = event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 : 0;
    if (!step && event.key !== 'Home' && event.key !== 'End') return;
    event.preventDefault();
    const to = event.key === 'Home' ? 0 : event.key === 'End' ? count - 1 : Math.max(0, Math.min(count - 1, index + step));
    (event.currentTarget as SVGElement).ownerSVGElement?.querySelector<SVGElement>(`[${attribute}="${to}"]`)?.focus();
  }

  function hoverLayer(plot: Plot, series: Series, step: number, active: number | null, setActive: React.StateSetter<number | null>, describe: BucketLabel, select?: Timeline['onBucket']) {
    const xAt = (index: number, count: number) => plotX(plot, index, count);
    const width = (plot.right - plot.left) / Math.max(1, series.length);
    const entries = active === null || !series[active] ? [] : describe(series[active], active);
    const tooltipWidth = Math.min(224, plot.right - plot.left);
    const tooltipX = Math.max(plot.left, Math.min(plot.right - tooltipWidth, xAt(active ?? 0, series.length) + 12));
    const bucket = active === null ? undefined : series[active];
    const lines = [bucket ? formatTime(bucket.time, Math.min(step, MIN - 1)) : '', ...entries];
    return h('g', null,
      series.map((bucket, index) => {
        const label = [formatTime(bucket.time), ...describe(bucket, index)].join('；');
        const choose = () => select?.(bucket);
        return h('g', { key: bucket.time, tabIndex: (active !== null && series[active] ? active : 0) === index ? 0 : -1, role: select ? 'button' : 'img', 'aria-label': label, 'data-bucket-index': index,
          onClick: choose, onKeyDown: (event: KeyboardEvent) => traverse(event, index, series.length, 'data-bucket-index', choose),
          onMouseEnter: () => setActive(index), onMouseLeave: () => setActive(null), onFocus: () => setActive(index), onBlur: () => setActive(null) },
        h('title', null, label), h('rect', { x: plot.left + index * width, y: plot.top, width, height: plot.bottom - plot.top, fill: 'transparent' }));
      }),
      entries.length && active !== null ? h('g', { pointerEvents: 'none', 'aria-hidden': true },
        h('line', { x1: xAt(active, series.length), x2: xAt(active, series.length), y1: plot.top, y2: plot.bottom, stroke: INK, strokeWidth: 1, strokeDasharray: '3 3' }),
        tooltip(lines, tooltipX, plot.top + 6, tooltipWidth)) : null);
  }

  function TokenBars({ series, step, kpi, onBucket }: Timeline) {
    const { plot, ref, yAt } = usePlot();
    const id = uid('tokens');
    const [active, setActive] = useState<number | null>(null);
    const totals = series.map(tokens);
    const max = countCeiling(maxValue(totals));
    const mean = series.length ? sum(totals) / series.length : 0;
    const width = (plot.right - plot.left) / Math.max(1, series.length);
    const describe = (bucket: Bucket) => [...TOKEN_PARTS.map(part => `${part.label} ${formatCount(positive(bucket[part.key]))}`), `请求 ${formatCount(bucket.calls)}`];
    return card('Token 用量', `峰值 ${formatCount(maxValue(totals))} / 桶`, kpi.calls ? [
      svg('Token 四项堆叠柱状图，按桶查看请求数', [
        h('defs', { key: 'defs' }, TOKEN_PARTS.map(part => gradient(`${id}-${part.key}`, part.color))),
        axes({ plot, series, step, max }),
        series.map((bucket, index) => {
          let accumulated = 0;
          return h('g', { key: bucket.time }, TOKEN_PARTS.map(part => {
            const value = positive(bucket[part.key]);
            accumulated += value;
            const height = value / max * (plot.bottom - plot.top);
            return value ? h('rect', { key: part.key, 'data-token-part': part.key, x: plot.left + index * width + width * 0.2,
              y: yAt(accumulated, max), width: width * 0.6, height: height - Math.min(1.5, height * 0.15), rx: Math.min(2, width * 0.15), fill: `url(#${id}-${part.key})` }) : null;
          }));
        }),
        h('line', { 'data-reference': 'mean', x1: plot.left, x2: plot.right, y1: yAt(mean, max), y2: yAt(mean, max), stroke: INK, strokeWidth: 1, strokeDasharray: '3 5' }),
        hoverLayer(plot, series, step, active, setActive, describe, onBucket),
      ], { plot, ref }),
      legend([...TOKEN_PARTS.map(part => ({ ...part, value: formatCount(positive(kpi[part.key])) })), { label: '桶均值', color: INK, dashed: true }]),
    ] : empty());
  }

  function ModelArea({ series, step, groups, onBucket }: Pick<Timeline, 'series' | 'step' | 'onBucket'> & { groups: ModelGroups }) {
    const { plot, ref, xAt, yAt } = usePlot();
    const [hidden, setHidden] = useState(() => new Set<string>());
    const [active, setActive] = useState<number | null>(null);
    const visible = groups.filter(group => !hidden.has(group.key));
    const total = sum(groups.map(group => positive(group.total)));
    const values = (group: ModelGroup) => series.map(bucket => sum(group.keys.map(key => positive(bucket.models?.[key]))));
    const layers = visible.map(group => ({ ...group, values: values(group) }));
    const totals = series.map((_, index) => sum(layers.map(group => group.values[index])));
    const max = countCeiling(maxValue(totals));
    let baseline = series.map(() => 0);
    const paths = layers.map(group => {
      const top = baseline.map((value, index) => value + group.values[index]);
      const path = areaPath(top.map((value, index) => [xAt(index, series.length), yAt(value, max)]), baseline.map((value, index) => [xAt(index, series.length), yAt(value, max)]), plot);
      baseline = top;
      return h('path', { key: group.key, 'data-area-key': group.key, d: path, fill: group.color, fillOpacity: 0.55, stroke: SURFACE, strokeWidth: 1.5, strokeLinejoin: 'round' });
    });
    const toggle = (key: string) => setHidden(previous => {
      const next = new Set(previous);
      if (next.has(key)) next.delete(key); else next.add(key);
      return next;
    });
    const describe: BucketLabel = (_, index) => layers.map(group => `${group.label} ${formatCount(group.values[index])}`);
    return card('模型用量趋势', 'Top 5 + 其他', groups.length ? [
      visible.length ? svg('按模型分组的堆叠面积图', [axes({ plot, series, step, max }), paths, hoverLayer(plot, series, step, active, setActive, describe, onBucket)], { plot, ref }) : empty('已隐藏全部模型，点击图例重新显示'),
      h('div', { className: 'prism-usage-legend prism-usage-area-legend' }, groups.map(group => h('button', { key: group.key, type: 'button', className: 'prism-usage-legend-button',
        'data-model-key': group.key, 'aria-pressed': !hidden.has(group.key), onClick: () => toggle(group.key), title: `${group.provider ? `${group.provider} / ` : ''}${group.label}` },
        swatch(group.color), group.label, h('b', null, `${formatCount(group.total)} Tokens`), h('span', { className: 'prism-usage-dim' }, total ? formatPercent(group.total / total) : '—')))),
    ] : empty());
  }

  function ring(items: readonly Sector[], total: number, center: string, caption: string, active?: string | null, handlers?: (key: string) => object, gradientId?: string) {
    let start = -Math.PI / 2;
    return h('svg', { className: 'prism-usage-donut', viewBox: '0 0 220 220', role: handlers ? 'group' : 'img', 'aria-label': caption },
      gradientId ? h('defs', null, items.map(item => gradient(`${gradientId}-${item.key}`, item.color, item.light))) : null,
      h('circle', { cx: 110, cy: 110, r: 71.5, fill: 'none', stroke: GRID, strokeWidth: 21 }),
      items.map(item => {
        if (!(item.total > 0) || !total) return null;
        const end = start + item.total / total * Math.PI * 2;
        const chosen = active === item.key;
        const label = `${item.label} · ${formatCount(item.total)} Tokens · ${formatPercent(item.total / total)}`;
        const middle = (start + end) / 2;
        const path = h('path', { key: item.key, 'data-sector-key': item.key, 'data-active': chosen,
          d: sectorPath(start, end), fill: gradientId ? `url(#${gradientId}-${item.key})` : item.color, opacity: active && !chosen ? 0.35 : 1,
          transform: chosen ? `translate(${xy([Math.cos(middle) * 8, Math.sin(middle) * 8])})` : undefined,
          ...(handlers ? handlers(item.key) : {}), 'aria-label': label }, h('title', null, label));
        start = end;
        return path;
      }),
      h('text', { x: 110, y: 108, textAnchor: 'middle', style: { fontSize: 24, fontWeight: 650, fill: 'var(--dsw-alias-label-primary)' } }, center),
      h('text', { x: 110, y: 132, textAnchor: 'middle', style: { fontSize: 11, fontWeight: 400, fill: INK } }, caption));
  }

  function Models({ models, groups, total, onModel }: { onModel?: (key: string) => void; models: readonly Model[]; groups: ModelGroups; total: number }) {
    const [selected, setSelected] = useState<string | null>(null);
    const [hovered, setHovered] = useState<string | null>(null);
    const active = [hovered, selected].find(key => groups.some(group => group.key === key)) ?? null;
    const select = (key: string) => {
      setSelected(previous => previous === key ? null : key);
      if (key !== 'other') onModel?.(key);
    };
    const interact = (key: string) => ({
      onMouseEnter: () => setHovered(key), onMouseLeave: () => setHovered(null), onFocus: () => setHovered(key), onBlur: () => setHovered(null),
      onClick: () => select(key),
    });
    const sectors = (key: string) => ({ ...interact(key), tabIndex: 0, role: 'button', 'aria-pressed': selected === key,
      onKeyDown: (event: KeyboardEvent) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); select(key); } } });
    const denominator = sum(groups.map(group => positive(group.total)));
    return card('模型分布', `${models.length} 个模型`, models.length ? [
      h('div', { className: 'prism-usage-split' }, ring(groups, denominator, formatCount(total), 'Tokens', active, sectors),
        h('div', { className: 'prism-usage-legend prism-usage-model-legend' }, groups.map(group => h('button', { key: group.key, type: 'button', className: 'prism-usage-legend-button',
          'data-model-key': group.key, 'aria-pressed': selected === group.key, 'data-active': active === group.key, ...interact(group.key) },
        swatch(group.color), group.label, h('b', null, denominator ? formatPercent(group.total / denominator) : '—'))))),
      h('div', { className: 'prism-usage-scroll' }, h('table', { className: 'prism-usage-table' },
        h('thead', null, h('tr', null, ['模型', '请求', 'Tokens', '成功率', '首字 P50', '耗时 P50'].map((label, index) => h('th', { key: label, className: index ? 'prism-usage-num' : undefined, scope: 'col' }, label)))),
        h('tbody', null, models.map(model => {
          const group = groups.find(item => item.keys.includes(modelKey(model)));
          const key = group?.key ?? modelKey(model);
          return h('tr', { key: modelKey(model), className: 'prism-usage-linked-row', 'data-active': active === key, onMouseEnter: () => setHovered(key), onMouseLeave: () => setHovered(null) },
            h('td', null, h('button', { type: 'button', className: 'prism-usage-legend-button', 'data-model-key': key, 'aria-pressed': selected === key, ...interact(key), ...(onModel && { onClick: () => onModel(modelKey(model)) }), title: `${model.provider} / ${model.model}` },
              swatch(group?.color ?? INK), h('span', { className: 'prism-usage-clip' }, model.model)), h('span', { className: 'prism-usage-dim' }, ` · ${model.provider}`)),
            ...[formatCount(model.calls), formatCount(model.total), model.calls ? formatPercent((model.calls - model.failed) / model.calls) : '—', formatMs(model.ttft?.p50), formatMs(model.duration?.p50)]
              .map((value, index) => h('td', { key: index, className: 'prism-usage-num' }, value)));
        })))),
    ] : empty());
  }

  function lineSpans(values: readonly (number | undefined)[], x: (i: number) => number, y: (value: number) => number) {
    const spans: Point[][] = [];
    values.forEach((value, i) => {
      if (value === undefined) return;
      if (!i || values[i - 1] === undefined) spans.push([]);
      spans[spans.length - 1].push([x(i), y(value)]);
    });
    return spans;
  }

  function seriesLine(key: string, spans: Point[][], color: string, dash?: string) {
    return h('g', { key, 'data-series': key }, spans.map((points, index) => points.length === 1
      ? h('circle', { key: index, cx: points[0][0], cy: points[0][1], r: 4, fill: color })
      : h('path', { key: index, d: smoothPath(points), fill: 'none', stroke: color, strokeWidth: 2.2, strokeDasharray: dash })));
  }

  function Cache({ series, step, kpi, onBucket }: Timeline) {
    const frame = usePlot();
    const { plot, xAt, yAt } = frame;
    const [active, setActive] = useState<number | null>(null);
    const values = series.map(bucketCacheRate);
    const average = bucketCacheRate(kpi);
    const spans = lineSpans(values, i => xAt(i, series.length), value => yAt(value, 1));
    const describe: BucketLabel = (b, i) => [values[i] === undefined ? '无输入样本' : `命中率 ${formatPercent(values[i])}`,
      `读取 ${formatCount(b.cacheRead)} · 写入 ${formatCount(b.cacheWrite)}`, `未缓存输入 ${formatCount(b.input)}`];
    return card('缓存命中率', average === undefined ? '' : `全段 ${formatPercent(average)}`, spans.length ? [
      svg('缓存读取占输入比例，按时间格查看请求', [
        axes({ plot, series, step, max: 1, left: '命中率', leftFormat: formatPercent }),
        seriesLine('cache-rate', spans, BLUE),
        hoverLayer(plot, series, step, active, setActive, describe, onBucket),
      ], frame),
      legend([{ label: '缓存读', value: formatCount(kpi.cacheRead), color: TOKEN_PARTS[1].color },
        { label: '缓存写', value: formatCount(kpi.cacheWrite), color: TOKEN_PARTS[2].color },
        { label: '未缓存输入', value: formatCount(kpi.input), color: TOKEN_PARTS[0].color }]),
    ] : empty('没有可计算命中率的输入'));
  }

  type ModelProfile = PerformanceProfile & { color: string };

  function Performance({ profiles, onModel }: { profiles: readonly ModelProfile[]; onModel?: (key: string) => void }) {
    const frame = usePlot();
    const { plot } = frame;
    const [active, setActive] = useState<string>();
    const points = profiles.filter((m): m is ModelProfile & { ttft: number; speed: number } =>
      m.ttft !== undefined && m.speed !== undefined && m.total > 0);
    const highX = countCeiling(maxValue(points.map(m => m.ttft)) * 1.15);
    const highY = countCeiling(maxValue(points.map(m => m.speed)) * 1.18);
    const peak = maxValue(points.map(m => m.total));
    const selected = points.find(m => m.key === active);
    const describe = (m: typeof points[number]) => [m.key, `首字 P50 ${formatMs(m.ttft)}`, `${rateLabel(m.speed)} tok/s · ${formatCount(m.count)} 个样本`, `${formatCount(m.total)} Token`];
    const ticks = [0, .5, 1];
    const x = (fraction: number) => plot.left + (plot.right - plot.left) * fraction;
    const y = (fraction: number) => plot.bottom - (plot.bottom - plot.top) * fraction;
    const events = (key: string) => ({ onMouseEnter: () => setActive(key), onMouseLeave: () => setActive(undefined),
      onFocus: () => setActive(key), onBlur: () => setActive(undefined), onClick: () => onModel?.(key) });
    return card('模型性能', '气泡面积表示 Token 用量', points.length ? [
      svg('首字 P50 与生成速度，横轴越靠左首字越快', [
        axes({ plot, max: highY, left: '输出速度 · tok/s', leftFormat: rateLabel }),
        ticks.map(f => h('g', { key: f },
          h('line', { x1: x(f), x2: x(f), y1: plot.top, y2: plot.bottom, stroke: GRID, strokeDasharray: '3 5' }),
          h('text', { x: x(f), y: plot.bottom + 18, fontSize: 11, textAnchor: 'middle', fill: INK }, formatMs(f * highX)))),
        h('text', { x: plot.right, y: plot.bottom + 38, fontSize: 11, textAnchor: 'end', fill: INK }, '首字 P50'),
        points.map((m, i) => {
          const cx = x(m.ttft / highX), cy = y(m.speed / highY);
          const radius = Math.min(22, (plot.right - plot.left) / 10) * Math.sqrt(m.total / peak);
          return h('g', { key: m.key, ...events(m.key), role: 'button', 'aria-label': describe(m).join('；'),
            tabIndex: i ? -1 : 0, 'data-bubble-key': m.key, 'data-bubble-index': i,
            onKeyDown: (event: KeyboardEvent) => traverse(event, i, points.length, 'data-bubble-index', () => onModel?.(m.key)) },
            h('circle', { cx, cy, r: Math.max(11, radius), fill: 'transparent' }),
            h('circle', { cx, cy, r: radius, fill: m.color, fillOpacity: selected && selected !== m ? .24 : .78,
              stroke: selected === m ? 'var(--prism-ink)' : SURFACE, strokeWidth: 1.5 }));
        }),
        selected ? tooltip(describe(selected), plot.left, plot.top, Math.min(230, plot.right - plot.left)) : null,
      ], frame),
      h('div', { className: 'prism-usage-scroll prism-performance' }, h('table', { className: 'prism-usage-table' },
        h('thead', null, h('tr', null, ['模型', '首字 P50', 'tok/s', 'Token'].map(label => h('th', { key: label }, label)))),
        h('tbody', null, points.map(m => h('tr', { key: m.key, 'data-active': selected === m, className: 'prism-usage-linked-row' },
          h('td', null, h('button', { type: 'button', title: m.key, ...events(m.key) }, swatch(m.color), m.key)),
          h('td', null, formatMs(m.ttft)), h('td', null, rateLabel(m.speed)), h('td', null, formatCount(m.total))))))),
    ] : empty('没有同时记录首字与生成耗时的成功样本'));
  }

  function SpeedSeries({ profiles, series, step, onBucket }: {
    profiles: readonly ModelProfile[]; series: Series; step: number; onBucket?: (bucket: Bucket, speedModels?: readonly string[]) => void;
  }) {
    const frame = usePlot();
    const { plot, xAt, yAt } = frame;
    const [active, setActive] = useState<number | null>(null);
    const [choice, choose] = useState('');
    const valid = profiles.filter((m): m is ModelProfile & { speed: number } => m.speed !== undefined);
    const current = valid.find(m => m.key === choice);
    const shown = current ? [current] : valid.slice(0, 5);
    const high = maxValue(shown.flatMap(m => m.series.map(b => b.speed)));
    const max = high >= 1 ? countCeiling(high) : high || 1;
    const describe: BucketLabel = (_, i) => shown.map(m => {
      const item = m.series[i];
      return `${item.speed === undefined ? '无样本' : `${rateLabel(item.speed)} tok/s (${item.count})`} · ${m.key}`;
    });
    const dashes = [undefined, '8 3', '2 3', '10 3 2 3', '5 3 1 3'];
    return h('section', { className: 'prism-usage-card prism-history', 'data-model-speeds': true },
      h('div', { className: 'prism-trend-head' }, h('h2', null, '模型生成速度趋势'),
        valid.length ? h('select', { 'aria-label': '选择测速模型', value: current?.key ?? '',
          onChange: (event: { target: HTMLSelectElement }) => { choose(event.target.value); setActive(null); } },
          h('option', { value: '' }, valid.length > 5 ? '按用量前 5' : '全部模型'),
          valid.map(m => h('option', { key: m.key, value: m.key }, m.key))) : null),
      !shown.length ? empty('没有可计算速度的成功样本') : svg('分时生成速度，每秒输出 Token', [
        axes({ plot, series, step, max, left: 'tok/s', leftFormat: rateLabel }),
        shown.map((m, i) => seriesLine(m.key, lineSpans(m.series.map(b => b.speed),
          j => xAt(j, series.length), value => yAt(value, max)), m.color, dashes[i])),
        hoverLayer(plot, series, step, active, setActive, describe, onBucket && (bucket => onBucket(bucket, shown.map(m => m.key)))),
      ], frame),
      h('div', { className: 'prism-usage-legend' }, shown.map((m, i) => h('button', { key: m.key, type: 'button',
        'aria-pressed': !!current, onClick: () => { choose(current ? '' : m.key); setActive(null); } },
        h('svg', { width: 26, height: 8, 'aria-hidden': true }, h('line', { x1: 0, x2: 26, y1: 4, y2: 4, stroke: m.color, strokeWidth: 2, strokeDasharray: dashes[i] })),
        m.key, h('b', null, `${rateLabel(m.speed)} tok/s`)))));
  }

  function Throughput({ series, step, kpi, rows, win, onBucket }: Timeline & { rows?: readonly Pick<UsageCall, 'time' | 'total'>[]; win?: TimeWindow }) {
    const { plot, ref, xAt, yAt } = usePlot();
    const id = uid('throughput');
    const [active, setActive] = useState<number | null>(null);
    const tpm = series.map(bucket => rate(bucket.total, bucket, step));
    const rpm = series.map(bucket => rate(bucket.calls, bucket, step));
    const windowTrend = useMemo(() => {
      if (!Array.isArray(rows) || !win || !Number.isFinite(win.start) || !Number.isFinite(win.end) || win.end <= win.start) return undefined;
      const middle = win.start + (win.end - win.start) / 2;
      const halves = [{ total: 0, calls: 0, minutes: (middle - win.start) / MIN }, { total: 0, calls: 0, minutes: (win.end - middle) / MIN }];
      for (const row of rows) {
        if (!Number.isFinite(row.time) || row.time < win.start || (win.endExclusive ? row.time >= win.end : row.time > win.end)) continue;
        const half = halves[row.time < middle ? 0 : 1];
        half.total += positive(row.total);
        half.calls++;
      }
      return (['total', 'calls'] as const).map(key => trend(halves.map(half => half[key] / half.minutes)));
    }, [rows, win]);
    const changes = windowTrend ?? [trend(tpm), trend(rpm)];
    const modes = ['Token', '请求', 'TPM', 'RPM', '首字 P50', '首字 P95', '未成功率'] as const;
    const [metric, chooseMetric] = useState<typeof modes[number]>('Token');
    const format = (value: number) => metric.startsWith('首字') ? formatMs(value) : metric === '未成功率' ? formatPercent(value)
      : metric === 'TPM' || metric === 'RPM' ? rateLabel(value) : formatCount(value);
    const values = series.map((b, i) => {
      switch (metric) {
        case 'Token': return b.total;
        case '请求': return b.calls;
        case 'RPM': return rpm[i];
        case 'TPM': return tpm[i];
        case '首字 P50': return b.ttftP50;
        case '首字 P95': return b.ttftP95;
        case '未成功率': return b.calls ? b.failed / b.calls : undefined;
      }
    });
    const high = maxValue(values), percent = metric === '未成功率';
    const max = percent ? 1 : metric === 'TPM' || metric === 'RPM' ? high || 1 : countCeiling(high);
    const describe: BucketLabel = (bucket, i) => [`${metric} ${values[i] === undefined ? '无样本' : format(values[i])}`,
      `Tokens/min ${rateLabel(tpm[i])}`, `请求/min ${rateLabel(rpm[i])}`, `未成功 ${bucket.failed} / ${bucket.calls}`];
    // 无首字记录不是 0 毫秒。缺测处断开路径，单个有效时间格仍绘制数据点。
    const spans = lineSpans(values, i => xAt(i, series.length), value => yAt(value, max));
    const average = metric === 'Token' || metric === '请求' ? sum(values.map(positive)) / Math.max(1, series.length) : undefined;
    const title = metric === '未成功率' ? '未成功率（0–100%）' : metric;
    return h('section', { className: 'prism-usage-card prism-trend' },
      h('div', { className: 'prism-trend-head' }, h('h2', null, '调用趋势'),
        h('div', { className: 'prism-usage-seg', role: 'group', 'aria-label': '趋势指标' }, modes.map(mode => h('button', {
          type: 'button', key: mode, 'aria-pressed': mode === metric, onClick: () => { chooseMetric(mode); setActive(null); },
        }, mode)))),
      kpi.calls && spans.length ? h('div', { className: 'prism-paper' },
        svg(`${title} 随时间变化，方向键定位，回车筛选`, [
          h('defs', null, h('linearGradient', { id, x1: '0', x2: '0', y1: '0', y2: '1' },
            h('stop', { offset: '0%', stopColor: BLUE, stopOpacity: 0.8 }),
            h('stop', { offset: '70%', stopColor: 'var(--prism-wash)', stopOpacity: 0.44 }),
            h('stop', { offset: '100%', stopColor: 'var(--prism-wash)', stopOpacity: 0.12 }))),
          axes({ plot, series, step, max, left: title, leftFormat: format }),
          spans.map((points, i) => {
            const path = smoothPath(points);
            return h('g', { key: i, 'data-trend': metric }, points.length === 1
              ? h('circle', { 'data-series': metric, cx: points[0][0], cy: points[0][1], r: 4, fill: BLUE })
              : [h('path', { key: 'wash', d: `${path} L${points[points.length - 1][0]} ${plot.bottom} H${points[0][0]} Z`, fill: `url(#${id})` }),
                h('path', { key: 'ink', d: path, fill: 'none', stroke: BLUE, strokeWidth: 2, strokeLinejoin: 'round' })]);
          }),
          average !== undefined ? h('line', { 'data-reference': 'mean', x1: plot.left, x2: plot.right, y1: yAt(average, max), y2: yAt(average, max), stroke: ORANGE, strokeWidth: 1.6, strokeDasharray: '6 4' }) : null,
          series.map((bucket, i) => h('line', { key: bucket.time, x1: xAt(i, series.length), x2: xAt(i, series.length),
            y1: plot.bottom + 1, y2: plot.bottom + (i % 5 ? 5 : 9), stroke: INK, strokeWidth: 0.8 })),
          hoverLayer(plot, series, step, active, setActive, describe, onBucket),
        ], { plot, ref }),
        h('div', { className: 'prism-readout' }, h('span', null, swatch(BLUE), `${metric} · 峰值 ${format(high)}`),
          average !== undefined && h('span', null, swatch(ORANGE, true), `桶均值 ${formatRate(average)}`),
          h('span', null, win ? `${formatTime(win.start)} – ${formatTime(win.end)}` : '')))
        : empty(kpi.calls ? '此区间没有可用样本' : undefined),
      h('details', { className: 'prism-throughput-info' }, h('summary', null, '吞吐量'),
        note(`最新 ${rateLabel(tpm.at(-1) ?? 0)} TPM / ${rateLabel(rpm.at(-1) ?? 0)} RPM · ${windowTrend ? '前后半段' : '前后半组桶均值'} ${trendLabel(changes[0])} / ${trendLabel(changes[1])}`)));
  }

  function Results({ series, step, kpi, onBucket }: Timeline) {
    const { plot, ref, yAt } = usePlot();
    const id = uid('results');
    const [active, setActive] = useState<number | null>(null);
    const max = countCeiling(maxValue(series.map(bucket => bucket.calls)));
    const width = (plot.right - plot.left) / Math.max(1, series.length);
    const describe = (bucket: Bucket) => [`成功 ${formatCount(bucket.calls - bucket.failed)}`, `未成功 ${formatCount(bucket.failed)}`, `未成功率 ${bucket.calls ? formatPercent(bucket.failed / bucket.calls) : '无请求'}`];
    return card('请求结果', `${formatCount(kpi.calls)} 次请求`, kpi.calls ? [
      svg('成功与未成功请求，按时间格查看未成功率', [
        h('defs', null, gradient(`${id}-ok`, SUCCESS, '#7bdbaf'), gradient(`${id}-failed`, FAILURE, '#f4adb1')),
        axes({ plot, series, step, max, left: '请求 / 桶' }),
        series.map((bucket, index) => h('g', { key: bucket.time }, [
          { key: 'ok', value: bucket.calls - bucket.failed, top: bucket.calls - bucket.failed },
          { key: 'failed', value: bucket.failed, top: bucket.calls },
        ].map(part => {
          const height = part.value / max * (plot.bottom - plot.top);
          return part.value > 0 ? h('rect', { key: part.key, x: plot.left + index * width + width * 0.22, y: yAt(part.top, max), width: width * 0.56,
            height: height - Math.min(1.5, height * 0.15), rx: 2, fill: `url(#${id}-${part.key})` }) : null;
        }))),
        hoverLayer(plot, series, step, active, setActive, describe, onBucket),
      ], { plot, ref }),
      legend([{ label: '成功', color: SUCCESS, value: formatCount(kpi.calls - kpi.failed) }, { label: '未成功', color: FAILURE, value: formatCount(kpi.failed) }]),
    ] : empty());
  }

  function TokenDonut({ kpi }: { kpi: Kpi }) {
    const id = uid('token-donut');
    const items = TOKEN_PARTS.map(part => ({ ...part, total: positive(kpi[part.key]) }));
    const total = sum(items.map(item => item.total));
    return card('Token 构成', `${formatCount(total)} Tokens`, total ? h('div', { className: 'prism-usage-split' },
      ring(items, total, formatPercent(cacheRate(kpi)), '缓存读取 / 提示词', undefined, undefined, id),
      h('div', { className: 'prism-usage-legend prism-usage-token-legend' }, items.map(item => h('div', { key: item.key, className: 'prism-usage-token-part' },
        h('div', { className: 'prism-usage-token-part-label' }, swatch(item.color), item.label,
          h('b', null, ` ${formatCount(item.total)}`), h('span', { className: 'prism-usage-dim' }, ` · ${formatPercent(item.total / total)}`)),
        h('div', { className: 'prism-usage-token-progress', 'data-token-progress': item.key, 'aria-hidden': true,
          style: { height: 4, width: '100%', background: GRID, borderRadius: 2, overflow: 'hidden' } },
        h('span', { style: { display: 'block', height: '100%', width: `${item.total / total * 100}%`, borderRadius: 'inherit', background: item.color } })))))) : empty(kpi.calls ? '这些调用没有记录 Token 用量' : undefined));
  }

  function Latency({ points, onPoint }: { points: readonly LatencyPoint[]; onPoint?: (row: UsageCall) => void }) {
    const { plot, ref } = usePlot();
    const [active, setActive] = useState<string | null>(null);
    const [sample, setSample] = useState<LatencyPoint | null>(null);
    const paired = useMemo(() => points.filter(point => point.ok !== false && Number.isFinite(point.ttft) && point.ttft > 0 && Number.isFinite(point.duration) && point.duration > 0), [points]);
    const sampled = useMemo(() => {
      if (paired.length <= 800) return paired;
      const indices = new Set<number>();
      for (const key of ['ttft', 'duration'] as const) {
        indices.add(paired.reduce((max, p, i) => p[key] > paired[max][key] ? i : max, 0));
        indices.add(paired.reduce((min, p, i) => p[key] < paired[min][key] ? i : min, 0));
      }
      for (let i = 0; indices.size < 800; i++) indices.add(Math.floor(i * (paired.length - 1) / 799));
      return [...indices].sort((a, b) => a - b).map(i => paired[i]);
    }, [paired]);
    const stats = useMemo(() => (['ttft', 'duration'] as const).map(key => {
      const sorted = paired.map(point => point[key]).sort((a, b) => a - b);
      const low = sorted.length ? Math.floor(Math.log10(sorted[0])) : 0;
      const high = sorted.length ? Math.max(low + 1, Math.ceil(Math.log10(sorted[sorted.length - 1]))) : 1;
      return { low, high, p95: percentile(sorted, 0.95) };
    }), [paired]);
    const [xBounds, yBounds] = stats;
    const x = (value: number) => plot.left + (Math.log10(value) - xBounds.low) / (xBounds.high - xBounds.low) * (plot.right - plot.left);
    const y = (value: number) => plot.bottom - (Math.log10(value) - yBounds.low) / (yBounds.high - yBounds.low) * (plot.bottom - plot.top);
    const ticks = (bound: { low: number; high: number }, limit = 5) => {
      const count = Math.min(limit, bound.high - bound.low + 1);
      return Array.from({ length: count }, (_, index) => 10 ** (bound.low + index / (count - 1) * (bound.high - bound.low)));
    };
    const p95x = xBounds.p95;
    const p95y = yBounds.p95;
    const refs = p95x !== undefined && p95y !== undefined ? [{ key: 'ttft', label: '首字 P95', value: p95x, x1: x(p95x), x2: x(p95x), y1: plot.top, y2: plot.bottom },
      { key: 'duration', label: '耗时 P95', value: p95y, x1: plot.left, x2: plot.right, y1: y(p95y), y2: y(p95y) }] : [];
    return card('首字延迟 × 总耗时', '双对数坐标 · 成功调用', paired.length ? [
      svg('成功调用首字延迟与总耗时散点，双对数坐标，单位为毫秒', [
        h('g', { className: 'prism-usage-chart-axis', fill: INK, fontSize: 11 },
          ticks(xBounds, Math.max(2, Math.min(5, Math.floor((plot.right - plot.left) / 52) + 1))).map(value => h('g', { key: value }, h('line', { x1: x(value), x2: x(value), y1: plot.top, y2: plot.bottom, stroke: GRID, strokeWidth: 0.65, strokeDasharray: '3 5' }), h('text', { x: x(value), y: plot.bottom + 20, textAnchor: 'middle' }, formatMs(value)))),
          ticks(yBounds).map(value => h('g', { key: value }, h('line', { x1: plot.left, x2: plot.right, y1: y(value), y2: y(value), stroke: GRID, strokeWidth: 0.65, strokeDasharray: '3 5' }), h('text', { x: plot.left - 9, y: y(value) + 4, textAnchor: 'end' }, formatMs(value)))),
          h('text', { x: plot.left, y: 14 }, '总耗时 · 对数'), h('text', { x: plot.right, y: plot.bottom + 39, textAnchor: 'end' }, '首字延迟 TTFT · 对数')),
        refs.map(ref => h('g', { key: ref.key, 'data-p95-axis': ref.key, 'data-p95-value': ref.value, tabIndex: 0, role: 'img',
          'aria-label': `${ref.label} ${formatMs(ref.value)}`, onMouseEnter: () => setActive(ref.key), onMouseLeave: () => setActive(null), onFocus: () => setActive(ref.key), onBlur: () => setActive(null) },
        h('title', null, `${ref.label} ${formatMs(ref.value)}，按全部 ${formatCount(paired.length)} 个配对样本计算`),
        h('line', { x1: ref.x1, x2: ref.x2, y1: ref.y1, y2: ref.y2, stroke: 'transparent', strokeWidth: 18, pointerEvents: 'stroke' }),
        h('line', { x1: ref.x1, x2: ref.x2, y1: ref.y1, y2: ref.y2, stroke: INK, strokeWidth: active === ref.key ? 3 : 1.2, strokeDasharray: '5 5', pointerEvents: 'none' }),
        active === ref.key ? tooltip([`${ref.label} ${formatMs(ref.value)}`], plot.left, plot.top + 4, Math.min(184, plot.right - plot.left)) : null)),
        sampled.map((point, index) => h('g', { key: point.call?.id ?? index, 'data-latency-sample': index, tabIndex: index === 0 ? 0 : -1, role: onPoint ? 'button' : 'img',
          onClick: () => onPoint?.(point.call), onKeyDown: (event: KeyboardEvent) => traverse(event, index, sampled.length, 'data-latency-sample', () => onPoint?.(point.call)),
          'aria-label': `${point.key ?? '调用'}：首字 ${formatMs(point.ttft)}，总耗时 ${formatMs(point.duration)}`,
          onMouseEnter: () => setSample(point), onMouseLeave: () => setSample(null), onFocus: () => setSample(point), onBlur: () => setSample(null) },
        h('title', null, `${point.key ?? '调用'} · 首字 ${formatMs(point.ttft)} · 总耗时 ${formatMs(point.duration)}`),
        h('circle', { cx: x(point.ttft), cy: y(point.duration), r: 12, fill: 'transparent' }),
        h('circle', { cx: x(point.ttft), cy: y(point.duration), r: sample === point ? 5 : 4, fill: BLUE, fillOpacity: 0.55, stroke: SURFACE, strokeWidth: 1.5, pointerEvents: 'none' }))),
        sample && sampled.includes(sample) && !active ? tooltip([`首字 ${formatMs(sample.ttft)}`, `总耗时 ${formatMs(sample.duration)}`], plot.left, plot.top + 4, Math.min(224, plot.right - plot.left)) : null,
      ], { plot, ref }),
    ] : empty('没有同时具备正值首字延迟与总耗时的成功调用'),
    `${paired.length > sampled.length ? `抽样 ${formatCount(sampled.length)} / ${formatCount(paired.length)}` : `${formatCount(paired.length)} 个样本`} · 配对全集 P95：首字 ${formatMs(p95x)} / 耗时 ${formatMs(p95y)}`);
  }

  function Ribbons({ groups }: { groups: ModelGroups; total?: number }) {
    const denominator = sum(groups.map(group => positive(group.total)));
    const layout = ribbonLayout(groups.map(group => denominator ? positive(group.total) / denominator : 0), { width: 240, rowHeight: 72 });
    return card('模型用量流向', 'Top 5 + 其他', groups.length && denominator ? h('div', { className: 'prism-usage-ribbon-layout', style: { display: 'grid', gridTemplateColumns: '40% minmax(0, 1fr)', alignItems: 'start' } },
      h('svg', { className: 'prism-usage-ribbon-svg', viewBox: `0 0 240 ${layout.height}`, width: '100%', height: layout.height, preserveAspectRatio: 'none', role: 'img', 'aria-label': '模型 Token 用量缎带图', style: { display: 'block', height: layout.height } },
        layout.ribbons.map((ribbon, index) => h('g', { key: groups[index].key },
          h('path', { d: ribbon.d, fill: groups[index].color, fillOpacity: 0.34, stroke: groups[index].color, strokeOpacity: 0.65, strokeWidth: 0.6 }, h('title', null, `${groups[index].label} ${formatPercent(groups[index].total / denominator)}`)),
          h('rect', { x: 4, y: ribbon.startY, width: 7, height: ribbon.thickness, rx: 2, fill: groups[index].color }),
          h('rect', { x: layout.endX - 3, y: ribbon.endY, width: 6, height: ribbon.thickness, rx: 2, fill: groups[index].color })))),
      h('div', { className: 'prism-usage-ribbon-rows' }, groups.map(group => h('div', { key: group.key, className: 'prism-usage-ribbon-row', style: { height: 72, display: 'grid', alignContent: 'center', gap: 5, boxSizing: 'border-box' }, title: `${group.provider ? `${group.provider} / ` : ''}${group.label}` },
        h('div', { className: 'prism-usage-clip' }, swatch(group.color), group.label),
        h('div', { className: 'prism-usage-dim' }, `${formatCount(group.calls)} 请求 · ${formatCount(group.total)} Tokens · ${formatPercent(group.total / denominator)}`))))) : empty(groups.length ? '这些调用没有记录 Token 用量' : undefined));
  }

  function Speed({ rows, win, profiles }: { rows: readonly UsageCall[]; win: TimeWindow; profiles?: readonly PerformanceProfile[] }) {
    const comparison = useMemo(() => profiles ?? speedComparison(rows, win), [rows, win, profiles]);
    const max = maxValue(comparison.flatMap(row => [row.before, row.after])) || 1;
    const value = (amount: number | undefined) => amount === undefined ? '无样本' : `${formatRate(amount)} tok/s`;
    return card('输出速度对比', '估算 · tok/s', comparison.length ? [
      legend([{ label: '前半段 · 空心', color: BLUE }, { label: '后半段 · 实心', color: ORANGE }]),
      h('div', { className: 'prism-usage-scroll prism-usage-speed' },
        h('div', { className: 'prism-usage-speed-scale prism-usage-dim', style: { display: 'grid', gridTemplateColumns: 'minmax(90px, 1fr) minmax(90px, 1.3fr) minmax(110px, 1fr)', gap: 12, alignItems: 'center' } },
          h('span', null, '模型'), h('span', { style: { display: 'flex', justifyContent: 'space-between' } }, h('span', null, '0'), h('span', null, `${formatRate(max)} tok/s`)), h('span', { className: 'prism-usage-num' }, '前半段 → 后半段')),
        comparison.map(row => h('div', { key: row.key, className: 'prism-usage-speed-row', 'data-speed-key': row.key,
        style: { display: 'grid', gridTemplateColumns: 'minmax(90px, 1fr) minmax(90px, 1.3fr) minmax(110px, 1fr)', gap: 12, alignItems: 'center', minHeight: 49 } },
      h('div', { className: 'prism-usage-clip', title: `${row.provider} / ${row.model}` }, row.model, h('div', { className: 'prism-usage-dim' }, row.provider)),
      h('svg', { viewBox: '0 0 240 34', style: { width: '100%', height: 34 }, role: 'img', 'aria-label': `前半段 ${value(row.before)}，后半段 ${value(row.after)}` },
        h('line', { x1: 10, x2: 230, y1: 17, y2: 17, stroke: GRID, strokeWidth: 2 }),
        row.before !== undefined && row.after !== undefined ? h('line', { x1: 10 + row.before / max * 220, x2: 10 + row.after / max * 220, y1: 17, y2: 17, stroke: INK, strokeWidth: 2 }) : null,
        row.before !== undefined ? h('circle', { cx: 10 + row.before / max * 220, cy: 17, r: 5, fill: SURFACE, stroke: BLUE, strokeWidth: 2 }, h('title', null, `前半段 ${value(row.before)} · ${row.beforeCount} 个样本`)) : null,
        row.after !== undefined ? h('circle', { cx: 10 + row.after / max * 220, cy: 17, r: 5, fill: ORANGE, stroke: SURFACE, strokeWidth: 1.5 }, h('title', null, `后半段 ${value(row.after)} · ${row.afterCount} 个样本`)) : null),
      h('div', { className: 'prism-usage-num', title: `${row.beforeCount} / ${row.afterCount} 个样本` },
        `${row.before === undefined ? '无样本' : rateLabel(row.before)} → ${row.after === undefined ? '无样本' : rateLabel(row.after)}`)))),
    ] : empty('没有可比较的模型调用'));
  }

  function Matrix({ rows, sessions, groups, lookup, drill }: {
    drill?: Drill;
    rows: readonly UsageCall[];
    sessions: readonly Pick<UsageSession, 'id'>[];
    groups: readonly MatrixGroup[];
    lookup: ReadonlyMap<string, UsageSession>;
  }) {
    const [page, setPage] = useState(0);
    const count = 25, pages = Math.ceil(sessions.length / count), active = Math.max(0, Math.min(page, pages - 1));
    const matrix = useMemo(() => sessionMatrix(rows, sessions.slice(active * count, (active + 1) * count), groups), [rows, sessions, groups, active]);
    const max = maxValue(matrix.rows.flatMap(row => row.values));
    const color = (value: number) => {
      if (!(value > 0) || !max) return { background: 'transparent', color: INK };
      const strength = (value / max) ** 0.65;
      const from = [228, 239, 248];
      const to = [28, 78, 135];
      const rgb = from.map((start, index) => Math.round(start + (to[index] - start) * strength));
      const luminance = rgb.map(channel => channel / 255).map(channel => channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4)
        .reduce((value, channel, index) => value + channel * [0.2126, 0.7152, 0.0722][index], 0);
      return { background: `rgb(${rgb.join(',')})`, color: luminance < 0.179 ? '#fff' : '#000' };
    };
    return card('会话 × 模型', `${sessions.length} 个会话`, matrix.rows.length && groups.length ? h('div', { className: 'prism-usage-scroll' },
      h('table', { className: 'prism-usage-table prism-usage-matrix' },
        h('thead', null, h('tr', null, h('th', { scope: 'col' }, '会话'), matrix.columns.map(group => h('th', { key: group.key, scope: 'col', title: `${group.provider} / ${group.label}` }, swatch(group.color), group.label)), h('th', { scope: 'col', className: 'prism-usage-num' }, '合计'))),
        h('tbody', null, matrix.rows.map(row => {
          const info = lookup.get(row.id);
          const name = info?.title ?? row.id;
          return h('tr', { key: row.id, 'data-session-id': row.id },
            h('th', { scope: 'row', title: `${name}\n${row.id}` }, h('button', { type: 'button', className: 'prism-usage-clip', onClick: () => drill?.({ session: row.id, title: name }) }, name), h('div', { className: 'prism-usage-dim' }, `${formatCount(row.calls)} 请求`)),
            row.values.map((value, index) => h('td', { key: matrix.columns[index].key, className: 'prism-usage-num prism-usage-heat-cell', 'data-heat-value': value, style: color(value),
              title: `${name} × ${matrix.columns[index].label}：${formatCount(value)} Tokens` }, value ? formatCount(value) : '—')),
            h('td', { className: 'prism-usage-num' }, formatCount(row.total)));
        }))),
      pages > 1 && h('div', { className: 'prism-pager' },
        h('button', { type: 'button', disabled: !active, onClick: () => setPage(active - 1) }, '上一页'), `${active + 1} / ${pages}`,
        h('button', { type: 'button', disabled: active + 1 >= pages, onClick: () => setPage(active + 1) }, '下一页'))) : empty());
  }

  return { TokenBars, ModelArea, Models, Throughput, Results, TokenDonut, Latency, Ribbons, Speed, Matrix, Cache, Performance, SpeedSeries };
}
