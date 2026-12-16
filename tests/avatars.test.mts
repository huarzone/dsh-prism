/** 头像来源、弹窗按组加载、异步上传与鉴权资源的独立回归。 */
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import pkg from '../package.json' with { type: 'json' };
import { createHostControls, createSettingsHandlers, createSettingsStore } from '../dist/settings/server.mjs';
import { click, fakeReact, find, fire, render, type TestHooks } from './fixtures.mts';

const require = createRequire(import.meta.url);
const { AVATARS, normalize, mergePatch } = require('../dist/settings/model.cjs');
const { createSettingsClient, resolveIdentity } = require('../dist/settings/client.cjs');
const { createSettingsPage } = require('../dist/settings/page.cjs');
const { createComponents } = require('../dist/client.cjs');
const uploaded = 'data:image/png;base64,AAAA';
const signedIn = { status: 'signed-in', profile: { name: 'Account', avatarUrl: 'https://example.test/me' } } as const;
const src = (id: string) => `api/horizon.background?avatar=${id}`;
const tick = () => new Promise<void>(resolve => setImmediate(resolve));

async function fixture(t: TestHooks) {
  const dir = await mkdtemp(join(tmpdir(), 'prism-avatar-'));
  t.after(() => rm(dir, { recursive: true }));
  const store = createSettingsStore(dir);
  return { dir, store, ...createSettingsHandlers(store, createHostControls({ get: () => undefined })) };
}

test('legacy defaults use the sailor; account names and old uploads survive explicit avatar changes', () => {
  for (const avatar of ['pixel', undefined, 'https://example.test/bad', 'data:image/svg+xml;base64,AAAA']) {
    const prefs = normalize({ profile: { avatar, avatarChoice: '../x' } });
    assert.equal(prefs.profile.avatarChoice, 'auto');
    assert.equal(resolveIdentity(prefs).avatar.src, src('sailor'));
    assert.equal(resolveIdentity(prefs, signedIn).avatar.src, signedIn.profile.avatarUrl);
  }
  const old = normalize({ profile: { avatar: uploaded } });
  const account = resolveIdentity(old, signedIn);
  assert.equal(account.avatar.src, signedIn.profile.avatarUrl);
  const local = mergePatch(old, { profile: { avatarChoice: 'fox' } });
  assert.deepEqual(resolveIdentity(local, signedIn), { ...account, avatar: { kind: 'image', src: src('fox') } });
  assert.equal(resolveIdentity(mergePatch(local, { profile: { avatarChoice: 'upload' } }), signedIn).avatar.src, uploaded);
  assert.deepEqual(resolveIdentity(mergePatch(local, { profile: { avatarChoice: 'auto' } }), signedIn), account);
  assert.equal(resolveIdentity(mergePatch(old, { profile: { preferAccount: false } }), signedIn).avatar.src, uploaded);
  assert.equal(normalize({ profile: { avatarChoice: 'upload' } }).profile.avatarChoice, 'auto');
});

test('a failed preset can be selected again after another avatar loads', () => {
  const react = fakeReact();
  const { Avatar } = createComponents(react);
  const image = (id: string) => {
    react.reset();
    return find(render(Avatar({ avatar: { kind: 'image', src: src(id) } })), n => n.type === 'img')[0];
  };
  fire(image('fox'), 'onError');
  assert.equal(image('fox'), undefined);
  const other = image('sail');
  if (other.props.onLoad) fire(other, 'onLoad');
  assert.ok(image('fox'));
});

