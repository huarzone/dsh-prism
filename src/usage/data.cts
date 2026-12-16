/**
 * 使用分析的数据与图表辅助函数，供 usage-view 渲染。
 * 时间窗口和核心聚合来自 usage-aggregate；此处保留活动热力格、速度对照、会话矩阵、图形几何与格式化。
 */
import type { TokenTotals, UsageCall, UsageSession } from './contracts.js';

import {
  SEC, MIN, HOUR, DAY, SUMMED, startOfDay, rangeWindow, percentile, cacheRate, analyze,
  group, blank, positive, validLatency, inWindow, modelKey,
} from './aggregate.cjs';

export { MIN, HOUR, DAY, rangeWindow, percentile, cacheRate, analyze };

export type UsageStats = ReturnType<typeof analyze>;
export type TimeWindow = ReturnType<typeof rangeWindow>;

export interface MatrixGroup {
  key: string;
  label: string;
  provider: string;
  color: string;
  keys?: readonly string[];
}

export interface ModelGroup extends MatrixGroup {
  keys: readonly string[];
  total: number;
  calls: number;
  failed: number;
}

export const USAGE_ROUTE = 'api/horizon.usage';

// live 范围每 10 秒刷新，其余 60 秒。
export const RANGES: readonly { id: string; label: string; live?: boolean }[] = [
  { id: '15m', label: '15 分钟', live: true }, { id: '30m', label: '30 分钟', live: true },
  { id: '1h', label: '60 分钟', live: true }, { id: '24h', label: '24 小时' },
  { id: 'today', label: '今天' }, { id: 'yesterday', label: '昨天' }, { id: '7d', label: '7 天' },
  { id: '30d', label: '30 天' }, { id: 'all', label: '全部' },
];
export const PERIODS = [
  { id: 'day', label: '日', span: DAY }, { id: 'week', label: '周', span: 7 * DAY },
  { id: 'month', label: '月', span: 30 * DAY }, { id: 'year', label: '年', span: 364 * DAY },
];
export const HEAT_CELLS = 364;
// TokenUsage 的四个字段互不重叠，堆叠后即为总量；推理 token 属于输出，只单独展示。
export const TOKEN_PARTS = [
  { key: 'input', label: '输入', color: 'var(--prism-1)' },
  { key: 'cacheRead', label: '缓存读', color: 'var(--prism-2)' },
  { key: 'cacheWrite', label: '缓存写', color: 'var(--prism-3)' },
  { key: 'output', label: '输出', color: 'var(--prism-4)' },
] as const satisfies readonly { key: keyof TokenTotals; label: string; color: string }[];
export const PALETTE = [...TOKEN_PARTS.map(part => part.color), 'var(--prism-5)'];
export const OTHER_COLOR = 'var(--prism-muted)';

/** 前 5 个模型各自成组，其余合并为「其他」；颜色在各图之间保持一致。 */
export function modelGroups(models: readonly Pick<UsageStats['models'][number], 'key' | 'model' | 'provider' | 'total' | 'calls' | 'failed'>[], colors = new Map<string, string>()): ModelGroup[] {
  const sorted = [...models].sort((a, b) => b.total - a.total || b.calls - a.calls);
  const leaders = sorted.slice(0, PALETTE.length);
  // 保留相邻两次刷新共有模型的颜色，腾出的色位才分给新模型。
  for (const key of colors.keys()) if (!leaders.some(m => m.key === key)) colors.delete(key);
  const available = PALETTE.filter(color => ![...colors.values()].includes(color));
  for (const { key } of leaders) if (!colors.has(key)) colors.set(key, available.shift()!);
  const groups = leaders.map(model => ({
    key: model.key, label: model.model, provider: model.provider, color: colors.get(model.key)!, keys: [model.key],
    total: model.total, calls: model.calls, failed: model.failed,
  }));
  const rest = sorted.slice(PALETTE.length);
  if (rest.length) {
    groups.push({
      key: 'other', label: `其他 ${rest.length} 个`, provider: '', color: OTHER_COLOR, keys: rest.map(model => model.key),
      total: rest.reduce((sum, model) => sum + model.total, 0), calls: rest.reduce((sum, model) => sum + model.calls, 0),
      failed: rest.reduce((sum, model) => sum + model.failed, 0),
    });
  }
  return groups;
}

