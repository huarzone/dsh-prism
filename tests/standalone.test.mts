/** 独立插件边界：包身份、模块范围、默认鉴权，以及与旧插件数据和浏览器偏好的隔离。 */
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { runInNewContext } from 'node:vm';

import lock from '../package-lock.json' with { type: 'json' };
import pkg from '../package.json' with { type: 'json' };
import type { Settings } from '../src/settings/model.cjs';
import type { UsageSnapshot } from '../src/usage/contracts.js';
import { click, fakeReact, find, render, type RegisteredRoute, type TestHooks } from './fixtures.mts';

const root = resolve(import.meta.dirname, '..');
const require = createRequire(import.meta.url);
const WEBP = new Uint8Array(await readFile(requiredPath('assets/wallpaper.webp')));

function requiredPath(relative: string) {
  const path = join(root, relative);
  assert.ok(existsSync(path), `Prism must provide ${relative}`);
  return path;
}

async function serverFixture(profileDir: string) {
  const plugin = await import('dsh-prism');
  const routes: RegisteredRoute[] = [];
  plugin.apply({
    connection: { fetch: { register: (route: RegisteredRoute) => routes.push(route) } },
    profileContext: { dir: profileDir },
    sessionQuery: { listSessions: async () => [], readSession: async () => ({ events: [] }), readTitleSnapshots: async () => [] },
    get: () => undefined,
  });
  function request(name: 'usage' | 'settings' | 'background', init?: RequestInit) {
    const path = `/api/horizon.${name}`;
    const route = routes.find(route => route.path === path);
    assert.ok(route, `missing route: ${path}`);
    return route.fetch(new Request(`http://test${path}`, init));
  }
  return { plugin, routes, request };
}

async function readSettings(response: Response) {
  assert.equal(response.status, 200);
  const body: { settings: Settings } = await response.json();
  assert.ok(body.settings);
  return body.settings;
}

