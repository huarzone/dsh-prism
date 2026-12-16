/** 使用合成会话和可控时钟，对照完整索引与浏览器合并后的数据。 */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';

import { createUsageCollector, createUsageIndex, extractCalls, registerUsageRoute } from '../dist/usage/server.mjs';
import type { UsageSnapshot } from '../src/usage/contracts.js';
import type { RegisteredRoute } from './fixtures.mts';

const require = createRequire(import.meta.url);
const { mergeUsageSnapshot } = require('../dist/usage/runtime.cjs');
const message = (time: number, totalTokens: number) => ({ type: 'assistant/message', time, data: { usage: { totalTokens } } });
const cursorOf = (snapshot: UsageSnapshot) => ({ since: snapshot.cursor, from: snapshot.epoch });

function sessionFixture() {
  const log = {
    listed: true, live: false, formatStatus: 'current', broken: false, createdAt: 1,
    events: [message(1000, 1)], reads: 0, lists: 0, now: 1_000_000,
  };
  const query = {
    async listSessions() {
      log.lists++;
      return log.listed ? [{ header: { id: 's', createdAt: log.createdAt }, live: log.live, formatStatus: log.formatStatus }] : [];
    },
    async readSession() {
      log.reads++;
      if (log.broken) throw new Error('broken');
      return { events: log.events };
    },
    async readTitleSnapshots() { return []; },
  };
  const now = () => log.now;
  const collect = createUsageCollector(query, now);
  return { log, query, collect, index: createUsageIndex(collect, now) };
}

test('one disposable observation supplies calls and the last title, with no second log scan', async () => {
  const { query, log } = sessionFixture();
  let leases = 0, releases = 0, titles = 0;
  const progress: number[] = [];
  const collect = createUsageCollector({
    ...query,
    async observeSession(id, options) {
      leases++;
      assert.equal(id, 's');
      assert.equal(options.projectionMode, 'none');
      return {
        source: log.live ? 'live' : 'prepared', inheritedEventCount: 1,
        events: [message(1, 12), { type: 'session/title', time: 2, data: { title: 'old' } }, message(3, 20),
          { type: 'session/title', time: 4, data: { title: `snapshot ${leases}` } }],
        [Symbol.dispose]() { releases++; },
      };
    },
    async readTitleSnapshots() { titles++; return []; },
  });
  const first = await collect(undefined, done => progress.push(done));
  assert.deepEqual(first.calls.map(row => row.total), [20]);
  assert.equal(first.sessions[0].title, 'snapshot 1');
  assert.equal((await collect()).sessions[0].title, 'snapshot 1');
  log.live = true;
  assert.equal((await collect()).sessions[0].title, 'snapshot 2');
  assert.deepEqual([log.reads, titles, leases, releases], [0, 0, 2, 2]);
  assert.equal(progress.at(-1), 1);
});

test('0.3 reads the exact observation from session data, including empty cuts, and releases on rejection', async () => {
  const { query, log } = sessionFixture();
  log.live = true;
  const ranges: number[][] = [];
  let cursor = 2, releases = 0;
  const observed = [message(1, 50), { type: 'session/title', time: 2, data: { title: 'current' } }, message(3, 20), message(4, 100)];
  const collect = createUsageCollector({ ...query, async observeSession() {
    return {
      source: 'live', cursor, inheritedEventCount: 1,
      get events(): never { throw new Error('legacy synchronous event access'); },
      data: { async readEvents(start: number, end: number) {
        ranges.push([start, end]);
        if (cursor === 1) throw new Error('unavailable');
        return observed.slice(start, end);
      } },
      [Symbol.dispose]() { releases++; },
    };
  } });
  const full = await collect();
  assert.deepEqual(full.calls.map(row => row.total), [20]);
  assert.equal(full.sessions[0].title, 'current');
  cursor = -1;
  assert.deepEqual((await collect()).calls, []);
  cursor = 1;
  assert.equal((await collect()).skipped.length, 1);
  assert.deepEqual(ranges, [[0, 3], [0, 0], [0, 2]]);
  assert.equal(releases, 3);
  assert.equal(log.reads, 0);
});

test('failed observation is released and never cached as an empty success', async () => {
  const { query } = sessionFixture();
  let released = 0;
  const collect = createUsageCollector({ ...query,
    async observeSession() {
      return { source: 'prepared', get events() { if (!released) throw new Error('bad session'); return [message(1, 15)]; },
        [Symbol.dispose]() { released++; } };
    },
  });
  assert.equal((await collect()).skipped.length, 1);
  assert.equal((await collect()).calls[0].total, 15);
  assert.equal(released, 2);
});

test('registering a usage route does not access sessions until the first request', async () => {
  const { log, query } = sessionFixture();
  let route!: RegisteredRoute;
  registerUsageRoute({ connection: { fetch: { register(value: RegisteredRoute) { route = value; } } }, sessionQuery: query });
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.equal(log.lists, 0);
  assert.equal(log.reads, 0);
  await route.fetch(new Request('http://x/api/horizon.usage'));
  assert.equal(log.lists, 1);
});

