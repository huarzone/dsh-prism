/** 从实际分发的浏览器包挂载使用分析，确认只请求宿主共享的 React。 */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

import { browserHost, click, fakeReact, find, render, type BrowserModule } from './fixtures.mts';

test('the distributed main slot runs its effect and can retry after an invalid success body', async () => {
  const React = fakeReact();
  const effects: Parameters<typeof React.useEffect>[0][] = [];
  React.useEffect = effect => { effects.push(effect); };
  const source = await readFile(resolve(import.meta.dirname, '../dist/client.js'), 'utf8');
  let loaded: BrowserModule | undefined;
  let requests = 0;
  const listeners = new Set<() => void>();
  runInNewContext(source, {
    window: { __ModuleLoader__: { load: (value: BrowserModule) => { loaded = value; } } },
    document: { visibilityState: 'visible', addEventListener: (_: string, f: () => void) => listeners.add(f),
      removeEventListener: (_: string, f: () => void) => listeners.delete(f) },
    AbortController, setTimeout, clearTimeout,
    fetch: async (url: string) => url === 'api/horizon.settings' ? Response.json({ settings: {} }) :
      Response.json(++requests === 1 ? { calls: [] } : { calls: [], sessions: [], skipped: [], cursor: 1, generatedAt: 2 }),
  });
  assert.ok(loaded);
  const { ctx, slots } = browserHost();
  loaded.factory(() => React).apply(ctx);
  const entry = slots.find(slot => slot.options.name === 'sidebar.panellist');
  const main = slots.find(slot => slot.options.name === 'main' && slot.options.key === entry?.options.id);
  assert.ok(entry && main);
  const tree = render(main.component());
  assert.ok(find(tree, node => node.type === 'h1').length);
  const dispose = effects[0]();
  assert.ok(dispose);
  try {
    await new Promise<void>(resolve => setImmediate(resolve));
    React.reset();
    const failed = render(main.component());
    assert.ok(find(failed, node => node.props.role === 'alert').length);
    const button = find(failed, node => node.type === 'button' && node.children.includes('重试'))[0];
    click(button);
    await new Promise<void>(resolve => setImmediate(resolve));
    assert.equal(requests, 2);
    React.reset();
    const ready = render(main.component());
    assert.equal(find(ready, node => node.props.role === 'alert').length, 0);
    assert.ok(find(ready, node => node.props['aria-label'] === '活动热力图周期').length);
  } finally { dispose(); }
  assert.equal(listeners.size, 0);
});

test('distributed bundle mounts the usage entry through host shared React only', async () => {
  const source = await readFile(resolve(import.meta.dirname, '../dist/client.js'), 'utf8');
  let loaded: BrowserModule | undefined;
  const React = fakeReact();
  const requested: string[] = [];
  runInNewContext(source, { window: { __ModuleLoader__: { load: (value: BrowserModule) => { loaded = value; } } } });
  assert.ok(loaded);
  const plugin = loaded.factory(name => {
    requested.push(name);
    assert.equal(name, 'react');
    return React;
  });
  const { ctx, slots } = browserHost();
  plugin.apply(ctx);
  const main = slots.find(slot => slot.options.name === 'main');
  assert.ok(main);
  assert.equal(main.options.key, 'horizon.usage');
  const output = JSON.stringify(render(main.component()));
  assert.match(output, /使用分析/);
  assert.match(output, /30 分钟/);
  assert.match(output, /60 分钟/);
  assert.doesNotMatch(output, /https?:\/\//);
  assert.ok(requested.length > 0);
  assert.deepEqual([...new Set(requested)], ['react']);
});