test('avatar GET uses only packaged files and cannot read, replace or clear an uploaded wallpaper', async t => {
  const { store, background } = await fixture(t);
  const image = new Uint8Array(await readFile(join(import.meta.dirname, '../assets/wallpaper.webp')));
  await store.saveBackground(image, 'image/webp');
  const get = (id: string) => background(new Request('http://test/' + src(id)));
  assert.equal(new Set(AVATARS.map(item => item.id)).size, AVATARS.length);
  assert.deepEqual(pkg.files.filter(name => name.startsWith('assets/avatars/')).sort(), AVATARS.map(item => `assets/avatars/${item.id}.webp`).sort());
  assert.ok(!pkg.files.includes('assets/avatars-preview.webp'));
  const files = new Set<string>();
  let total = 0;
  for (const { id } of AVATARS) {
    const res = await get(id);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('content-type'), 'image/webp');
    assert.match(res.headers.get('cache-control') ?? '', /private/);
    const file = `assets/avatars/${id}.webp`;
    assert.ok(pkg.files.includes(file));
    const bytes = await readFile(join(import.meta.dirname, '..', file));
    assert.deepEqual(new Uint8Array(await res.arrayBuffer()), new Uint8Array(bytes));
    files.add(bytes.toString('base64'));
    total += bytes.length;
  }
  assert.equal(files.size, AVATARS.length);
  assert.ok(total <= 128 * 1024, 'avatar set stays within the package budget');
  const bundle = await readFile(join(import.meta.dirname, '../dist/client.js'), 'utf8');
  for (const encoded of files) assert.ok(!bundle.includes(encoded));
  for (const query of ['unknown', '', 'auto', 'upload', '../icon', 'fox&v=1', 'fox&thumb=1', 'fox&preset=whale', 'fox&illustration=light', 'fox&avatar=sailor']) {
    assert.ok([400, 404].includes((await get(query)).status), query);
  }
  const denied = await background(new Request('http://test/' + src('fox'), {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ reset: true }),
  }));
  assert.equal(denied.status, 405);
  assert.deepEqual(new Uint8Array((await store.readBackground())!.bytes), image);
});

async function mount(t: TestHooks) {
  const { store, dir, settings } = await fixture(t);
  await store.update({ profile: { avatar: uploaded } });
  const client = createSettingsClient({ storage: { getItem: () => null, setItem() {} },
    fetch: async (url, options) => {
      assert.equal(url, 'api/horizon.settings');
      return settings(new Request(`http://test/${url}`, options));
    },
  });
  t.after(() => client.dispose());
  await client.load();
  client.setAccount(signedIn);
  const react = fakeReact();
  const { SettingsPage } = createSettingsPage(react, { store: client, components: createComponents(react), resolveIdentity });
  const draw = () => { react.reset(); return render(SettingsPage()); };
  const button = (label: string) => find(draw(), n => n.type === 'button' && (n.children.includes(label) || n.props['aria-label'] === label))[0];
  const pick = (id: string) => click(find(draw(), n => n.props['data-avatar'] === id)[0]);
  return { dir, client, draw, button, pick };
}

test('dialog loads just the chosen collection, closes without changes and restores the last upload', async t => {
  const { dir, client, draw, button, pick } = await mount(t);
  const dialog = () => find(draw(), n => n.type === 'dialog')[0];
  const choices = () => find(dialog(), n => n.props['data-avatar'] && n.props['data-avatar'] !== 'upload' && n.props['data-avatar'] !== 'auto');
  assert.equal(dialog(), undefined);
  assert.equal(find(draw(), node => node.type === 'img' && String(node.props.src).includes('?avatar=')).length, 0);
  assert.ok(button('上传头像'));
  click(button('预设头像'));
  assert.ok(dialog());
  const animals = choices().map(n => n.props['data-avatar']);
  assert.ok(animals.includes('sailor') && animals.includes('fox'));
  const animal = (id: string) => choices().find(n => n.props['data-avatar'] === id)!;
  fire(find(animal('whale'), n => n.type === 'img')[0], 'onError');
  assert.equal(animal('whale').props.disabled, true);
  assert.equal(animal('fox').props.disabled, false);
  const stopped: string[] = [];
  for (const key of ['Escape', 'Tab', 'Enter']) fire(dialog(), 'onKeyDown', { key, stopPropagation: () => stopped.push(key) });
  assert.deepEqual(stopped, ['Escape', 'Tab']);
  const keys = [...animals];
  for (const label of ['手绘', '折纸']) {
    click(button(label));
    keys.push(...choices().map(n => n.props['data-avatar']));
    assert.ok(choices().length <= 8);
  }
  assert.deepEqual(keys.sort(), AVATARS.map(a => a.id).sort());
  fire(dialog(), 'onCancel', { preventDefault() {} });
  assert.equal(dialog(), undefined);
  assert.equal(client.getSnapshot().settings.profile.avatarChoice, 'auto');
  click(button('预设头像')); click(button('手绘')); pick('sail');
  assert.equal(dialog(), undefined);
  assert.equal(find(draw(), n => n.type === 'img' && n.props.src === src('sail')).length, 3);
  await client.flush();
  const saved = await createSettingsStore(dir).read();
  assert.equal(saved.profile.avatarChoice, 'sail');
  assert.equal(saved.profile.avatar, uploaded);
  assert.equal(saved.nav.launcher, false);
  click(button('预设头像')); pick('upload');
  assert.equal(resolveIdentity(client.getSnapshot().settings, signedIn).avatar.src, uploaded);
  click(button('预设头像')); pick('auto'); await client.flush();
  assert.equal(resolveIdentity(client.getSnapshot().settings, signedIn).avatar.src, signedIn.profile.avatarUrl);
});