/** 52×7 热力格的 364 个时间片；「年」按本地自然日对齐，其余从现在往前等分。 */
export function activityCells(calls: readonly UsageCall[], periodId: string, now: number) {
  const period = PERIODS.find(item => item.id === periodId) ?? PERIODS[0];
  const yearly = period.id === 'year';
  const size = period.span / HEAT_CELLS;
  const edges = Array.from({ length: HEAT_CELLS + 1 }, (_, index) => {
    if (!yearly) return index === HEAT_CELLS ? now : now - period.span + index * size;
    // 用日历加减而非固定 24 小时，避免 DST 切换使格子偏离当地零点。
    const date = new Date(startOfDay(now));
    date.setDate(date.getDate() + index - HEAT_CELLS + 1);
    return date.getTime();
  });
  const cells = edges.slice(0, -1).map((start, index) => ({ start, end: edges[index + 1], ...blank() }));
  for (const call of calls) {
    if (!Number.isFinite(call.time) || call.time < edges[0] || call.time > now) continue;
    // 以实际边界二分定位，避免等分毫秒的浮点误差把边界请求放进前一格。
    let low = 0;
    let high = HEAT_CELLS - 1;
    while (low < high) {
      const middle = Math.ceil((low + high) / 2);
      if (call.time < edges[middle]) high = middle - 1;
      else low = middle;
    }
    const cell = cells[low];
    cell.calls++;
    if (!call.ok) cell.failed++;
    for (const field of SUMMED) cell[field] += positive(call[field]);
  }
  return cells;
}

/** 非零值在 P5–P95 之间按 log1p 分 1–5 级，0 为空格。 */
export function tokenLevels(values: readonly number[]) {
  const sorted = values.filter(value => positive(value)).sort((a, b) => a - b);
  if (!sorted.length) return values.map(() => 0);
  const low = percentile(sorted, 0.05) ?? sorted[0];
  const high = percentile(sorted, 0.95) ?? sorted[sorted.length - 1];
  const logLow = Math.log1p(low);
  const logSpan = Math.log1p(high) - logLow;
  return values.map(value => {
    if (!positive(value)) return 0;
    if (!(logSpan > 0)) return 5;
    const clamped = Math.min(Math.max(value, low), high);
    const ratio = (Math.log1p(clamped) - logLow) / logSpan;
    return Math.min(5, Math.max(1, 1 + Math.floor(ratio * 5)));
  });
}

/** 成功率 → 1（红）到 5（绿）；样本越多，满绿门槛越高（上限 99%）。 */
export function healthLevel(ok: number, total: number) {
  if (!positive(total)) return 0;
  const rate = Math.min(positive(ok), total) / total;
  const green = Math.min(0.99, 0.9 + 0.045 * Math.max(0, Math.log10(total / 10)));
  return rate < 0.5 ? 1 : rate < 0.65 ? 2 : rate < 0.8 ? 3 : rate < green ? 4 : 5;
}

export function bucketCacheRate(bucket: Pick<TokenTotals, 'input' | 'cacheRead' | 'cacheWrite'>) {
  return bucket.input + bucket.cacheRead + bucket.cacheWrite > 0 ? cacheRate(bucket) : undefined;
}

export function providerTotals(models: UsageStats['models']) {
  const providers = new Map<string, ReturnType<typeof blank> & { provider: string }>();
  for (const model of models) {
    const row = group(providers, model.provider, () => ({ provider: model.provider, ...blank() }));
    row.calls += model.calls;
    row.failed += model.failed;
    for (const key of SUMMED) row[key] += model[key];
  }
  return [...providers.values()].sort((a, b) => b.total - a.total || b.calls - a.calls);
}

/** 日均含空闲日；今天比昨天同时段，昨天比前一自然日，其余滚动窗口比紧邻的等长前窗。 */
export function periodSummary(calls: readonly UsageCall[], win: TimeWindow, range: string, kpi: Pick<UsageStats['kpi'], 'calls' | 'total'>) {
  const span = win.end - win.start;
  const days = range === 'yesterday' ? 1 : span >= DAY && range !== 'today' ? span / DAY : undefined;
  const start = range === 'today' || range === 'yesterday' ? startOfDay(win.start - 1) : win.start - span;
  // 比较本地钟面，避免昨日不存在的 02:30 被自动校正为 03:30。
  const clock = (time: number) => (time - new Date(time).getTimezoneOffset() * MIN + DAY) % DAY;
  const cutoff = range === 'today' ? clock(win.end) : undefined;
  let priorCalls = 0, priorTokens = 0;
  if (range !== 'all' && span > 0) {
    for (const row of calls) {
      if (row.time >= start && row.time < win.start && (cutoff === undefined || clock(row.time) <= cutoff)) {
        priorCalls++;
        priorTokens += positive(row.total);
      }
    }
  }
  return {
    dailyCalls: days ? kpi.calls / days : undefined, dailyTokens: days ? kpi.total / days : undefined,
    callsChange: priorCalls ? (kpi.calls - priorCalls) / priorCalls : undefined,
    tokensChange: priorTokens ? (kpi.total - priorTokens) / priorTokens : undefined,
  };
}

