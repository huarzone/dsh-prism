/** 用合成调用和共享 React 替身验证图表几何、读数、键盘交互与下钻。 */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';

import type { UsageCall, UsageSession } from '../src/usage/contracts.js';
import type { TimeWindow, UsageStats } from '../src/usage/data.cjs';
import type { Scope } from '../src/usage/requests.cjs';
import { click, element, fakeReact, find, fire, render, type TestElement, type TestNode } from './fixtures.mts';

const require = createRequire(import.meta.url);
const data = require('../dist/usage/data.cjs');
const { createCharts } = require('../dist/usage/charts.cjs');
const components = ['TokenBars', 'ModelArea', 'Models', 'Throughput', 'Results', 'TokenDonut', 'Latency', 'Ribbons', 'Speed', 'Matrix', 'Cache', 'Performance', 'SpeedSeries'] as const;
const metrics = ['Token', '请求', 'TPM', 'RPM', '首字 P50', '首字 P95', '未成功率'] as const;
type Metric = typeof metrics[number];

function call(extra: Partial<UsageCall> = {}): UsageCall {
  return { time: 1000, session: 's1', provider: 'test', model: 'model-a', ok: true, finish: 'stop', reasoning: 0,
    input: 80, cacheRead: 30, cacheWrite: 10, output: 20, total: 140, ttft: 100, duration: 1100, ...extra };
}

function props(rows: readonly UsageCall[] = [], win: TimeWindow = { start: 0, end: 120_000, step: 60_000 }) {
  const stats = data.analyze(rows, win);
  const groups = data.modelGroups(stats.models);
  const profiles = data.performanceByModel(rows, win).map(row => ({ ...row, color: groups.find(g => g.key === row.key)?.color ?? data.OTHER_COLOR }));
  return { ...stats, groups, profiles, total: stats.kpi.total, step: win.step, win, lookup: new Map<string, UsageSession>() };
}

function harness(React = fakeReact()) {
  const view = createCharts(React);
  function draw<P>(component: (props: NoInfer<P>) => object, values: P) {
    React.reset();
    return element(render(component(values)));
  }
  return { view, draw };
}

const text = (tree: TestNode): string => typeof tree === 'string' || typeof tree === 'number' ? String(tree)
  : Array.isArray(tree) ? tree.map(text).join(' ') : tree && typeof tree === 'object' ? tree.children.map(text).join(' ') : '';
const byClass = (tree: TestNode, className: string) => find(tree, node => node.props.className === className);
const buckets = (tree: TestNode) => find(tree, node => node.props['data-bucket-index'] !== undefined);
const tooltips = (tree: TestNode) => byClass(tree, 'prism-usage-chart-tooltip');
const samples = (tree: TestNode) => find(tree, node => node.props['data-latency-sample'] !== undefined);

function numberAttr(node: TestElement, key: string) {
  const value = node.props[key];
  assert.ok(typeof value === 'number' && Number.isFinite(value), `expected numeric ${key}`);
  return value;
}

function isStyle(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object';
}

function style(node: TestElement) {
  assert.ok(isStyle(node.props.style));
  return node.props.style;
}

function keyDown(node: TestElement, key: string) {
  let prevented = false;
  fire(node, 'onKeyDown', { key, preventDefault() { prevented = true; } });
  assert.ok(prevented);
}

function finiteSvg(tree: TestNode) {
  for (const node of find(tree, () => true)) {
    for (const [key, value] of Object.entries(node.props)) {
      if (typeof value === 'number') assert.ok(Number.isFinite(value), `${node.type}.${key} is finite`);
      if (value !== undefined && ['d', 'points', 'viewBox', 'strokeDasharray', 'transform'].includes(key)) assert.doesNotMatch(String(value), /NaN|Infinity|undefined/);
      if (['width', 'height', 'r', 'rx'].includes(key) && typeof value === 'number') assert.ok(value >= 0, `${node.type}.${key} is nonnegative`);
    }
  }
}

function singleAxis(tree: TestNode) {
  const axes = byClass(tree, 'prism-usage-chart-axis');
  assert.equal(axes.length, 1);
  const grid = byClass(axes, 'prism-usage-chart-grid');
  const ticks = find(axes, node => node.type === 'text' && ['start', 'end'].includes(String(node.props.textAnchor)));
  assert.ok(grid.length >= 2);
  assert.equal(ticks.length, grid.length, 'each grid line has one value, not a second scale');
  assert.equal(new Set(ticks.map(node => node.props.x)).size, 1);
  return ticks.map(text);
}

