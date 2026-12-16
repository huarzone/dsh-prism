import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { element, fakeReact, render, type RegisteredRoute } from './fixtures.mts';

import { USAGE_PATH, createUsageCollector, extractCalls, firstTokenTime, registerUsageRoute } from '../dist/usage/server.mjs';
import * as server from '../dist/index.mjs';

const require = createRequire(import.meta.url);
const { USAGE_ROUTE, analyze, rangeWindow, percentile, formatCount, formatMs, createUsageView } = require('../dist/usage/view.cjs');

const finish = (time: number, kind: string, failure?: { message: string; code: string }) => ({ type: 'chunk' as const, time, chunk: { type: 'finish', reason: failure ? { kind, failure } : { kind } } });
const usage = (time: number, value: Record<string, number>) => ({ type: 'chunk' as const, time, chunk: { type: 'usage', usage: value } });

// Shapes copied from a real session log: one successful step, then a rate-limited attempt and its retry.
function sampleEvents() {
  return [
    { type: 'model/selection', seq: 1, time: 900, data: { provider: 'openai', model: 'gpt-x' } },
    { type: 'step/start', seq: 2, time: 1000, data: { turn: 1, step: 1 } },
    { type: 'request/header', seq: 3, time: 1001, data: { header: { config: { provider: 'openai', model: 'gpt-x', reasoningEffort: 'high' } }, reason: 'initial' } },
    { type: 'assistant/message', seq: 4, time: 4700, data: {
      turn: 1, step: 1,
      message: { role: 'assistant', source: { kind: 'model', provider: 'openai', model: 'gpt-x' } },
      usage: { inputTokens: 3, outputTokens: 11, totalTokens: 6051, cacheWriteTokens: 6037 },
      stream: [
        { type: 'chunk', time: 3300, chunk: { type: 'block-start', index: 0, blockType: 'text' } },
        { type: 'text-chunks', time0: 3335, index: 0, dt: [10, 1], texts: ['', '你好', '！'] },
        usage(4690, { inputTokens: 3, outputTokens: 11, totalTokens: 6051, cacheWriteTokens: 6037 }),
        finish(4690, 'stop'),
      ],
    } },
    { type: 'step/start', seq: 5, time: 5000, data: { turn: 1, step: 2 } },
    { type: 'assistant/attempt', seq: 6, time: 5600, data: { turn: 1, step: 2, stream: [
      usage(5599, { inputTokens: 0, outputTokens: 0, totalTokens: 0 }),
      finish(5600, 'error', { message: 'Rate limit reached', code: 'RATE_LIMIT' }),
    ] } },
    { type: 'llm/retry', seq: 7, time: 5601, data: { turn: 1, step: 2, retry: 1 } },
    { type: 'llm/retry-started', seq: 8, time: 6100, data: { turn: 1, step: 2, retry: 1 } },
    { type: 'assistant/message', seq: 9, time: 9100, data: {
      turn: 1, step: 2,
      message: { role: 'assistant', source: { kind: 'model', provider: 'openai', model: 'gpt-x' } },
      usage: { inputTokens: 20, outputTokens: 40, cacheReadTokens: 6000, reasoningTokens: 12 },
      stream: [{ type: 'tool-call-chunks', time0: 7100, index: 0, dt: [], id: 't', name: 'bash', args: ['{}'] }, finish(9090, 'tool-calls')],
    } },
  ] as const;
}

test('firstTokenTime matches dsh-llm: first non-empty delta, or a named tool call', () => {
  assert.equal(firstTokenTime([{ type: 'text-chunks', time0: 10, dt: [5, 5], texts: ['', '', 'a'] }]), 20);
  assert.equal(firstTokenTime([{ type: 'tool-call-chunks', time0: 7, dt: [], name: 'x', args: [] }]), 7);
  assert.equal(firstTokenTime([{ type: 'chunk', time: 3, chunk: { type: 'usage' } }]), undefined);
});

test('extractCalls turns messages and failed attempts into call rows with tokens, TTFT and latency', () => {
  const calls = extractCalls('s1', sampleEvents());
  assert.equal(calls.length, 3);
  const [first, failed, retried] = calls;
  assert.deepEqual(
    { model: first.model, effort: first.effort, input: first.input, output: first.output, cacheWrite: first.cacheWrite, total: first.total, ttft: first.ttft, duration: first.duration, ok: first.ok },
    { model: 'gpt-x', effort: 'high', input: 3, output: 11, cacheWrite: 6037, total: 6051, ttft: 2345, duration: 3690, ok: true },
  );
  assert.equal(failed.ok, false);
  assert.equal(failed.code, 'RATE_LIMIT');
  assert.match(failed.error ?? '', /限流/);
  assert.equal(failed.duration, 600);
  assert.equal(failed.ttft, undefined);
  // The retry is timed from llm/retry-started, not from the original step start.
  assert.equal(retried.ttft, 1000);
  assert.equal(retried.duration, 2990);
  assert.equal(retried.finish, 'tool-calls');
  assert.equal(retried.total, 6060, 'missing totalTokens falls back to the disjoint bucket sum');
  assert.equal(retried.reasoning, 12);
});

