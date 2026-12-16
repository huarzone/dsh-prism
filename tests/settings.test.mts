/** Prism 设置模型、图片与偏好存储、官方开关、浏览器同步和设置页的隔离回归测试。 */
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { createHostControls, createSettingsHandlers, createSettingsStore, HOST_TOGGLES, type HostServices } from '../dist/settings/server.mjs';
import type { AccountContext, AccountState, Identity, SettingsClient } from '../src/settings/client.cjs';
import { click, element, fakeReact, find, fire, render, type TestHooks } from './fixtures.mts';

const require = createRequire(import.meta.url);
const { DEFAULTS, LIMITS, normalize, mergePatch, sniffImage } = require('../dist/settings/model.cjs');
const { CACHE_KEY, createSettingsClient, resolveIdentity, watchAccount } = require('../dist/settings/client.cjs');
const { createSettingsPage, describeHostResult } = require('../dist/settings/page.cjs');
const { buildSurfaceStyles, surfaceStyles, reconcileFeatures, createComponents } = require('../dist/client.cjs');

// 相同 2×3 色块的真实编码，涵盖有损、无损和带透明度的 WebP。
const decode = (value: string) => Uint8Array.from(atob(value), char => char.charCodeAt(0));
const PNG = decode('iVBORw0KGgoAAAANSUhEUgAAAAIAAAADCAIAAAA2iEnWAAAAFUlEQVR4nGOM3nSZgYGBiYGBAUEBACN8AeZqI3NEAAAAAElFTkSuQmCC');
const JPEG = decode('/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wAARCAADAAIDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAX/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFQEBAQAAAAAAAAAAAAAAAAAABQb/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIRAxEAPwC4AcSz/9k=');
const WEBP = decode('UklGRh4AAABXRUJQVlA4TBEAAAAvAYAAAAdQ2W51uv+BiOh/AAA=');
const WEBP_ALPHA = decode('UklGRloAAABXRUJQVlA4WAoAAAAQAAAAAQAAAgAAQUxQSAcAAAAAlpaWlpaWAFZQOCAsAAAA0AEAnQEqAgADAAFAJiWgAnS6AfgAA7AA/uxJ3/wPy6cNKH/zsGxLteAAAAA=');
const tick = () => new Promise<void>(resolve => setTimeout(resolve));
const noHost = createHostControls({ get: () => undefined });