test('an upload arriving after a preset cannot undo the choice; new uploads crop and only change the avatar', async t => {
  const { client, draw, button, pick } = await mount(t);
  const originalBitmap = Object.getOwnPropertyDescriptor(globalThis, 'createImageBitmap');
  const originalDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const next = Promise.withResolvers<object>();
  const closed: number[] = [];
  let decoded = 0;
  const bitmap = (index: number) => ({ width: 260, height: 200, close: () => closed.push(index) });
  const args: number[][] = [];
  const result = 'data:image/webp;base64,BBBB';
  const canvas = { getContext: () => ({ drawImage: (_: unknown, ...values: number[]) => args.push(values) }), toDataURL: () => result };
  Object.defineProperty(globalThis, 'document', { configurable: true, value: { createElement: () => canvas } });
  Object.defineProperty(globalThis, 'createImageBitmap', { configurable: true, value: () => ++decoded === 1 ? next.promise : Promise.resolve(bitmap(decoded)) });
  t.after(() => {
    if (originalBitmap) Object.defineProperty(globalThis, 'createImageBitmap', originalBitmap);
    else Reflect.deleteProperty(globalThis, 'createImageBitmap');
    if (originalDocument) Object.defineProperty(globalThis, 'document', originalDocument);
    else Reflect.deleteProperty(globalThis, 'document');
  });
  const upload = () => {
    const row = find(draw(), n => n.props.className === 'prism-settings-actions' && find(n, x => x.children.includes('上传头像')).length)[0];
    fire(find(row, n => n.type === 'input')[0], 'onChange', { target: { files: [new File(['example'], 'file.png', { type: 'image/png' })] } });
  };
  upload();
  assert.equal(button('处理中…').props.disabled, true);
  click(button('预设头像')); pick('fox');
  next.resolve(bitmap(1));
  await tick();
  assert.equal(client.getSnapshot().settings.profile.avatarChoice, 'fox');
  assert.equal(client.getSnapshot().settings.profile.avatar, uploaded);
  upload(); await tick(); await client.flush();
  const saved = client.getSnapshot().settings;
  assert.equal(saved.profile.avatarChoice, 'upload');
  assert.equal(resolveIdentity(saved, signedIn).avatar.src, result);
  assert.equal(resolveIdentity(saved, signedIn).name, 'Account');
  assert.deepEqual(closed, [1, 2]);
  assert.deepEqual(args.at(-1), [30, 0, 200, 200, 0, 0, 128, 128]);

  canvas.toDataURL = () => { throw new Error('private-avatar-diagnostic'); };
  upload(); await tick();
  const text = JSON.stringify(draw());
  assert.match(text, /头像处理失败/);
  assert.doesNotMatch(text, /private-avatar-diagnostic/);
  assert.equal(client.getSnapshot().settings.profile.avatar, result);
});
