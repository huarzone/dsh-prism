import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';

import { click, element, fakeReact, find, fire, isElement, render } from './fixtures.mts';

const require = createRequire(import.meta.url);
const { createUsageView, usageStyles, activityCells } = require('../dist/usage/view.cjs');

const now = Date.UTC(2026, 10, 6, 10);
const call = {
  time: now - 20_000, session: 's', turn: 1, step: 1, model: 'model', provider: 'p',
  ok: true, finish: 'stop', reasoning: 0, input: 100, cacheRead: 20, cacheWrite: 30, output: 50, total: 200, ttft: 1000, duration: 5000,
};
const snapshot = { generatedAt: now, cursor: 0, sessions: [{ id: 's', title: '测试会话', subagent: false, live: false, createdAt: now - 3600000 }], calls: [call], skipped: [] };

function interactiveDashboard(calls: typeof snapshot.calls = snapshot.calls) {
  const React = fakeReact(), { Dashboard } = createUsageView(React);
  return () => {
    React.reset();
    return render(Dashboard({ data: { ...snapshot, calls }, range: '1h', period: 'day', onPeriod() {}, prefix: 'test' }));
  };
}

function openFold(tree: ReturnType<typeof render>, label: string) {
  const fold = find(tree, node => node.type === 'details' && find(node, child => child.type === 'summary'
    && child.children.some(value => typeof value === 'string' && value.includes(label))).length)[0];
  assert.ok(fold);
  fire(fold, 'onToggle', { currentTarget: { open: true } });
}

test('the illustrated page preserves the heading and useful actions before data and after failures', () => {
  const states = [
    { initial: [], action: '等待' },
    { initial: [{ ...snapshot, indexing: { done: 2, total: 13 } }], action: '进度' },
    { initial: [undefined, 'HTTP 500', false], action: '重试' },
  ];
  for (const { initial, action } of states) {
    const { UsagePage } = createUsageView(fakeReact(initial));
    const tree = render(UsagePage());
    assert.ok(find(tree, node => node.type === 'h1').length);
    assert.ok(find(tree, node => node.props.className === 'prism-lake' && node.props['aria-hidden']).length);
    assert.ok(find(tree, node => node.props.role === 'status' || node.props.role === 'alert').length);
    assert.equal(find(tree, node => node.type === 'a').length, 0, 'no dead jump links before dashboard');
    if (action === '进度') {
      const progress = find(tree, node => node.type === 'progress')[0];
      assert.equal(progress.props.value, 2);
      assert.equal(progress.props.max, 13);
    }
    if (action === '重试') assert.ok(find(tree, node => node.type === 'button' && node.children.includes('重试') && !node.props.disabled).length);
  }
});

test('a range without calls offers the full history without hiding the calendar', () => {
  const React = fakeReact([{ ...snapshot, calls: [{ ...call, id: 'old', time: now - 100_000_000 }] }]);
  const { UsagePage } = createUsageView(React);
  const tree = render(UsagePage());
  assert.ok(find(tree, node => node.props.className === 'prism-lake-state').length);
  assert.equal(find(tree, node => String(node.props.href).endsWith('-diagnostics') || String(node.props.id).endsWith('-diagnostics')).length, 0);
  assert.ok(find(tree, node => node.props['aria-label'] === '活动热力图周期').length);
  click(find(tree, node => node.type === 'button' && node.children.includes('查看全部历史'))[0]);
  React.reset();
  const page = render(UsagePage());
  assert.ok(find(page, node => node.props['data-request-id'] === 'old').length);
});

