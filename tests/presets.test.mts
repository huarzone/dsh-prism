/** 预设的发布资源、切换时序及与用户上传的隔离。只写临时 profile。 */
import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import pkg from '../package.json' with { type: 'json' };
import { createSettingsStore, createSettingsHandlers, createHostControls } from '../dist/settings/server.mjs';
import { click, fakeReact, find, render } from './fixtures.mts';

const require = createRequire(import.meta.url);
const { WALLPAPERS, normalize, mergePatch, activeWallpaper, DEFAULTS } = require('../dist/settings/model.cjs');
const { createSettingsClient, resolveIdentity } = require('../dist/settings/client.cjs');
const { createSettingsPage } = require('../dist/settings/page.cjs');
const { createComponents } = require('../dist/client.cjs');
const storage = { getItem: () => null, setItem() {} };
const tick = () => new Promise<void>(resolve => setImmediate(resolve));
const request = (query: string) => new Request(`http://test/api/horizon.background?${query}`);
const host = createHostControls({ get: () => undefined });
const webp = new Uint8Array(await readFile(join(import.meta.dirname, '../assets/wallpaper.webp')));

test('legacy and unknown selections respect the existing uploaded wallpaper', () => {
  assert.equal(normalize({}).appearance.wallpaper, 'auto');
  assert.equal(activeWallpaper(normalize({})), 'whale');
  const background = {custom: true, type: 'image/webp', rev: 8};
  assert.equal(activeWallpaper(normalize({ background })), 'custom');
  assert.equal(activeWallpaper(normalize({ appearance: { wallpaper: '../odd' }, background })), 'custom');
  assert.equal(activeWallpaper(normalize({ appearance: { wallpaper: 'whale' }, background })), 'whale');
});

test('selecting built-ins, reloading and resetting settings never deletes the uploaded image', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'prism-walls-'));
  t.after(() => rm(dir, { recursive: true }));
  const store = createSettingsStore(dir);
  const saved = await store.saveBackground(webp, 'image/webp');
  assert.ok(saved);
  const before = await readdir(dir);
  const changed = await store.update({ appearance: { wallpaper: 'rain-port' } });
  assert.equal(changed.appearance.wallpaper, 'rain-port');
  const reopened = createSettingsStore(dir);
  assert.equal(activeWallpaper(await reopened.read()), 'rain-port');
  assert.equal(activeWallpaper(await reopened.reset()), 'rain-port');
  const restored = await reopened.update({ appearance: { wallpaper: 'auto' } });
  assert.equal(activeWallpaper(restored), 'custom');
  assert.deepEqual(restored.background, saved.background);
  assert.deepEqual(await readdir(dir), before);
  assert.deepEqual(new Uint8Array((await reopened.readBackground())!.bytes), webp);
  await reopened.update({ appearance: { wallpaper: 'sky-isles' } });
  assert.equal(activeWallpaper((await reopened.saveBackground(webp, 'image/webp'))!), 'custom');
  assert.equal(activeWallpaper(await reopened.clearBackground()), 'whale');
});