async function tempDir(t: TestHooks) {
  // 系统临时目录下的一次性目录，测试结束即删除。
  const dir = await mkdtemp(join(tmpdir(), 'prism-settings-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return join(dir, 'data', 'auralis');
}

test('normalize keeps defaults, clamps numbers and drops unknown or unsafe fields', () => {
  assert.deepEqual(normalize(undefined), normalize(DEFAULTS));
  const value = normalize({
    appearance: { veil: 400, gap: -3, glass: 'yes', extra: 1 },
    profile: { name: '  \0小舟\u0007  ', subtitle: 'x'.repeat(80), avatar: 'javascript:alert(1)' },
    background: { custom: true, type: 'image/svg+xml' },
    unknown: { a: 1 },
  });
  assert.equal(value.appearance.veil, 90);
  assert.equal(value.appearance.gap, 0);
  assert.equal(value.appearance.glass, true);
  assert.equal(value.profile.name, '小舟');
  assert.equal([...value.profile.subtitle].length, LIMITS.subtitleChars);
  assert.equal(value.profile.avatar, '');
  assert.equal(value.profile.avatarChoice, 'auto');
  assert.deepEqual(value.background, { custom: false, type: '', rev: 0 });
  assert.equal('unknown' in value, false);
  assert.equal(normalize({ profile: { name: '   ' } }).profile.name, '本地用户', 'empty nickname falls back');
  assert.equal(normalize({ profile: { subtitle: '' } }).profile.subtitle, '', 'subtitle may be cleared');
  assert.equal(normalize({ profile: { avatar: 'data:image/png;base64,AAAA' } }).profile.avatar, 'data:image/png;base64,AAAA');
});

test('browser patches cannot forge the background record; trusted server patches can', () => {
  const base = normalize(DEFAULTS);
  assert.equal(mergePatch(base, { background: { custom: true, type: 'image/png', rev: 9 } }).background.custom, false);
  assert.equal(mergePatch(base, { background: { custom: true, type: 'image/png', rev: 9 } }, { trusted: true }).background.rev, 9);
  assert.equal(mergePatch(base, { profile: { name: 'A' } }).profile.subtitle, base.profile.subtitle, 'groups merge shallowly');
});

test('navigation leaves the official launcher intact unless explicitly enabled', () => {
  assert.deepEqual(normalize(DEFAULTS).nav, { launcher: false });
  assert.deepEqual(normalize({ nav: { launcher: true, pluginCenter: true } }).nav, { launcher: true });
});

test('image sniffing accepts only PNG, JPEG and WebP signatures', () => {
  assert.equal(sniffImage(PNG), 'image/png');
  assert.equal(sniffImage(Uint8Array.from([0xff, 0xd8, 0xff, 0xe0])), 'image/jpeg');
  assert.equal(sniffImage(WEBP), 'image/webp');
  assert.equal(sniffImage(new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>')), undefined);
});

test('settings route persists shared preferences and validates request bodies', async t => {
  const dir = await tempDir(t);
  const handlers = createSettingsHandlers(createSettingsStore(dir), noHost);
  const json = (body: string, type = 'application/json') => new Request('http://x/api/horizon.settings', { method: 'POST', headers: { 'content-type': type }, body });
  assert.deepEqual((await (await handlers.settings(new Request('http://x/'))).json()).settings, normalize(DEFAULTS));
  const saved = await (await handlers.settings(json(JSON.stringify({ patch: { usage: { enabled: false }, profile: { name: '测试用户' } } })))).json();
  assert.equal(saved.settings.usage.enabled, false);
  const disk = JSON.parse(await readFile(join(dir, 'settings.json'), 'utf8'));
  assert.equal(disk.profile.name, '测试用户');
  assert.equal((await handlers.settings(json('{', 'application/json'))).status, 400);
  assert.equal((await handlers.settings(json('{}', 'text/plain'))).status, 415);
  assert.equal((await handlers.settings(json(JSON.stringify({ patch: { profile: { subtitle: 'x'.repeat(LIMITS.settingsBytes) } } })))).status, 413);
  assert.equal((await handlers.settings(json(JSON.stringify({ nope: 1 })))).status, 400);
  const reset = await (await handlers.settings(json(JSON.stringify({ reset: true })))).json();
  assert.deepEqual(reset.settings, normalize(DEFAULTS));
});

test('concurrent saves are serialized so no field is lost', async t => {
  const store = createSettingsStore(await tempDir(t));
  await Promise.all([store.update({ nav: { launcher: false } }), store.update({ usage: { enabled: false } }), store.update({ profile: { name: 'A' } })]);
  const value = await store.read();
  assert.equal(value.nav.launcher, false);
  assert.equal(value.usage.enabled, false);
  assert.equal(value.profile.name, 'A');
});

test('corrupt preference file falls back to defaults instead of breaking the page', async t => {
  const dir = await tempDir(t);
  const store = createSettingsStore(dir);
  await store.update({ profile: { name: 'A' } });
  await writeFile(join(dir, 'settings.json'), '{oops');
  const warn = console.warn;
  console.warn = () => {};
  try {
    assert.deepEqual(await store.read(), normalize(DEFAULTS));
  } finally {
    console.warn = warn;
  }
});

test('background route stores a checked image separately, bumps its version and can be restored', async t => {
  const dir = await tempDir(t);
  const store = createSettingsStore(dir);
  const { background } = createSettingsHandlers(store, noHost);
  const upload = (bytes: Uint8Array<ArrayBuffer>, type: string) => background(new Request('http://x/api/horizon.background', { method: 'POST', headers: { 'content-type': type }, body: bytes }));
  assert.equal((await background(new Request('http://x/'))).status, 404);
  assert.equal((await upload(PNG, 'image/webp')).status, 415, 'declared type must match the signature');
  assert.equal((await upload(new TextEncoder().encode('<svg/>'), 'image/svg+xml')).status, 415);
  assert.equal((await upload(new Uint8Array(0), 'image/png')).status, 400);
  const big = new Uint8Array(LIMITS.backgroundBytes + 1);
  big.set(PNG);
  assert.equal((await upload(big, 'image/png')).status, 413);
  const first = await (await upload(WEBP, 'image/webp')).json();
  assert.deepEqual(first.settings.background, { custom: true, type: 'image/webp', rev: 1 });
  assert.equal(JSON.stringify(first.settings).includes('UklG'), false, 'image bytes never enter the preference JSON');
  const served = await background(new Request('http://x/'));
  assert.equal(served.headers.get('content-type'), 'image/webp');
  assert.equal(served.headers.get('x-content-type-options'), 'nosniff');
  assert.deepEqual(new Uint8Array(await served.arrayBuffer()), WEBP);
  await store.update({ appearance: { veil: 10 } });
  assert.equal((await store.reset()).background.custom, true, 'resetting preferences keeps the uploaded background');
  const cleared = await (await background(new Request('http://x/', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"reset":true}' }))).json();
  assert.deepEqual(cleared.settings.background, { custom: false, type: '', rev: 2 });
  assert.equal((await background(new Request('http://x/'))).status, 404);
});

test('invalid images do not replace a working background; reads only serve the requested revision', async t => {
  const dir = await tempDir(t);
  const store = createSettingsStore(dir);
  const { background } = createSettingsHandlers(store, noHost);
  const get = (query = '') => background(new Request(`http://x/${query}`));
  const upload = (body: Uint8Array<ArrayBuffer>, type: string) => background(new Request('http://x/', {
    method: 'POST', headers: { 'content-type': type }, body,
  }));
  for (const [bytes, type] of [[PNG, 'image/png'], [JPEG, 'image/jpeg'], [WEBP_ALPHA, 'image/webp'], [WEBP, 'image/webp']] as const) {
    const result = await upload(bytes, type);
    assert.equal(result.status, 200, type);
    assert.deepEqual(new Uint8Array(await (await get()).arrayBuffer()), bytes);
    assert.equal((await upload(bytes.slice(0, -1), type)).status, 415, 'truncated image');
  }
  const hugeJpeg = JPEG.slice();
  hugeJpeg.set([0xff, 0xff], hugeJpeg.indexOf(0xc0) + 4);
  const badWebp = WEBP.slice();
  badWebp[20] = 0;
  const badPng = PNG.slice();
  badPng[45] ^= 1;
  for (const bytes of [PNG.slice(0, 8), badPng, hugeJpeg, badWebp]) {
    const type = sniffImage(bytes);
    assert.ok(type, 'valid magic is insufficient');
    assert.equal((await upload(bytes, type)).status, 415);
  }
  assert.equal((await store.read()).background.rev, 4);
  assert.deepEqual(new Uint8Array(await (await get('?v=4')).arrayBuffer()), WEBP);
  assert.equal((await get()).headers.get('cache-control'), 'no-store');
  assert.equal((await get('?v=4')).headers.get('cache-control'), 'no-store');
  for (const invalid of ['?v=3', '?v=5', '?v=x', '?v=4&v=5']) assert.equal((await get(invalid)).status, 404);
});

test('legacy background.bin is readable but never replaced or used for a missing new revision', async t => {
  const dir = await tempDir(t);
  await mkdir(dir, { recursive: true });
  const file = join(dir, 'background.bin');
  await writeFile(file, PNG);
  await writeFile(join(dir, 'settings.json'), JSON.stringify({ background: { custom: true, type: 'image/png', rev: 3 } }));
  const store = createSettingsStore(dir);
  await store.update({ usage: { enabled: false } });
  assert.deepEqual(new Uint8Array((await store.readBackground())!.bytes), PNG);
  await store.saveBackground(WEBP, 'image/webp');
  await store.reset();
  assert.deepEqual(new Uint8Array((await store.readBackground())!.bytes), WEBP);
  assert.deepEqual(new Uint8Array(await readFile(file)), PNG);
  await writeFile(join(dir, 'background.4.bin'), PNG);
  assert.equal(await store.readBackground(), undefined, 'wrong type on disk is never served as WebP');
  await rm(join(dir, 'background.4.bin'), { force: true });
  assert.equal(await store.readBackground(), undefined);
  await store.clearBackground();
  assert.deepEqual(new Uint8Array(await readFile(file)), PNG, 'clearing the active image does not delete legacy data');
});

test('replacing and clearing retire only the active managed image, even across a store restart', async t => {
  const dir = await tempDir(t);
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, 'background.bin'), PNG);
  await writeFile(join(dir, 'background.2.bin'), 'unmanaged');
  const first = createSettingsStore(dir);
  await first.saveBackground(WEBP, 'image/webp');
  await first.update({ usage: { enabled: false } });
  const next = createSettingsStore(dir);
  await next.saveBackground(JPEG, 'image/jpeg');
  assert.deepEqual((await readdir(dir)).sort(), ['background.2.bin', 'background.3.bin', 'background.bin', 'settings.json']);
  await next.reset();
  await next.clearBackground();
  assert.deepEqual((await readdir(dir)).sort(), ['background.2.bin', 'background.bin', 'settings.json']);
  assert.equal(await readFile(join(dir, 'background.2.bin'), 'utf8'), 'unmanaged');
  assert.deepEqual(new Uint8Array(await readFile(join(dir, 'background.bin'))), PNG);
  await next.saveBackground(WEBP, 'image/webp');
  const replaced = join(dir, 'background.5.bin');
  await writeFile(replaced, WEBP_ALPHA);
  await next.clearBackground();
  assert.deepEqual(new Uint8Array(await readFile(replaced)), WEBP_ALPHA, 'external replacement is no longer ours');
});

test('failed metadata commits keep the previous wallpaper across upload and clear', async t => {
  const dir = await tempDir(t);
  const store = createSettingsStore(dir);
  await store.saveBackground(PNG, 'image/png');
  const { syncBuiltinESMExports } = await import('node:module');
  const fs = require('node:fs/promises') as typeof import('node:fs/promises');
  const rename = fs.rename;
  const fail = t.mock.method(fs, 'rename', async (from: string, to: string) => {
    if (to === join(dir, 'settings.json')) throw new Error('metadata write failed');
    await rename(from, to);
  });
  syncBuiltinESMExports();
  try {
    await assert.rejects(store.saveBackground(WEBP, 'image/webp'), /metadata write failed/);
    await assert.rejects(store.clearBackground(), /metadata write failed/);
    assert.deepEqual((await readdir(dir)).sort(), ['background.1.bin', 'settings.json'], 'no uncommitted upload left behind');
    assert.deepEqual((await store.read()).background, { custom: true, type: 'image/png', rev: 1 });
    assert.deepEqual(new Uint8Array((await store.readBackground())!.bytes), PNG);
  } finally {
    fail.mock.restore();
    syncBuiltinESMExports();
  }
  await store.saveBackground(JPEG, 'image/jpeg');
  assert.deepEqual(new Uint8Array((await store.readBackground())!.bytes), JPEG);
});

function hostFixture({ readOnly = false, overridden = false } = {}) {
  const calls: unknown[][] = [];
  const plugins = [
    { patchId: 'ui-settings-account', entryId: 'e-account', enabled: false, ...readOnly ? { readOnlyReason: 'unaddressable' } : {} },
    { patchId: 'ui-message-feedback', entryId: 'e-feedback', enabled: false },
    { patchId: 'qq', entryId: 'e-qq', enabled: true },
  ];
  const entry = { options: { id: 'ui-settings-models', config: { credentialOnboarding: false, untouched: 'keep me' } } };
  const entries = [entry];
  const services: HostServices = {
    pluginManager: {
      async listPlugins() { return plugins.map(row => ({ ...row })); },
      async setPluginEnabled(id: string, enabled: boolean) {
        calls.push(['plugin', id, enabled]);
        plugins.find(row => row.entryId === id)!.enabled = enabled;
        return { changed: true, application: overridden ? 'overridden' : 'applied', stage: 'enable', target: id };
      },
    },
    configEditor: {
      entries: () => [...entries, { options: { id: 'other' } }],
      async edit(target, change) {
        const next = change(target.options.config ?? {}, { credentialOnboarding: false });
        calls.push(['config', target.options.id, next]);
        target.options.config = next;
      },
    },
  };
  return { ctx: { get: <K extends keyof typeof services,>(name: K) => services[name] }, calls, entries, plugins };
}

test('host controls only touch the three whitelisted official switches', async t => {
  const { ctx, calls } = hostFixture();
  const { host } = createSettingsHandlers(createSettingsStore(await tempDir(t)), createHostControls(ctx));
  const post = (body: unknown) => host(new Request('http://x/', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }));
  const state = (await (await host(new Request('http://x/'))).json()).host;
  assert.deepEqual(Object.keys(state), ['account', 'feedback', 'onboarding']);
  assert.equal(state.onboarding.enabled, false);
  assert.equal((await post({ key: 'qq', enabled: false })).status, 400);
  assert.equal((await post({ key: 'account', enabled: 'yes' })).status, 400);
  assert.equal((await post({ key: '__proto__', enabled: true })).status, 400);
  const on = await (await post({ key: 'account', enabled: true })).json();
  assert.equal(on.results[0].application, 'applied');
  assert.equal(on.host.account.enabled, true);
  const guide = await (await post({ key: 'onboarding', enabled: true })).json();
  assert.equal(guide.results[0].application, 'reload-required');
  assert.deepEqual(calls.at(-1), ['config', 'ui-settings-models', { credentialOnboarding: true, untouched: 'keep me' }]);
  assert.equal((await post({ reset: true })).status, 400);
  assert.equal((await post({ reset: true, key: 'account', enabled: false })).status, 400);
  const put = new Request('http://x/', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ key: 'account', enabled: false }) });
  assert.equal((await host(put)).status, 405);
  assert.equal(calls.length, 2);
  assert.ok(calls.every(call => call[1] !== 'e-qq'));
  assert.deepEqual(Object.keys(HOST_TOGGLES), ['account', 'feedback', 'onboarding']);
});