test('failure details only expose known codes and fixed summaries, never upstream text or identifiers', () => {
  const message = 'private user text; private-token at /private/logs/request-id';
  const calls = extractCalls('s', ['SERVER', 'TIMEOUT', '429', 'invalid_api_key', 'PRIVATE_ACCOUNT_123', 'private/code'].map((code, index) => ({
    type: 'assistant/message', time: index + 1,
    data: { stream: [finish(index + 1, index === 5 ? 'private-reason' : 'error', { code, message })] },
  })));
  assert.doesNotMatch(JSON.stringify(calls), /private|request-id/i);
  assert.deepEqual(calls.map(row => row.code), ['SERVER', 'TIMEOUT', '429', 'invalid_api_key', undefined, undefined]);
  assert.match(calls[0].error ?? '', /服务/);
  assert.match(calls[1].error ?? '', /超时/);
  assert.match(calls[2].error ?? '', /限流/);
  assert.match(calls[3].error ?? '', /认证|鉴权/);
  assert.equal(calls[4].error, '模型请求失败');
  assert.ok(calls.every(row => !row.ok && row.outcome === 'failed'));
});

test('partial message usage supplements missing fields from the stream without replacing zeroes', () => {
  const stream = [usage(10, { inputTokens: 4, outputTokens: 5, cacheReadTokens: 6, cacheWriteTokens: 7, reasoningTokens: 3, totalTokens: 22 })];
  const [partial, zero] = extractCalls('s', [
    { type: 'assistant/message', time: 10, data: { usage: { inputTokens: 0 }, stream } },
    { type: 'assistant/message', time: 10, data: { usage: { cacheReadTokens: 0, reasoningTokens: 0, totalTokens: 0 }, stream } },
  ]);
  assert.deepEqual([partial.input, partial.output, partial.cacheRead, partial.cacheWrite, partial.reasoning, partial.total], [0, 5, 6, 7, 3, 22]);
  assert.deepEqual([zero.input, zero.cacheRead, zero.reasoning, zero.total], [4, 0, 0, 0]);
  assert.ok(partial.id && zero.id && partial.id !== zero.id, 'missing seq and identical timestamps must not collapse rows');
});

test('explicit retries count once per result, distinguish terminal outcomes and preserve both latency clocks', () => {
  const events = sampleEvents();
  const calls = extractCalls('s', [
    ...events,
    { type: 'assistant/attempt', time: 10_000, data: { turn: 2, step: 1 } },
    { type: 'llm/retry', time: 10_001, data: { turn: 2, step: 1 } },
    { type: 'llm/retry-started', time: 10_010, data: { turn: 2, step: 1 } },
    { type: 'assistant/message', time: 10_100, data: { turn: 2, step: 1, stream: [finish(10_100, 'error')] } },
    { type: 'assistant/message', time: 10_100, data: { turn: 2, step: 2, interrupted: true } },
    { type: 'assistant/attempt', time: 10_100, data: { turn: 2, step: 3 } },
  ]);
  assert.equal(new Set(calls.map(call => call.id)).size, calls.length);
  assert.equal(calls[2].id, extractCalls('s', events)[2].id);
  assert.notEqual(calls[2].id, extractCalls('other', events)[2].id);
  assert.deepEqual(calls.map(call => call.outcome), [undefined, undefined, 'recovered', undefined, 'failed', 'aborted', undefined]);
  assert.deepEqual(calls.filter(call => call.retry).map(call => call.time), [9100, 10_100]);
  assert.deepEqual(calls.map(call => call.stepDuration), [3690, undefined, 4090, undefined, undefined, undefined, undefined]);
  const stats = analyze(calls, { start: 0, end: 30_000, step: 10_000 });
  const { failed, retries, recovered, finalFailed, aborted } = stats.kpi;
  assert.deepEqual({ failed, retries, recovered, finalFailed, aborted }, { failed: 5, retries: 2, recovered: 1, finalFailed: 1, aborted: 1 });
  assert.deepEqual(stats.duration, { count: 2, p50: 2990, p95: 3690 });
  assert.deepEqual(stats.stepDuration, { count: 2, p50: 3690, p95: 4090 });
  assert.equal(stats.series[0].ttftP50, 1000);
  assert.equal(stats.series[0].ttftP95, 2345);
  assert.equal(stats.series[1].ttftP50, undefined);
  assert.equal(stats.series[2].ttftP95, undefined);
  assert.equal(stats.points[1].call, calls[2]);
});

