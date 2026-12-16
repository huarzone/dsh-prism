/**
 * Prism 使用分析的服务端：从会话日志提取模型调用，经 DSH Connection 的默认鉴权路由返回快照。
 * 入口：extractCalls（事件 → 调用行）、createUsageCollector（缓存非 live 会话）、registerUsageRoute。
 */
import type { ConnectionContext } from '../types/host-connection.js';
import type { UsageCall, UsageSession, UsageSnapshot } from './contracts.js';

/** 浏览器使用文档相对路径 `api/horizon.usage`；Connection 默认只允许 owner。 */
export const USAGE_PATH = '/api/horizon.usage';

interface ModelConfig {
  provider?: string;
  model?: string;
  reasoningEffort?: string;
}

type LoggedUsage = Partial<Record<'inputTokens' | 'outputTokens' | 'cacheReadTokens' | 'cacheWriteTokens' | 'reasoningTokens' | 'totalTokens', number>>;
type FinishReason = { kind: string; failure?: { code?: string; message?: string } };
type ChunkRecord = { type: 'chunk'; time: number; chunk: { type: string; usage?: LoggedUsage; reason?: FinishReason } };
type StreamRecord = ChunkRecord | ({ time0: number; dt: readonly number[] } & (
  { type: 'tool-call-chunks'; name?: string; args?: readonly string[] } |
  { type: 'text-chunks' | 'reasoning-chunks'; texts?: readonly string[] }
));

// 只声明插件读取的宿主字段，不把它当作完整的 DSH SDK 类型。
interface SessionEvent {
  type: string;
  seq?: number;
  time: number;
  data?: ModelConfig & {
    turn?: number;
    step?: number;
    title?: string;
    header?: { config?: ModelConfig };
    message?: { source?: ModelConfig & { kind: string } };
    stream?: readonly StreamRecord[];
    usage?: LoggedUsage;
    interrupted?: boolean;
  };
}

interface SessionRecord {
  header: { id: string; cwd?: string; createdAt: number; parentSession?: string; origin?: string };
  live: boolean;
  formatStatus?: string;
}

type TitleResult = { sessionId: string } & (
  { status: 'fulfilled'; value: { title?: { title?: string } } } | { status: 'rejected' }
);

interface SessionSnapshot { events: readonly SessionEvent[]; inheritedEventCount?: number }
type SessionObservation = Disposable & { source: 'live' | 'prepared'; inheritedEventCount?: number } & (
  | { cursor: number; data: { readEvents(start: number, end: number): Promise<readonly SessionEvent[]> } }
  | SessionSnapshot
);
interface SessionQuery {
  listSessions(signal?: AbortSignal): Promise<readonly SessionRecord[]>;
  observeSession?(id: string, options: { projectionMode: 'none'; signal?: AbortSignal }): Promise<SessionObservation>;
  readSession(id: string): Promise<SessionSnapshot>;
  readTitleSnapshots(ids: readonly string[], signal?: AbortSignal): Promise<readonly TitleResult[]>;
}

export interface UsageContext extends ConnectionContext {
  sessionQuery: SessionQuery;
}

const OK_FINISH = new Set(['stop', 'tool-calls', 'max-tokens']);
const KNOWN_FINISH = new Set([...OK_FINISH, 'aborted', 'error', 'content-filter', 'other', 'unknown']);
const DELTA_CHUNKS = new Set(['text-delta', 'reasoning-delta', 'tool-call-delta']);