test('onboarding defaults to enabled when a known models entry omits the optional configuration', async () => {
  for (const config of [undefined, {}, { other: 41 }]) {
    const { ctx, entries, calls } = hostFixture();
    Object.assign(entries[0].options, { config });
    const controls = createHostControls(ctx);
    assert.deepEqual((await controls.state()).onboarding, { available: true, enabled: true });
    assert.deepEqual(calls, []);
    assert.equal((await controls.set('onboarding', false)).application, 'reload-required');
    assert.deepEqual(calls, [['config', 'ui-settings-models', { ...config, credentialOnboarding: false }]]);
  }
  for (const config of [null, [], 0, 'invalid', { credentialOnboarding: null }]) {
    const { ctx, entries, calls } = hostFixture();
    Object.assign(entries[0].options, { config });
    const controls = createHostControls(ctx);
    assert.equal((await controls.state()).onboarding.available, false);
    assert.equal((await controls.set('onboarding', true)).application, 'failed');
    assert.deepEqual(calls, []);
  }
});

test('missing, ambiguous, unaddressable or read-only targets never trigger host writes', async () => {
  for (const change of [
    ({ plugins, entries }: ReturnType<typeof hostFixture>) => { plugins.shift(); entries.pop(); },
    ({ plugins, entries }: ReturnType<typeof hostFixture>) => { plugins.push({ ...plugins[0] }); entries.push({ ...entries[0] }); },
    ({ plugins, entries }: ReturnType<typeof hostFixture>) => { plugins[0].entryId = ''; Object.assign(entries[0], { readOnlyReason: 'locked' }); },
    ({ plugins, entries }: ReturnType<typeof hostFixture>) => { plugins[0].entryId = 'e-qq'; Object.assign(entries[0].options.config, { credentialOnboarding: 'invalid' }); },
  ]) {
    const fixture = hostFixture();
    change(fixture);
    const controls = createHostControls(fixture.ctx);
    const state = await controls.state();
    assert.equal(state.account.available, false);
    assert.equal(state.onboarding.available, false);
    assert.equal((await controls.set('account', true)).application, 'failed');
    assert.equal((await controls.set('onboarding', true)).application, 'failed');
    assert.deepEqual(fixture.calls, []);
  }
});

