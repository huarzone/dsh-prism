import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';

import type { UsageCall, UsageSnapshot } from '../src/usage/contracts.js';

const require = createRequire(import.meta.url);
const { mergeUsageSnapshot, startUsagePolling, readPreference, savePreference } = require('../dist/usage/runtime.cjs');

type PollingOptions = Parameters<typeof startUsagePolling>[0];
type Fetcher = NonNullable<PollingOptions['fetcher']>;
type PendingRequest = { url: string; options: RequestInit; resolve: (response: Response) => void };

function fixture(fetcher: Fetcher, { visible = true, interval = 10_000 } = {}) {
  const timers = new Map<number, { fn: () => void; delay: number }>();
  const listeners = new Map<string, () => void>();
  let serial = 0;
  const document: NonNullable<PollingOptions['document']> = {
    visibilityState: visible ? 'visible' : 'hidden',
    addEventListener: (name: string, fn: () => void) => listeners.set(name, fn),
    removeEventListener: (name: string, fn: () => void) => { if (listeners.get(name) === fn) listeners.delete(name); },
  };
  const data: UsageSnapshot[] = [];
  const errors: (string | undefined)[] = [];
  const denied: boolean[] = [];
  const busy: boolean[] = [];
  const poll = startUsagePolling({
    fetcher, document, interval,
    setTimer: (fn, delay) => { const id = ++serial; timers.set(id, { fn, delay }); return id; },
    clearTimer: id => timers.delete(id),
    onData: value => data.push(value), onLoading: value => busy.push(value),
    onError: (value, accessDenied = false) => { errors.push(value); denied.push(accessDenied); },
  });
  return {
    poll, timers, listeners, data, errors, denied, busy,
    visible(value: boolean) { document.visibilityState = value ? 'visible' : 'hidden'; listeners.get('visibilitychange')?.(); },
  };
}
const flush = () => new Promise<void>(resolve => setImmediate(resolve));

const sample: UsageCall = {
  time: 1000, session: 's', provider: 'p', model: 'm', finish: 'stop', ok: true,
  input: 1, output: 2, cacheRead: 0, cacheWrite: 0, reasoning: 0, total: 3,
};
const snapshot = (generatedAt: number): UsageSnapshot => ({ generatedAt, cursor: 0, calls: [], sessions: [], skipped: [] });

test('bad success bodies never enter React or replace a good snapshot and cursor', async () => {
  const good = { ...snapshot(1), cursor: 80, epoch: 'session' };
  const malformed = [
    { calls: [] }, { ...good, calls: [null] }, { ...good, skipped: [{}] },
    { ...good, calls: [{ ...sample, total: null }] }, { ...good, calls: [{ ...sample, model: {} }] },
    { ...good, indexing: { done: 9, total: 2 } }, { ...good, since: 10 },
    { ...good, since: 80, calls: [{ ...sample, time: 50 }] }, { ...good, epoch: '\ud800' },
    { ...good, calls: [{ ...sample, total: -100 }] },
  ];
  const bodies = [good, ...malformed, snapshot(9)];
  const urls: string[] = [];
  const f = fixture(async url => { urls.push(url); return Response.json(bodies.shift()); });
  await flush();
  for (const _ of malformed) {
    await f.poll.refresh();
    assert.deepEqual(f.data, [good]);
    assert.ok(f.errors.at(-1));
  }
  await f.poll.refresh();
  assert.ok(urls.slice(1).every(url => url.endsWith('since=80&epoch=session')));
  assert.equal(f.errors.at(-1), undefined);
  assert.equal(f.data.at(-1)?.generatedAt, 9);
  f.poll.stop();
});

test('a non-text display title falls back to the session id without losing calls', async () => {
  const f = fixture(async () => Response.json({ ...snapshot(1000), calls: [sample], sessions: [{ id: 's', title: { title: 'x' } }] }));
  await flush();
  assert.equal(f.data[0].sessions[0].title, undefined);
  assert.deepEqual(f.data[0].calls, [sample]);
  f.poll.stop();
});