// 只保留明确认识的错误码；看似合法的自定义码也可能含有账号或请求标识。
const MODEL_ERRORS = new Map([
  ['模型服务限流', 'RATE_LIMIT', 'RATE_LIMITED', 'RATE_LIMIT_ERROR', 'RATE_LIMIT_EXCEEDED', 'TOO_MANY_REQUESTS', '429', 'HTTP_429'],
  ['模型服务配额不足', 'INSUFFICIENT_QUOTA', 'QUOTA_EXCEEDED', 'BILLING_ERROR', '402', 'HTTP_402'],
  ['模型服务认证失败', 'AUTH', 'AUTH_ERROR', 'AUTHENTICATION_ERROR', 'UNAUTHORIZED', 'INVALID_API_KEY', '401', 'HTTP_401'],
  ['无权访问模型', 'FORBIDDEN', 'PERMISSION_DENIED', 'PERMISSION_ERROR', '403', 'HTTP_403'],
  ['模型或资源不存在', 'NOT_FOUND', 'NOT_FOUND_ERROR', 'MODEL_NOT_FOUND', '404', 'HTTP_404'],
  ['请求参数有误', 'BAD_REQUEST', 'INVALID_REQUEST', 'INVALID_REQUEST_ERROR', '400', 'HTTP_400', '422', 'HTTP_422'],
  ['请求超出长度限制', 'CONTEXT_LENGTH_EXCEEDED', 'CONTEXT_WINDOW_EXCEEDED', 'REQUEST_TOO_LARGE', '413', 'HTTP_413'],
  ['模型请求超时', 'TIMEOUT', 'REQUEST_TIMEOUT', 'ETIMEDOUT', '408', 'HTTP_408', '504', 'HTTP_504'],
  ['网络连接异常', 'NETWORK', 'NETWORK_ERROR', 'CONNECTION_ERROR', 'ECONNRESET', 'ECONNREFUSED', 'ENOTFOUND'],
  ['模型服务繁忙', 'OVERLOADED', 'OVERLOADED_ERROR', 'SERVICE_UNAVAILABLE', '503', 'HTTP_503', '529', 'HTTP_529'],
  ['模型服务异常', 'SERVER', 'SERVER_ERROR', 'INTERNAL_ERROR', 'INTERNAL_SERVER_ERROR', 'API_ERROR', '500', 'HTTP_500', '502', 'HTTP_502'],
  ['请求已中断', 'ABORTED', 'CANCELLED', 'CANCELED'],
].flatMap(([summary, ...codes]) => codes.map(code => [code, summary] as const)));

function modelFailure(failure: FinishReason['failure']) {
  if (!failure) return;
  const { code } = failure;
  if (typeof code === 'string' && /^[A-Za-z0-9_-]{1,40}$/.test(code)) {
    const error = MODEL_ERRORS.get(code.toUpperCase().replaceAll('-', '_'));
    if (error) return { code, error };
  }
  return { error: '模型请求失败' };
}

function sessionReadFailure(error: unknown) {
  if (error instanceof SyntaxError) return '会话记录格式异常';
  switch ((error as { code?: unknown } | null)?.code) {
    case 'ENOENT': return '会话记录不存在';
    case 'EACCES':
    case 'EPERM': return '没有读取会话记录的权限';
    case 'ETIMEDOUT': return '读取会话记录超时';
    default: return '会话记录读取失败';
  }
}

/** 与 dsh-llm 的 assistantStreamFirstTokenTime 同义：首个非空增量的时间。 */
export function firstTokenTime(stream: readonly StreamRecord[]) {
  for (const record of stream) {
    if (record.type === 'chunk') {
      if (DELTA_CHUNKS.has(record.chunk?.type)) return record.time;
      continue;
    }
    if (record.type === 'tool-call-chunks' && record.name !== undefined) return record.time0;
    const members = record.type === 'tool-call-chunks' ? record.args : record.texts;
    if (!members) continue;
    let time = record.time0;
    for (let index = 0; index < members.length; index++) {
      if (index > 0) time += record.dt[index - 1];
      if (members[index] !== '') return time;
    }
  }
  return undefined;
}

function lastChunk(stream: readonly StreamRecord[], type: string) {
  return stream.findLast((record): record is ChunkRecord => record.type === 'chunk' && record.chunk?.type === type);
}

interface StepState {
  stepStart?: number;
  attemptStart?: number;
  retry?: boolean;
}

function elapsed(start: number | undefined, end: number) {
  if (start !== undefined && end >= start && Number.isFinite(end - start)) return end - start;
  return undefined;
}