test('loaded dashboard keeps all agreed visualizations together without page tabs', () => {
  const draw = interactiveDashboard();
  const tree = draw();
  assert.ok(find(tree, node => node.props['data-token-part']).length);
  assert.ok(find(tree, node => node.props['data-p95-axis']).length);
  assert.equal(find(tree, node => node.props.className === 'prism-usage-footer').length, 0);
  assert.equal(find(tree, node => node.props.className === 'prism-usage-heat-detail').length, 0);
  const text = JSON.stringify(tree);
  for (const label of ['Token 活动', '服务健康', '模型', '吞吐', 'Token 用量', '首字', '会话', '请求明细']) assert.ok(text.includes(label), label);
  assert.equal(find(tree, node => node.props.role === 'tablist').length, 0);
  const idsOfSections = find(tree, node => node.type === 'section' && node.props.id).map(node => node.props.id);
  for (const id of ['overview', 'activity', 'traffic', 'composition', 'diagnostics', 'requests']) assert.ok(idsOfSections.includes(`test-${id}`));
  assert.ok(idsOfSections.indexOf('test-traffic') < idsOfSections.indexOf('test-activity'));
  assert.ok(find(tree, node => node.props['aria-label'] === '趋势指标').length);
  assert.equal(find(tree, node => node.type === 'dt').length >= 6, true);
  assert.equal(find(tree, node => node.props.className === 'prism-usage-heat').length, 2);
  assert.ok(find(tree, node => node.props['data-trend'] === 'Token').length);
  assert.ok(find(tree, node => node.props['data-latency-sample'] !== undefined).length);
  const ids = find(tree, node => node.props.id).map(node => node.props.id);
  assert.equal(new Set(ids).size, ids.length, 'SVG paint servers and section anchors have unique ids');
  assert.doesNotMatch(text, /NaN|Infinity|https?:\/\//);
});

test('diagnostics keeps the charts while failure details and slow sorting stay in requests', () => {
  const rows = [
    { ...call, id: 'slow', ok: false, finish: 'error', code: 'SERVER', error: 'synthetic failure', duration: 9000 },
    { ...call, id: 'fast', retry: true, time: now },
  ];
  const draw = interactiveDashboard(rows);
  const tree = draw();
  const diagnostics = find(tree, node => node.props.id === 'test-diagnostics')[0];
  assert.ok(find(diagnostics, node => node.props['data-model-speeds']).length);
  assert.equal(find(tree, node => node.children.some(child => typeof child === 'string'
    && /失败与重试|等待时间|查看慢请求|synthetic failure/.test(child))).length, 0);
  const ids = () => find(draw(), node => node.props['data-request-id']).map(node => node.props['data-request-id']);
  fire(find(tree, node => node.props['aria-label'] === '请求排序')[0], 'onChange', { target: { value: 'duration' } });
  assert.deepEqual(ids(), ['slow', 'fast']);
  fire(find(draw(), node => node.props['aria-label'] === '按状态筛选')[0], 'onChange', { target: { value: 'failed' } });
  assert.deepEqual(ids(), ['slow']);
  click(find(draw(), node => node.props['aria-expanded'] === false)[0]);
  assert.ok(find(draw(), node => node.type === 'p' && node.children.includes('SERVER：synthetic failure')).length);
});

test('model and session leaders stay visible while the full matrix can be disclosed at narrow widths', () => {
  const draw = interactiveDashboard();
  const initial = draw();
  assert.equal(find(initial, node => node.props.className === 'prism-usage-table prism-usage-matrix').length, 0);
  openFold(initial, '会话矩阵');
  const tree = draw();
  const leaders = find(tree, node => node.props.className === 'prism-usage-grid');
  assert.ok(leaders.some(grid => find(grid, n => n.type === 'h2' && n.children.includes('模型分布')).length && find(grid, n => n.props.className === 'prism-usage-rank-row').length));
  assert.ok(find(tree, node => node.type === 'details').some(fold => find(fold, node => node.props.className === 'prism-usage-table prism-usage-matrix').length));
  assert.match(usageStyles, /\.prism-usage-grid\{[^}]*grid-template-columns:repeat\(2,minmax\(0,1fr\)\)/);
  assert.match(usageStyles, /@container\(max-width:900px\)\{\.prism-usage-grid\{grid-template-columns:minmax\(0,1fr\)/);
});

test('page and card scrollbars stay hidden without disabling scroll access or request details', () => {
  const rule = usageStyles.match(/\.prism-usage-page\{([^}]+)\}/)![1];
  assert.match(rule, /overflow:auto/);
  assert.match(rule, /scrollbar-width:none/);
  assert.match(usageStyles, /\.prism-usage-page::-webkit-scrollbar\{[^}]*display:none/);
  const cardScroll = usageStyles.match(/^\.prism-usage-scroll\{([^}]+)\}/m)![1];
  assert.match(cardScroll, /overflow:auto/);
  assert.match(cardScroll, /scrollbar-width:none/);
  assert.match(usageStyles, /\.prism-usage-scroll::-webkit-scrollbar\{[^}]*display:none/);
  assert.doesNotMatch(cardScroll, /overflow:hidden/);
  const { UsagePage, Dashboard } = createUsageView(fakeReact());
  assert.equal(element(UsagePage()).props.tabIndex, 0, 'scroll container remains keyboard focusable');
  const tree = render(Dashboard({ data: snapshot, range: '1h', period: 'day', onPeriod() {}, prefix: 'test' }));
  assert.doesNotMatch(JSON.stringify(tree), /查看数据|prism-usage-data-details/);
  assert.ok(find(tree, node => node.type === 'table').length >= 3, 'model, session and request tables remain');
});

test('standard chart viewport has an explicit height without a fixed-ratio height cap', () => {
  const chart = usageStyles.match(/\.prism-usage-chart\{([^}]+)\}/)![1];
  assert.match(chart, /width:100%/);
  assert.match(chart, /(?:^|;)height:260px(?:;|$)/);
  assert.doesNotMatch(chart, /max-height|min-height|height:auto/);
});

