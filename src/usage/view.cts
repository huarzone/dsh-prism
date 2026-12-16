/** 单页分析：总览与模型统计固定在所选时间窗，图表下钻只改变请求明细。 */
import type * as React from 'react';

import type { UsageCall, UsageSession, UsageSnapshot } from './contracts.js';
import { inWindow } from './aggregate.cjs';
import type { UsageStats } from './data.cjs';
import {
  RANGES, PERIODS, OTHER_COLOR, DAY, rangeWindow, analyze, modelGroups, activityCells, tokenLevels, healthLevel,
  smoothPath, formatCount, formatRate, formatPercent, formatMs, formatTime, performanceByModel, providerTotals, periodSummary,
} from './data.cjs';
import { createRequests, type Scope, type Drill } from './requests.cjs';
import { createCharts } from './charts.cjs';
import { createArtwork } from './artwork.cjs';
import { startUsagePolling, readPreference, savePreference } from './runtime.cjs';
import { usageStyles } from './styles.cjs';

export * from './data.cjs';
export { usageStyles };

type SessionLookup = ReadonlyMap<string, UsageSession>;
type ActivityCell = ReturnType<typeof activityCells>[number];

interface ActivityProps {
  calls: readonly UsageCall[];
  now: number;
  period: string;
  onPeriod(value: string): void;
}

interface DashboardProps {
  data: UsageSnapshot;
  range: string;
  period: string;
  onPeriod(value: string): void;
  prefix: string;
  showHistory?(): void;
  modelColors?: Map<string, string>;
}

const TOKEN_HEAT = ['var(--prism-usage-line)', ...[1, 2, 3, 4, 5].map(level => `var(--prism-usage-heat-${level})`)];
const HEALTH_HEAT = ['var(--prism-usage-line)', '#ac4339', '#c77a59', '#c9bda1', '#82aaa0', '#246b64'];
// 访问 localStorage 的 getter 也可能抛错，放在 runtime 的 I/O 边界内调用。
const preferences = {
  getItem: (key: string) => globalThis.localStorage?.getItem(key) ?? null,
  setItem: (key: string, value: string) => globalThis.localStorage?.setItem(key, value),
};