async function tempProfile(t: TestHooks) {
  const dir = await mkdtemp(join(tmpdir(), 'prism-standalone-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

test('standalone package has its own identity and no third-party runtime dependencies', () => {
  assert.equal(pkg.name, 'dsh-prism');
  assert.equal(pkg.name, lock.packages[''].name);
  assert.equal(pkg.version, lock.packages[''].version);
  assert.equal(pkg.version, lock.version);
  assert.equal(pkg.files.includes('assets/wallpaper.webp'), false, 'the wallpaper is already inlined');
  assert.equal(pkg.type, 'module');
  const metadata: Record<string, unknown> = pkg;
  for (const field of ['dependencies', 'optionalDependencies', 'peerDependencies']) {
    assert.deepEqual(Object.keys(metadata[field] ?? {}), [], field);
  }
  assert.deepEqual(Object.keys(pkg.devDependencies), ['typescript']);
  assert.equal(pkg.exports['./client'], './dist/client.js');
  assert.equal(pkg.dsh.bundle.patch, './cordis.patch.yml');
});

test('installer loads both entries using only the files included in the package', async t => {
  const isolated = await tempProfile(t);
  for (const file of ['package.json', ...pkg.files]) {
    assert.ok(!file.startsWith('src/') && !file.includes('..') && !file.endsWith('ts'));
    const target = join(isolated, file);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, await readFile(requiredPath(file)));
  }
  const plugin: typeof import('../src/index.mjs') = await import(pathToFileURL(join(isolated, pkg.exports['.'])).href);
  assert.equal(plugin.name, pkg.name);
  assert.equal(typeof plugin.apply, 'function');
  let id: string | undefined;
  runInNewContext(await readFile(join(isolated, pkg.exports['./client']), 'utf8'), {
    window: { __ModuleLoader__: { load(value: { id: string }) { id = value.id; } } },
  });
  assert.equal(id, plugin.name);
});

test('plugin manager icon is a packaged square PNG', async () => {
  assert.equal(pkg.icon, './assets/icon.png');
  assert.ok(pkg.files.includes('assets/icon.png'));
  const icon = await readFile(requiredPath('assets/icon.png'));
  assert.equal(icon.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
  assert.equal(icon.subarray(12, 16).toString('ascii'), 'IHDR');
  assert.equal(icon.readUInt32BE(16), icon.readUInt32BE(20));
});

test('manifest and lock bound each DSH release line at the first supported RC', () => {
  // DSH 判定时包含预发布版；上界用 -0，避免提前放行下一条版本线的 alpha 和 RC。
  assert.deepEqual(pkg.engines.dsh.split(' || '), [
    '>=0.2.1-rc.5 <0.3.0-0',
    '>=0.3.0-rc.2 <0.4.0-0',
  ]);
  assert.equal(pkg.engines.dsh, lock.packages[''].engines.dsh);
});

test('standalone source contains theme, usage and settings but no workspace modules', async () => {
  const src = requiredPath('src');
  const names = await readdir(src, { recursive: true });
  for (const name of ['client.cts', 'usage/contracts.ts', 'usage/server.mts', 'usage/runtime.cts', 'usage/aggregate.cts', 'usage/view.cts', 'settings/server.mts', 'settings/model.cts', 'settings/page.cts']) {
    assert.ok(names.includes(name), name);
  }
  assert.ok(names.every(name => !/(?:^|\/)(?:assets?|creative|studio|motion|execution)(?:[-./]|$)/.test(name)), names.join('\n'));
  assert.equal(names.some(name => /\.(?:c|m)?js$/.test(name)), false, 'all application sources are TypeScript');
  const entry = await readFile(requiredPath('src/index.mts'), 'utf8');
  assert.doesNotMatch(entry, /assets|creative|studio|motion|execution/i);
});

test('server entry registers exactly four Prism routes with Connection default authentication', async t => {
  const { plugin, routes, request } = await serverFixture(await tempProfile(t));
  assert.equal(plugin.name, 'dsh-prism');
  assert.deepEqual(plugin.inject, ['connection', 'sessionQuery', 'profileContext']);
  assert.deepEqual(routes.map(route => route.path).sort(), [
    '/api/horizon.background', '/api/horizon.host', '/api/horizon.settings', '/api/horizon.usage',
  ]);
  for (const route of routes) {
    assert.equal(Object.hasOwn(route, 'auth'), false, `${route.path} must preserve Connection default auth`);
    assert.equal(route.requestBody, 'buffered');
    assert.deepEqual(route.methods, route.path.endsWith('.usage') ? ['GET'] : ['GET', 'POST']);
    assert.equal(typeof route.fetch, 'function');
  }
  const usage = await request('usage');
  assert.equal(usage.status, 200);
  assert.equal(usage.headers.get('cache-control'), 'no-store');
  const snapshot: UsageSnapshot = await usage.json();
  assert.deepEqual(snapshot.calls, []);
  assert.deepEqual(snapshot.sessions, []);
});

test('settings use the existing plugin directory without touching unrelated profile data', async t => {
  const profile = await tempProfile(t);
  const legacy = join(profile, 'data', 'other-plugin');
  const current = join(profile, 'data', 'auralis');
  await mkdir(legacy, { recursive: true });
  const oldSettings = JSON.stringify({ profile: { name: 'legacy-only-profile' }, usage: { enabled: false }, background: { custom: true, type: 'image/webp', rev: 41 } });
  const oldBackground = Uint8Array.from([...WEBP, 1, 2, 3]);
  await writeFile(join(legacy, 'settings.json'), oldSettings);
  await writeFile(join(legacy, 'background.bin'), oldBackground);
  const { request } = await serverFixture(profile);
  const initial = await readSettings(await request('settings'));
  assert.notEqual(initial.profile.name, 'legacy-only-profile');
  assert.equal(initial.usage.enabled, true);
  assert.deepEqual(initial.background, { custom: false, type: '', rev: 0 });
  assert.equal((await request('background')).status, 404, 'legacy background must not be read');
  const saved = await request('settings', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ patch: { profile: { name: 'Prism-only-profile' } } }),
  });
  assert.equal(saved.status, 200);
  const disk: Settings = JSON.parse(await readFile(join(current, 'settings.json'), 'utf8'));
  assert.equal(disk.profile.name, 'Prism-only-profile');
  const uploaded = await request('background', { method: 'POST', headers: { 'content-type': 'image/webp' }, body: WEBP });
  assert.equal((await readSettings(uploaded)).background.rev, 1);
  assert.deepEqual(new Uint8Array(await readFile(join(current, 'background.1.bin'))), WEBP);
  assert.deepEqual(new Uint8Array(await (await request('background')).arrayBuffer()), WEBP);
  assert.equal(await readFile(join(legacy, 'settings.json'), 'utf8'), oldSettings);
  assert.deepEqual(new Uint8Array(await readFile(join(legacy, 'background.bin'))), oldBackground);
  assert.deepEqual((await readdir(legacy)).sort(), ['background.bin', 'settings.json']);
  assert.deepEqual((await readdir(join(profile, 'data'))).sort(), ['auralis', 'other-plugin']);
});