test('empty snapshot still renders one honest dashboard without invalid SVG geometry', () => {
  const { Dashboard } = createUsageView(fakeReact());
  const tree = render(Dashboard({ data: { ...snapshot, calls: [], sessions: [] }, range: 'today', period: 'year', onPeriod() {}, prefix: 'test' }));
  assert.doesNotMatch(JSON.stringify(tree), /NaN|Infinity|https?:\/\//);
  assert.ok(find(tree, node => node.props.className === 'prism-usage-empty').length > 0);
});

test('activity grid has a single keyboard entry point and accessible per-cell details', () => {
  const { Activity } = createUsageView(fakeReact());
  const tree = render(Activity({ calls: [call], now, period: 'day', onPeriod() {} }));
  const grids = find(tree, node => node.props.className === 'prism-usage-heat');
  assert.equal(grids.length, 2);
  for (const grid of grids) {
    const buttons = find(grid, node => node.type === 'button');
    assert.equal(buttons.length, 364);
    assert.equal(buttons.filter(button => button.props.tabIndex === 0).length, 1);
    assert.ok(buttons.every(button => typeof button.props['aria-label'] === 'string'));
    assert.equal(typeof buttons[0].props.onKeyDown, 'function');
    const focused: number[] = [];
    const ref = grid.props.ref;
    assert.ok(ref && typeof ref === 'object' && 'current' in ref);
    ref.current = { children: buttons.map((_, index) => ({ focus: () => focused.push(index) })) };
    let prevented = 0;
    fire(buttons[0], 'onKeyDown', { key: 'ArrowRight', preventDefault: () => prevented++ });
    fire(buttons[7], 'onKeyDown', { key: 'ArrowUp', preventDefault: () => prevented++ });
    fire(buttons[6], 'onKeyDown', { key: 'End', preventDefault: () => prevented++ });
    fire(buttons[0], 'onKeyDown', { key: 'Tab', preventDefault: () => prevented++ });
    assert.deepEqual(focused, [7, 6, 363]);
    assert.equal(prevented, 3, 'Tab remains normal page navigation');
  }
});

test('heatmap keyboard movement clears a previously clicked hover cell', () => {
  const React = fakeReact();
  const { Heatmap } = createUsageView(React);
  const cells = activityCells([call], 'day', now);
  const draw = () => { React.reset(); return render(Heatmap({ cells })); };
  let tree = draw();
  let buttons = find(tree, node => node.type === 'button');
  click(buttons[363]);
  tree = draw();
  buttons = find(tree, node => node.type === 'button');
  fire(buttons[363], 'onKeyDown', { key: 'ArrowUp', preventDefault() {} });
  tree = draw();
  const text = find(tree, node => node.props.className === 'prism-usage-heat-detail')[0].children.join('');
  buttons = find(tree, node => node.type === 'button');
  assert.equal(buttons[362].props.tabIndex, 0);
  assert.equal(text, buttons[362].props['aria-label']);
  assert.notEqual(text, buttons[363].props['aria-label']);
  fire(buttons[363], 'onMouseEnter');
  tree = draw();
  fire(find(tree, node => node.type === 'button')[5], 'onFocus');
  tree = draw();
  assert.equal(find(tree, node => node.props.className === 'prism-usage-heat-detail')[0].children.join(''), find(tree, node => node.type === 'button')[5].props['aria-label']);
});

test('page offers all short windows and persists a selection without replacing the page with tabs', () => {
  const saved: string[][] = [];
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: () => null, setItem: (...args: string[]) => saved.push(args) } });
  try {
    const { UsagePage } = createUsageView(fakeReact());
    const tree = render(UsagePage());
    const group = find(tree, node => node.props['aria-label'] === '时间范围')[0];
    const buttons = find(group, node => node.type === 'button');
    for (const minutes of [15, 30, 60]) {
      const button = buttons.find(node => node.children.join('').includes(`${minutes} 分钟`));
      assert.ok(button, `missing ${minutes} minute window`);
      click(button);
    }
    assert.deepEqual(saved, [['auralis.usage.range', '15m'], ['auralis.usage.range', '30m'], ['auralis.usage.range', '1h']]);
    assert.equal(find(tree, node => node.props.role === 'tablist').length, 0);
  } finally {
    if (descriptor) Object.defineProperty(globalThis, 'localStorage', descriptor);
    else Reflect.deleteProperty(globalThis, 'localStorage');
  }
});