/** fork 继承事件只恢复路由；失败或被重试的 `assistant/attempt` 也记为调用。 */
export function extractCalls(sessionId: string, events: readonly SessionEvent[], inherited = 0): UsageCall[] {
  const calls: UsageCall[] = [];
  const steps = new Map<string, StepState>();
  let route: { provider?: string; model?: string; effort?: string } = {};
  events.forEach((event, index) => {
    const data = event.data ?? {};
    if (event.type === 'model/selection' || event.type === 'request/header') {
      const config = event.type === 'model/selection' ? data : data.header?.config;
      if (config) route = { provider: config.provider, model: config.model, effort: config.reasoningEffort };
      return;
    }
    if (index < inherited) return;
    const key = Number.isSafeInteger(data.turn) && Number.isSafeInteger(data.step) ? `${data.turn}.${data.step}` : undefined;
    const state = key ? steps.get(key) : undefined;
    switch (event.type) {
      case 'step/start':
        if (key) steps.set(key, { stepStart: event.time, attemptStart: event.time });
        return;
      case 'llm/retry-started':
        // llm/retry 只表示计划重试，可能在退避期间被取消。
        if (key) steps.set(key, { ...state, attemptStart: event.time, retry: true });
        return;
      case 'assistant/message':
      case 'assistant/attempt':
        break;
      default:
        return;
    }
    const stream = data.stream ?? [];
    const usage = data.usage;
    const streamed = lastChunk(stream, 'usage')?.chunk.usage;
    const finishRecord = lastChunk(stream, 'finish');
    const reason = finishRecord?.chunk.reason;
    const source = data.message?.source?.kind === 'model' ? data.message.source : undefined;
    const first = firstTokenTime(stream);
    const end = finishRecord?.time ?? event.time;
    const input = usage?.inputTokens ?? streamed?.inputTokens ?? 0;
    const output = usage?.outputTokens ?? streamed?.outputTokens ?? 0;
    const cacheRead = usage?.cacheReadTokens ?? streamed?.cacheReadTokens ?? 0;
    const cacheWrite = usage?.cacheWriteTokens ?? streamed?.cacheWriteTokens ?? 0;
    const message = event.type === 'assistant/message';
    const finish = data.interrupted ? 'aborted' : reason?.kind ?? (message ? 'stop' : 'error');
    const ok = message && OK_FINISH.has(finish);
    const terminal = message || finish === 'aborted';
    let outcome: UsageCall['outcome'];
    if (finish === 'aborted') outcome = 'aborted';
    else if (ok && state?.retry) outcome = 'recovered';
    else if (message && !ok && (finish === 'error' || reason?.failure)) outcome = 'failed';
    if (key) {
      if (terminal || state?.stepStart === undefined) steps.delete(key);
      else steps.set(key, { stepStart: state.stepStart });
    }
    calls.push({
      id: `${sessionId}:${event.seq ?? `#${index}`}`,
      time: event.time,
      session: sessionId,
      turn: data.turn,
      step: data.step,
      provider: source?.provider ?? route.provider ?? 'unknown',
      model: source?.model ?? route.model ?? 'unknown',
      effort: route.effort,
      input, output, cacheRead, cacheWrite,
      reasoning: usage?.reasoningTokens ?? streamed?.reasoningTokens ?? 0,
      total: usage?.totalTokens ?? streamed?.totalTokens ?? input + output + cacheRead + cacheWrite,
      ttft: first !== undefined && first <= end ? elapsed(state?.attemptStart, first) : undefined,
      duration: elapsed(state?.attemptStart, end),
      stepDuration: terminal ? elapsed(state?.stepStart, end) : undefined,
      retry: state?.retry,
      outcome,
      finish: KNOWN_FINISH.has(finish) ? finish : 'unknown',
      ok,
      ...modelFailure(reason?.failure),
    });
  });
  return calls;
}