test('only started retries count; failed attempts, scheduled retries and cancellations are not recoveries', () => {
  const data = { turn: 1, step: 1 };
  const calls = extractCalls('s', [
    { type: 'step/start', time: 1, data },
    { type: 'assistant/attempt', time: 2, data },
    { type: 'assistant/message', time: 3, data },
    { type: 'step/start', time: 4, data },
    { type: 'assistant/attempt', time: 5, data },
    { type: 'llm/retry-started', time: 6, data },
    { type: 'assistant/attempt', time: 7, data },
    { type: 'llm/retry', time: 8, data },
    { type: 'assistant/message', time: 9, data: { ...data, interrupted: true } },
  ]);
  const stats = analyze(calls, { start: 0, end: 10, step: 10 });
  assert.equal(stats.kpi.retries, 1);
  assert.equal(stats.kpi.recovered, 0);
  assert.equal(stats.kpi.aborted, 1);
  assert.equal(stats.kpi.finalFailed, 0);
  assert.deepEqual(stats.stepDuration, { count: 1, p50: 2, p95: 2 });
  assert.equal(stats.duration.count, 0, 'the second call has no measured attempt start');
});

test('retry evidence and timers cannot cross turns, steps, repeated starts, missing keys or a fork boundary', () => {
  const data = { turn: 1, step: 1 };
  const events = [
    { type: 'step/start', time: 1, data },
    { type: 'assistant/attempt', time: 2, data },
    { type: 'llm/retry-started', time: 3, data },
    { type: 'assistant/message', time: 4, data: { turn: 1, step: 2 } },
    { type: 'assistant/message', time: 5, data: { turn: 2, step: 1 } },
    { type: 'step/start', time: 6, data },
    { type: 'assistant/message', time: 7, data },
    { type: 'assistant/message', time: 8, data },
    { type: 'llm/retry-started', time: 9 },
    { type: 'assistant/message', time: 10 },
  ];
  const calls = extractCalls('s', events);
  assert.ok(calls.every(call => !call.outcome && !call.retry));
  assert.deepEqual(calls.map(call => call.duration), [1, undefined, undefined, 1, undefined, undefined]);
  const [child] = extractCalls('fork', [...events.slice(0, 3), { type: 'assistant/message', time: 11, data }], 3);
  assert.equal(child.duration, undefined);
  assert.equal(child.outcome, undefined);
  assert.ok(!child.retry);
});

test('fork-inherited events restore routing but are not counted twice', () => {
  const events = sampleEvents();
  assert.equal(extractCalls('fork', events, 4).length, 2);
  assert.equal(extractCalls('fork', events, 4)[0].model, 'gpt-x');
});

test('interrupted messages are reported as aborted, not successful', () => {
  const events = sampleEvents().map((event, index) => index === 3 ? { ...event, data: { ...event.data, interrupted: true } } : event);
  const [first] = extractCalls('s', events);
  assert.equal(first.finish, 'aborted');
  assert.equal(first.ok, false);
});

type SessionQuery = Parameters<typeof createUsageCollector>[0];

function fakeQuery(overrides: Partial<SessionQuery> = {}): SessionQuery & { reads: string[] } {
  const reads: string[] = [];
  return {
    reads,
    async listSessions() {
      return [
        { header: { id: 'done', cwd: '/w', createdAt: 1, origin: 'subagent', parentSession: 'live' }, live: false, persisted: true },
        { header: { id: 'live', cwd: '/w', createdAt: 2 }, live: true, persisted: true },
        { header: { id: 'broken', createdAt: 3 }, live: false, persisted: true },
        { header: { id: 'old', createdAt: 4 }, live: false, persisted: true, formatStatus: 'migration-required' },
      ];
    },
    async readSession(id: string) {
      reads.push(id);
      if (id === 'broken') throw new Error('corrupt log');
      return { session: {}, inheritedEventCount: 0, events: sampleEvents() };
    },
    async readTitleSnapshots(ids: readonly string[]) {
      return ids.map(id => (id === 'live'
        ? { sessionId: id, status: 'fulfilled', value: { session: {}, title: { title: '主会话' } } }
        : { sessionId: id, status: 'rejected', reason: new Error('x') }));
    },
    ...overrides,
  };
}

