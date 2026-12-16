/** 使用分析的浏览器 I/O：串行轮询同源快照，保存并恢复时间范围偏好。 */
import type { UsageCall, UsageSnapshot } from './contracts.js';
import { USAGE_ROUTE } from './data.cjs';

// 服务端首次建索引期间的短轮询间隔，便于尽快显示结果与进度。
const INDEXING_RETRY = 2000;
const REQUEST_TIMEOUT = 30_000;

class UsageError extends Error {}
class AccessDenied extends UsageError {}

const count = (value: number) => Number.isFinite(value) && value >= 0;

function validCall(row: UsageCall, since: number | undefined) {
  return row && Number.isFinite(row.time) && (since === undefined || row.time >= since)
    && typeof row.session === 'string' && typeof row.model === 'string'
    && typeof row.provider === 'string' && typeof row.finish === 'string' && typeof row.ok === 'boolean'
    && (row.code == null || typeof row.code === 'string') && (row.error == null || typeof row.error === 'string')
    && (row.id == null || typeof row.id === 'string') && count(row.input) && count(row.output)
    && count(row.cacheRead) && count(row.cacheWrite) && count(row.total) && count(row.reasoning);
}

/** 只接收可渲染的快照。展示标题缺失可用 ID 代替，统计字段损坏不能当成零值。 */
function readSnapshot(body: UsageSnapshot, previous?: UsageSnapshot) {
  const progress = body?.indexing;
  if (!body || !Number.isFinite(body.generatedAt) || !Number.isFinite(body.cursor)
    || (body.epoch !== undefined && (typeof body.epoch !== 'string' || !/^[\w-]+$/.test(body.epoch)))
    || (body.since !== undefined && (!previous?.epoch || previous.epoch !== body.epoch || previous.cursor !== body.since))
    || !Array.isArray(body.calls) || !body.calls.every(row => validCall(row, body.since))
    || !Array.isArray(body.sessions) || !Array.isArray(body.skipped)
    || !body.skipped.every(row => typeof row?.id === 'string' && typeof row.reason === 'string')
    || (progress !== undefined && (!Number.isSafeInteger(progress?.done) || !Number.isSafeInteger(progress.total)
      || progress.done < 0 || progress.done > progress.total))) {
    throw new UsageError('分析数据格式异常，请重试');
  }
  for (const session of body.sessions) {
    if (typeof session?.id !== 'string') throw new UsageError('会话索引格式异常，请重试');
    if (typeof session.title !== 'string') delete session.title;
  }
  return mergeUsageSnapshot(previous, body);
}

export function readPreference<T extends string>(storage: Pick<Storage, 'getItem'> | undefined, key: string, fallback: T, allowed: readonly T[], warn = console.warn) {
  try {
    const value = storage?.getItem(key);
    return allowed.find(item => item === value) ?? fallback;
  } catch {
    warn('无法读取看板偏好，已使用默认设置');
    return fallback;
  }
}

export function savePreference(storage: Pick<Storage, 'setItem'> | undefined, key: string, value: string) {
  try {
    storage?.setItem(key, value);
    return undefined;
  } catch {
    return '本次选择仍然生效，但无法记住看板偏好';
  }
}

interface PollingOptions {
  interval: number;
  onData(snapshot: UsageSnapshot): void;
  onError(error: string | undefined, accessDenied: boolean): void;
  onLoading(loading: boolean): void;
  fetcher?(url: string, options: RequestInit): Promise<Response>;
  document?: {
    visibilityState: DocumentVisibilityState;
    addEventListener(name: 'visibilitychange', listener: () => void): void;
    removeEventListener(name: 'visibilitychange', listener: () => void): void;
  };
  setTimer?(fn: () => void, delay: number): ReturnType<typeof setTimeout>;
  clearTimer?(timer: ReturnType<typeof setTimeout>): void;
}

/** 把增量响应并入本地快照：since 之后的调用整体以服务端为准，之前的保留本地副本。 */
export function mergeUsageSnapshot(previous: UsageSnapshot | undefined, next: UsageSnapshot): UsageSnapshot {
  if (next.since === undefined || !previous || previous.epoch !== next.epoch) return next;
  const { since, ...snapshot } = next;
  const kept = previous.calls.filter(call => call.time < since);
  return { ...snapshot, calls: kept.concat(next.calls) };
}

/** 请求完成再设下一次定时器；隐藏时暂停，停止后丢弃迟到结果。服务端仍在建索引时缩短间隔。 */
export function startUsagePolling({
  interval, onData, onError, onLoading,
  fetcher = (url, options) => globalThis.fetch(url, options), document = globalThis.document,
  setTimer = (fn, delay) => globalThis.setTimeout(fn, delay), clearTimer = id => globalThis.clearTimeout(id),
}: PollingOptions) {
  let stopped = false;
  // 鉴权失效后只允许手动全量重试，收到有效快照再恢复自动刷新。
  let accessDenied = false;
  let pending: AbortController | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const visible = () => document.visibilityState === 'visible';
  const clear = () => { if (timer !== undefined) clearTimer(timer); timer = undefined; };
  // 已合并的本地快照；有了它之后只向服务端要增量。
  let local: UsageSnapshot | undefined;
  const route = () => local?.epoch && !local.indexing
    ? `${USAGE_ROUTE}?since=${local.cursor}&epoch=${encodeURIComponent(local.epoch)}`
    : USAGE_ROUTE;
  async function request(signal: AbortSignal): Promise<UsageSnapshot> {
    const response = await fetcher(route(), { cache: 'no-store', signal });
    if (response.status === 401 || response.status === 403) throw new AccessDenied(`HTTP ${response.status}`);
    if (!response.ok) throw new UsageError(`HTTP ${response.status}`);
    return response.json();
  }
  async function refresh() {
    if (stopped || pending || !visible()) return;
    clear();
    const controller = new AbortController();
    pending = controller;
    onLoading(true);
    let delay = interval;
    // 同时限制等响应头和读响应体；即使传输层不响应取消，也要允许下一次重试。
    const deadline = setTimer(() => controller.abort(), REQUEST_TIMEOUT);
    const cancelled = new Promise<never>((_, reject) => {
      controller.signal.addEventListener('abort', () => reject(new UsageError('请求超时，请重试')), { once: true });
    });
    try {
      const body = await Promise.race([request(controller.signal), cancelled]);
      if (stopped) return;
      const snapshot = readSnapshot(body, local);
      if (snapshot.indexing || snapshot.refreshing) delay = Math.min(interval, INDEXING_RETRY);
      local = snapshot;
      accessDenied = false;
      onData(snapshot);
      onError(snapshot.stale ? '后台索引刷新失败' : undefined, false);
    } catch (error) {
      if (stopped) return;
      if (error instanceof AccessDenied) {
        local = undefined;
        accessDenied = true;
      }
      onError(error instanceof UsageError ? error.message
        : error instanceof SyntaxError ? '分析接口未返回有效数据' : '网络连接异常，请重试', accessDenied);
    } finally {
      clearTimer(deadline);
      pending = undefined;
      if (!stopped) {
        onLoading(false);
        if (visible() && !accessDenied) timer = setTimer(refresh, delay);
      }
    }
  }
  function visibilityChanged() {
    clear();
    if (visible() && !accessDenied) refresh();
  }
  document.addEventListener('visibilitychange', visibilityChanged);
  refresh();
  return {
    refresh,
    stop() {
      stopped = true;
      local = undefined;
      clear();
      pending?.abort();
      document.removeEventListener('visibilitychange', visibilityChanged);
    },
  };
}