test('host controls report read-only, overridden and missing services instead of pretending success', async () => {
  const readOnly = createHostControls(hostFixture({ readOnly: true }).ctx);
  assert.equal((await readOnly.state()).account.available, false);
  assert.equal((await readOnly.set('account', true)).application, 'failed');
  const overridden = createHostControls(hostFixture({ overridden: true }).ctx);
  assert.equal((await overridden.set('feedback', true)).application, 'overridden');
  const missing = createHostControls({ get: () => undefined });
  const state = await missing.state();
  assert.equal(state.account.available, false);
  assert.equal(state.onboarding.reason, 'no-config-editor');
  assert.equal((await missing.set('onboarding', true)).application, 'failed');
  const failing = hostFixture();
  failing.ctx.get('configEditor').edit = async () => { throw new Error('overridden by a home patch'); };
  const result = await createHostControls(failing.ctx).set('onboarding', true);
  assert.equal(result.application, 'failed');
  assert.deepEqual(result.error, { code: 'operation-error' });
  assert.match(describeHostResult(result)?.text ?? '', /operation-error/);
  assert.match(describeHostResult({ application: 'restart-required' })?.text ?? '', /重启/);
  assert.match(describeHostResult({ application: 'reload-required' })?.text ?? '', /刷新/);
  assert.match(describeHostResult({ application: 'overridden' })?.text ?? '', /覆盖/);
});

test('settings routes contain unexpected failures and only disclose known host codes', async t => {
  const { ctx, plugins } = hostFixture();
  const detail = 'private-diagnostic /private/profile?token=example';
  const fail = async () => { throw new Error(detail); };
  const store = createSettingsStore(await tempDir(t));
  store.read = store.readBackground = fail;
  const handlers = createSettingsHandlers(store, createHostControls(ctx));
  const manager = ctx.get('pluginManager');
  plugins[0].readOnlyReason = detail;
  const post = () => handlers.host(new Request('http://x/', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ key: 'feedback', enabled: true }),
  }));
  for (const code of ['unaddressable', detail, 'unrecognized-secret']) {
    manager.setPluginEnabled = async () => ({ application: 'failed', restartReason: detail, error: { code, diagnostic: detail } });
    const body = await (await post()).json();
    assert.doesNotMatch(JSON.stringify(body), /private-diagnostic|unrecognized-secret/);
    assert.equal(body.results[0].error.code, code === 'unaddressable' ? code : 'operation-error');
    assert.equal(body.host.account.available, false);
  }
  manager.listPlugins = fail;
  for (const route of [handlers.host, handlers.settings, handlers.background]) {
    const response = await route(new Request('http://x/'));
    assert.equal(response.status, 500);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await response.json(), { error: 'operation-error' });
  }
});

function memoryStorage() {
  const map = new Map<string, string>();
  return { getItem: (key: string) => map.get(key) ?? null, setItem: (key: string, value: string) => map.set(key, String(value)) };
}
function fakeFetch(routes: Record<string, (init: RequestInit) => unknown>) {
  const requests: { path: string; init: RequestInit }[] = [];
  const fetch = async (path: string, init: RequestInit = {}) => {
    requests.push({ path, init });
    const route = routes[path.split('?')[0]];
    const result = typeof route === 'function' ? await route(init) : route;
    if (result instanceof Response) return result;
    return Response.json(result ?? {}, { status: result ? 200 : 404 });
  };
  return { fetch, requests };
}

test('a new client immediately strips legacy private data and never requests a cached upload, even offline', async () => {
  const storage = memoryStorage();
  storage.setItem(CACHE_KEY, JSON.stringify({
    profile: { name: 'Sample', subtitle: 'Signature', avatar: 'data:image/png;base64,AAAA', avatarChoice: 'upload', preferAccount: false },
    background: { custom: true, type: 'image/png', rev: 9 },
    appearance: { veil: 125, wallpaper: 'custom', extra: 'discard' }, usage: { enabled: false }, nav: { launcher: true }, pages: { automation: false },
  }));
  const { fetch, requests } = fakeFetch({ 'api/horizon.settings': () => { throw new Error('private-offline-detail'); } });
  const client = createSettingsClient({ storage, fetch });
  const expected = normalize({ appearance: { veil: 90 }, usage: { enabled: false }, nav: { launcher: true }, pages: { automation: false } });
  const { appearance, nav, usage, pages } = expected;
  assert.deepEqual(client.getSnapshot().settings, expected);
  assert.deepEqual(JSON.parse(storage.getItem(CACHE_KEY)!), { appearance, nav, usage, pages });
  await client.load();
  assert.deepEqual(requests.map(request => request.path), ['api/horizon.settings']);
  assert.match(client.getSnapshot().error, /读取设置失败/);
  assert.doesNotMatch(client.getSnapshot().error, /private-offline-detail/);
  client.dispose();
});

test('corrupt or unwritable caches are cleaned when possible without logging private content', t => {
  const warnings: unknown[][] = [];
  t.mock.method(console, 'warn', (...args: unknown[]) => { warnings.push(args); });
  for (const blocked of [false, true]) {
    let value = '{private-detail';
    const storage = {
      getItem: () => value,
      setItem(_key: string, next: string) { if (blocked) throw new Error('private-detail'); value = next; },
      removeItem(key: string) { assert.equal(key, CACHE_KEY); value = ''; },
    };
    const client = createSettingsClient({ storage });
    assert.deepEqual(client.getSnapshot().settings, normalize(DEFAULTS));
    assert.doesNotMatch(value, /private-detail/);
    client.dispose();
  }
  for (const args of warnings) assert.doesNotMatch(args.join(' '), /private-detail/);
});