// 两次轮询间可能发生「重开又关闭」，没有变更版本可查，定期复核已结束的会话。
const ENDED_CACHE_TTL = 5 * 60_000;
interface CachedSession { createdAt: number; loadedAt: number; rows: UsageCall[]; title?: string; live: boolean }

/** 复用一次官方观察；与宿主 foldSessionTitle 一样只取最后一次 session/title。 */
async function readUsage(query: SessionQuery, record: SessionRecord, signal?: AbortSignal) {
  const id = record.header.id;
  if (!query.observeSession) {
    const snapshot = await query.readSession(id);
    return { rows: extractCalls(id, snapshot.events, snapshot.inheritedEventCount), live: record.live };
  }
  const snapshot = await query.observeSession(id, { projectionMode: 'none', signal });
  try {
    const { inheritedEventCount } = snapshot;
    // 0.3 的 live data 会继续增长，观察游标是最后一条事件的序号而非开区间终点。
    const events = 'data' in snapshot ? await snapshot.data.readEvents(0, snapshot.cursor + 1) : snapshot.events;
    signal?.throwIfAborted();
    const title = events.findLast(event => event.type === 'session/title')?.data?.title;
    return { rows: extractCalls(id, events, inheritedEventCount), title, live: snapshot.source === 'live' };
  } finally {
    snapshot[Symbol.dispose]();
  }
}

/** 每轮只保留本轮成功读取的已结束会话，移除、跳过、重新活跃均会失效。 */
export function createUsageCollector(sessionQuery: SessionQuery, now = () => Date.now()) {
  let cache = new Map<string, CachedSession>();
  return async function collect(signal?: AbortSignal, onProgress?: (done: number, total: number) => void): Promise<UsageSnapshot> {
    const startedAt = now();
    const records = await sessionQuery.listSessions(signal);
    const retained = new Map<string, CachedSession>();
    const sessions: UsageSession[] = [];
    const calls: UsageCall[] = [];
    const skipped: UsageSnapshot['skipped'] = [];
    let done = 0;
    for (const record of records) {
      onProgress?.(done++, records.length);
      const { header } = record;
      if (record.formatStatus === 'migration-required') {
        skipped.push({ id: header.id, reason: 'migration-required' });
        continue;
      }
      let entry = record.live ? undefined : cache.get(header.id);
      if (!entry || entry.createdAt !== header.createdAt || startedAt < entry.loadedAt || startedAt - entry.loadedAt >= ENDED_CACHE_TTL) {
        try {
          const result = await readUsage(sessionQuery, record, signal);
          entry = { createdAt: header.createdAt, loadedAt: now(), ...result };
        } catch (error) {
          signal?.throwIfAborted();
          skipped.push({ id: header.id, reason: sessionReadFailure(error) });
          continue;
        }
      }
      if (!record.live && !entry.live) retained.set(header.id, entry);
      sessions.push({
        id: header.id, cwd: header.cwd, createdAt: header.createdAt, parent: header.parentSession,
        subagent: header.origin === 'subagent', live: entry.live, title: entry.title,
      });
      for (const call of entry.rows) calls.push(call);
    }
    signal?.throwIfAborted();
    if (!sessionQuery.observeSession) {
      const titles = await sessionQuery.readTitleSnapshots(sessions.map(session => session.id), signal);
      const byId = new Map(titles.filter(result => result.status === 'fulfilled').map(result => [result.sessionId, result.value.title?.title]));
      for (const session of sessions) session.title = byId.get(session.id);
    }
    onProgress?.(records.length, records.length);
    cache = retained;
    calls.sort((a, b) => a.time - b.time);
    return { generatedAt: now(), cursor: startedAt - CURSOR_MARGIN, sessions, calls, skipped };
  };
}

// 调用时间取自事件写入时刻；汇总开始前后刚写入的事件可能略早于开始时刻，留足余量。
const CURSOR_MARGIN = 5 * 60_000;
// 两次后台重读的最小间隔：live 会话每次都要整段解压，不能跟着轮询频率跑。
const REFRESH_INTERVAL = 10_000;
// 覆盖慢速轮询期间并发的快速刷新，超出此窗口的客户端重新取全量。
const CURSOR_HISTORY = 12;