test('collector reads every session once, re-reads only live ones, and isolates unreadable logs', async () => {
  const query = fakeQuery();
  const collect = createUsageCollector(query);
  const first = await collect();
  assert.equal(first.calls.length, 6);
  assert.deepEqual(first.sessions.map(s => [s.id, s.subagent, s.title]), [['done', true, undefined], ['live', false, '主会话']]);
  assert.deepEqual(first.skipped.map(s => s.id), ['broken', 'old']);
  assert.equal(first.skipped[0].reason, '会话记录读取失败');
  await collect();
  assert.deepEqual(query.reads, ['done', 'live', 'broken', 'live', 'broken']);
  assert.ok(first.calls.every((call, index, all) => index === 0 || all[index - 1].time <= call.time));
});

test('unreadable sessions expose only safe categories and preserve the migration marker', async () => {
  const query = fakeQuery({
    async readSession(id) {
      if (id === 'broken') throw 'private text';
      throw Object.assign(new Error('private path /private/log'), { code: id === 'live' ? 'ENOENT' : 'EACCES' });
    },
  });
  const { skipped } = await createUsageCollector(query)();
  assert.doesNotMatch(JSON.stringify(skipped), /private/);
  assert.match(skipped[0].reason, /权限/);
  assert.match(skipped[1].reason, /不存在|未找到/);
  assert.equal(skipped[2].reason, '会话记录读取失败');
  assert.equal(skipped[3].reason, 'migration-required');
});

test('cold index failures return a safe non-cacheable response rather than throwing into host logs', async () => {
  const query = fakeQuery({ async listSessions() { throw new Error('private path /private/log'); } });
  let route!: RegisteredRoute;
  registerUsageRoute({ connection: { fetch: { register(value: RegisteredRoute) { route = value; } } }, sessionQuery: query });
  const request = () => route.fetch(new Request('http://x/api/horizon.usage'));
  assert.equal((await request()).status, 200);
  await new Promise<void>(resolve => setImmediate(resolve));
  const failure = await request();
  assert.equal(failure.status, 503);
  assert.equal(failure.headers.get('cache-control'), 'no-store');
  assert.doesNotMatch(await failure.text(), /private/);
});

test('route answers immediately while the first index is still building, then serves the cached snapshot', async () => {
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const recent = Date.now() - 60_000;
  const query = fakeQuery({
    async readSession(id: string) {
      await gate;
      query.reads.push(id);
      if (id === 'broken') throw new Error('corrupt log');
      const events = sampleEvents().map(event => event.time >= 5000 ? { ...event, time: recent + event.time } : event);
      return { session: {}, inheritedEventCount: 0, events };
    },
  });
  let route!: RegisteredRoute;
  registerUsageRoute({ connection: { fetch: { register: (value: RegisteredRoute) => { route = value; } } }, sessionQuery: query });
  const request = () => route.fetch(new Request('http://x/api/horizon.usage'));
  const [first, second] = await Promise.all([request(), request()]);
  const pending = await first.json();
  assert.equal(first.status, 200, 'a cold index must not hold the request open');
  assert.deepEqual(pending.calls, []);
  assert.ok(pending.indexing, 'the response says indexing is still in progress');
  assert.equal((await second.json()).indexing.total, pending.indexing.total);
  release();
  let ready;
  for (let attempt = 0; attempt < 50 && !(ready && !ready.indexing); attempt++) {
    await new Promise<void>(resolve => setImmediate(resolve));
    ready = await (await request()).json();
  }
  assert.equal(ready.indexing, undefined);
  assert.equal(ready.calls.length, 6);
  assert.deepEqual(query.reads.filter(id => id === 'done'), ['done'], 'concurrent requests share one background build');
  const since = ready.cursor;
  const incremental = await (await route.fetch(new Request(`http://x/api/horizon.usage?since=${since}&epoch=${ready.epoch}`))).json();
  assert.equal(incremental.since, since);
  assert.ok(incremental.calls.length > 0 && incremental.calls.length < ready.calls.length);
  assert.deepEqual(incremental.calls, ready.calls.filter((call: { time: number }) => call.time >= since), 'since returns only calls at or after the cursor');
  const stale = await (await route.fetch(new Request(`http://x/api/horizon.usage?since=0&epoch=other`))).json();
  assert.equal(stale.since, undefined, 'a foreign epoch gets the full snapshot');
  assert.equal(stale.calls.length, 6);
});