test('storage, account, network and host diagnostics stay out of logs and the settings page', async t => {
  const detail = 'private-diagnostic /sample/path?token=example';
  const logs: unknown[][] = [];
  for (const level of ['warn', 'error'] as const) t.mock.method(console, level, (...args: unknown[]) => { logs.push(args); });
  const { fetch } = fakeFetch({
    'api/horizon.settings': () => Response.json({ error: detail }, { status: 503 }),
    'api/horizon.host': () => { throw new Error(detail); },
  });
  const client = createSettingsClient({ fetch, storage: { getItem() { throw new Error(detail); }, setItem() {} } });
  const stop = watchAccount({ locale: { getSnapshot: () => ({ active: 'zh-CN' }) }, remote: {
    $stream: () => ({ async *[Symbol.asyncIterator]() {
      yield { value: { status: 'credential-stored' }, accept() {} };
      throw new Error(detail);
    }, dispose() {} }),
    account: { watch() {}, async getProfile() { throw new Error(detail); } },
  } }, client);
  t.after(stop);
  await client.load();
  await client.loadHost();
  const react = fakeReact();
  const { SettingsPage } = createSettingsPage(react, { store: client, components: createComponents(react), resolveIdentity });
  const text = JSON.stringify(render(SettingsPage()));
  assert.match(text, /读取设置失败：HTTP 503/);
  assert.match(text, /读取官方开关失败/);
  assert.doesNotMatch(text, /private-diagnostic/);
  for (const args of logs) assert.doesNotMatch(args.join(' '), /private-diagnostic/);
  client.dispose();
});

test('blocked localStorage access cannot prevent settings from loading', async t => {
  const warnings: unknown[][] = [];
  t.mock.method(console, 'warn', (...args: unknown[]) => { warnings.push(args); });
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, get() { throw new Error('storage denied'); } });
  try {
    const { fetch } = fakeFetch({ 'api/horizon.settings': () => ({ settings: { profile: { name: 'Loaded' } } }) });
    const client = createSettingsClient({ fetch });
    await client.load();
    assert.equal(client.getSnapshot().settings.profile.name, 'Loaded');
    assert.equal(warnings.length, 1);
    client.dispose();
  } finally {
    if (descriptor) Object.defineProperty(globalThis, 'localStorage', descriptor);
    else Reflect.deleteProperty(globalThis, 'localStorage');
  }
});

test('an old settings GET never rolls back a completed POST, including cache and background', async () => {
  const old = Promise.withResolvers<object>();
  const { fetch, requests } = fakeFetch({
    'api/horizon.settings': init => init.method === 'POST' ? { settings: { profile: { name: 'New' }, usage: { enabled: false } } } : old.promise,
  });
  const storage = memoryStorage();
  const client = createSettingsClient({ fetch, storage });
  const loading = client.load();
  await tick();
  client.update({ profile: { name: 'New' } });
  await client.flush();
  old.resolve({ settings: { profile: { name: 'Old' }, background: { custom: true, type: 'image/png', rev: 7 } } });
  await loading;
  assert.equal(client.getSnapshot().settings.profile.name, 'New');
  const cached = JSON.parse(storage.getItem(CACHE_KEY)!);
  assert.equal(cached.usage.enabled, false);
  assert.equal('profile' in cached || 'background' in cached, false);
  assert.equal(requests.length, 2);
  client.dispose();
});

test('a rejected upload cannot cancel the initial settings read or hide a failed save', async () => {
  const read = Promise.withResolvers<object>();
  const { fetch } = fakeFetch({
    'api/horizon.settings': init => init.method === 'POST' ? Response.json({ error: 'disk-full' }, { status: 500 }) : read.promise,
    'api/horizon.background': () => ({ settings: { profile: { name: 'Initial' } } }),
  });
  const client = createSettingsClient({ fetch, storage: memoryStorage() });
  const loading = client.load();
  await client.uploadBackground(new File([PNG], 'not.png', { type: 'text/plain' }));
  read.resolve({ settings: { profile: { name: 'Initial' } } });
  await loading;
  assert.equal(client.getSnapshot().settings.profile.name, 'Initial');
  client.update({ profile: { name: 'Rejected' } });
  await client.flush();
  await client.clearBackground();
  assert.match(client.getSnapshot().error, /保存失败：disk-full/);
  assert.equal(client.getSnapshot().settings.profile.name, 'Initial');
  client.dispose();
});

test('a queued edit remains visible until the last settings write resolves', async () => {
  const first = Promise.withResolvers<object>();
  const second = Promise.withResolvers<object>();
  let count = 0;
  const { fetch } = fakeFetch({ 'api/horizon.settings': () => ++count === 1 ? first.promise : second.promise });
  const client = createSettingsClient({ fetch, storage: memoryStorage() });
  client.update({ profile: { name: 'A' } });
  assert.equal(client.getSnapshot().saving, true, 'debouncing is not synced');
  const saving = client.flush();
  client.update({ profile: { name: 'B' } });
  const saved = client.flush();
  first.resolve({ settings: { profile: { name: 'A' } } });
  await saving;
  assert.equal(client.getSnapshot().settings.profile.name, 'B');
  assert.equal(client.getSnapshot().saving, true);
  second.resolve({ settings: { profile: { name: 'B' } } });
  await saved;
  assert.equal(client.getSnapshot().saving, false);
  client.dispose();
});

test('settings, decoded background, clear and reset requests follow intent order', async () => {
  const first = Promise.withResolvers<object>();
  const order: string[] = [];
  const { fetch } = fakeFetch({
    'api/horizon.settings': init => {
      const { reset, patch } = JSON.parse(String(init.body));
      order.push(reset ? 'reset' : patch.profile.name);
      return order.length === 1 ? first.promise : { settings: normalize(patch) };
    },
    'api/horizon.background': init => {
      order.push(init.body instanceof File ? 'upload' : 'clear');
      return { settings: DEFAULTS };
    },
  });
  const decodeImage = async () => ({ width: 2, height: 3, close: () => order.push('decoded') });
  const client = createSettingsClient({ fetch, storage: memoryStorage(), decodeImage });
  client.update({ profile: { name: 'A' } });
  const uploaded = client.uploadBackground(new File([PNG], 'image.png', { type: 'image/png' }));
  const cleared = client.clearBackground();
  const reset = client.reset();
  client.update({ profile: { name: 'B' } });
  const flush = client.flush();
  await tick();
  assert.deepEqual(order, ['A']);
  assert.equal(client.getSnapshot().settings.profile.name, 'B');
  first.resolve({ settings: { profile: { name: 'A' } } });
  await Promise.all([uploaded, cleared, reset, flush]);
  assert.deepEqual(order, ['A', 'decoded', 'upload', 'clear', 'reset', 'B']);
  assert.equal(client.getSnapshot().settings.profile.name, 'B');
  assert.equal(client.getSnapshot().saving, false);
  client.dispose();
});

test('invalid or oversized decoded backgrounds never reach the upload endpoint', async () => {
  const { fetch, requests } = fakeFetch({});
  let closed = false;
  const decodeImage = async (file: File) => {
    if (file.name === 'broken') throw new Error('decode failed');
    return { width: 12000, height: 12000, close() { closed = true; } };
  };
  const client = createSettingsClient({ fetch, storage: memoryStorage(), decodeImage });
  for (const name of ['broken', 'huge']) {
    await client.uploadBackground(new File([PNG], name, { type: 'image/png' }));
    assert.match(client.getSnapshot().error, /背景上传失败/);
    assert.equal(client.getSnapshot().saving, false);
  }
  assert.equal(closed, true);
  assert.equal(requests.length, 0);
  client.dispose();
});