/** 比对浏览器会保留的整个有序前缀。缓存命中时可按引用跳过，重读时比较实际传输字段。 */
function compatibleHistory(previous: UsageSnapshot, next: UsageSnapshot) {
  if (next.cursor < previous.cursor) return false;
  let index = 0;
  while (index < previous.calls.length && previous.calls[index].time < previous.cursor) {
    const old = previous.calls[index];
    const current = next.calls[index];
    if (old !== current && JSON.stringify(old) !== JSON.stringify(current)) return false;
    index++;
  }
  return index === next.calls.length || next.calls[index].time >= previous.cursor;
}

class IndexUnavailable extends Error {}

/**
 * 冷启动需逐个解压全部会话日志，可能远超代理的请求超时（Cloudflare 524）。
 * 因此汇总只在后台跑一份，所有请求共用；请求本身立即返回最近一次快照，
 * 首次汇总未完成时返回空快照与进度。有效游标只回传其对应时刻及之后的调用。
 */
export function createUsageIndex(collect: ReturnType<typeof createUsageCollector>, now = () => Date.now()) {
  let epoch = crypto.randomUUID();
  const cursors: number[] = [];
  let latest: UsageSnapshot | undefined;
  let running: Promise<void> | undefined;
  let lastFinished = -Infinity;
  let progress = { done: 0, total: 0 };
  let lastError: IndexUnavailable | undefined;

  function refresh() {
    const time = now();
    if (running || (time >= lastFinished && time - lastFinished < REFRESH_INTERVAL)) return running;
    running = collect(undefined, (done, total) => { progress = { done, total }; })
      .then(snapshot => {
        if (latest && !compatibleHistory(latest, snapshot)) {
          epoch = crypto.randomUUID();
          cursors.length = 0;
        }
        cursors.push(snapshot.cursor);
        if (cursors.length > CURSOR_HISTORY) cursors.shift();
        latest = { ...snapshot, epoch };
        lastError = undefined;
      })
      .catch(() => { lastError = new IndexUnavailable('使用分析索引暂不可用'); })
      // 汇总可能长于轮询间隔。先让等待中的客户端读到新快照，不立刻启动下一轮。
      .finally(() => { lastFinished = now(); running = undefined; });
    return running;
  }

  return {
    refresh,
    /** 立即返回，不等待汇总；同一索引实例下 `since` 有效时只回传增量。 */
    snapshot({ since, from }: { since?: number; from?: string } = {}): UsageSnapshot {
      void refresh();
      if (!latest) {
        if (lastError !== undefined) throw lastError;
        return { generatedAt: now(), cursor: 0, epoch, sessions: [], calls: [], skipped: [], indexing: { ...progress } };
      }
      const snapshot = { ...latest, ...(running && { refreshing: true }), ...(lastError !== undefined && { stale: true }) };
      if (from !== epoch || since === undefined || !cursors.includes(since)) return snapshot;
      return { ...snapshot, since, calls: snapshot.calls.filter(call => call.time >= since) };
    },
  };
}

/** 保持 Connection 的默认鉴权，不改用未鉴权的 webServer 路径。 */
export function registerUsageRoute(ctx: UsageContext) {
  const index = createUsageIndex(createUsageCollector(ctx.sessionQuery));
  ctx.connection.fetch.register({
    path: USAGE_PATH,
    methods: ['GET'],
    requestBody: 'buffered',
    fetch: async request => {
      const query = new URL(request.url).searchParams;
      const since = query.has('since') ? Number(query.get('since')) : undefined;
      const headers = { 'cache-control': 'no-store' };
      try {
        const snapshot = index.snapshot({ since, from: query.get('epoch') ?? undefined });
        return Response.json(snapshot, { headers });
      } catch (error) {
        if (!(error instanceof IndexUnavailable)) throw error;
        return Response.json({ error: error.message }, { status: 503, headers });
      }
    },
  });
}