test('all selected short windows and heatmap periods render finite empty and populated dashboards', () => {
  for (const range of ['15m', '30m', '1h', '24h', 'today', 'yesterday', '7d', '30d', 'all']) {
    for (const period of ['day', 'week', 'month', 'year']) {
      const { Dashboard } = createUsageView(fakeReact());
      const text = JSON.stringify(render(Dashboard({ data: snapshot, range, period, onPeriod() {}, prefix: 'test' })));
      assert.doesNotMatch(text, /NaN|Infinity|undefined%/, `${range}/${period}`);
    }
  }
});

test('one-page controls keep live and historical polling intervals distinct', () => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  try {
    for (const [range, seconds] of [['15m', 10], ['30m', 10], ['1h', 10], ['7d', 60]]) {
      Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: (key: string) => key.endsWith('.range') ? range : null } });
      const { UsagePage } = createUsageView(fakeReact());
      assert.ok(JSON.stringify(render(UsagePage())).includes(`${seconds} 秒自动刷新`));
    }
  } finally {
    if (descriptor) Object.defineProperty(globalThis, 'localStorage', descriptor);
    else Reflect.deleteProperty(globalThis, 'localStorage');
  }
});

test('request table keeps large histories paged and filters identical model names by provider', () => {
  const calls = Array.from({ length: 250 }, (_, index) => ({ ...call, time: call.time - index, provider: index % 2 ? 'p1' : 'p2', step: index }));
  const { Dashboard } = createUsageView(fakeReact());
  const tree = render(Dashboard({ data: { ...snapshot, calls }, range: '1h', period: 'day', onPeriod() {}, prefix: 'test' }));
  const filter = find(tree, node => node.props['aria-label'] === '按模型筛选')[0];
  assert.deepEqual(find(filter, node => node.type === 'option').map(node => node.props.value), ['', 'p1/model', 'p2/model']);
  const events = find(tree, node => node.type === 'section' && node.children.some(child => isElement(child) && child.type === 'h2' && child.children.includes('请求明细')))[0];
  assert.equal(find(events, node => node.type === 'tr').length, 101, '100 request rows plus one header');
  assert.match(JSON.stringify(events), /剩余 150/);
});

test('session matrix shows every model column even when trend charts group the tail', () => {
  const calls = Array.from({ length: 8 }, (_, index) => ({ ...call, model: `model-${index}`, step: index }));
  const draw = interactiveDashboard(calls);
  openFold(draw(), '会话矩阵');
  const tree = draw();
  const matrix = find(tree, node => node.props.className === 'prism-usage-table prism-usage-matrix')[0];
  const header = find(matrix, node => node.type === 'thead')[0];
  assert.equal(find(header, node => node.type === 'th').length, 10, 'eight models plus session and total');
  for (let index = 0; index < 8; index++) assert.ok(JSON.stringify(header).includes(`model-${index}`));
});

