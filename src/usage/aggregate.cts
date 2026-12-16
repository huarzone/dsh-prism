/** 使用分析的纯数据聚合：时间窗口、KPI、调用分桶及模型、会话和错误分布。 */
import type { TokenTotals, UsageCall } from './contracts.js';

export const SEC = 1000;
export const MIN = 60 * SEC;
export const HOUR = 60 * MIN;
export const DAY = 24 * HOUR;
export const SUMMED = ['total', 'input', 'cacheRead', 'cacheWrite', 'output'] as const satisfies readonly (keyof TokenTotals)[];
const STEPS = [MIN, 2 * MIN, 5 * MIN, 15 * MIN, 30 * MIN, HOUR, 3 * HOUR, 6 * HOUR, 12 * HOUR, DAY, 2 * DAY, 7 * DAY];

interface TimeWindow {
  start: number;
  end: number;
  step: number;
  endExclusive?: boolean;
}

type Counts = TokenTotals & { calls: number; failed: number };
type Bucket = Counts & {
  time: number; span: number; ttftSum: number; ttftCount: number; ttftP50?: number; ttftP95?: number;
  models: Record<string, number>;
};
type ModelAggregate = Counts & { key: string; provider: string; model: string; ttft: number[]; duration: number[] };

export function startOfDay(time: number) {
  const date = new Date(time);
  date.setHours(0, 0, 0, 0);
  return date.getTime();
}

/** 昨天不含结束午夜，`all` 从最早调用开始，约 48 个桶。 */
export function rangeWindow(id: string, now: number, firstTime?: number): TimeWindow {
  const today = startOfDay(now);
  switch (id) {
    case '15m': return { start: now - 15 * MIN, end: now, step: 30 * SEC };
    case '30m': return { start: now - 30 * MIN, end: now, step: MIN };
    case '1h': return { start: now - HOUR, end: now, step: MIN };
    case '24h': return { start: now - DAY, end: now, step: HOUR };
    case 'today': return { start: today, end: now, step: HOUR };
    case 'yesterday': return { start: startOfDay(today - 1), end: today, step: HOUR, endExclusive: true };
    case '7d': return { start: now - 7 * DAY, end: now, step: 6 * HOUR };
    case '30d': return { start: now - 30 * DAY, end: now, step: DAY };
    case 'all': {
      const start = Math.min(firstTime !== undefined && Number.isFinite(firstTime) ? firstTime : now, now - HOUR);
      const target = (now - start) / 48;
      return { start, end: now, step: STEPS.find(step => step >= target) ?? Math.ceil(target / DAY) * DAY };
    }
    default: return { start: now - DAY, end: now, step: HOUR };
  }
}

/** 最近秩百分位；输入须已升序。 */
export function percentile(sorted: readonly number[], p: number): number | undefined {
  return sorted.length ? sorted[Math.max(0, Math.ceil(p * sorted.length) - 1)] : undefined;
}

function latencyStats(values: readonly number[]) {
  const sorted = [...values].sort((a, b) => a - b);
  return { p50: percentile(sorted, 0.5), p95: percentile(sorted, 0.95), count: sorted.length };
}

export function cacheRate(stats: Pick<TokenTotals, 'input' | 'cacheRead' | 'cacheWrite'>) {
  const prompt = stats.input + stats.cacheRead + stats.cacheWrite;
  return prompt ? stats.cacheRead / prompt : 0;
}

export function group<K, V extends object>(map: Map<K, V>, key: K, create: () => V) {
  const existing = map.get(key);
  if (existing !== undefined) return existing;
  const value = create();
  map.set(key, value);
  return value;
}

export const blank = (): Counts => ({ calls: 0, failed: 0, total: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0 });
export const positive = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0);
export const validLatency = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0;
export const inWindow = (call: Pick<UsageCall, 'time'>, win: TimeWindow) => Number.isFinite(call.time) && call.time >= win.start && (win.endExclusive ? call.time < win.end : call.time <= win.end);
export const modelKey = (call: Pick<UsageCall, 'provider' | 'model'>) => `${call.provider}/${call.model}`;

function latencyHistogram(ttft: readonly number[], duration: readonly number[]) {
  const bounds = [100, 250, 500, 1000, 2000, 5000, 10_000, 30_000];
  const bins = [...bounds, undefined].map((max, index) => ({
    min: bounds[index - 1] ?? 0, max,
    label: max === undefined ? '≥30 s' : `<${max < 1000 ? `${max} ms` : `${max / 1000} s`}`,
    ttft: 0, duration: 0,
  }));
  for (const [field, values] of [['ttft', ttft], ['duration', duration]] as const) {
    for (const value of values) {
      const bin = bins.find(bin => bin.max === undefined || value < bin.max) ?? bins[bins.length - 1];
      bin[field]++;
    }
  }
  return bins;
}