function trend(values: ReturnType<typeof props>) {
  const { view, draw } = harness();
  const show = () => draw(view.Throughput, values);
  const buttons = (tree: TestNode) => find(tree, node => node.type === 'button' && node.props['aria-pressed'] !== undefined);
  function choose(metric: Metric) {
    const button = buttons(show()).find(node => text(node) === metric);
    assert.ok(button, `missing ${metric} switch`);
    click(button);
    const tree = show();
    assert.deepEqual(buttons(tree).filter(node => node.props['aria-pressed']).map(text), [metric]);
    assert.equal(tooltips(tree).length, 0, 'switching metrics clears any stale tooltip');
    return tree;
  }
  return { show, choose };
}

test('the mounted plot still measures once without ResizeObserver', () => {
  const React = fakeReact();
  React.useEffect = effect => { effect(); };
  const { view, draw } = harness(React);
  const values = props([call()]);
  const frame = byClass(draw(view.Throughput, values), 'prism-usage-chart-frame')[0];
  fire(frame, 'ref', { getBoundingClientRect: () => ({ width: 412, height: 250 }) });
  draw(view.Throughput, values);
  const svg = byClass(draw(view.Throughput, values), 'prism-usage-chart')[0];
  assert.equal(svg.props.viewBox, '0 0 412 250');
});

test('chart factory exports every requested component', () => {
  assert.deepEqual(Object.keys(createCharts(fakeReact())).sort(), [...components].sort());
});

const scenarios = {
  empty: [], single: [call()],
  'zero tokens': [call({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 })],
  sparse: [call(), call({ time: 119_999, model: 'model-b', ok: false })],
};
for (const [scenario, rows] of Object.entries(scenarios)) {
  test(`all chart cards render finite geometry with ${scenario} data`, () => {
    for (const name of components) {
      const { view, draw } = harness();
      const tree = draw(view[name], props(rows));
      assert.equal(tree.type, 'section', name);
      assert.match(String(tree.props.className), /prism-usage-card/, name);
      assert.equal(find(tree, node => node.type === 'h2').length, 1, name);
      const notes = byClass(tree, 'prism-usage-note');
      assert.equal(notes.length, ['Throughput', 'Latency'].includes(name) ? 1 : 0, `${name} only keeps necessary metric notes`);
      assert.equal(find(tree, node => node.type === 'details').length, name === 'Throughput' ? 1 : 0);
      if (name === 'Throughput') assert.ok(find(tree, node => node.type === 'details' && !node.props.open && byClass(node, 'prism-usage-note').length).length);
      assert.doesNotMatch(text(tree), /查看数据|悬停、聚焦|颜色按 Token|非完整桶按实际/);
      finiteSvg(tree);
      assert.doesNotMatch(JSON.stringify(tree), /https?:\/\//);
    }
  });
}

test('cartesian charts resize their coordinates to the viewport without stretching text', t => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'ResizeObserver');
  const observers: Observer[] = [];
  class Observer {
    disconnected = false;
    resize: (width: number, height: number) => void;
    constructor(notify: (entries: { contentRect: Pick<DOMRectReadOnly, 'width' | 'height'> }[]) => void) {
      this.resize = (width, height) => notify([{ contentRect: { width, height } }]);
      observers.push(this);
    }
    observe() {}
    disconnect() { this.disconnected = true; }
  }
  Object.defineProperty(globalThis, 'ResizeObserver', { configurable: true, value: Observer });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'ResizeObserver', original);
    else Reflect.deleteProperty(globalThis, 'ResizeObserver');
  });
  for (const name of ['TokenBars', 'ModelArea', 'Throughput', 'Results', 'Latency'] as const) {
    const React = fakeReact();
    const effects: Parameters<typeof React.useEffect>[0][] = [];
    React.useEffect = effect => { effects.push(effect); };
    const { view, draw } = harness(React);
    const values = props([call(), call({ time: 61_000, model: 'model-b' })]);
    const show = () => draw(view[name], values);
    const frame = byClass(show(), 'prism-usage-chart-frame')[0];
    assert.equal(frame.type, 'div', 'measure an HTML viewport, not the SVG graphics bounding box');
    fire(frame, 'ref', { getBoundingClientRect: () => ({ width: 1200, height: 260 }) });
    show();
    const cleanups = effects.splice(0).map(effect => effect());
    const observer = observers.pop();
    assert.ok(observer);
    let gutters: number[] | undefined;
    for (const width of [1200, 1600, 380, 320, 256]) {
      observer.resize(width, 260);
      const tree = show();
      const viewport = byClass(tree, 'prism-usage-chart')[0];
      assert.equal(viewport.props.viewBox, `0 0 ${width} 260`, name);
      assert.notEqual(viewport.props.preserveAspectRatio, 'none', 'text and round marks must not distort');
      const grid = find(byClass(viewport, 'prism-usage-chart-axis'), node => node.type === 'line' && node.props.y1 === node.props.y2)[0];
      const left = numberAttr(grid, 'x1'), right = numberAttr(grid, 'x2');
      gutters ??= [left, width - right];
      assert.deepEqual([left, width - right], gutters, `${name} keeps fixed axis gutters across widths`);
      const hits = buckets(viewport);
      const targets = name === 'Latency' ? [samples(tree)[0], find(tree, node => node.props['data-p95-axis'] === 'ttft')[0]] : [hits[hits.length - 1]];
      if (name !== 'Latency') {
        const rects = hits.map(hit => find(hit, node => node.type === 'rect')[0]);
        assert.equal(rects[0].props.x, left);
        const last = rects[rects.length - 1];
        assert.ok(Math.abs(numberAttr(last, 'x') + numberAttr(last, 'width') - right) < 0.001);
      }
      for (const target of targets) {
        fire(target, 'onFocus');
        const focused = show();
        const box = find(tooltips(focused), node => node.type === 'rect')[0];
        const x = numberAttr(box, 'x');
        assert.ok(x >= left && x + numberAttr(box, 'width') <= right + 0.001, 'tooltip follows the resized drawing area');
        finiteSvg(focused);
        fire(target, 'onBlur');
        assert.equal(tooltips(show()).length, 0);
      }
    }
    const lastSize = byClass(show(), 'prism-usage-chart')[0].props.viewBox;
    observer.resize(0, 0);
    assert.equal(byClass(show(), 'prism-usage-chart')[0].props.viewBox, lastSize, 'hidden zero-size measurements do not collapse the drawing');
    cleanups.forEach(cleanup => cleanup?.());
    assert.equal(observer.disconnected, true, 'resize subscription is disposed');
    observer.resize(900, 260);
    assert.equal(byClass(show(), 'prism-usage-chart')[0].props.viewBox, lastSize, 'late callbacks do not update a disposed subscription');
  }
});