export function isSpeedSample(call: UsageCall): call is UsageCall & { ttft: number; duration: number } {
  return call.ok && positive(call.output) > 0 && validLatency(call.ttft) && validLatency(call.duration) && call.duration > call.ttft;
}

const sample = () => ({ tokens: 0, ms: 0, count: 0 });
type Sample = ReturnType<typeof sample>;
const speed = ({ tokens, ms }: Sample) => {
  const rate = ms > 0 ? tokens / ms * SEC : undefined;
  return Number.isFinite(rate) ? rate : undefined;
};

/** 三个视图共用一次采样。速率为总输出除以总生成时长，首字 P50 也取同一组成功样本。 */
export function performanceByModel(rows: readonly UsageCall[], win: TimeWindow) {
  const span = win.end - win.start;
  const middle = win.start + span / 2;
  const step = positive(win.step) || MIN;
  const length = Math.max(1, Math.ceil(span / step));
  const models = new Map<string, {
    key: string; model: string; provider: string; total: number; before: Sample; after: Sample; buckets: Sample[]; ttfts: number[];
  }>();
  for (const call of rows) {
    if (!inWindow(call, win)) continue;
    const key = modelKey(call);
    const model = group(models, key, () => ({ key, model: call.model, provider: call.provider, total: 0,
      before: sample(), after: sample(), buckets: Array.from({ length }, sample), ttfts: [],
    }));
    model.total += positive(call.total);
    if (!isSpeedSample(call)) continue;
    model.ttfts.push(call.ttft);
    const index = Math.min(length - 1, Math.floor((call.time - win.start) / step));
    for (const target of [call.time < middle ? model.before : model.after, model.buckets[index]]) {
      target.tokens += call.output;
      target.ms += call.duration - call.ttft;
      target.count++;
    }
  }
  return [...models.values()].map(({ key, model, provider, total, before, after, buckets, ttfts }) => {
    const count = before.count + after.count;
    return {
      key, model, provider, total, count, ttft: percentile(ttfts.sort((a, b) => a - b), .5),
      speed: speed({ tokens: before.tokens + after.tokens, ms: before.ms + after.ms, count }),
      before: speed(before), after: speed(after), beforeCount: before.count, afterCount: after.count,
      series: buckets.map(bucket => ({ speed: speed(bucket), count: bucket.count })),
    };
  });
}

export type PerformanceProfile = ReturnType<typeof performanceByModel>[number];

export function speedComparison(rows: readonly UsageCall[], win: TimeWindow) {
  return performanceByModel(rows, win).map(({ key, model, provider, before, after, beforeCount, afterCount }) =>
    ({ key, model, provider, before, after, beforeCount, afterCount }));
}

/** 会话 × 模型 Token 矩阵；保留传入会话的完整顺序，其他组接纳未显式列出的模型。 */
export function sessionMatrix<T extends MatrixGroup>(rows: readonly UsageCall[], sessions: readonly (string | Pick<UsageSession, 'id'>)[], groups: readonly T[]) {
  const values = sessions.map(session => ({
    id: typeof session === 'string' ? session : session.id, total: 0, calls: 0, values: groups.map(() => 0),
  }));
  const bySession = new Map(values.map(row => [row.id, row]));
  const columns = new Map<string, number>();
  groups.forEach((item, index) => {
    for (const key of item.keys ?? [item.key]) columns.set(key, index);
  });
  const other = groups.findIndex(item => item.key === 'other');
  for (const call of rows) {
    const row = bySession.get(call.session);
    if (!row) continue;
    const tokens = positive(call.total);
    row.total += tokens;
    row.calls++;
    const index = columns.get(modelKey(call)) ?? other;
    if (index >= 0) row.values[index] += tokens;
  }
  return { columns: groups, rows: values };
}

/** 后半段均值相对前半段的变化率；前半段为 0 时无意义，返回 undefined。 */
export function trend(values: readonly number[]) {
  const half = Math.floor(values.length / 2);
  if (!half) return undefined;
  const mean = (list: readonly number[]) => list.reduce((sum, value) => sum + value, 0) / list.length;
  const before = mean(values.slice(0, half));
  return before ? (mean(values.slice(-half)) - before) / before : undefined;
}

const round = (value: number) => Number(value.toFixed(2));