test('the new install identity can read existing profile settings and wallpaper', async t => {
  const profile = await tempProfile(t);
  const directory = join(profile, 'data', 'auralis');
  await mkdir(directory, { recursive: true });
  const settings = JSON.stringify({ profile: { name: 'Existing profile' }, background: { custom: true, type: 'image/webp', rev: 3 } });
  await writeFile(join(directory, 'settings.json'), settings);
  await writeFile(join(directory, 'background.bin'), WEBP);
  const { request } = await serverFixture(profile);
  const stored = await readSettings(await request('settings'));
  assert.equal(stored.profile.name, 'Existing profile');
  assert.deepEqual(new Uint8Array(await (await request('background')).arrayBuffer()), WEBP);
  assert.equal(await readFile(join(directory, 'settings.json'), 'utf8'), settings);
});

test('browser settings cache and usage preferences never read or overwrite unrelated keys', async t => {
  const { createSettingsClient, CACHE_KEY } = require('../dist/settings/client.cjs');
  const { normalize, DEFAULTS } = require('../dist/settings/model.cjs');
  const values = new Map([
    ['other-plugin.settings.cache', JSON.stringify({ profile: { name: 'legacy-browser-profile' } })],
    ['other-plugin.usage.range', 'all'], ['other-plugin.usage.period', 'year'],
  ]);
  const legacy = new Map(values);
  values.set('auralis.settings.cache', JSON.stringify({ profile: { name: 'Existing browser profile' } }));
  values.set('auralis.usage.range', '30m');
  values.set('auralis.usage.period', 'year');
  const reads: string[] = [];
  const writes: string[] = [];
  const storage = {
    getItem(key: string) { reads.push(key); return values.get(key) ?? null; },
    setItem(key: string, value: string) { writes.push(key); values.set(key, String(value)); },
  };
  assert.equal(CACHE_KEY, 'auralis.settings.cache');
  const client = createSettingsClient({
    storage,
    fetch: async path => {
      assert.equal(path, 'api/horizon.settings');
      return Response.json({ settings: normalize(DEFAULTS) });
    },
  });
  t.after(() => client.dispose());
  assert.deepEqual(client.getSnapshot().settings.profile, DEFAULTS.profile);
  assert.equal('profile' in JSON.parse(values.get(CACHE_KEY)!), false, 'clean the old cache before contacting the server');
  await client.load();
  assert.equal('profile' in JSON.parse(values.get(CACHE_KEY)!), false);
  const viewPath = requiredPath('dist/usage/view.cjs');
  const module: { exports: Partial<typeof import('../src/usage/view.cjs')> } = { exports: {} };
  runInNewContext(await readFile(viewPath, 'utf8'), {
    module, exports: module.exports, require: createRequire(pathToFileURL(viewPath)), localStorage: storage,
  });
  const initial: UsageSnapshot = { sessions: [], calls: [], skipped: [], generatedAt: Date.now(), cursor: 0 };
  assert.ok(module.exports.createUsageView);
  const { UsagePage } = module.exports.createUsageView(fakeReact([initial]));
  const tree = render(UsagePage());
  for (const [label, previous] of [['时间范围', '30 分钟'], ['活动热力图周期', '年']]) {
    const group = find(tree, node => node.props['aria-label'] === label)[0];
    const button = find(group, node => node.type === 'button' && node.children.includes(previous))[0];
    assert.equal(button.props['aria-pressed'], true, `${label}: ${previous}`);
  }
  for (const [label, choice] of [['时间范围', '60 分钟'], ['活动热力图周期', '月']]) {
    const group = find(tree, node => node.props['aria-label'] === label)[0];
    const button = find(group, node => node.type === 'button' && node.children.includes(choice))[0];
    assert.ok(button, `${label}: ${choice}`);
    click(button);
  }
  assert.ok(reads.includes('auralis.settings.cache'));
  assert.ok(reads.includes('auralis.usage.range'));
  assert.ok(reads.includes('auralis.usage.period'));
  assert.deepEqual([...new Set(writes)].sort(), ['auralis.settings.cache', 'auralis.usage.period', 'auralis.usage.range']);
  assert.equal(values.get('auralis.usage.range'), '1h');
  assert.equal(values.get('auralis.usage.period'), 'month');
  assert.ok(reads.every(key => key.startsWith('auralis.')));
  for (const [key, value] of legacy) assert.equal(values.get(key), value, key);
});