test('gradient ids are unique between instances and all references resolve', () => {
  const { view, draw } = harness();
  const names = ['TokenBars', 'TokenBars', 'Throughput', 'Results', 'Results'] as const;
  const trees = names.map(name => draw(view[name], props([call()])));
  const ids = find(trees, node => node.type === 'linearGradient').map(node => node.props.id);
  assert.ok(ids.length >= 10);
  assert.equal(new Set(ids).size, ids.length);
  for (const node of find(trees, () => true)) {
    for (const value of Object.values(node.props)) {
      const match = typeof value === 'string' && value.match(/^url\(#(.+)\)$/);
      if (match) assert.ok(ids.includes(match[1]));
    }
  }
});

test('keyboard access and clicks drill into the selected bucket without hundreds of tab stops', () => {
  for (const name of ['Throughput', 'Results', 'TokenBars', 'ModelArea'] as const) {
    const { view, draw } = harness();
    const selections: UsageStats['series'] = [];
    const values = props([call()], { start: 0, end: 100 * data.MIN, step: data.MIN });
    const tree = draw(view[name], { ...values, onBucket: (bucket: UsageStats['series'][number]) => selections.push(bucket) });
    const hits = buckets(tree);
    assert.equal(hits.length, values.series.length);
    assert.equal(hits.filter(hit => hit.props.tabIndex === 0).length, 1);
    click(hits[0]);
    keyDown(hits[1], 'Enter');
    assert.deepEqual(selections, values.series.slice(0, 2));
    assert.doesNotMatch(text(tree), /右轴/);
  }
});

for (const name of ['TokenBars', 'ModelArea', 'Results'] as const) {
  test(`${name} uses distinct integer ticks for a sparse count axis`, () => {
    const { view, draw } = harness();
    const values = props([call({ input: 1, cacheRead: 0, cacheWrite: 0, output: 0, total: 1 })]);
    const ticks = singleAxis(draw(view[name], values)).map(Number);
    assert.equal(ticks[0], 0);
    assert.ok(ticks.every(Number.isInteger), `${name}: ${ticks}`);
    assert.ok(ticks.slice(1).every((value, i) => value > ticks[i]), `${name}: ${ticks}`);
  });
}

test('token chart keeps four disjoint stacks and bucket mean, exposing request counts on hover only', () => {
  const { view, draw } = harness();
  const values = props([call()], { start: 0, end: data.MIN, step: data.MIN });
  const show = () => draw(view.TokenBars, values);
  const tree = show();
  singleAxis(tree);
  const stacks = find(tree, node => node.props['data-token-part']);
  assert.deepEqual(stacks.map(node => node.props['data-token-part']), data.TOKEN_PARTS.map(part => part.key));
  assert.equal(find(tree, node => node.props['data-series'] === 'calls').length, 0);
  assert.equal(find(tree, node => node.props['data-reference'] === 'mean').length, 1);
  assert.equal(tooltips(tree).length, 0);
  const hit = buckets(tree)[0];
  fire(hit, 'onMouseEnter');
  const tip = text(tooltips(show()));
  for (const part of data.TOKEN_PARTS) assert.ok(tip.includes(`${part.label} ${values.kpi[part.key]}`));
  assert.match(tip, /请求\s*1/);
  fire(hit, 'onMouseLeave');
  assert.equal(tooltips(show()).length, 0);
});

test('tiny token segments never grow across their disjoint stack boundaries', () => {
  const { view, draw } = harness();
  const values = props([call({ input: 1, cacheRead: 1, cacheWrite: 1, output: 1e9, total: 1e9 + 3 })]);
  const tree = draw(view.TokenBars, values);
  const marks = find(tree, node => node.props['data-token-part']);
  assert.equal(marks.length, 4);
  let baseline = Math.max(...byClass(tree, 'prism-usage-chart-grid').map(node => numberAttr(node, 'y1')));
  for (const mark of marks) {
    const y = numberAttr(mark, 'y');
    assert.ok(y + numberAttr(mark, 'height') <= baseline + 1e-9);
    baseline = y;
  }
});

test('model legend toggles locally and keeps the input data unchanged', () => {
  const { view, draw } = harness();
  const values = props([call(), call({ model: 'model-b', time: 61_000 })]);
  const before = JSON.stringify(values);
  let tree = draw(view.ModelArea, values);
  const legend = find(tree, node => node.type === 'button' && node.props['data-model-key']);
  assert.equal(legend.length, 2);
  assert.match(text(legend[0]), /140 Tokens/);
  assert.match(text(legend[0]), /50\.0%/);
  click(legend[0]);
  tree = draw(view.ModelArea, values);
  const updated = find(tree, node => node.type === 'button' && node.props['data-model-key']);
  assert.equal(updated[0].props['aria-pressed'], false);
  assert.equal(updated[1].props['aria-pressed'], true);
  assert.equal(find(tree, node => node.props['data-area-key'] === legend[0].props['data-model-key']).length, 0);
  assert.equal(JSON.stringify(values), before);
  click(updated[1]);
  tree = draw(view.ModelArea, values);
  assert.equal(find(tree, node => node.props['data-area-key']).length, 0);
  assert.equal(byClass(tree, 'prism-usage-empty').length, 1);
});

test('model table and donut sectors share keyboard-accessible highlight state', () => {
  const { view, draw } = harness();
  const values = props([call(), call({ model: 'model-b' })]);
  const show = () => draw(view.Models, values);
  const buttons = find(find(show(), node => node.type === 'table'), node => node.type === 'button' && node.props['data-model-key']);
  assert.equal(buttons.length, 2);
  const active = () => find(show(), node => node.props['data-sector-key'] === buttons[0].props['data-model-key'] && node.props['data-active']);
  fire(buttons[0], 'onFocus');
  const translation = String(active()[0].props.transform).match(/translate\(([-\d.]+) ([-\d.]+)\)/);
  assert.ok(translation && Math.hypot(...translation.slice(1).map(Number)) > 0, 'active sector moves away from center');
  click(buttons[0]);
  fire(buttons[0], 'onBlur');
  assert.equal(active().length, 1);
  keyDown(active()[0], ' ');
  assert.equal(active().length, 0);
});

test('model highlight ignores selections and hovered keys absent from the current range', () => {
  for (const interaction of ['onClick', 'onMouseEnter'] as const) {
    const { view, draw } = harness();
    const before = draw(view.Models, props([call()]));
    const button = find(before, node => node.type === 'button' && node.props['data-model-key'])[0];
    fire(button, interaction);
    const tree = draw(view.Models, props([call({ model: 'model-b' })]));
    const sectors = find(tree, node => node.props['data-sector-key']);
    assert.equal(sectors.length, 1);
    assert.equal(sectors[0].props.opacity, 1, `${interaction}: obsolete keys do not dim every visible model`);
    assert.equal(sectors[0].props['data-active'], false);
  }
});

test('throughput splits raw calls by time rather than treating a 1min tail as half the window', () => {
  const { view, draw } = harness();
  const rows = Array.from({ length: 122 }, (_, index) => call({ time: index * 30_000 + 15_000, total: index < 120 ? 50 : 500 }));
  const win = { start: 0, end: 61 * data.MIN, step: data.HOUR };
  const tree = draw(view.Throughput, props(rows, win));
  const summary = text(byClass(tree, 'prism-usage-note'));
  assert.match(summary, /前后半段.*\+29\.5%.*\+0%/);
  assert.doesNotMatch(summary, /900%/);
});

test('throughput fallback explicitly names bucket-half means and honors end-exclusive windows', () => {
  const { view, draw } = harness();
  const { series, step, kpi } = props([call()]);
  const fallback = draw(view.Throughput, { series, step, kpi });
  assert.match(text(fallback), /前后半组桶均值/);
  const rows = [call({ time: 25_000, total: 100 }), call({ time: 50_000, total: 100 }), call({ time: 100_000, total: 10000 })];
  const win = { start: 0, end: 100_000, step: 60_000, endExclusive: true };
  const tree = draw(view.Throughput, { ...props(rows, win), rows });
  assert.match(text(byClass(tree, 'prism-usage-note')), /前后半段.*\+0%.*\+0%/);
});

test('each trend mode shows a single point, with actual span rates and successful-call percentiles', () => {
  const rows = [call(), call({ ttft: 400 }), call({ ttft: 250 }), call({ ttft: 9000, ok: false })];
  const { show, choose } = trend(props(rows, { start: 0, end: 30_000, step: data.MIN }));
  const expected: Record<Metric, string> = {
    Token: '560', 请求: '4', TPM: data.formatRate(1120), RPM: data.formatRate(8),
    '首字 P50': data.formatMs(250), '首字 P95': data.formatMs(400), 未成功率: data.formatPercent(0.25),
  };
  assert.deepEqual(find(show(), node => node.props['data-trend']).map(node => node.props['data-trend']), ['Token']);
  for (const metric of metrics) {
    const tree = choose(metric);
    const ticks = singleAxis(tree);
    const spans = find(tree, node => node.props['data-trend']);
    assert.deepEqual(spans.map(node => node.props['data-trend']), [metric]);
    const marks = find(spans, node => node.type === 'circle');
    assert.equal(marks.length, 1, metric);
    assert.ok(numberAttr(marks[0], 'r') > 0);
    const hit = buckets(tree)[0];
    const readout = `${metric} ${expected[metric]}`;
    assert.ok(String(hit.props['aria-label']).includes(readout), readout);
    fire(hit, 'onFocus');
    assert.ok(text(tooltips(show())).includes(readout), readout);
    if (metric === '未成功率') {
      assert.ok(ticks.every(tick => tick.endsWith('%')));
      assert.equal(ticks[0], '0%');
      assert.equal(ticks.at(-1), '100%');
      const grid = byClass(tree, 'prism-usage-chart-grid').map(node => numberAttr(node, 'y1'));
      const fraction = (Math.max(...grid) - numberAttr(marks[0], 'cy')) / (Math.max(...grid) - Math.min(...grid));
      assert.ok(Math.abs(fraction - 0.25) < 0.001, '25% is not scaled to the maximum observed rate');
    }
    finiteSvg(tree);
  }
});

test('TPM and RPM switches preserve distinct positive ticks even at very low rates', () => {
  for (const minutes of [60, 1e7]) {
    const step = minutes * data.MIN;
    const { choose } = trend(props([call({ total: 12 })], { start: 0, end: step, step }));
    for (const metric of ['TPM', 'RPM'] as const) {
      const tree = choose(metric);
      const ticks = singleAxis(tree).map(Number);
      assert.equal(ticks[0], 0);
      assert.ok(ticks.slice(1).every((value, index) => value > ticks[index]), `${minutes}min ${metric} preserves positive ticks`);
      const label = String(buckets(tree)[0].props['aria-label']);
      const amount = label.match(new RegExp(`${metric}\\s+([\\d.e+-]+)`));
      const expected = (metric === 'TPM' ? 12 : 1) / minutes;
      assert.ok(amount && Math.abs(Number(amount[1]) / expected - 1) < 0.03, label);
      assert.ok(Math.abs(ticks[ticks.length - 1] / expected - 1) < 0.03, metric);
    }
  }
});

test('missing percentile and rate buckets split the line rather than becoming zero-valued samples', () => {
  const rows = [call(), call({ time: 61_000 }), call({ time: 181_000, ttft: 0 })];
  const { choose, show } = trend(props(rows, { start: 0, end: 4 * data.MIN, step: data.MIN }));
  for (const metric of ['首字 P50', '首字 P95', '未成功率'] as const) {
    const tree = choose(metric);
    const spans = find(tree, node => node.props['data-trend'] === metric);
    assert.equal(spans.length, 2, metric);
    assert.ok(find(spans[0], node => node.type === 'path' && node.props.stroke).length);
    assert.equal(find(spans[1], node => node.type === 'circle').length, 1, 'a measured zero is still a sample');
    const hits = buckets(tree);
    fire(hits[2], 'onMouseEnter');
    assert.match(text(tooltips(show())), /无样本|无请求|—/);
    fire(hits[3], 'onMouseEnter');
    assert.ok(text(tooltips(show())).includes(`${metric} ${metric === '未成功率' ? '0%' : '0 ms'}`));
  }
  const missing = trend(props([call({ ttft: undefined }), call({ ok: false })]));
  assert.equal(byClass(missing.choose('首字 P95'), 'prism-usage-empty').length, 1);
  assert.ok(buckets(missing.choose('请求')).length, 'switching away from an empty metric restores the chart');
});

test('extreme stacked model values keep smooth non-crossing boundaries', () => {
  const { view, draw } = harness();
  const rows = [[10_000, 1], [1, 10_000], [20_000, 0]].flatMap(([a, b], i) => [
    call({ time: i * 1000, model: 'a', total: a }), call({ time: i * 1000, model: 'b', total: b }),
  ]);
  const tree = draw(view.ModelArea, props(rows, { start: 0, end: 3000, step: 1000 }));
  const paths = find(tree, node => node.props['data-area-key']);
  assert.equal(paths.length, 2);
  for (const node of paths) {
    const split = String(node.props.d).split(' L');
    assert.equal(split.length, 2);
    const top = [...split[0].matchAll(/(?:M|C)([\d.]+) ([\d.]+)(?: ([\d.]+) ([\d.]+) ([\d.]+) ([\d.]+))?/g)];
    const bottom = [...(`M${split[1]}`).matchAll(/(?:M|C)([\d.]+) ([\d.]+)(?: ([\d.]+) ([\d.]+) ([\d.]+) ([\d.]+))?/g)];
    const topY = [Number(top[0][2]), ...top.slice(1).map(segment => Number(segment[6]))];
    const bottomY = [Number(bottom[0][2]), ...bottom.slice(1).map(segment => Number(segment[6]))].reverse();
    assert.ok(topY.every((y, index) => y <= bottomY[index]));
    for (const boundary of [top, bottom]) {
      boundary.slice(1).forEach((segment, index) => {
        assert.equal(Number(segment[2]), Number(index ? boundary[index][6] : boundary[0][2]), 'first control stays on previous endpoint');
        assert.equal(Number(segment[4]), Number(segment[6]), 'second control stays on next endpoint');
      });
    }
  }
});

test('results stacks outcomes on one count axis and reads percentages only for nonempty buckets', () => {
  const { view, draw } = harness();
  const values = props([call({ ok: false, finish: 'aborted', outcome: 'aborted' }), call(), call(), call()]);
  const show = () => draw(view.Results, values);
  const tree = show();
  assert.ok(singleAxis(tree).every(tick => !tick.includes('%')));
  assert.equal(find(tree, node => node.props['data-series'] === 'failure-rate' || node.props['data-failure-rate'] !== undefined).length, 0);
  const bars = find(tree, node => node.type === 'rect' && node.props.fill !== 'transparent');
  assert.equal(bars.length, 2);
  const [success, failed] = bars;
  assert.equal(success.props.x, failed.props.x);
  assert.notEqual(success.props.fill, failed.props.fill);
  assert.ok(numberAttr(success, 'height') > numberAttr(failed, 'height'));
  assert.ok(numberAttr(failed, 'y') + numberAttr(failed, 'height') <= numberAttr(success, 'y'));
  const [hit, empty] = buckets(tree);
  fire(hit, 'onMouseEnter');
  const tip = text(tooltips(show()));
  for (const readout of [tip, String(hit.props['aria-label'])]) {
    assert.match(readout, /成功\s*3/);
    assert.match(readout, /未成功\s*1/);
    assert.ok(readout.includes(`未成功率 ${data.formatPercent(0.25)}`));
    assert.doesNotMatch(readout, /失败/);
  }
  assert.match(text(byClass(tree, 'prism-usage-legend')), /未成功\s*1/);
  fire(empty, 'onFocus');
  const blank = text(tooltips(show()));
  assert.match(blank, /无请求|无样本|—/);
  assert.doesNotMatch(blank, /%/);
  assert.equal(byClass(tree, 'prism-usage-note').length, 0);
});

test('token donut has unique vertical gradients and proportional progress bars', () => {
  const { view, draw } = harness();
  const values = props([call()]);
  const trees = [draw(view.TokenDonut, values), draw(view.TokenDonut, values)];
  const gradients = find(trees, node => node.type === 'linearGradient');
  assert.equal(gradients.length, 8);
  assert.equal(new Set(gradients.map(node => node.props.id)).size, 8);
  assert.ok(gradients.every(node => node.props.x1 === '0' && node.props.x2 === '0' && node.props.y2 === '1'));
  const sectors = find(trees[0], node => node.props['data-sector-key']);
  assert.equal(sectors.length, 4);
  assert.ok(sectors.every(node => /^url\(#/.test(String(node.props.fill))));
  const bars = find(trees[0], node => node.props['data-token-progress']);
  assert.equal(bars.length, 4);
  const widths = bars.map(node => Number.parseFloat(String(style(element(node.children[0])).width)));
  assert.ok(bars.every(node => Number(style(node).height) > 0));
  assert.deepEqual(widths, data.TOKEN_PARTS.map(part => values.kpi[part.key] / values.kpi.total * 100));
});

test('latency keeps one concise paired P95 note without full statistics prose', () => {
  const { view, draw } = harness();
  const values = props([call(), call({ ttft: 3000, duration: undefined }), call({ ttft: undefined, duration: 120_000 })]);
  const tree = draw(view.Latency, values);
  const summary = text(byClass(tree, 'prism-usage-note'));
  assert.match(summary, /1 个样本.*P95.*100 ms.*1\.10 s/);
  assert.doesNotMatch(summary, /全部成功样本|P50|查看数据/);
  assert.ok(summary.length < 100);
  const p95 = find(tree, node => node.props['data-p95-axis']);
  assert.deepEqual(p95.map(node => node.props['data-p95-value']), [100, 1100]);
});

test('latency uses the entire positive paired set for P95 and deterministically caps displayed samples', () => {
  const { view, draw } = harness();
  const { points } = props(Array.from({ length: 1001 }, (_, index) => call({ ttft: index + 1, duration: (index + 1) * 2 })));
  const invalid = [{ ...points[0], ttft: 0 }, { ...points[0], duration: Infinity }, { ...points[0], ok: false }];
  const values = { points: [...points, ...invalid] };
  const tree = draw(view.Latency, values);
  const shown = samples(tree);
  assert.equal(shown.length, 800);
  const p95 = find(tree, node => node.props['data-p95-axis']);
  assert.deepEqual(p95.map(node => node.props['data-p95-value']), [951, 1902]);
  assert.match(text(tree), /800.*1,001/);
  assert.ok(p95.every(node => node.props.tabIndex === 0 && typeof node.props.onFocus === 'function'));
  finiteSvg(tree);
  fire(p95[0], 'onFocus');
  const focused = draw(view.Latency, values);
  const line = find(focused, node => node.props['data-p95-axis'] === 'ttft')[0];
  const weight = (ref: TestNode) => numberAttr(find(ref, node => node.type === 'line' && node.props.stroke !== 'transparent')[0], 'strokeWidth');
  assert.ok(weight(line) > weight(p95[0]));
  assert.match(text(tooltips(line)), /P95.*951 ms/);
  assert.deepEqual(samples(focused).map(node => node.props['aria-label']), shown.map(node => node.props['aria-label']));
});

test('latency sampling retains all four off-stride extremes and drills into the original calls', () => {
  const { view, draw } = harness();
  // 均匀抽取 800 / 1599 时步长为 2，四个极值刻意放在奇数下标。
  const rows = Array.from({ length: 1599 }, (_, i) => call({ id: `call-${i}` }));
  rows[1].ttft = 1;
  rows[3].ttft = 999;
  rows[5].duration = 101;
  rows[7].duration = 90_000;
  const picked: UsageCall[] = [];
  const values = { ...props(rows), onPoint: (row: UsageCall) => picked.push(row) };
  const show = () => draw(view.Latency, values);
  const points = samples(show());
  assert.equal(points.length, 800);
  assert.equal(points.filter(node => node.props.tabIndex === 0).length, 1);
  points.forEach(click);
  assert.equal(new Set(picked).size, points.length);
  for (const index of [1, 3, 5, 7]) assert.ok(picked.includes(rows[index]), `missing extreme ${index}`);
  const target = points[picked.indexOf(rows[7])];
  fire(target, 'onFocus');
  assert.ok(text(tooltips(show())).includes(data.formatMs(rows[7].duration)));
  keyDown(target, 'Enter');
  assert.equal(picked.at(-1), rows[7]);
});

test('ribbon SVG height and row layout agree', () => {
  const { view, draw } = harness();
  const tree = draw(view.Ribbons, props([call(), call({ model: 'b' })]));
  const svg = find(tree, node => node.type === 'svg')[0];
  const rows = byClass(tree, 'prism-usage-ribbon-row');
  assert.equal(rows.length, 2);
  const rowHeight = Number(style(rows[0]).height);
  assert.ok(rowHeight > 0 && rows.every(node => style(node).height === rowHeight));
  assert.equal(svg.props.height, rows.length * rowHeight);
  assert.equal(Number(String(svg.props.viewBox).split(' ').at(-1)), svg.props.height);
  const paths = find(tree, node => node.type === 'path');
  assert.equal(paths.length, rows.length);
  for (const path of paths) assert.equal((String(path.props.d).match(/C/g) ?? []).length, 2);
});

test('speed preserves missing halves and a small matrix retains every session', () => {
  const values = props(Array.from({ length: 15 }, (_, index) => call({ session: `s${index}`, model: `m${index}` })));
  const speedHost = harness();
  const speed = speedHost.draw(speedHost.view.Speed, values);
  assert.equal(find(speed, node => node.props['data-speed-key']).length, 15);
  assert.match(text(speed), /估算/);
  assert.match(text(speed), /无样本/);
  const { view, draw } = harness();
  const matrix = draw(view.Matrix, values);
  assert.equal(find(matrix, node => node.props['data-session-id']).length, 15);
  assert.equal(find(matrix, node => node.props['data-heat-value'] !== undefined).length, 15 * values.groups.length);
  assert.equal(byClass(matrix, 'prism-pager').length, 0);
});

test('matrix pages through all sessions in order and drills into the current page', () => {
  const { view, draw } = harness();
  const values = props(Array.from({ length: 53 }, (_, i) => call({ session: `s${i}`, total: i + 1 })));
  const selected: Scope[] = [];
  const show = () => draw(view.Matrix, { ...values, drill: (scope: Scope) => selected.push(scope) });
  const rows = (tree: TestNode) => find(tree, node => node.props['data-session-id']);
  const controls = (tree: TestNode) => find(byClass(tree, 'prism-pager'), node => node.type === 'button');
  for (const start of [0, 25, 50]) {
    const tree = show();
    const current = rows(tree);
    const expected = values.sessions.slice(start, start + 25);
    assert.deepEqual(current.map(row => row.props['data-session-id']), expected.map(session => session.id));
    assert.deepEqual(find(tree, node => node.props['data-heat-value'] !== undefined).map(node => node.props['data-heat-value']), expected.map(session => session.total));
    const [previous, next] = controls(tree);
    assert.equal(previous.props.disabled, start === 0);
    assert.equal(next.props.disabled, start === 50);
    if (start < 50) click(next);
  }
  const last = show();
  click(find(rows(last)[0], node => node.type === 'button')[0]);
  assert.equal(selected[0].session, values.sessions[50].id);
  click(controls(last)[0]);
  assert.equal(rows(show())[0].props['data-session-id'], values.sessions[25].id);
  const shrunk = draw(view.Matrix, props([call()]));
  assert.equal(rows(shrunk)[0].props['data-session-id'], 's1', 'a narrower range clamps the page');
});

test('heatmap text preserves readable contrast across its sequential ramp', () => {
  const { view, draw } = harness();
  const values = props(Array.from({ length: 101 }, (_, i) => call({ session: `s${Math.floor(i / 5)}`, model: `m${i % 5}`, total: i + 1 })));
  const tree = draw(view.Matrix, values);
  const luminance = (rgb: number[]) => rgb.map(channel => channel / 255).map(channel => channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4)
    .reduce((result, channel, index) => result + channel * [0.2126, 0.7152, 0.0722][index], 0);
  const cells = find(tree, node => Number(node.props['data-heat-value']) > 0);
  assert.equal(cells.length, 101);
  for (const cell of cells) {
    const { background, color } = style(cell);
    const channels = String(background).match(/\d+/g);
    assert.ok(channels && channels.length === 3);
    const bg = luminance(channels.map(Number));
    const raw = String(color).slice(1);
    const hex = raw.length === 3 ? raw.split('').map(char => char + char).join('') : raw;
    const fg = luminance([0, 2, 4].map(index => Number.parseInt(hex.slice(index, index + 2), 16)));
    assert.ok((Math.max(bg, fg) + 0.05) / (Math.min(bg, fg) + 0.05) >= 4.5,
      `${color} on ${background} retains 4.5:1 text contrast`);
  }
});