test('deadlines cover stalled headers and bodies, abort only that attempt and permit retry', async () => {
  for (const stalled of ['headers', 'body']) {
    const signals: (AbortSignal | null | undefined)[] = [];
    const f = fixture(async (_, options) => {
      signals.push(options.signal);
      if (signals.length > 1) return Response.json(snapshot(2));
      if (stalled === 'headers') return new Promise<Response>(() => {});
      return new Response(new ReadableStream());
    });
    await flush();
    const [deadline] = f.timers.values();
    assert.ok(deadline && deadline.delay > 0);
    deadline.fn();
    await flush();
    assert.equal(signals[0]?.aborted, true);
    assert.match(f.errors.at(-1) ?? '', /超时/);
    assert.equal(f.busy.at(-1), false);
    await f.poll.refresh();
    assert.equal(signals[1]?.aborted, false);
    assert.equal(f.data[0]?.generatedAt, 2);
    assert.equal(f.timers.size, 1);
    f.poll.stop();
    assert.equal(f.timers.size, 0);
  }
});

test('after the first full snapshot, polling asks only for newer calls and merges them locally', async () => {
  const urls: string[] = [];
  const old = sample;
  const replaced = { ...sample, time: 9000, total: 1 };
  const fresh = { ...sample, time: 9500, total: 2 };
  let count = 0;
  const f = fixture(async url => {
    urls.push(url);
    return ++count === 1
      ? Response.json({ generatedAt: 10_000, cursor: 8000, epoch: 'e1', sessions: [], skipped: [], calls: [old, replaced] })
      : Response.json({ generatedAt: 20_000, cursor: 18_000, epoch: 'e1', since: 8000, sessions: [], skipped: [], calls: [{ ...replaced, total: 5 }, fresh] });
  });
  await flush();
  [...f.timers.values()][0].fn();
  await flush();
  assert.equal(urls[0], 'api/horizon.usage');
  assert.equal(urls[1], 'api/horizon.usage?since=8000&epoch=e1', 'second poll is incremental');
  const merged = f.data[1];
  assert.deepEqual(merged.calls.map(call => [call.time, call.total]), [[1000, sample.total], [9000, 5], [9500, 2]]);
  assert.equal(merged.since, undefined, 'merged snapshot is complete again');
  assert.equal(merged.cursor, 18_000);
  f.poll.stop();
});

test('a server restart (new epoch) replaces the local copy instead of merging', async () => {
  const call: UsageCall = {
    time: 1, session: 's', provider: 'p', model: 'm', finish: 'stop', ok: true,
    input: 1, output: 2, cacheRead: 0, cacheWrite: 0, reasoning: 0, total: 3,
  };
  const local = { generatedAt: 1, cursor: 5, epoch: 'old', sessions: [], skipped: [], calls: [call] };
  const fresh = { generatedAt: 2, cursor: 6, epoch: 'new', since: 5, sessions: [], skipped: [], calls: [{ ...call, time: 7 }] };
  assert.deepEqual(mergeUsageSnapshot(local, fresh).calls, [{ ...call, time: 7 }]);
});

test('while the server is still indexing, polling retries quickly instead of waiting a full interval', async () => {
  let count = 0;
  const f = fixture(async () => ++count === 1
    ? Response.json({ ...snapshot(1), indexing: { done: 3, total: 10 } })
    : Response.json(snapshot(2)));
  await flush();
  assert.equal(f.data.length, 1, 'the indexing snapshot is shown so the page can report progress');
  assert.deepEqual([...f.timers.values()].map(timer => timer.delay), [2000]);
  [...f.timers.values()][0].fn();
  await flush();
  assert.deepEqual([...f.timers.values()].map(timer => timer.delay), [10_000]);
  f.poll.stop();
});

test('a refresh that returned cached data picks up the completed index without waiting another minute', async () => {
  let reads = 0;
  const f = fixture(async () => Response.json({ ...snapshot(++reads), refreshing: reads === 1 }), { interval: 60_000 });
  await flush();
  assert.equal(f.data[0].generatedAt, 1);
  assert.equal([...f.timers.values()][0].delay, 2000);
  [...f.timers.values()][0].fn(); await flush();
  assert.equal(f.data[1].generatedAt, 2);
  assert.equal([...f.timers.values()][0].delay, 60_000);
  f.poll.stop();
});

