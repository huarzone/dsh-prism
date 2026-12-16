/** 验证 Prism 主题、槽位生命周期、原生界面样式与内联资源。 */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

import pkg from '../package.json' with { type: 'json' };
import type { SettingsPatch } from '../src/settings/client.cjs';
import { browserHost, click, element, fakeReact, find, render, type BrowserModule } from './fixtures.mts';

const require = createRequire(import.meta.url);
const { apply, inject, themeTokens, createComponents, buildSurfaceStyles, surfaceStyles, wallpaper, USAGE_PANEL } = require('../dist/client.cjs');

function fixture() {
  let removedTokens = 0;
  const host = browserHost((source, tokens) => {
    assert.equal(source, 'dsh-prism');
    assert.equal(tokens, themeTokens);
    return () => { removedTokens++; };
  });
  const removed = () => ({ tokens: removedTokens, slots: host.slots.length - host.active.size });
  return { ...host, removed };
}

test('plugin uses public theme and settings-launcher services with disposable resources', () => {
  const { ctx, effects, slots, pages, removed } = fixture();
  assert.deepEqual(inject, ['theme', 'slots']);
  apply(ctx);
  assert.deepEqual(slots.map(slot => slot.options.name), [
    'shell.overlay', 'settings.section',
    'main', 'sidebar.panellist',
  ]);
  const surface = slots[0];
  assert.equal(surface.options.id, 'horizon.theme');
  assert.equal(typeof surface.component, 'function');
  assert.ok(!slots.some(slot => slot.options.name === 'settings.launcher'), 'native account launcher stays available by default');
  assert.deepEqual(pages.map(page => page.deps), [['layout'], ['remote', 'remote.account', 'locale']]);
  pages[0].dispose();
  effects.reverse().forEach(dispose => dispose());
  assert.deepEqual(removed(), { tokens: 1, slots: 4 });
});

test('usage does not shadow the native plugin manager', () => {
  const { ctx, slots } = fixture();
  apply(ctx);
  const [page, entry] = slots.slice(2).map(slot => slot.options);
  assert.ok(!slots.some(slot => slot.options.id === 'plugins'));
  assert.deepEqual(page, { name: 'main', key: USAGE_PANEL });
  assert.equal(entry.id, USAGE_PANEL);
  assert.equal(entry.label, '使用分析');
  assert.ok(entry.order !== undefined && entry.order > 0 && entry.order < 10, 'usage sits between native plugins (0) and other plugins (10)');
  assert.equal(entry.priority, undefined);
});

test('layout registers only 使用分析 without asset, creative or execution workspaces', () => {
  const { ctx, slots: registrations, pages, removed } = fixture();
  apply(ctx);
  assert.equal(USAGE_PANEL, 'horizon.usage');
  const entries = registrations.filter(item => item.options.name === 'sidebar.panellist');
  const panels = registrations.filter(item => item.options.name === 'main');
  assert.equal(entries.length, 1);
  assert.equal(panels.length, 1);
  assert.deepEqual(entries[0].options, { name: 'sidebar.panellist', id: USAGE_PANEL, order: 1, label: '使用分析' });
  assert.deepEqual(panels[0].options, { name: 'main', key: USAGE_PANEL });
  assert.equal(typeof entries[0].component, 'function');
  assert.equal(typeof panels[0].component, 'function');
  assert.doesNotMatch(JSON.stringify(registrations.map(item => item.options)), /assets|creative|studio|execution|素材库|创作工作台|执行台/);
  assert.ok(pages.every(page => !page.deps.includes('sidebarRight') && !page.deps.includes('sidebarRightTabs')));
  pages[0].dispose();
  assert.equal(removed().slots, 2, 'layout releases only the usage panel and entry');
});