test('losing access unmounts session data and expanded error details until a manual retry', async t => {
  const React = fakeReact();
  let mount!: Parameters<typeof React.useEffect>[0];
  React.useEffect = effect => { mount ??= effect; };
  const { UsagePage } = createUsageView(React);
  const draw = () => { React.reset(); return render(UsagePage()); };
  const flush = () => new Promise<void>(resolve => setImmediate(resolve));
  const before = {
    ...snapshot, calls: [{ ...call, ok: false, finish: 'error', code: 'SERVER', error: '模型服务异常' }],
    skipped: [{ id: 'skipped-session', reason: 'migration-required' }],
  };
  const document = Object.getOwnPropertyDescriptor(globalThis, 'document');
  Object.defineProperty(globalThis, 'document', {
    configurable: true, value: { visibilityState: 'visible', addEventListener() {}, removeEventListener() {} },
  });
  const fetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = fetch;
    if (document) Object.defineProperty(globalThis, 'document', document);
    else Reflect.deleteProperty(globalThis, 'document');
  });
  let attempt = 0;
  globalThis.fetch = async () => {
    attempt++;
    if (attempt === 1) return Response.json(before);
    if (attempt === 2) return new Response('private response', { status: 403 });
    return Response.json({ ...snapshot, calls: [], sessions: [] });
  };
  draw();
  const cleanup = mount();
  t.after(() => cleanup?.());
  await flush();
  click(find(draw(), node => node.props['aria-expanded'] === false)[0]);
  const loaded = draw();
  assert.ok(find(loaded, node => node.type === 'p' && node.children.includes('SERVER：模型服务异常')).length);
  click(find(loaded, node => node.type === 'button' && node.children.includes('刷新'))[0]);
  await flush();
  const denied = draw();
  const text = JSON.stringify(denied);
  assert.ok(!/测试会话|skipped-session|migration-required|模型服务异常|请求明细|保留上次快照|秒自动刷新|private response/.test(text));
  assert.ok(text.includes('403') && text.includes('暂停自动刷新'));
  assert.equal(find(denied, node => node.props['aria-label'] === '时间范围').length, 0);
  click(find(denied, node => node.type === 'button' && node.children.includes('重试') && !node.props.disabled)[0]);
  await flush();
  const recovered = JSON.stringify(draw());
  assert.ok(recovered.includes('请求明细') && !/测试会话|skipped-session|模型服务异常/.test(recovered));
});

test('loaded page exposes unreadable sessions and retained-snapshot errors without hiding charts', () => {
  const partial = { ...snapshot, skipped: [{ id: 'broken', reason: 'migration-required' }] };
  const { UsagePage } = createUsageView(fakeReact([partial, 'HTTP 503', false]));
  const tree = render(UsagePage());
  const text = JSON.stringify(tree);
  assert.match(text, /保留上次快照/);
  assert.match(text, /migration-required/);
  assert.match(text, /请求明细/);
  assert.equal(find(tree, node => node.type === 'details' && node.props.className === 'prism-usage-alert').length, 1);
});