test('client applies changes immediately, coalesces saves and keeps local edits over stale replies', async () => {
  const server = normalize(DEFAULTS);
  const { fetch, requests } = fakeFetch({
    'api/horizon.settings': init => {
      if (init.method !== 'POST') return { settings: server };
      return { settings: mergePatch(server, JSON.parse(String(init.body)).patch) };
    },
  });
  const storage = memoryStorage();
  const client = createSettingsClient({ fetch, storage, urls: URL });
  let notified = 0;
  client.subscribe(() => notified++);
  await client.load();
  assert.equal(client.getSnapshot().ready, true);
  client.update({ appearance: { veil: 40 } });
  client.update({ appearance: { veil: 45 } });
  client.update({ profile: { name: '测试用户' } });
  assert.equal(client.getSnapshot().settings.appearance.veil, 45, 'optimistic update');
  await client.flush();
  const posts = requests.filter(request => request.init.method === 'POST');
  assert.equal(posts.length, 1, 'rapid edits are sent once');
  assert.deepEqual(JSON.parse(String(posts[0].init.body)).patch, { appearance: { veil: 45 }, profile: { name: '测试用户' } });
  assert.equal(posts[0].init.credentials, 'same-origin');
  assert.equal(client.getSnapshot().settings.profile.name, '测试用户');
  const cached = JSON.parse(storage.getItem(CACHE_KEY)!);
  assert.equal(cached.appearance.veil, 45);
  assert.equal('profile' in cached || 'background' in cached, false);
  assert.ok(notified > 0);
  client.dispose();
});

test('client shows a failed save and reloads the authoritative server state', async () => {
  const { fetch } = fakeFetch({
    'api/horizon.settings': init => init.method === 'POST'
      ? Response.json({ error: 'too-large' }, { status: 413 })
      : { settings: normalize(DEFAULTS) },
  });
  const client = createSettingsClient({ fetch, storage: memoryStorage(), urls: URL });
  client.update({ usage: { enabled: false } });
  await client.flush();
  assert.match(client.getSnapshot().error, /保存失败：too-large/);
  assert.equal(client.getSnapshot().settings.usage.enabled, true, 'rolled back to server');
  client.dispose();
});

test('client loads the custom background as an object URL and revokes replaced ones', async () => {
  let rev = 1;
  let created = 0;
  const revoked: string[] = [];
  const urls = { createObjectURL: () => `blob:${created++}`, revokeObjectURL: (url: string) => revoked.push(url) };
  const settings = () => mergePatch(normalize(DEFAULTS), { background: { custom: rev > 0, type: 'image/webp', rev } }, { trusted: true });
  const { fetch, requests } = fakeFetch({
    'api/horizon.settings': () => ({ settings: settings() }),
    'api/horizon.background': init => init.method === 'POST' ? { settings: settings() } : new Response(WEBP, { headers: { 'content-type': 'image/webp' } }),
  });
  const client = createSettingsClient({ fetch, storage: memoryStorage(), urls });
  await client.load();
  await new Promise(resolve => setTimeout(resolve));
  assert.equal(client.getSnapshot().backgroundUrl, 'blob:0');
  assert.equal(requests.find(request => request.path === 'api/horizon.background?v=1')?.init.cache, 'no-store');
  rev = 2;
  await client.load();
  await new Promise(resolve => setTimeout(resolve));
  assert.equal(client.getSnapshot().backgroundUrl, 'blob:1');
  assert.deepEqual(revoked, ['blob:0']);
  await client.uploadBackground(new File(['<svg/>'], 'file.svg', { type: 'image/svg+xml' }));
  assert.match(client.getSnapshot().error, /PNG、JPEG 或 WebP/);
  await client.uploadBackground(new File([new Uint8Array(LIMITS.backgroundBytes + 1)], 'file.png', { type: 'image/png' }));
  assert.match(client.getSnapshot().error, /不能超过/);
  rev = 0;
  await client.clearBackground();
  assert.equal(client.getSnapshot().backgroundUrl, undefined);
  assert.deepEqual(revoked, ['blob:0', 'blob:1']);
  client.dispose();
});

test('a reload cannot reuse an uploaded image from another profile with the same revision', async () => {
  const storage = memoryStorage();
  const next = Promise.withResolvers<Response>();
  let profile = 'A';
  const { fetch } = fakeFetch({
    'api/horizon.settings': () => ({ settings: { profile: { name: profile }, background: { custom: true, type: 'image/png', rev: 1 } } }),
    'api/horizon.background': () => profile === 'A' ? new Response(PNG) : next.promise,
  });
  const revoked: string[] = [];
  const urls = { createObjectURL: () => `blob:${profile}`, revokeObjectURL: (url: string) => revoked.push(url) };
  const client = createSettingsClient({ storage, fetch, urls });
  await client.load(); await tick();
  assert.equal(client.getSnapshot().backgroundUrl, 'blob:A');
  const cached = JSON.parse(storage.getItem(CACHE_KEY)!);
  assert.equal('profile' in cached || 'background' in cached, false);
  profile = 'B';
  await client.load();
  assert.equal(client.getSnapshot().settings.profile.name, 'B');
  assert.equal(client.getSnapshot().backgroundUrl, undefined);
  assert.deepEqual(revoked, ['blob:A']);
  next.resolve(new Response(PNG)); await tick();
  assert.equal(client.getSnapshot().backgroundUrl, 'blob:B');
  client.dispose();
});

test('a missing current revision never leaves an earlier image displayed', async () => {
  let rev = 1;
  const { fetch } = fakeFetch({
    'api/horizon.settings': () => ({ settings: { background: { custom: true, type: 'image/png', rev } } }),
    'api/horizon.background': () => rev === 1 ? new Response(PNG) : new Response(null, { status: 404 }),
  });
  const revoked: string[] = [];
  const urls = { createObjectURL: () => 'blob:first', revokeObjectURL: (url: string) => revoked.push(url) };
  const client = createSettingsClient({ fetch, storage: memoryStorage(), urls });
  await client.load();
  await tick();
  assert.equal(client.getSnapshot().backgroundUrl, 'blob:first');
  rev++;
  await client.load();
  await tick();
  assert.equal(client.getSnapshot().backgroundUrl, undefined);
  assert.match(client.getSnapshot().error, /背景读取失败/);
  assert.deepEqual(revoked, ['blob:first']);
  client.dispose();
});