test('theme and usage switches reconcile without duplicate slots while settings remain mounted', async () => {
  const clientRequire = createRequire(new URL('../dist/client.cjs', import.meta.url));
  const { DEFAULTS, normalize } = require('../dist/settings/model.cjs');
  let settings = normalize(DEFAULTS);
  const listeners = new Set<() => void>();
  const store = {
    getSnapshot: () => ({ settings }), subscribe: (callback: () => void) => { listeners.add(callback); return () => listeners.delete(callback); },
    load() {}, flush() {},
  };
  const module: { exports: Partial<typeof import('../src/client.cjs')> } = { exports: {} };
  runInNewContext(await readFile(new URL('../dist/client.cjs', import.meta.url), 'utf8'), {
    module, exports: module.exports, __dirname: resolve(import.meta.dirname, '../dist'),
    require: (name: string) => name === './settings/client.cjs'
      ? { ...require('../dist/settings/client.cjs'), createSettingsClient: () => store } : clientRequire(name),
  });
  let activeTokens = 0;
  const { ctx, effects, active, pages } = browserHost(() => {
    activeTokens++;
    return () => { activeTokens--; };
  });
  assert.ok(module.exports.apply);
  module.exports.apply(ctx);
  const settingsSlots = () => [...active].filter(({ options }) => options.name === 'settings.section');
  const usageSlots = () => [...active].filter(({ options }) => options.id === USAGE_PANEL || options.key === USAGE_PANEL);
  const surfaceSlots = () => [...active].filter(({ options }) => options.id === 'horizon.theme');
  const originalSettings = settingsSlots();
  assert.equal(originalSettings.length, 1);
  assert.equal(originalSettings[0].options.id, 'dsh-prism');
  assert.equal(originalSettings[0].options.label, '用量与主题');
  assert.equal(active.size, 4);
  assert.equal(activeTokens, 1);
  assert.equal(usageSlots().length, 2);
  assert.equal(surfaceSlots().length, 1);
  const update = (value: SettingsPatch) => {
    settings = normalize(value);
    listeners.forEach(notify => notify());
    assert.deepEqual(settingsSlots(), originalSettings, 'settings stay available while features are disabled');
    const identities = [...active].map(({ options }) => `${options.name}:${options.id ?? options.key ?? ''}`);
    assert.equal(new Set(identities).size, identities.length, 'preference changes must not duplicate slots');
  };
  update({ appearance: { enabled: false }, usage: { enabled: true } });
  assert.equal(activeTokens, 0);
  assert.equal(surfaceSlots().length, 0);
  assert.equal(usageSlots().length, 2);
  update({ appearance: { enabled: true }, usage: { enabled: false } });
  assert.equal(activeTokens, 1);
  assert.equal(surfaceSlots().length, 1);
  assert.equal(usageSlots().length, 0);
  update({ appearance: { enabled: false }, usage: { enabled: false } });
  assert.equal(activeTokens, 0);
  assert.equal(surfaceSlots().length, 0);
  assert.equal(usageSlots().length, 0);
  assert.equal(active.size, 1, 'settings remain available');
  update({ appearance: { enabled: false }, usage: { enabled: false }, nav: { launcher: true } });
  assert.equal([...active].find(slot => slot.options.name === 'settings.launcher')?.options.priority, -1);
  update(DEFAULTS);
  assert.equal(activeTokens, 1);
  assert.equal(surfaceSlots().length, 1);
  assert.equal(usageSlots().length, 2);
  assert.equal(active.size, 4);
  const restored = [...active];
  update(DEFAULTS);
  assert.deepEqual([...active], restored, 'unchanged preferences do not remount active slots');
  pages.reverse().forEach(page => page.dispose());
  effects.reverse().forEach(dispose => dispose());
  assert.equal(active.size, 0);
  assert.equal(activeTokens, 0);
  assert.equal(listeners.size, 0);
});

test('sidebar More menu is left to the official entry-customization plugin', () => {
  const { ctx, slots } = fixture();
  apply(ctx);
  for (const slot of slots) assert.notEqual(slot.options.name, 'sidebar.panellist.actions');
});