test('single-page styles preserve responsive, reduced-motion and reduced-transparency fallbacks', () => {
  assert.match(usageStyles, /@container/);
  assert.match(usageStyles, /prefers-reduced-motion/);
  assert.match(usageStyles, /prefers-reduced-transparency/);
  assert.match(usageStyles, /grid-template-rows:repeat\(7/);
  const selected = usageStyles.match(/\.prism-usage-page button\[aria-pressed=true\]\{([^}]+)\}/)![1];
  assert.match(selected, /font-weight:600/);
  assert.match(selected, /background:[^;]*var\(--prism-usage-surface\)/);
  assert.doesNotMatch(selected, /box-shadow|underline|transparent/);
  assert.match(usageStyles, /\.prism-usage-area-legend button\[aria-pressed=false\]/);
  assert.doesNotMatch(usageStyles, /\.prism-usage-legend button\[aria-pressed=false\]/, 'unselected model highlights are not hidden series');
  assert.match(usageStyles, /\.prism-usage-matrix tbody th\{position:static/);
  assert.doesNotMatch(usageStyles, /https?:\/\//);
});


test('drilling a time bucket restricts only requests, including the end of the last bucket; clear restores them', () => {
  const react = fakeReact(), { Dashboard } = createUsageView(react);
  const calls = [{...call, id: 'before', time: now - 60000}, {...call, id: 'last', time: now}, {...call, id: 'boundary', time: now - 30000}];
  const draw = () => {
    react.reset();
    return render(Dashboard({ data: {...snapshot, calls}, range: '15m', period: 'day', onPeriod() {}, prefix: 'test' }));
  };
  let tree = draw();
  const ids = () => find(tree, node => node.props['data-request-id']).map(node => node.props['data-request-id']);
  const total = () => find(tree, node => node.props.className === 'prism-usage-kpi')[0];
  const summary = JSON.stringify(total());
  assert.equal(ids().length, 3);
  click(find(tree, node => node.props['data-bucket-index'] === 29)[0]);
  tree = draw();
  assert.deepEqual(ids(), ['last', 'boundary']);
  assert.equal(JSON.stringify(total()), summary);
  click(find(tree, node => node.type === 'button' && node.children.includes('清除筛选'))[0]);
  tree = draw();
  assert.equal(ids().length, 3);
});

test('a model sector drills into just the matching provider without changing the summary', () => {
  const react = fakeReact(), { Dashboard } = createUsageView(react);
  const calls = [{ ...call, id: 'A' }, { ...call, provider: 'q', id: 'B' }];
  const draw = () => {
    react.reset();
    return render(Dashboard({ data: { ...snapshot, calls }, range: '1h', period: 'day', onPeriod() {}, prefix: 'test' }));
  };
  click(find(draw(), node => node.props['data-sector-key'] === 'q/model')[0]);
  assert.deepEqual(find(draw(), node => node.props['data-request-id']).map(node => node.props['data-request-id']), ['B']);
});

test('provider, performance bubble and selected speed series drill into the right requests', () => {
  const rows = [{ ...call, id: 'one' }, { ...call, id: 'two', provider: 'q' }, { ...call, id: 'three', model: 'other', time: now - 100_000 }];
  const draw = interactiveDashboard(rows);
  const ids = () => find(draw(), node => node.props['data-request-id']).map(item => item.props['data-request-id']);
  const initial = draw();
  assert.ok(find(initial, node => node.props['data-series'] === 'cache-rate').length);
  assert.ok(find(initial, node => node.props['data-bubble-key'] === 'p/model').length);
  click(find(initial, node => node.props['data-provider'] === 'p')[0]);
  assert.deepEqual(ids(), ['one', 'three']);
  const bubble = find(draw(), node => node.props['data-bubble-key'] === 'q/model')[0];
  fire(bubble, 'onKeyDown', { key: 'Enter', preventDefault() {} });
  assert.deepEqual(ids(), ['two']);
  const speed = () => find(draw(), node => node.props['data-model-speeds'])[0];
  fire(find(speed(), node => node.type === 'select')[0], 'onChange', { target: { value: 'p/model' } });
  click(find(speed(), node => node.props['data-bucket-index'] === 59)[0]);
  assert.deepEqual(ids(), ['one']);
  click(find(draw(), node => node.type === 'button' && node.children.includes('清除筛选'))[0]);
  assert.equal(ids().length, 3);
});

test('speed drill shows precisely the displayed models and valid samples, not all attempts in the bucket', () => {
  const rows = Array.from({ length: 6 }, (_, index) => ({ ...call, model: `m${index}`, id: `ok${index}`, total: 300 - index }));
  const draw = interactiveDashboard([...rows, { ...rows[0], ok: false, id: 'failed' }, { ...rows[1], duration: 1000, id: 'zero' }]);
  const series = () => find(draw(), node => node.props['data-model-speeds'])[0];
  const drill = () => click(find(series(), node => node.props['data-bucket-index'] === 59)[0]);
  const ids = () => find(draw(), node => node.props['data-request-id']).map(node => node.props['data-request-id']);
  drill();
  assert.deepEqual(ids(), ['ok0', 'ok1', 'ok2', 'ok3', 'ok4']);
  fire(find(series(), node => node.type === 'select')[0], 'onChange', { target: { value: 'p/m5' } });
  drill();
  assert.deepEqual(ids(), ['ok5']);
});

test('selecting a slow sample finds the exact event even for simultaneous attempts', () => {
  const calls = [{...call, id: 'first'}, {...call, id: 'other', duration: 5600}];
  const draw = interactiveDashboard(calls);
  click(find(draw(), node => node.props['data-latency-sample'] === 1)[0]);
  assert.deepEqual(find(draw(), node => node.props['data-request-id']).map(node => node.props['data-request-id']), ['other']);
});