export function createUsageView(React: typeof import('react')) {
  const h = React.createElement;
  const { useEffect, useMemo, useState, useRef, useId } = React;
  const charts = createCharts(React);
  const Requests = createRequests(React);

  const { UsageIcon, Masthead, LakeState } = createArtwork(React);

  // DSH 会撤下抛错的槽位；在插件内隔离故障，允许原地重新挂载。
  class ReportBoundary extends React.Component<{ children?: React.ReactNode }, { failed: boolean }> {
    state = { failed: false };
    static getDerivedStateFromError() { return { failed: true }; }
    render() {
      if (!this.state.failed) return this.props.children;
      return h('div', { role: 'alert' }, h(Masthead, {
        caption: '分析页面显示异常。可重试加载，或刷新 DSH 页面。',
        retry: true, refresh: () => this.setState({ failed: false }),
      }));
    }
  }

  function Sparkline({ values, color }: { values: readonly number[]; color: string }) {
    const gradient = `spark-${useId().replace(/[^\w-]/g, '')}`;
    const series = values.length > 1 ? values : [values[0] ?? 0, values[0] ?? 0];
    const max = Math.max(...series) || 1;
    const points = series.map((value, index) => [2 + (index / (series.length - 1)) * 196, 38 - (value / max) * 33]);
    const path = smoothPath(points);
    return h('svg', { className: 'prism-usage-spark', viewBox: '0 0 200 42', preserveAspectRatio: 'none', 'aria-hidden': true },
      h('defs', null, h('linearGradient', { id: gradient, x1: 0, y1: 0, x2: 0, y2: 1 },
        h('stop', { offset: '0%', stopColor: color, stopOpacity: 0.25 }), h('stop', { offset: '100%', stopColor: color, stopOpacity: 0.01 }))),
      h('path', { d: `${path} L198 42 L2 42 Z`, fill: `url(#${gradient})` }),
      h('path', { d: path, fill: 'none', stroke: color, strokeWidth: 1.7, vectorEffect: 'non-scaling-stroke' }));
  }

  function Kpi({ label, value, sub, action }: { label: string; value: string; sub: string; action?: () => void }) {
    const content = [h('strong', { key: 'value' }, value), h('small', { key: 'note' }, sub)];
    return h('div', { className: 'prism-usage-kpi' }, h('dt', null, label),
      h('dd', null, action ? h('button', { type: 'button', onClick: action, title: `查看${label}明细` }, content) : content));
  }

  function Segments({ label, items, value, onChange }: { label: string; items: readonly { id: string; label: string }[]; value: string; onChange(value: string): void }) {
    return h('div', { className: 'prism-usage-seg', role: 'group', 'aria-label': label }, items.map(item =>
      h('button', { key: item.id, type: 'button', 'aria-pressed': value === item.id, onClick: () => onChange(item.id) }, item.label)));
  }

  function Heatmap({ cells, health }: { cells: readonly ActivityCell[]; health?: boolean }) {
    const [focus, setFocus] = useState(cells.length - 1);
    const [hover, setHover] = useState<number>();
    const [focused, setFocused] = useState(false);
    const grid = useRef<{ children: ArrayLike<Pick<HTMLElement, 'focus'>> } | null>(null);
    const colors = health ? HEALTH_HEAT : TOKEN_HEAT;
    const levels = health ? cells.map(cell => healthLevel(cell.calls - cell.failed, cell.calls)) : tokenLevels(cells.map(cell => cell.total));
    const totals = cells.reduce((sum, cell) => ({ total: sum.total + cell.total, calls: sum.calls + cell.calls, failed: sum.failed + cell.failed }), { total: 0, calls: 0, failed: 0 });
    const details = (index: number) => {
      const cell = cells[index];
      return `${formatTime(cell.start)} – ${formatTime(cell.end)} · ${formatCount(cell.total)} tokens · ${cell.calls} 次调用 · ${cell.failed} 次未成功`;
    };
    function navigate(event: KeyboardEvent, index: number) {
      const offsets: Partial<Record<string, number>> = { ArrowUp: -1, ArrowDown: 1, ArrowLeft: -7, ArrowRight: 7 };
      const delta = offsets[event.key];
      if (delta === undefined && event.key !== 'Home' && event.key !== 'End') return;
      event.preventDefault();
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? cells.length - 1 : Math.max(0, Math.min(cells.length - 1, index + (delta ?? 0)));
      setHover(undefined);
      setFocused(true);
      setFocus(next);
      grid.current?.children[next]?.focus();
    }
    return h('section', { className: 'prism-usage-card' },
      h('h2', null, health ? '服务健康' : 'Token 活动'),
      h('div', { className: 'prism-usage-heat-summary' },
        h('strong', null, health ? (totals.calls ? formatPercent((totals.calls - totals.failed) / totals.calls) : '—') : formatCount(totals.total)),
        h('span', null, health ? `${totals.calls - totals.failed} 成功 / ${totals.failed} 未成功` : `${totals.calls} 次调用`)),
      h('div', { className: 'prism-usage-heat-scroll' }, h('div', { className: 'prism-usage-heat', ref: grid, role: 'group', 'aria-label': health ? '服务健康时间格' : 'Token 活动时间格' },
        cells.map((_, index) => h('button', {
          key: index, type: 'button', tabIndex: focus === index ? 0 : -1, style: { '--cell': colors[levels[index]] },
          'aria-label': details(index),
          onMouseEnter: () => setHover(index), onMouseLeave: () => setHover(undefined),
          onFocus: () => { setHover(undefined); setFocus(index); setFocused(true); },
          onBlur: () => { setFocused(false); setHover(undefined); }, onClick: () => { setFocus(index); setHover(index); },
          onKeyDown: (event: KeyboardEvent) => navigate(event, index),
        })))),
      h('div', { className: 'prism-usage-heat-key', 'aria-hidden': true }, health ? '未成功多' : '少',
        colors.map((color, index) => h('i', { key: index, style: { '--cell': color } })), health ? '健康' : '多'),
      hover !== undefined || focused ? h('p', { className: 'prism-usage-heat-detail' }, details(hover ?? focus)) : null);
  }

  function Activity({ calls, now, period, onPeriod }: ActivityProps) {
    const cells = useMemo(() => activityCells(calls, period, now), [calls, period, now]);
    return h('div', null,
      h('div', { className: 'prism-usage-section-head' },
        h('h2', { title: '独立周期，灰格表示无调用' }, '活动日历', h('small', null,
          `${formatTime(cells[0].start, DAY)} – ${formatTime(now, DAY)}`)),
        h(Segments, { label: '活动热力图周期', items: PERIODS, value: period, onChange: onPeriod })),
      h('div', { className: 'prism-usage-grid' }, h(Heatmap, { cells }), h(Heatmap, { cells, health: true })));
  }

  function Providers({ models, drill }: { models: UsageStats['models']; drill: Drill }) {
    const providers = useMemo(() => providerTotals(models), [models]);
    const max = providers[0]?.total || 1;
    return h('section', { className: 'prism-usage-card' }, h('h2', null, '服务商用量'),
      h('div', { className: 'prism-usage-scroll' }, h('table', { className: 'prism-usage-table prism-providers' },
        h('thead', null, h('tr', null, ['Provider', 'Token', '请求', '成功率'].map(label => h('th', { key: label }, label)))),
        h('tbody', null, providers.map(row => h('tr', { key: row.provider },
          h('td', null, h('button', { type: 'button', title: row.provider, 'data-provider': row.provider,
            onClick: () => drill({ provider: row.provider, title: `服务商：${row.provider}` }) }, row.provider)),
          h('td', null, formatCount(row.total), h('span', { className: 'prism-usage-meter', 'aria-hidden': true },
            h('span', { style: { width: `${row.total / max * 100}%` } }))),
          h('td', null, formatCount(row.calls)), h('td', null, formatPercent(1 - row.failed / row.calls))))))));
  }

  function Comparison({ summary, range, partial }: { summary: ReturnType<typeof periodSummary>; range: string; partial: boolean }) {
    const delta = (n?: number) => n === undefined || partial ? '—' : `${n > 0 ? '+' : n < 0 ? '−' : ''}${formatPercent(Math.abs(n))}`;
    const baseline = range === 'today' ? '较昨日同时段' : range === 'yesterday' ? '较前日' : '环比';
    return h('section', { className: 'prism-usage-card' }, h('h2', null, '用量对照'),
      h('dl', { className: 'prism-comparison' },
        summary.dailyCalls !== undefined && summary.dailyTokens !== undefined ? [
          h('div', { key: 'calls' }, h('dt', null, '日均请求'), h('dd', null, formatRate(summary.dailyCalls))),
          h('div', { key: 'tokens' }, h('dt', null, '日均 Token'), h('dd', null, formatRate(summary.dailyTokens))),
        ] : null,
        range !== 'all' ? [
          h('div', { key: 'callDelta' }, h('dt', null, `请求${baseline}`), h('dd', null, delta(summary.callsChange))),
          h('div', { key: 'tokenDelta' }, h('dt', null, `Token ${baseline}`), h('dd', null, delta(summary.tokensChange))),
        ] : null));
  }

  function Sessions({ sessions, lookup, drill }: { sessions: UsageStats['sessions']; lookup: SessionLookup; drill: Drill }) {
    const top = sessions.slice(0, 10);
    const max = top[0]?.total || 1;
    return h('section', { className: 'prism-usage-card' }, h('h2', null, '会话排行', h('small', null, sessions.length > 10 ? `前 10 / ${sessions.length}` : `${sessions.length} 个会话`)),
      !top.length ? h('div', { className: 'prism-usage-empty' }, '该范围没有会话调用') : h('div', { className: 'prism-usage-rank' }, top.map(session => {
        const info = lookup.get(session.id);
        return h('button', { key: session.id, type: 'button', onClick: () => drill({ session: session.id, title: info?.title ?? session.id }), className: 'prism-usage-rank-row', title: `${info?.cwd ?? ''}\n${session.id}` },
          h('span', null, info?.title ?? session.id.slice(0, 18), info?.subagent ? h('span', { className: 'prism-usage-tag' }, '子代理') : null),
          h('span', { className: 'prism-usage-dim' }, `${formatCount(session.total)} · ${session.calls} 次`),
          h('span', { className: 'prism-usage-meter' }, h('span', { style: { width: `${(session.total / max) * 100}%` } })));
      })));
  }

  function Dashboard({ data, range, period, onPeriod, prefix, modelColors, showHistory }: DashboardProps) {
    const win = useMemo(() => rangeWindow(range, data.generatedAt, data.calls[0]?.time), [data, range]);
    const stats = useMemo(() => analyze(data.calls, win), [data, win]);
    const groups = useMemo(() => modelGroups(stats.models, modelColors), [stats, modelColors]);
    const [opened, setOpened] = useState(false);
    const colorOf = (key: string) => groups.find(group => group.key === key)?.color ?? OTHER_COLOR;
    const profiles = useMemo(() => performanceByModel(stats.rows, win).sort((a, b) => b.total - a.total)
      .map(profile => ({ ...profile, color: colorOf(profile.key) })), [stats, win, groups]);
    const summary = useMemo(() => periodSummary(data.calls, win, range, stats.kpi), [data, win, range, stats]);
    const matrixGroups = useMemo(() => !opened ? [] : stats.models.map(model => ({
      key: model.key, keys: [model.key], label: model.model, provider: model.provider, color: colorOf(model.key),
    })), [stats, groups, opened]);
    const lookup = useMemo(() => new Map(data.sessions.map(session => [session.id, session])), [data]);
    const { kpi, series } = stats;
    const [selection, setSelection] = useState<{ scope: Scope; version: number }>({ scope: { title: '' }, version: 0 });
    const detail = useRef<HTMLElement | null>(null);
    const drill: Drill = scope => {
      setSelection(prev => ({ scope, version: prev.version + 1 }));
      detail.current?.focus({ preventScroll: true });
      detail.current?.scrollIntoView({ block: 'start' });
    };
    const timeline = { series, step: win.step, kpi, rows: stats.rows, win,
      onBucket: (bucket: UsageStats['series'][number], speedModels?: readonly string[]) => {
        const end = bucket.time + bucket.span;
        drill({ speedModels, start: bucket.time, end, inclusive: end === win.end && !win.endExclusive,
          title: `${speedModels ? '测速样本 · ' : ''}${formatTime(bucket.time)} – ${formatTime(end)}` });
      },
    };
    const section = (id: string, ...children: React.ReactNode[]) => h('section', { id: `${prefix}-${id}`, className: 'prism-usage-section', tabIndex: -1 }, ...children);
    const grid = (...cards: React.ReactNode[]) => h('div', { className: 'prism-usage-grid' }, ...cards);
    const onModel = (model: string) => drill({ title: model, model });
    const cache = kpi.input + kpi.cacheRead + kpi.cacheWrite;
    const slow = (row: UsageCall) => drill({ title: `${row.model} · ${formatTime(row.time)}`, id: row.id, session: row.session,
      ...(!row.id && { start: row.time, end: row.time, inclusive: true }) });
    return h('div', null,
      section('overview', h('div', { className: 'prism-overview' },
        h('dl', { className: 'prism-usage-kpis' },
          h(Kpi, { label: '请求尝试', value: formatCount(kpi.calls), sub: `${kpi.sessions} 个会话 · 成功 ${kpi.calls ? formatPercent(1 - kpi.failed / kpi.calls) : '—'}`,
            action: () => drill({ title: '' }) }),
          h(Kpi, { label: 'Token 总量', value: formatCount(kpi.total), sub: `含推理 ${formatCount(kpi.reasoning)}`,
            action: () => drill({ title: '按用量查找', sort: 'total' }) }),
          h(Kpi, { label: '首字延迟 P50', value: formatMs(stats.ttft.p50), sub: `P95 ${formatMs(stats.ttft.p95)} · 成功尝试`,
            action: () => drill({ title: '按首字延迟查找', status: 'ok', sort: 'ttft' }) })),
        h('dl', { className: 'prism-rates' },
          h('div', null, h('dt', { title: '每分钟请求次数' }, '平均 RPM'), h('dd', null, formatRate(kpi.rpm))),
          h('div', null, h('dt', { title: '每分钟 Token 用量' }, '平均 TPM'), h('dd', null, formatRate(kpi.tpm))),
          h('div', null, h('dt', null, '缓存命中率'), h('dd', { title: `读取 ${formatCount(kpi.cacheRead)} / ${formatCount(cache)}` }, cache ? formatPercent(kpi.cacheRate) : '—'))))),
      section('traffic', kpi.calls ? h(charts.Throughput, timeline) : h('div', { className: 'prism-quiet' },
        h(LakeState, { title: data.calls.length ? '这段时间没有请求' : '还没有模型调用记录',
          note: data.calls.length ? '换一个时间范围，或回看全部调用。' : '在 DSH 中发起一次模型对话后，这里会显示用量。' }),
        data.calls.length && range !== 'all' && showHistory ? h('button', { type: 'button', className: 'prism-usage-btn', onClick: showHistory }, '查看全部历史') : null),
        kpi.calls ? grid(h(charts.TokenBars, timeline), h(charts.Results, timeline)) : null),
      section('composition',
        kpi.calls ? grid(h(charts.ModelArea, { ...timeline, groups }), h(charts.TokenDonut, { kpi })) : null,
        grid(h(charts.Models, { models: stats.models, groups, total: kpi.total, onModel }),
          h(Sessions, { sessions: stats.sessions, lookup, drill })),
        kpi.calls ? grid(h(Providers, { models: stats.models, drill }),
          range !== 'all' || summary.dailyCalls !== undefined ? h(Comparison, { summary, range, partial: !!data.skipped.length }) : null) : null,
        kpi.calls ? h('details', { className: 'prism-fold', onToggle: (event: { currentTarget: HTMLDetailsElement }) => {
          if (event.currentTarget.open) setOpened(true);
        } }, h('summary', null, '模型流向与会话矩阵'), opened ? grid(
          h(charts.Ribbons, { groups, total: kpi.total }),
          h(charts.Matrix, { rows: stats.rows, sessions: stats.sessions, groups: matrixGroups, lookup, drill })) : null) : null),
      kpi.calls ? section('diagnostics',
        grid(h(charts.Cache, timeline), h(charts.Performance, { profiles, onModel })),
        grid(h(charts.Latency, { points: stats.points, onPoint: slow }), h(charts.Speed, { rows: stats.rows, win, profiles })),
        h(charts.SpeedSeries, { ...timeline, profiles })) : null,
      section('activity', h(Activity, { calls: data.calls, now: data.generatedAt, period, onPeriod })),
      h('section', { className: 'prism-usage-section', id: `${prefix}-requests`, ref: detail, tabIndex: -1 },
        h(Requests, { key: selection.version, rows: stats.rows, lookup, scope: selection.scope, clear: () => drill({ title: '' }) })));
  }

  function UsagePage() {
    return h('div', { className: 'prism-usage-page', tabIndex: 0, role: 'region', 'aria-label': '使用分析' },
      h('style', null, usageStyles), h(ReportBoundary, {}, h(Report)));
  }

  function Report() {
    const [data, setData] = useState<UsageSnapshot>();
    const [error, setError] = useState<string>();
    const [loading, setLoading] = useState(true);
    const [accessDenied, setAccessDenied] = useState(false);
    const [notice, setNotice] = useState<string>();
    // 保留旧版键名，改名后仍能恢复同一浏览器的看板选择。
    const [range, setRange] = useState(() => readPreference(preferences, 'auralis.usage.range', '24h', RANGES.map(item => item.id)));
    const [period, setPeriod] = useState(() => readPreference(preferences, 'auralis.usage.period', 'week', PERIODS.map(item => item.id)));
    const polling = useRef<ReturnType<typeof startUsagePolling> | null>(null);
    const modelColors = useRef(new Map<string, string>());
    const prefix = `prism-usage-${useId().replace(/[^\w-]/g, '')}`;
    const live = RANGES.find(item => item.id === range)?.live === true;
    const interval = live ? 10_000 : 60_000;
    useEffect(() => {
      const current = startUsagePolling({
        interval, onData: setData, onLoading: setLoading,
        onError(message, denied) {
          if (denied) {
            setData(undefined);
            modelColors.current.clear();
          }
          setAccessDenied(denied);
          setError(message);
        },
      });
      polling.current = current;
      return () => { current.stop(); polling.current = null; };
    }, [interval]);
    function selectRange(value: string) {
      setRange(value);
      setNotice(savePreference(preferences, 'auralis.usage.range', value));
    }
    function selectPeriod(value: string) {
      setPeriod(value);
      setNotice(savePreference(preferences, 'auralis.usage.period', value));
    }
    const ready = data && !data.indexing;
    const hasDiagnostics = useMemo(() => {
      if (!data || data.indexing) return false;
      const win = rangeWindow(range, data.generatedAt, data.calls[0]?.time);
      return data.calls.some(row => inWindow(row, win));
    }, [data, range]);
    const caption = ready ? `${data.refreshing ? '正在汇总新记录 · ' : ''}更新于 ${formatTime(data.generatedAt)} · 累计 ${formatCount(data.calls.length)} 次尝试`
      : error ? '尚未取得完整数据' : '正在汇总会话日志…';
    const progress = data?.indexing;
    return h('div', null,
      h(Masthead, { caption, loading, retry: !!error, refresh: () => polling.current?.refresh(),
        cadence: accessDenied ? '已暂停自动刷新，请确认登录状态和访问权限后重试。' : `${interval / 1000} 秒自动刷新 · 隐藏时暂停` }),
      !accessDenied && h('div', { className: 'prism-usage-tools' },
        h(Segments, { label: '时间范围', items: RANGES, value: range, onChange: selectRange }),
        ready ? h('nav', { className: 'prism-usage-jumps', 'aria-label': '页内分区' },
          [['overview', '总览'], ['traffic', '趋势'], ['composition', '用量分布'], ['diagnostics', '诊断'], ['activity', '活动'], ['requests', '请求']]
            .filter(([id]) => id !== 'diagnostics' || hasDiagnostics)
            .map(([id, label]) => h('a', { key: id, href: `#${prefix}-${id}`, onClick: (event: MouseEvent) => {
              event.preventDefault();
              const target = document.getElementById(`${prefix}-${id}`);
              target?.focus({ preventScroll: true });
              target?.scrollIntoView({ block: 'start' });
            } }, label))) : null),
      error ? h('div', { className: 'prism-usage-alert', role: 'alert' }, `读取使用数据失败：${error}${ready ? '；保留上次快照，稍后自动重试。' : ''}`) : null,
      !ready && !error ? h(LakeState, {
        title: progress ? '首次建立用量索引' : '正在读取用量',
        note: progress?.total ? `已处理 ${progress.done} / ${progress.total} 个会话，完成后自动显示。` : '正在等待本机返回统计结果。',
        progress,
      }) : null,
      notice ? h('p', { className: 'prism-usage-note', role: 'status' }, notice) : null,
      data?.skipped.length ? h('details', { className: 'prism-usage-alert' },
        h('summary', null, `${data.skipped.length} 个会话无法读取，当前统计不含这些会话。`),
        h('ul', null, data.skipped.map(session => h('li', { key: session.id }, `${session.id}：${session.reason}`)))) : null,
      ready ? h(Dashboard, { key: range, data, range, period, onPeriod: selectPeriod, prefix, modelColors: modelColors.current,
        showHistory: () => selectRange('all') }) : null);
  }

  return { UsagePage, UsageIcon, Dashboard, Activity, Heatmap, Sparkline, TokenBars: charts.TokenBars };
}