test('server registers authenticated owner-only routes through Connection', async t => {
  assert.deepEqual(server.inject, ['connection', 'sessionQuery', 'profileContext']);
  const dir = await mkdtemp(join(tmpdir(), 'prism-usage-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const routes: RegisteredRoute[] = [];
  server.apply({
    connection: { fetch: { register: (route: RegisteredRoute) => routes.push(route) } }, sessionQuery: fakeQuery(),
    profileContext: { dir }, get: () => undefined,
  });
  assert.deepEqual(routes.map(route => route.path), [USAGE_PATH, '/api/horizon.settings', '/api/horizon.background', '/api/horizon.host']);
  assert.ok(routes.every(route => !Object.hasOwn(route, 'auth')), 'Connection default authentication is preserved');
  assert.ok(routes.slice(1).every(route => route.methods.join() === 'GET,POST' && route.requestBody === 'buffered'));
  assert.match(USAGE_PATH.slice(5), /^[A-Za-z0-9_$.-]+$/);
  assert.equal(USAGE_ROUTE, USAGE_PATH.slice(1), 'browser fetches the document-relative form');
  assert.deepEqual(routes[0].methods, ['GET']);
  const response = await routes[0].fetch(new Request('http://x/api/horizon.usage'));
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.equal(response.status, 200);
  assert.equal(typeof registerUsageRoute, 'function');
});

test('range windows bucket today and yesterday on local midnight', () => {
  const now = new Date(2026, 10, 5, 13, 30).getTime();
  const today = rangeWindow('today', now);
  assert.equal(today.start, new Date(2026, 10, 5).getTime());
  assert.equal(today.step, 3_600_000);
  const yesterday = rangeWindow('yesterday', now);
  assert.equal(yesterday.end, today.start);
  assert.equal(yesterday.start, new Date(2026, 10, 4).getTime());
  const all = rangeWindow('all', now, now - 10 * 86_400_000);
  assert.ok((all.end - all.start) / all.step <= 48);
});

test('analyze folds calls into KPIs, stacked buckets, model and error distributions', () => {
  const calls = extractCalls('s1', sampleEvents()).map(call => ({ ...call, time: call.time + 60_000 }));
  const stats = analyze(calls, { start: 0, end: 600_000, step: 60_000 });
  assert.equal(stats.kpi.calls, 3);
  assert.equal(stats.kpi.failed, 1);
  assert.equal(stats.kpi.total, 12_111);
  assert.equal(stats.kpi.reasoning, 12);
  assert.equal(stats.kpi.rpm, 0.3);
  assert.equal(stats.kpi.cacheRate, 6000 / (23 + 6000 + 6037));
  assert.equal(stats.series.length, 10);
  assert.equal(stats.series[1].calls, 3);
  assert.equal(stats.series[1].input + stats.series[1].cacheRead + stats.series[1].cacheWrite + stats.series[1].output, 12_111);
  assert.deepEqual(stats.errors.map(error => [error.code, error.count]), [['RATE_LIMIT', 1]]);
  assert.equal(stats.models.length, 1);
  assert.equal(stats.models[0].ttft.count, 2, 'failed calls do not skew latency');
  assert.equal(stats.ttft.p50, 1000);
  assert.equal(stats.histogram.reduce((sum, bin) => sum + bin.duration, 0), 2);
  assert.equal(analyze(calls, { start: 0, end: 60_000, step: 60_000 }).kpi.calls, 0);
});

test('number helpers', () => {
  assert.equal(percentile([1, 2, 3, 4], 0.5), 2);
  assert.equal(percentile([], 0.5), undefined);
  assert.equal(formatCount(9999), '9,999');
  assert.equal(formatCount(11_438_205), '11.4M');
  assert.equal(formatMs(850), '850 ms');
  assert.equal(formatMs(2506), '2.51 s');
  assert.equal(formatMs(undefined), '—');
});

test('dashboard pieces render handwritten SVG without remote assets', () => {
  const view = createUsageView(fakeReact());
  const calls = extractCalls('s1', sampleEvents());
  const stats = analyze(calls, { start: 0, end: 600_000, step: 60_000 });
  const bars = JSON.stringify(render(view.TokenBars({ series: stats.series, step: 60_000, kpi: stats.kpi })));
  for (const color of ['var(--prism-1)', 'var(--prism-2)', 'var(--prism-3)', 'var(--prism-4)']) assert.ok(bars.includes(color));
  assert.match(bars, /"type":"svg"/);
  const icon = element(view.UsageIcon({ size: 18 }));
  assert.equal(icon.props.width, 18);
  assert.equal(icon.props.stroke, 'currentColor');
  const page = JSON.stringify(render(view.UsagePage()));
  assert.match(page, /使用分析/);
  assert.match(page, /正在汇总/);
  assert.doesNotMatch(page, /https?:\/\//);
});