test('polling coalesces refreshes, pauses hidden, resumes immediately, and cleans up', async () => {
  const requests: PendingRequest[] = [];
  const f = fixture((url, options) => new Promise(resolve => requests.push({ url, options, resolve })));
  assert.equal(requests.length, 1);
  f.poll.refresh();
  f.poll.refresh();
  assert.equal(requests.length, 1, 'pending requests must not overlap');
  requests[0].resolve(Response.json(snapshot(1)));
  await flush();
  assert.equal(f.data.length, 1);
  assert.deepEqual([...f.timers.values()].map(timer => timer.delay), [10_000]);
  assert.equal(requests[0].url, 'api/horizon.usage');
  assert.equal(requests[0].options.cache, 'no-store');
  f.visible(false);
  assert.equal(f.timers.size, 0);
  f.poll.refresh();
  assert.equal(requests.length, 1);
  f.visible(true);
  assert.equal(requests.length, 2);
  f.poll.stop();
  assert.equal(requests[1].options.signal?.aborted, true);
  requests[1].resolve(Response.json(snapshot(2)));
  await flush();
  assert.equal(f.data.length, 1, 'unmounted requests cannot publish stale data');
  assert.equal(f.timers.size, 0);
  assert.equal(f.listeners.size, 0);
});

test('transient refresh failures keep the last good snapshot and incremental cursor', async () => {
  const urls: string[] = [];
  const good = { ...snapshot(1), cursor: 80, epoch: 'valid' };
  const f = fixture(async url => {
    urls.push(url);
    if (urls.length === 1) return Response.json(good);
    if (urls.length === 2) throw new Error('private network diagnostics');
    return new Response('private response', { status: 503 });
  });
  await flush();
  for (const message of [/网络/, /503/]) {
    await f.poll.refresh();
    assert.deepEqual(f.data, [good]);
    assert.match(f.errors.at(-1) ?? '', message);
    assert.equal(f.denied.at(-1), false);
    assert.equal(f.busy.at(-1), false);
    assert.equal(f.timers.size, 1);
    assert.equal(urls.at(-1), 'api/horizon.usage?since=80&epoch=valid');
  }
  f.poll.stop();
});

for (const status of [401, 403]) {
  test(`HTTP ${status} clears incremental state and pauses automatic reads until manual recovery`, async () => {
    const urls: string[] = [];
    const f = fixture(async url => {
      urls.push(url);
      if (urls.length === 1) return Response.json({ ...snapshot(1), cursor: 2000, epoch: 'old', calls: [sample] });
      if (urls.length === 2) return new Response('private response', { status });
      if (urls.length === 3) throw new Error('private network diagnostics');
      return Response.json({ ...snapshot(2), cursor: 3000, epoch: 'new' });
    });
    await flush();
    await f.poll.refresh();
    assert.equal(urls[1], 'api/horizon.usage?since=2000&epoch=old');
    assert.equal(f.denied.at(-1), true);
    assert.ok(f.errors.at(-1)?.includes(String(status)));
    assert.doesNotMatch(f.errors.at(-1) ?? '', /private/);
    assert.equal(f.busy.at(-1), false);
    assert.equal(f.timers.size, 0);
    f.visible(false);
    f.visible(true);
    assert.equal(urls.length, 2);
    await f.poll.refresh();
    assert.equal(f.denied.at(-1), true, 'a network error cannot restore authorization');
    assert.equal(f.timers.size, 0);
    await f.poll.refresh();
    assert.deepEqual(urls.slice(2), ['api/horizon.usage', 'api/horizon.usage']);
    assert.deepEqual(f.data.at(-1)?.calls, []);
    assert.equal(f.errors.at(-1), undefined);
    assert.equal(f.denied.at(-1), false);
    assert.equal(f.timers.size, 1);
    [...f.timers.values()][0].fn();
    await flush();
    assert.equal(urls.at(-1), 'api/horizon.usage?since=3000&epoch=new');
    f.poll.stop();
  });
}

test('a cached snapshot stays visible with a warning until the index refresh succeeds', async () => {
  const cached = { generatedAt: 100, epoch: 'e1', cursor: 80, calls: [{ ...sample, time: 1 }], sessions: [], skipped: [] };
  let recovered = false;
  const f = fixture(async () => Response.json(recovered ? { ...cached, generatedAt: 200 } : { ...cached, stale: true }));
  await flush();
  assert.deepEqual(f.data[0].calls, cached.calls, 'a newly opened page can still use the last good snapshot');
  assert.match(f.errors.at(-1) ?? '', /失败|过期/);
  await f.poll.refresh();
  assert.match(f.errors.at(-1) ?? '', /失败|过期/);
  recovered = true;
  await f.poll.refresh();
  assert.equal(f.data.at(-1)?.generatedAt, 200);
  assert.equal(f.errors.at(-1), undefined);
  f.poll.stop();
});