test('only named bundled WebP resources load, with tiny thumbnails and no profile fallback', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'prism-assets-'));
  t.after(() => rm(dir, { recursive: true }));
  const store = createSettingsStore(dir), { background } = createSettingsHandlers(store, host);
  await store.saveBackground(webp, 'image/webp');
  for (const query of ['preset=not-found', 'preset=..%2Fwallpaper', 'preset=rain-port&v=1', 'preset=whale&preset=rain-port', 'preset=rain-port&thumb=0', 'preset=', 'thumb=1', 'preset=rain-port&thumb=1&thumb=1']) {
    const response = await background(request(query));
    assert.ok(response.status === 404 || response.status === 400, query);
  }
  const rejected = await background(new Request('http://test/api/horizon.background?preset=rain-port', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ reset: true }),
  }));
  assert.equal(rejected.status, 405);
  assert.ok(await store.readBackground());
  assert.ok(WALLPAPERS.length >= 7);
  const bundle = await readFile(join(import.meta.dirname, '../dist/client.js'), 'utf8');
  const names = new Set<string>();
  for (const { id, name } of WALLPAPERS) {
    assert.ok(name && !names.has(id)); names.add(id);
    for (const thumb of [true, false]) {
      if (id === 'whale' && !thumb) continue;
      const file = `assets/backgrounds/${id}${thumb ? '.thumb' : ''}.webp`;
      assert.ok(pkg.files.includes(file));
      const response = await background(request(`preset=${id}${thumb ? '&thumb=1' : ''}`));
      assert.equal(response.status, 200); assert.equal(response.headers.get('content-type'), 'image/webp');
      assert.match(response.headers.get('cache-control') ?? '', /max-age=\d+/);
      const bytes = await readFile(join(import.meta.dirname, '..', file));
      assert.deepEqual(new Uint8Array(await response.arrayBuffer()), new Uint8Array(bytes));
      assert.equal(bundle.includes(bytes.toString('base64')), false);
      assert.ok(bytes.length < (thumb ? 32000 : 1024 * 1024));
    }
  }
});

test('analysis artwork is packaged, read-only and independent of the uploaded background', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'prism-illustration-'));
  t.after(() => rm(dir, { recursive: true }));
  const store = createSettingsStore(dir), { background } = createSettingsHandlers(store, host);
  await store.saveBackground(webp, 'image/webp');
  for (const theme of ['light', 'dark']) {
    const response = await background(request(`illustration=${theme}`));
    assert.equal(response.status, 200);
    const bytes = new Uint8Array(await response.arrayBuffer());
    const { usageStyles } = require('../dist/usage/view.cjs');
    const selector = theme === 'dark' ? '[data-ds-dark-theme] .prism-usage-page{' : '.prism-usage-page{';
    const rule = usageStyles.split(selector)[1].split('}')[0];
    assert.ok(rule.includes(`api/horizon.background?illustration=${theme}`));
    const file = `assets/usage/lake-${theme}.webp`;
    assert.ok(pkg.files.includes(file));
    assert.deepEqual(bytes, new Uint8Array(await readFile(join(import.meta.dirname, '..', file))));
  }
  for (const value of ['custom', '../light', 'light&v=1', 'dark&preset=paper-lake', 'dark&illustration=light']) {
    assert.equal((await background(request(`illustration=${value}`))).status, 400);
  }
  const response = await background(new Request(request('illustration=light'), {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ reset: true }),
  }));
  assert.equal(response.status, 405);
  assert.deepEqual(new Uint8Array((await store.readBackground())!.bytes), webp);
});

test('picker uses only thumbnails, exposes the current choice and switches back to a retained upload', async () => {
  const React = fakeReact();
  const settings = normalize({ background: { custom: true, rev: 7, type: 'image/webp' } });
  const posts: string[] = [];
  const store = createSettingsClient({storage, fetch: async (path, init) => {
    if (path.startsWith('api/horizon.background?')) return new Response(webp, {headers:{'content-type':'image/webp'}});
    if (init?.method === 'POST') posts.push(path);
    return Response.json({ settings: init?.body ? mergePatch(settings, JSON.parse(String(init.body)).patch) : settings });
  }});
  await store.load();
  const { SettingsPage } = createSettingsPage(React, { store, components: createComponents(React), resolveIdentity });
  const draw = () => { React.reset(); return render(SettingsPage()); };
  const buttons = () => find(draw(), n => n.type === 'button' && !!n.props['data-wallpaper']);
  assert.ok(buttons().length >= 8);
  assert.equal(buttons().find(n => n.props['aria-pressed'])?.props['data-wallpaper'], 'custom');
  const preset = buttons().find(n => n.props['data-wallpaper'] === 'rain-port')!;
  assert.match(String(find(preset, n => n.type === 'img')[0].props.src), /preset=rain-port&thumb=1/);
  click(preset); await store.flush();
  assert.equal(buttons().find(n => n.props['aria-pressed'])?.props['data-wallpaper'], 'rain-port');
  click(buttons().find(n => n.props['data-wallpaper'] === 'custom')!); await store.flush();
  assert.equal(activeWallpaper(store.getSnapshot().settings), 'custom');
  assert.deepEqual(posts, ['api/horizon.settings', 'api/horizon.settings']); store.dispose();
});