/** 过给定点的单调三次（Fritsch–Carlson）SVG 路径，不会在相邻点之间过冲。 */
export function smoothPath(points: readonly (readonly number[])[]) {
  points = points.filter(point => Array.isArray(point) && Number.isFinite(point[0]) && Number.isFinite(point[1]));
  if (points.length === 0) return '';
  const head = `M${round(points[0][0])} ${round(points[0][1])}`;
  if (points.length === 1) return head;
  const n = points.length;
  const dx = [];
  const slope = [];
  for (let i = 0; i < n - 1; i++) {
    dx[i] = points[i + 1][0] - points[i][0];
    slope[i] = dx[i] ? (points[i + 1][1] - points[i][1]) / dx[i] : 0;
  }
  const tangent = [slope[0]];
  for (let i = 1; i < n - 1; i++) tangent[i] = slope[i - 1] * slope[i] <= 0 ? 0 : (slope[i - 1] + slope[i]) / 2;
  tangent[n - 1] = slope[n - 2];
  for (let i = 0; i < n - 1; i++) {
    if (slope[i] === 0) {
      tangent[i] = 0;
      tangent[i + 1] = 0;
      continue;
    }
    const a = tangent[i] / slope[i];
    const b = tangent[i + 1] / slope[i];
    const s = a * a + b * b;
    if (s > 9) {
      const k = 3 / Math.sqrt(s);
      tangent[i] = k * a * slope[i];
      tangent[i + 1] = k * b * slope[i];
    }
  }
  let path = head;
  for (let i = 0; i < n - 1; i++) {
    const [x0, y0] = points[i];
    const [x1, y1] = points[i + 1];
    const third = dx[i] / 3;
    const controls = [x0 + third, y0 + tangent[i] * third, x1 - third, y1 - tangent[i + 1] * third];
    path += controls.every(Number.isFinite)
      ? ` C${controls.map(round).join(' ')} ${round(x1)} ${round(y1)}`
      : ` L${round(x1)} ${round(y1)}`;
  }
  return path;
}

/**
 * 缎带图几何：左侧源柱按占比切段，每段以两条三次贝塞尔连到右侧对应行的垂直中心。
 * 源柱高度受限，保证最粗的缎带不超过行高的 78%。
 */
export function ribbonLayout(shares: readonly number[], { width, rowHeight }: { width: number; rowHeight: number }) {
  width = positive(width);
  rowHeight = positive(rowHeight);
  const weights = shares.map(positive);
  const maximum = weights.reduce((max, weight) => Math.max(max, weight), 0);
  const scaled = weights.map(weight => (maximum ? weight / maximum : 0));
  const total = scaled.reduce((sum, weight) => sum + weight, 0);
  const normalized = scaled.map(weight => (total ? weight / total : 0));
  const height = shares.length * rowHeight;
  const srcH = total ? Math.min(height * 0.8, rowHeight * 0.78 * total) : 0;
  const srcY = (height - srcH) / 2;
  const endX = Math.max(0, width - 3);
  const cA = width * 0.43;
  const cB = width * 0.57;
  let cumulative = 0;
  const ribbons = normalized.map((share, index) => {
    const startY = srcY + srcH * cumulative;
    const thickness = srcH * share;
    const endY = index * rowHeight + (rowHeight - thickness) / 2;
    cumulative += share;
    const [s, e, t] = [startY, endY, thickness].map(round);
    return {
      startY: s, endY: e, thickness: t,
      d: `M11 ${s} C${round(cA)} ${s} ${round(cB)} ${e} ${endX} ${e} L${endX} ${round(e + t)} C${round(cB)} ${round(e + t)} ${round(cA)} ${round(s + t)} 11 ${round(s + t)} Z`,
    };
  });
  return { height, width, srcY: round(srcY), srcH: round(srcH), endX, ribbons };
}

const compact = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 });
export const formatCount = (value: number) => (value < 10_000 ? Math.round(value).toLocaleString('en') : compact.format(value));
export const formatRate = (value: number) => (value >= 100 ? formatCount(value) : value.toFixed(value >= 10 ? 1 : 2));
export function formatPercent(value: number) {
  if (value === 0 || value === 1) return `${value * 100}%`;
  if (value > 0 && value < 0.001) return '<0.1%';
  if (value > 0.999 && value < 1) return '>99.9%';
  return `${(value * 100).toFixed(1)}%`;
}
export const formatMs = (value: number | undefined) => (value === undefined ? '—' : value < 1000 ? `${Math.round(value)} ms` : `${(value / 1000).toFixed(value < 10_000 ? 2 : 1)} s`);
const pad = (value: number) => String(value).padStart(2, '0');
export function formatTime(time: number, step?: number) {
  const date = new Date(time);
  const day = `${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  const clock = `${pad(date.getHours())}:${pad(date.getMinutes())}`;
  if (step === undefined) return `${day} ${clock}:${pad(date.getSeconds())}`;
  if (step < MIN) return `${clock}:${pad(date.getSeconds())}`;
  return step >= DAY ? day : step >= 6 * HOUR ? `${day} ${clock}` : clock;
}