test('theme overrides specify readable light and dark palettes without remote assets', () => {
  assert.ok(Object.keys(themeTokens).length >= 8);
  for (const [name, colors] of Object.entries(themeTokens)) {
    assert.match(name, /^--dsw-(?:alias|specific)-/);
    assert.match(colors.light, /^#[\da-f]{6}(?:[\da-f]{2})?$/i);
    assert.match(colors.dark, /^#[\da-f]{6}(?:[\da-f]{2})?$/i);
  }
  assert.equal(themeTokens['--dsw-alias-bg-base'].light, '#f2f8fd');
  assert.equal(themeTokens['--dsw-alias-bg-base'].dark, '#0f1a26');
  assert.equal(themeTokens['--dsw-alias-brand-primary'].light, '#2f8fd8');
});

test('native control, menu and selection surfaces are translucent in both schemes', () => {
  const surfaces = [
    '--dsw-alias-bg-layer-1', '--dsw-alias-bg-layer-2', '--dsw-alias-bg-layer-3', '--dsw-alias-bg-overlay',
    '--dsw-specific-input-major', '--dsw-specific-menu', '--dsw-specific-selector',
    '--dsw-alias-button-floating-fill', '--dsw-alias-button-elevated-fill', '--dsw-alias-button-ghost-active-fill',
    '--dsw-alias-interactive-bg-hover-solid', '--dsw-specific-sidebar-nav-item-active', '--dsw-alias-bg-module-platform',
    '--dsw-specific-sidebar-nav-item-hover', '--dsw-specific-sidebar-nav-item-active-accent', '--dsw-alias-button-floating-hover',
    '--dsw-alias-button-ghost-active-hover', '--dsw-alias-button-primary-hover', '--dsw-alias-bg-multi-select',
  ] as const;
  for (const name of surfaces) {
    for (const scheme of ['light', 'dark'] as const) {
      const value = themeTokens[name][scheme];
      assert.match(value, /^#[\da-f]{8}$/i, `${name} ${scheme}`);
      assert.ok(parseInt(value.slice(7), 16) < 0xf0, `${name} ${scheme} must be translucent`);
    }
  }
  assert.equal(themeTokens['--dsw-specific-sidebar-fill'].light, '#00000000');
  assert.equal(themeTokens['--dsw-specific-sidebar-fill'].dark, '#00000000');
});

function matchCss(css: string, pattern: RegExp) {
  const match = css.match(pattern);
  assert.ok(match, `missing CSS pattern: ${pattern}`);
  return match;
}

function rule(selector: string, styles = surfaceStyles) {
  const css = styles.split('\n').find(line => line.startsWith(`${selector}{`));
  assert.ok(css, `missing selector: ${selector}`);
  return css;
}

test('left sidebar stays see-through with a frosted backdrop', () => {
  const sidebar = matchCss(surfaceStyles, /> div:has\(> \[data-slot="sidebar"\]\)\{[^}]*\}/)[0];
  const alpha = Number(matchCss(sidebar, /bg-layer-1\) (\d+)%/)[1]);
  assert.ok(alpha <= 50, `sidebar mix ${alpha}% is too opaque`);
  assert.match(sidebar, /backdrop-filter:blur\(/);
  assert.ok(Number(matchCss(surfaceStyles, /\[data-ds-dark-theme\] [^{]+\{--prism-veil:(\d+)%/)[1]) <= 65);
});

test('hover and selection states are tinted highlights, not opaque fills', () => {
  for (const name of ['--dsw-specific-sidebar-nav-item-hover', '--dsw-specific-sidebar-nav-item-active', '--dsw-alias-interactive-bg-hover-solid'] as const) {
    for (const scheme of ['light', 'dark'] as const) assert.ok(parseInt(themeTokens[name][scheme].slice(7), 16) <= 0x40, `${name} ${scheme}`);
  }
});

test('settings glass stays behind content without changing fixed drag-overlay coordinates', () => {
  const selector = '[role="dialog"][data-shortcut-modal="settings"]';
  const panel = rule(selector);
  assert.match(panel, /background:transparent/);
  assert.match(panel, /backdrop-filter:none/);
  assert.match(panel, /isolation:isolate/);
  assert.match(panel, /border:1px solid/);
  assert.doesNotMatch(panel, /(?:^|[;{])(?:transform|filter|perspective|contain|will-change):/);
  const glass = rule(`${selector}::before`);
  assert.match(glass, /content:""/);
  assert.match(glass, /position:absolute;inset:0/);
  assert.match(glass, /z-index:-1;pointer-events:none/);
  assert.match(glass, /border-radius:inherit/);
  assert.match(glass, /backdrop-filter:blur\((?:2[4-9]|[3-9]\d)px\)/);
  assert.ok(Number(matchCss(glass, /bg-base\) (\d+)%/)[1]) <= 30, 'settings glass is too opaque');
  const dark = rule(`[data-ds-dark-theme] ${selector}::before`);
  assert.ok(Number(matchCss(dark, /bg-base\) (\d+)%/)[1]) <= 40, 'dark settings glass is too opaque');
  assert.match(surfaceStyles, /:has\(> \[data-shortcut-modal="settings"\]\)\{--dsw-mask-blur:blur\(/);
  const reduced = surfaceStyles.slice(surfaceStyles.indexOf('@media(prefers-reduced-transparency:reduce)'));
  assert.ok(reduced.includes(`${selector}::before,[data-ds-dark-theme] ${selector}::before{background:var(--dsw-alias-bg-base);backdrop-filter:none}`));
});

const pluginBar = '[data-plugin-panel] [data-plugin-bar][data-natural]';

test('the plugin header never adds a tinted strip or compact divider over the panel', () => {
  for (const glass of [true, false]) {
    const css = buildSurfaceStyles({ appearance: { glass } }, 'blob:lake');
    assert.match(rule(`${pluginBar}::before`, css), /background:transparent/);
    assert.match(rule(`${pluginBar}[data-compact]::after`, css), /border-bottom:none/);
    for (const line of css.split('\n').filter(line => line.includes('[data-plugin-bar]'))) {
      assert.doesNotMatch(line, /bg-overlay|color-mix|box-shadow|backdrop-filter|background:(?!transparent)|position:|pointer-events:|z-index:/);
    }
  }
});

test('scrolling clips the list at the native header boundary without painting over the wallpaper', () => {
  const items = rule(`${pluginBar} ~ :not([data-plugin-bar])`);
  assert.match(items, /animation-timeline:view\(block var\(--plugin-header-scroll-padding,0px\) 0px\)/);
  assert.match(items, /animation-range:exit-crossing/);
  assert.match(surfaceStyles, /@keyframes prism-plugin-clip\{from\{clip-path:inset\(0 /);
  assert.match(surfaceStyles, /to\{clip-path:inset\(100% /);
  assert.doesNotMatch(items, /height:|transform:|opacity:|padding:/);
});

test('without scroll timelines, clip only rows crossing the measured boundary and release on unmount', () => {
  const { bindPluginClipping } = require('../dist/client.cjs');
  const doc = new EventTarget();
  const body = Object.assign(new EventTarget(), {
    scrollTop: 0, style: { getPropertyValue: () => '72px' },
    hasAttribute: (key: string) => key === 'data-plugin-body',
  });
  function row(offsetTop: number) {
    const values = new Map<string, string>();
    return { offsetTop, parentElement: body, values, style: {
      setProperty: (k: string, v: string) => values.set(k, v), removeProperty: (k: string) => values.delete(k),
    } };
  }
  const rows = [row(180), row(275)];
  const fixture = Object.assign(doc, { querySelectorAll: () => rows }) as unknown as Document;
  const unbind = bindPluginClipping(fixture);
  const scroll = (position: number) => {
    body.scrollTop = position;
    const event = new Event('scroll');
    Object.defineProperty(event, 'target', { get: () => body });
    doc.dispatchEvent(event);
  };
  scroll(108);
  assert.equal(rows[0].values.size, 0);
  scroll(145);
  assert.equal(rows[0].values.get('--prism-clip-top'), '37px');
  assert.equal(rows[1].values.size, 0);
  scroll(0);
  assert.equal(rows[0].values.size, 0);
  scroll(300);
  unbind();
  scroll(320);
  assert.ok(rows.every(item => item.values.size === 0));
});

test('automation page drops its opaque base fill so the partition glass shows through', () => {
  const page = 'section[data-testid="task-manager-page"]';
  assert.ok(surfaceStyles.includes(`${page}{background:transparent}`));
  // 详情栏既出现在任务页内，也作为右栏标签页出现（不在 section 下），以其独有的详情页签定位。
  const detail = surfaceStyles.match(/aside:has\(\[data-detail-tab\]\)\{[^}]*\}/)?.[0] ?? '';
  assert.match(detail, /color-mix\(in srgb,var\(--dsw-alias-bg-base\) \d+%,transparent\)/);
  assert.match(detail, /backdrop-filter:blur\(/);
  assert.ok(surfaceStyles.includes('aside:has([data-detail-tab]) :is(footer,p[role]){background:transparent}'));
  assert.ok(surfaceStyles.includes('[data-dockkit-content]:has(aside:has([data-detail-tab])){background:transparent}'));
});

test('every automation field is frosted glass, including portalled and right-panel ones', () => {
  const glass = /background:color-mix\(in srgb,var\(--dsw-alias-bg-base\) (\d+)%,transparent\)/;
  const fields = [
    'section[data-testid="task-manager-page"] div:has(> span > input[type=search])',
    ':is(section[data-testid="task-manager-page"],aside:has([data-detail-tab])) textarea',
    'input[data-menu-field]',
  ];
  for (const selector of fields) {
    const css = rule(selector);
    assert.ok(Number(matchCss(css, glass)[1]) <= 40, `${selector} is too opaque`);
  }
  // 搜索框只给外框上色：内层 Input 外壳与 input 本身必须透明，否则圆角框里会出现一块直角色块。
  assert.ok(surfaceStyles.includes(
    'section[data-testid="task-manager-page"] :is(span:has(> input[type=search]),input[type=search]){background:transparent}'));
  assert.doesNotMatch(surfaceStyles, /input-major\)/, 'the 65% input-major fill reads as a solid block');
  // 会话里的「已创建定时任务」卡片写死 static-neutral 实色，明暗两套都改为半透明。
  assert.match(rule('div[data-tool="schedule_create"]'), /--card-fill:color-mix\(.*--card-hover:color-mix\(/);
  assert.match(rule('body[data-ds-dark-theme] div[data-tool="schedule_create"]'), /--card-fill:color-mix\(/);
  const reduced = surfaceStyles.slice(surfaceStyles.indexOf('@media(prefers-reduced-transparency:reduce)'));
  assert.match(reduced, /input\[data-menu-field\][^{]*\{background:var\(--dsw-alias-bg-base\);backdrop-filter:none\}/);
});

test('sky theme keeps narrow partition seams and a round avatar', () => {
  assert.match(surfaceStyles, /--prism-gap:2px/);
  assert.match(surfaceStyles, /--prism-edge:4px/);
  assert.doesNotMatch(surfaceStyles, /margin:8px/);
  const { ProfileLauncher } = createComponents(fakeReact());
  const css = find(ProfileLauncher({ wide: true, settingsOpen: false, openSettings() {} }), node => node.type === 'style')[0].children[0];
  assert.ok(typeof css === 'string');
  assert.match(css, /\.prism-profile-avatar\{[^}]*border-radius:50%/);
  assert.match(css, /\[data-rail=true\] \.prism-profile-avatar\{[^}]*border-radius:50%/);
});

test('profile launcher opens Settings directly from the avatar and nickname button', () => {
  const { ProfileLauncher } = createComponents(fakeReact());
  let settingsOpened = 0;
  const tree = ProfileLauncher({ wide: true, settingsOpen: false, openSettings() { settingsOpened++; } });
  const text = JSON.stringify(tree);
  assert.match(text, /本地用户/);
  assert.doesNotMatch(text, /Sign in|Sign out|DeepSeek|反馈|登录/);
  const button = find(tree, node => node.type === 'button')[0];
  assert.equal(button.props['aria-haspopup'], 'dialog');
  assert.ok(typeof button.props['aria-label'] === 'string');
  assert.match(button.props['aria-label'], /本地用户.*设置/);
  click(button);
  assert.equal(settingsOpened, 1);
  assert.equal(find(tree, node => node.props.role === 'menu' || node.props.role === 'menuitem').length, 0);
  assert.equal(find(tree, node => node.props.className === 'prism-profile-settings').length, 1);
  assert.doesNotMatch(text, /prism-profile-chevron/);
  for (const wide of [true, false]) {
    const launcher = render(ProfileLauncher({ wide, settingsOpen: false, openSettings() {} }));
    const image = find(launcher, node => node.type === 'img')[0];
    assert.equal(image.props.src, 'api/horizon.background?avatar=sailor');
  }
});

test('collapsed launcher preserves an accessible profile control without nickname text', () => {
  const { ProfileLauncher } = createComponents(fakeReact());
  let settingsOpened = 0;
  const tree = ProfileLauncher({ wide: false, settingsOpen: true, openSettings() { settingsOpened++; } });
  const button = find(tree, node => node.type === 'button' && node.props['aria-haspopup'] === 'dialog')[0];
  assert.ok(button);
  assert.ok(typeof button.props['aria-label'] === 'string');
  assert.match(button.props['aria-label'], /本地用户.*设置/);
  assert.equal(button.props['aria-expanded'], true);
  click(button);
  assert.equal(settingsOpened, 1);
  assert.equal(find(tree, node => node.props['data-prism-nickname']).length, 0);
});

test('theme surface inlines the bundled WebP wallpaper and small-radius native partitions', async () => {
  const { ThemeSurface } = createComponents(fakeReact());
  assert.equal(typeof ThemeSurface, 'function');
  const tree = element(ThemeSurface());
  assert.equal(tree.type, 'style');
  assert.equal(tree.props['data-prism-theme'], true);
  assert.equal(tree.children[0], surfaceStyles);
  const asset = await readFile(resolve(import.meta.dirname, '../assets/wallpaper.webp'));
  assert.equal(asset.subarray(8, 12).toString('latin1'), 'WEBP');
  assert.equal(wallpaper, `data:image/webp;base64,${asset.toString('base64')}`);
  assert.ok(surfaceStyles.includes(`url("${wallpaper}")`));
  assert.match(surfaceStyles, /--prism-radius:8px/);
  for (const slot of ['sidebar', 'main.conversation']) assert.ok(surfaceStyles.includes(`[data-slot="${slot}"]`));
  assert.match(surfaceStyles, /\[data-sidebar-right-panel="push"\]\[data-sidebar-right-open\]/);
  assert.match(surfaceStyles, /data-ds-dark-theme/);
  assert.match(surfaceStyles, /@media\s*\(max-width:767px\)/);
  assert.doesNotMatch(surfaceStyles, /https?:\/\/|grid-template-columns|!important/);
});

test('build inlines the wallpaper so the browser bundle never touches the filesystem', async () => {
  const bundle = await readFile(resolve(import.meta.dirname, '../dist/client.js'), 'utf8');
  assert.ok(bundle.includes(JSON.stringify(wallpaper)));
  assert.doesNotMatch(bundle, /readFileSync|node:fs|@prism-wallpaper|require\('\.\/|createRequire/);
  assert.match(bundle, /prism-usage-page/);
  assert.equal((bundle.match(/function analyze\(/g) ?? []).length, 1, 'shared local modules are bundled only once');
  let registration!: BrowserModule;
  runInNewContext(bundle, { window: { __ModuleLoader__: { load: (value: BrowserModule) => { registration = value; } } } });
  const built = registration.factory(name => { throw new Error(`Unexpected eager host import: ${name}`); });
  assert.equal(registration.id, 'dsh-prism');
  assert.equal(typeof built.apply, 'function');
  const { ctx, slots } = fixture();
  ctx.theme.overrideTokens = (source, tokens) => {
    assert.equal(source, 'dsh-prism');
    assert.equal(JSON.stringify(tokens), JSON.stringify(themeTokens));
    return () => {};
  };
  built.apply(ctx);
  assert.equal(slots.length, 4);
});

test('installing Prism only registers the plugin, leaving native DSH controls untouched', async () => {
  const patch = await readFile(resolve(import.meta.dirname, '../cordis.patch.yml'), 'utf8');
  assert.deepEqual(patch.split('\n').map(line => line.trim()).filter(line => line && !line.startsWith('#')),
    ['- insert:', `- id: ${pkg.name}`, `name: ${pkg.name}`]);
});