test('disabled themes do not fetch full presets; a rejected write restores the previous selection and releases its preview', async () => {
  const requests: string[] = [], revoked: string[] = [];
  let saved = normalize({ appearance: { enabled: false, wallpaper: 'paper-lake' } });
  const store = createSettingsClient({ storage,
    urls: { createObjectURL: () => `blob:${requests.length}`, revokeObjectURL: url => revoked.push(url) },
    fetch: async (path, init) => {
      if (path !== 'api/horizon.settings') {
        requests.push(path);
        assert.notEqual(init?.cache, 'no-store', 'bundled presets may be cached');
        return new Response(webp, { headers: { 'content-type': 'image/webp' } });
      }
      if (init?.body) {
        const { patch } = JSON.parse(String(init.body));
        if (patch.appearance.wallpaper === 'rain-port') return Response.json({ error: 'rejected' }, { status: 409 });
        saved = mergePatch(saved, patch);
      }
      return Response.json({ settings: saved });
    },
  });
  await store.load();
  assert.equal(requests.length, 0);
  store.update({ appearance: { enabled: true } }); await store.flush(); await tick();
  assert.deepEqual(requests, ['api/horizon.background?preset=paper-lake']);
  store.update({ appearance: { wallpaper: 'rain-port' } }); await tick();
  assert.equal(store.getSnapshot().backgroundUrl, 'blob:2');
  await store.flush(); await tick();
  assert.equal(activeWallpaper(store.getSnapshot().settings), 'paper-lake');
  assert.equal(store.getSnapshot().backgroundUrl, 'blob:3');
  assert.deepEqual(revoked, ['blob:1', 'blob:2']);
  assert.match(store.getSnapshot().error, /rejected/);
  store.dispose();
});

test('late images do not replace the last selection, and a missing preset falls back without touching uploads', async () => {
  const delayed = Promise.withResolvers<Response>();
  const requests: string[] = [], revoked: string[] = [];
  let count = 0, current = normalize(DEFAULTS);
  const client = createSettingsClient({ storage, urls: {createObjectURL: () => `blob:${++count}`, revokeObjectURL: url => revoked.push(url)},
    fetch: async (path, init) => {
      if (path === 'api/horizon.settings') {
        if (init?.body) current = mergePatch(current, JSON.parse(String(init.body)).patch);
        return Response.json({settings:current});
      }
      requests.push(path);
      if (path.endsWith('rain-port')) return delayed.promise;
      if (path.endsWith('pear-cove')) return new Response(null, { status: 404 });
      return new Response(webp, {headers: {'content-type':'image/webp'}});
    } });
  await client.load();
  assert.equal(requests.length, 0);
  client.update({appearance:{wallpaper:'rain-port'}}); await client.flush();
  client.update({appearance:{wallpaper:'sky-isles'}}); await client.flush(); await tick();
  assert.equal(client.getSnapshot().backgroundUrl, 'blob:1');
  delayed.resolve(new Response(webp, {headers:{'content-type':'image/webp'}})); await tick();
  assert.equal(client.getSnapshot().backgroundUrl, 'blob:1');
  client.update({appearance:{wallpaper:'pear-cove'}}); await client.flush(); await tick();
  assert.equal(client.getSnapshot().backgroundUrl, undefined);
  assert.match(client.getSnapshot().error, /背景读取失败/);
  assert.ok(revoked.includes('blob:1'));
  client.update({appearance:{wallpaper:'whale'}}); await client.flush();
  assert.equal(client.getSnapshot().error, '');
  client.dispose();
});