/** 把窗口内的调用折叠为 KPI、分桶序列（含每桶各模型用量）、模型 / 会话 / 错误分布与延迟散点。 */
export function analyze(calls: readonly UsageCall[], win: TimeWindow) {
  const rows = calls.filter(call => inWindow(call, win));
  const span = Math.max(0, win.end - win.start);
  const step = positive(win.step) || MIN;
  const count = Math.max(1, Math.ceil(span / step));
  const series = Array.from({ length: count }, (_, index): Bucket => ({
    time: win.start + index * step, span: Math.min(step, Math.max(0, span - index * step)),
    ...blank(), ttftSum: 0, ttftCount: 0, models: {},
  }));
  const kpi = { ...blank(), reasoning: 0, retries: 0, recovered: 0, finalFailed: 0, aborted: 0 };
  const models = new Map<string, ModelAggregate>();
  const sessions = new Map<string, Counts & { id: string }>();
  const errors = new Map<string, { code: string; count: number; last?: UsageCall }>();
  const ttft: number[] = [];
  const bucketTTFT: number[][] = series.map(() => []);
  const duration: number[] = [];
  const stepDuration: number[] = [];
  const points: { ttft: number; duration: number; key: string; call: UsageCall }[] = [];
  for (const call of rows) {
    const index = Math.min(count - 1, Math.floor((call.time - win.start) / step));
    const bucket = series[index];
    const key = modelKey(call);
    const model = group(models, key, () => ({ key, provider: call.provider, model: call.model, ...blank(), ttft: [], duration: [] }));
    const session = group(sessions, call.session, () => ({ id: call.session, ...blank() }));
    for (const target of [bucket, kpi, model, session]) {
      target.calls++;
      if (!call.ok) target.failed++;
      for (const field of SUMMED) target[field] += positive(call[field]);
    }
    bucket.models[key] = (bucket.models[key] ?? 0) + positive(call.total);
    kpi.reasoning += positive(call.reasoning);
    if (call.retry) kpi.retries++;
    if (call.outcome === 'recovered') kpi.recovered++;
    if (call.outcome === 'failed') kpi.finalFailed++;
    if (call.outcome === 'aborted') kpi.aborted++;
    if (!call.ok) {
      const code = call.code ?? call.finish;
      const error = group(errors, code, () => ({ code, count: 0, last: undefined }));
      error.count++;
      error.last = call;
      continue;
    }
    if (validLatency(call.ttft)) {
      ttft.push(call.ttft);
      bucketTTFT[index].push(call.ttft);
      model.ttft.push(call.ttft);
      bucket.ttftSum += call.ttft;
      bucket.ttftCount++;
    }
    if (validLatency(call.duration)) {
      duration.push(call.duration);
      model.duration.push(call.duration);
    }
    if (validLatency(call.stepDuration)) stepDuration.push(call.stepDuration);
    // 对数轴要求正值。
    const first = positive(call.ttft);
    const total = positive(call.duration);
    if (first && total) points.push({ ttft: first, duration: total, key, call });
  }
  series.forEach((bucket, index) => {
    if (!bucket.ttftCount) return;
    const { p50, p95 } = latencyStats(bucketTTFT[index]);
    bucket.ttftP50 = p50;
    bucket.ttftP95 = p95;
  });
  const minutes = span / MIN;
  return {
    rows,
    series,
    points,
    histogram: latencyHistogram(ttft, duration),
    kpi: { ...kpi, rpm: minutes ? kpi.calls / minutes : 0, tpm: minutes ? kpi.total / minutes : 0, cacheRate: cacheRate(kpi), sessions: sessions.size },
    ttft: latencyStats(ttft),
    duration: latencyStats(duration),
    stepDuration: latencyStats(stepDuration),
    models: [...models.values()].map(model => ({ ...model, ttft: latencyStats(model.ttft), duration: latencyStats(model.duration) }))
      .sort((a, b) => b.total - a.total || b.calls - a.calls),
    sessions: [...sessions.values()].sort((a, b) => b.total - a.total || b.calls - a.calls),
    errors: [...errors.values()].sort((a, b) => b.count - a.count),
  };
}