test('malformed JSON and network failures are visible and allow later retries', async () => {
  let attempt = 0;
  const f = fixture(async () => {
    attempt++;
    if (attempt === 1) return new Response('{', { headers: { 'content-type': 'application/json' } });
    if (attempt === 2) throw new Error('private error body');
    return Response.json(snapshot(3));
  });
  await flush();
  assert.equal(f.data.length, 0);
  assert.equal(typeof f.errors.at(-1), 'string');
  await f.poll.refresh();
  assert.match(f.errors.at(-1) ?? '', /网络/);
  assert.doesNotMatch(f.errors.at(-1) ?? '', /private/);
  await f.poll.refresh();
  assert.equal(f.data[0].generatedAt, 3);
  assert.equal(f.errors.at(-1), undefined);
  f.poll.stop();
});

test('hidden completion does not schedule background reads and resumes with a new snapshot', async () => {
  const requests: PendingRequest[] = [];
  const f = fixture((url, options) => new Promise(resolve => requests.push({ url, options, resolve })));
  f.visible(false);
  requests[0].resolve(Response.json(snapshot(1)));
  await flush();
  assert.equal(f.timers.size, 0);
  f.visible(true);
  assert.equal(requests.length, 2);
  requests[1].resolve(Response.json(snapshot(2)));
  await flush();
  assert.deepEqual(f.data.map(value => value.generatedAt), [1, 2]);
  f.poll.stop();
});

test('initially hidden pages wait for visibility and fetch only once per interval', async () => {
  let calls = 0;
  const f = fixture(async () => { calls++; return Response.json(snapshot(calls)); }, { visible: false, interval: 60_000 });
  assert.equal(calls, 0);
  f.visible(true);
  await flush();
  assert.equal(calls, 1);
  assert.deepEqual([...f.timers.values()].map(timer => timer.delay), [60_000]);
  [...f.timers.values()][0].fn();
  await flush();
  assert.equal(calls, 2);
  f.poll.stop();
});

test('late response from a previous polling instance cannot overwrite a new range snapshot', async () => {
  let resolveOld!: (response: Response) => void;
  const received: UsageSnapshot[] = [];
  const options: PollingOptions = {
    document: { visibilityState: 'visible', addEventListener() {}, removeEventListener() {} },
    interval: 10_000, setTimer: () => 1, clearTimer() {}, onData: value => received.push(value), onError() {}, onLoading() {},
  };
  const old = startUsagePolling({ ...options, fetcher: () => new Promise(resolve => { resolveOld = resolve; }) });
  old.stop();
  const current = startUsagePolling({ ...options, fetcher: async () => Response.json(snapshot(2)) });
  await flush();
  resolveOld(Response.json(snapshot(1)));
  await flush();
  assert.deepEqual(received, [snapshot(2)]);
  current.stop();
});

test('preferences validate stale values and report unavailable browser storage', () => {
  const values = new Map<string, string>();
  const storage: Pick<Storage, 'getItem' | 'setItem'> = {
    getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value),
  };
  const allowed = ['15m', '30m', '1h', '24h'];
  assert.equal(readPreference(storage, 'range', '24h', allowed), '24h');
  assert.equal(savePreference(storage, 'range', '30m'), undefined);
  assert.equal(readPreference(storage, 'range', '24h', allowed), '30m');
  storage.setItem('range', 'obsolete');
  assert.equal(readPreference(storage, 'range', '24h', allowed), '24h');
  const broken = { getItem() { throw new Error('private URL'); }, setItem() { throw new Error('private path'); } };
  const warnings: string[] = [];
  assert.equal(readPreference(broken, 'range', '24h', allowed, (message: string) => warnings.push(message)), '24h');
  const notice = savePreference(broken, 'range', '1h') ?? '';
  assert.match(warnings[0], /无法读取/);
  assert.match(notice, /无法记住/);
  assert.doesNotMatch(warnings[0] + notice, /private/);
});