test('identity shows the signed-in account, otherwise the editable local profile', () => {
  const settings = mergePatch(normalize(DEFAULTS), { profile: { name: '本地', subtitle: '签名', avatar: 'data:image/png;base64,AAAA' } });
  const local = resolveIdentity(settings, { status: 'signed-out' });
  assert.deepEqual(local, { source: 'local', name: '本地', subtitle: '签名', avatar: { kind: 'image', src: 'data:image/png;base64,AAAA' } });
  for (const status of ['loading', 'error', 'unavailable'] as const) assert.equal(resolveIdentity(settings, { status }).source, 'local', status);
  const account = resolveIdentity(settings, { status: 'signed-in', profile: { name: 'DeepSeeker', contact: 'demo@example.test', avatarUrl: 'https://cdn/x.png' } });
  assert.equal(account.source, 'account');
  assert.equal(account.name, 'DeepSeeker');
  assert.deepEqual(account.avatar, { kind: 'image', src: 'https://cdn/x.png', fallback: local.avatar });
  assert.equal(resolveIdentity(settings, { status: 'signed-in', profile: { contact: 'demo@example.test' } }).name, '已登录账号');
  assert.equal(resolveIdentity(settings, { status: 'signed-in' }).name, '已登录账号', 'profile still loading or failed');
  assert.equal(resolveIdentity(settings, { status: 'signed-in' }).avatar.kind, 'image', 'local avatar while account picture is unknown');
  const opted = mergePatch(settings, { profile: { preferAccount: false } });
  assert.equal(resolveIdentity(opted, { status: 'signed-in', profile: { name: 'X' } }).source, 'local');
});

test('account client metadata follows the actual Web boot release', async t => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, '__DSH_BOOT__');
  Object.defineProperty(globalThis, '__DSH_BOOT__', { configurable: true, value: { release: { version: '0.3.0-rc.2' } } });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, '__DSH_BOOT__', previous);
    else Reflect.deleteProperty(globalThis, '__DSH_BOOT__');
  });
  let version: string | undefined;
  const states: AccountState[] = [];
  const stop = watchAccount({ locale: { getSnapshot: () => ({ active: 'zh-CN' }) }, remote: {
    $stream: () => ({ async *[Symbol.asyncIterator]() {
      yield { value: { type: 'snapshot', state: { status: 'credential-stored' } }, accept() {} };
      yield { value: { type: 'credentials-changed', state: { status: 'signed-out' } }, accept() {} };
    }, dispose() {} }),
    account: { watch() {}, async getProfile(meta) { version = meta.version; return { ok: false }; } },
  } }, { setAccount(value) { states.push(value); } });
  t.after(stop);
  await tick();
  assert.equal(version, '0.3.0-rc.2');
  assert.ok(states.some(state => state.status === 'signed-in'));
  assert.equal(states.at(-1)?.status, 'signed-out');
});

test('account watcher follows stream frames, discards stale profiles and stops on dispose', async () => {
  type Watch = { status: string } | null;
  type Profile = Awaited<ReturnType<AccountContext['remote']['account']['getProfile']>>;
  const frames: Watch[] = [];
  let push!: (value: Watch) => void;
  const profileResolve: ((profile: Profile) => void)[] = [];
  const accounts: AccountState[] = [];
  const ctx: AccountContext = {
    locale: { getSnapshot: () => ({ active: 'zh-CN' }) },
    remote: {
      $stream: ({ name }) => {
        assert.equal(name, 'prism-account');
        return {
          async *[Symbol.asyncIterator]() {
            while (true) {
              const value = await new Promise<Watch>(resolve => { push = resolve; });
              if (value === null) return;
              frames.push(value);
              yield { value, accept() {} };
            }
          },
          dispose() { push?.(null); },
        };
      },
      account: {
        watch() {},
        getProfile(meta) {
          assert.equal(meta.version, '0.2.1-rc.5');
          assert.equal(meta.locale, 'zh-CN');
          return new Promise(resolve => profileResolve.push(resolve));
        },
      },
    },
  };
  const stop = watchAccount(ctx, { setAccount: value => accounts.push(value) });
  await tick();
  push({ status: 'credential-stored' });
  await tick();
  assert.deepEqual(accounts.at(-1), { status: 'signed-in' });
  push({ status: 'signed-out' });
  await tick();
  profileResolve[0]({ ok: true, value: { status: 'ready', value: { name: 'old' } } });
  await tick();
  assert.deepEqual(accounts.at(-1), { status: 'signed-out' }, 'stale profile is ignored');
  push({ status: 'credential-stored' });
  await tick();
  profileResolve[1]({ ok: true, value: { status: 'failed' } });
  await tick();
  assert.deepEqual(accounts.at(-1), { status: 'signed-in', profile: undefined }, 'profile failure keeps the signed-in label');
  stop();
  assert.deepEqual(accounts.at(-1), { status: 'unavailable' });
  assert.equal(frames.length, 3);
});

test('a stale account avatar cannot reappear after the account stream fails', async t => {
  const profile = Promise.withResolvers<Awaited<ReturnType<AccountContext['remote']['account']['getProfile']>>>();
  const states: AccountState[] = [];
  t.mock.method(console, 'error', () => {});
  const stop = watchAccount({
    locale: { getSnapshot: () => ({ active: 'zh-CN' }) },
    remote: {
      $stream: () => ({
        async *[Symbol.asyncIterator]() {
          yield { value: { status: 'credential-stored' }, accept() {} };
          throw new Error('offline');
        },
        dispose() {},
      }),
      account: { watch() {}, getProfile: () => profile.promise },
    },
  }, { setAccount: value => states.push(value) });
  t.after(stop);
  await tick();
  assert.equal(states.at(-1)?.status, 'error');
  profile.resolve({ ok: true, value: { status: 'ready', value: { avatarUrl: 'https://example.test/stale' } } });
  await tick();
  assert.equal(states.at(-1)?.status, 'error');
});

test('surface styles follow preferences while defaults keep the shipped look', () => {
  assert.equal(buildSurfaceStyles(DEFAULTS), surfaceStyles);
  const custom = buildSurfaceStyles(mergePatch(normalize(DEFAULTS), {
    appearance: { veil: 10, veilDark: 70, gap: 6, edge: 9, glass: false },
    pages: { automation: false, settingsGlass: false },
  }), 'blob:abc');
  assert.match(custom, /--prism-veil:10%/);
  assert.match(custom, /\{--prism-veil:70%\}/);
  assert.match(custom, /--prism-gap:6px;--prism-edge:9px/);
  assert.match(custom, /url\("blob:abc"\)/);
  assert.doesNotMatch(custom, /backdrop-filter|task-manager-page|data-detail-tab|data-menu-field|schedule_create|data-shortcut-modal/);
});