test('a resumed session never reuses the old ended cache after closing, even after a failed live read', async () => {
  const { log, collect } = sessionFixture();
  await collect();
  await collect();
  assert.equal(log.reads, 1);
  log.live = true;
  log.events.push(message(2000, 2));
  assert.equal((await collect()).calls.length, 2);
  log.live = false;
  assert.equal((await collect()).calls.length, 2);
  log.live = log.broken = true;
  assert.equal((await collect()).skipped.length, 1);
  log.live = log.broken = false;
  log.events.push(message(3000, 3));
  assert.equal((await collect()).calls.length, 3);
  await collect();
  assert.equal(log.reads, 5);
});

test('cache entries expire after missing a live transition or replacing the log under the same id', async () => {
  const { log, collect } = sessionFixture();
  await collect();
  log.createdAt++;
  log.events = [message(2000, 2)];
  assert.equal((await collect()).calls[0].total, 2);
  log.events = [message(3000, 3)];
  log.now += 5 * 60_000;
  assert.equal((await collect()).calls[0].total, 3);
  assert.equal(log.reads, 3);
});

test('old rows deleted, skipped, restored or corrected invalidate the incremental prefix and ended cache', async () => {
  const { log, index } = sessionFixture();
  await index.refresh();
  let previous = index.snapshot();
  const checkFull = async (totals: number[]) => {
    log.now += 10_000;
    await index.refresh();
    const full = index.snapshot();
    const next = index.snapshot(cursorOf(previous));
    assert.equal(next.since, undefined, 'the old cursor is no longer safe');
    assert.deepEqual(mergeUsageSnapshot(previous, next), full);
    assert.deepEqual(full.calls.map(call => call.total), totals);
    previous = full;
  };
  log.listed = false;
  await checkFull([]);
  log.listed = true;
  log.events = [message(1000, 2)];
  await checkFull([2]);
  log.formatStatus = 'migration-required';
  await checkFull([]);
  log.formatStatus = 'current';
  log.events = [message(1000, 3)];
  await checkFull([3]);
  log.live = log.broken = true;
  await checkFull([]);
  log.broken = false;
  await checkFull([3]);
  log.events = [message(1000, 4)];
  await checkFull([4]);
});

test('same-millisecond boundary rows are replaced together; unknown, expired and foreign cursors get full snapshots', async () => {
  let time = 10_000;
  let events = [message(1, 1), message(time, 2), message(time, 3)];
  const collect = async () => ({ generatedAt: time, cursor: time, calls: extractCalls('s', events), sessions: [], skipped: [] });
  const index = createUsageIndex(collect, () => time);
  await index.refresh();
  const previous = index.snapshot();
  events = [message(1, 1), message(time, 4), message(time, 5), message(time, 6)];
  time += 10_000;
  await index.refresh();
  const delta = index.snapshot(cursorOf(previous));
  assert.equal(delta.since, previous.cursor);
  assert.deepEqual(delta.calls.map(call => call.total), [4, 5, 6]);
  assert.deepEqual(mergeUsageSnapshot(previous, delta), index.snapshot());
  for (const since of [time + 1, previous.cursor - 1, NaN, Infinity]) {
    assert.deepEqual(index.snapshot({ since, from: previous.epoch }), index.snapshot());
  }
  for (let i = 0; i < 20; i++) {
    time += 10_000;
    await index.refresh();
  }
  assert.deepEqual(index.snapshot(cursorOf(previous)), index.snapshot());
  const restarted = createUsageIndex(collect, () => time);
  await restarted.refresh();
  assert.deepEqual(restarted.snapshot(cursorOf(index.snapshot())), restarted.snapshot());
});

test('a warm read marks the old snapshot until its single background refresh completes', async () => {
  const { log, index } = sessionFixture();
  await index.refresh(); const ready = index.snapshot();
  log.now += 60_000; log.live = true; log.events.push(message(2_000, 8));
  const waiting = index.snapshot();
  assert.equal(waiting.refreshing, true);
  assert.deepEqual(waiting.calls, ready.calls);
  await index.refresh();
  assert.equal(index.snapshot().refreshing, undefined);
  assert.equal(index.snapshot().calls.length, 2);
});

test('a wall-clock rollback rebuilds with a new epoch instead of freezing the old index', async () => {
  const { log, index } = sessionFixture();
  await index.refresh();
  const previous = index.snapshot();
  log.now -= 60_000;
  log.events.push(message(2000, 2));
  await index.refresh();
  const next = index.snapshot(cursorOf(previous));
  assert.notEqual(next.epoch, previous.epoch);
  assert.equal(next.since, undefined);
  assert.deepEqual(next.calls.map(call => call.total), [1, 2]);
});

test('a refresh failure marks the last good data stale without advancing the cursor or poisoning recovery', async () => {
  let time = 10_000;
  let broken = false;
  const index = createUsageIndex(async () => {
    if (broken) throw new Error('private log path');
    return { generatedAt: time, cursor: time, calls: extractCalls('s', [message(1, 1)]), sessions: [], skipped: [] };
  }, () => time);
  await index.refresh();
  const good = index.snapshot();
  broken = true;
  time += 10_000;
  await index.refresh();
  assert.deepEqual(index.snapshot(), { ...good, stale: true });
  assert.equal(index.snapshot(cursorOf(good)).stale, true);
  assert.ok(!good.stale, 'a previously returned snapshot must not be mutated');
  broken = false;
  time += 10_000;
  await index.refresh();
  assert.ok(!index.snapshot().stale);
  assert.equal(index.snapshot().generatedAt, time);
});