test('feature reconciler starts and stops each feature only when its switch flips', () => {
  const log: string[] = [];
  const feature = (name: string) => ({ wanted: (s: Record<string, boolean>) => s[name], start: () => { log.push(`+${name}`); return () => log.push(`-${name}`); } });
  const controller = reconcileFeatures({ a: feature('a'), b: feature('b') });
  controller.sync({ a: true, b: false });
  controller.sync({ a: true, b: false });
  controller.sync({ a: false, b: true });
  controller.sync({ a: true, b: true });
  controller.dispose();
  assert.deepEqual(log, ['+a', '-a', '+b', '+a', '-a', '-b']);
});

test('launcher renders the resolved identity, falling back from a broken account picture', () => {
  const React = fakeReact();
  const { ProfileLauncher } = createComponents(React);
  const identity: Identity = resolveIdentity(normalize({}), { status: 'signed-in', profile: { name: 'DeepSeeker', avatarUrl: 'https://cdn/x.png' } });
  let tree = render(ProfileLauncher({ wide: true, settingsOpen: false, openSettings() {}, identity }));
  const button = find(tree, node => node.type === 'button')[0];
  assert.equal(button.props['aria-label'], 'DeepSeeker · 设置');
  assert.equal(element(tree).props['data-source'], 'account');
  const image = find(tree, node => node.type === 'img')[0];
  assert.equal(image.props.src, 'https://cdn/x.png');
  assert.equal(image.props.referrerPolicy, 'no-referrer');
  fire(image, 'onError');
  React.reset();
  tree = render(ProfileLauncher({ wide: true, settingsOpen: false, openSettings() {}, identity }));
  const local = find(tree, node => node.type === 'img')[0];
  assert.equal(local.props.src, 'api/horizon.background?avatar=sailor');
  fire(local, 'onError');
  React.reset();
  tree = render(ProfileLauncher({ wide: false, identity }));
  assert.equal(find(tree, node => node.type === 'img').length, 0);
  assert.ok(find(tree, node => node.type === 'svg' && node.props['aria-hidden']).length);
});

test('settings page previews the launcher and edits every planned group', () => {
  const React = fakeReact();
  const updates: unknown[] = [];
  const hostCalls: unknown[][] = [];
  const snapshot: ReturnType<SettingsClient['getSnapshot']> = {
    settings: normalize(DEFAULTS), ready: true, saving: false, error: '', backgroundUrl: undefined,
    host: { account: { available: true, enabled: false }, feedback: { available: false, enabled: false, reason: 'unaddressable' }, onboarding: { available: true, enabled: false } },
    hostNotes: { account: { key: 'account', application: 'restart-required' } }, hostBusy: '', hostError: '',
    account: { status: 'signed-out' },
  };
  const store: SettingsClient = {
    ...createSettingsClient({ storage: memoryStorage(), fetch: fakeFetch({}).fetch }),
    getSnapshot: () => snapshot,
    update: patch => updates.push(patch),
    async setHost(...args) { hostCalls.push(args); },
    async loadHost() { hostCalls.push(['read']); },
    async reset() { updates.push('reset'); },
  };
  const components = createComponents(React);
  const { SettingsPage } = createSettingsPage(React, { store, components, resolveIdentity });
  const tree = render(SettingsPage());
  const text = JSON.stringify(tree);
  for (const label of ['本地资料', '外观', '背景', '头像入口', '使用分析', '页面透明', '官方功能', '恢复插件默认', '未登录']) assert.ok(text.includes(label), label);
  assert.doesNotMatch(text, /插件中心|恢复官方功能|radial-gradient/);
  const folded = find(tree, node => node.type === 'details' && !node.props.open);
  for (const label of ['浅色遮罩', '外边距', '官方账号界面']) assert.ok(folded.some(group => JSON.stringify(group).includes(label)), label);
  assert.equal(find(tree, node => node.props.className === 'prism-profile').length, 2, 'wide and rail previews');
  assert.match(text, /需重启 DSH 后生效/);
  assert.match(text, /当前不可修改（unaddressable）/);
  const name = find(tree, node => node.type === 'input' && node.props['aria-label'] === '昵称')[0];
  fire(name, 'onChange', { target: { value: '测试用户' } });
  assert.deepEqual(updates.at(-1), { profile: { name: '测试用户' } });
  const veil = find(tree, node => node.type === 'input' && node.props['aria-label'] === '浅色遮罩')[0];
  fire(veil, 'onChange', { target: { value: '35' } });
  assert.deepEqual(updates.at(-1), { appearance: { veil: 35 } });
  const usage = find(tree, node => node.props.role === 'switch' && node.props['aria-label'] === '启用使用分析')[0];
  click(usage);
  assert.deepEqual(updates.at(-1), { usage: { enabled: false } });
  const advanced = folded.find(group => JSON.stringify(group).includes('官方账号界面'));
  assert.ok(advanced);
  fire(advanced, 'onToggle', { currentTarget: { open: false } });
  assert.deepEqual(hostCalls, []);
  fire(advanced, 'onToggle', { currentTarget: { open: true } });
  assert.deepEqual(hostCalls, [['read']]);
  const feedback = find(tree, node => node.props.role === 'switch' && node.props['aria-label'] === '消息反馈按钮')[0];
  assert.equal(feedback.props.disabled, true);
  click(find(tree, node => node.props.role === 'switch' && node.props['aria-label'] === '官方账号界面')[0]);
  assert.deepEqual(hostCalls.at(-1), ['account', true]);
  const switches = find(tree, node => node.props.role === 'switch');
  assert.ok(switches.every(node => typeof node.props['aria-label'] === 'string'));
  assert.doesNotMatch(text, /https?:\/\//);

  const rerender = () => { React.reset(); return render(SettingsPage()); };
  for (const draft of ['', 'A ', 'A B']) {
    fire(name, 'onChange', { target: { value: draft } });
    snapshot.settings = mergePatch(snapshot.settings, updates.at(-1));
    assert.equal(find(rerender(), node => node.props['aria-label'] === '昵称')[0].props.value, draft);
  }
  fire(name, 'onBlur');
  snapshot.error = '保存失败：too-large';
  snapshot.host!.feedback.reason = 'private-detail';
  const legacy = { key: 'account' as const, application: 'failed', error: { code: 'locked', diagnostic: 'private-detail' } };
  snapshot.hostNotes.account = legacy;
  const failed = JSON.stringify(rerender());
  assert.match(failed, /保存失败/);
  assert.match(failed, /locked/);
  assert.doesNotMatch(failed, /已同步到服务端|private-detail/);
  legacy.error.code = 'private-detail';
  assert.doesNotMatch(JSON.stringify(rerender()), /private-detail/);
});
