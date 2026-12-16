/**
 * Prism 浏览器端入口：将主题、头像、设置和使用分析注册到 DSH 公开槽位。
 * 偏好来自服务端共享存储，功能按偏好热启停；React 由宿主惰性提供。
 */
import type * as React from 'react';

import { createSettingsClient, watchAccount, resolveIdentity, type AccountContext, type AvatarView, type Identity, type SettingsClient } from './settings/client.cjs';
import { DEFAULTS, normalize, type Settings } from './settings/model.cjs';
import { createSettingsPage } from './settings/page.cjs';
import { createUsageView } from './usage/view.cjs';

declare function require(name: 'react'): typeof React;
declare function require(name: 'node:fs'): typeof import('node:fs');
declare function require(name: 'node:path'): typeof import('node:path');

// Native surfaces carry alpha so the wallpaper shows through inputs, buttons, selections and menus.
const themeTokens = {
  '--dsw-alias-bg-base': { light: '#f2f8fd', dark: '#0f1a26' },
  '--dsw-alias-bg-layer-1': { light: '#ffffffb8', dark: '#162433b8' },
  '--dsw-alias-bg-layer-2': { light: '#eaf4fcb3', dark: '#1e3144b3' },
  '--dsw-alias-bg-layer-3': { light: '#dcecf9b3', dark: '#263b52b3' },
  '--dsw-alias-bg-overlay': { light: '#f6fbffd9', dark: '#1a2b3cd9' },
  '--dsw-alias-bg-module-platform': { light: '#eef6fdb3', dark: '#1a2b3cb3' },
  '--dsw-alias-border-l1': { light: '#d6e6f3', dark: '#29405a' },
  '--dsw-alias-border-l2': { light: '#c2d9ec', dark: '#36506d' },
  '--dsw-alias-brand-primary': { light: '#2f8fd8', dark: '#7cc4f5' },
  '--dsw-alias-label-primary': { light: '#1d3448', dark: '#e8f2fb' },
  '--dsw-alias-label-secondary': { light: '#5d7890', dark: '#9fb8cf' },
  '--dsw-alias-button-floating-fill': { light: '#ffffffa6', dark: '#162433b3' },
  '--dsw-alias-button-elevated-fill': { light: '#ffffffb3', dark: '#20344ab3' },
  '--dsw-alias-button-floating-hover': { light: '#dcecf9c7', dark: '#2b4560c7' },
  '--dsw-alias-button-primary-hover': { light: '#2f8fd8cc', dark: '#7cc4f5cc' },
  '--dsw-alias-button-ghost-active-fill': { light: '#2f8fd829', dark: '#7cc4f529' },
  '--dsw-alias-button-ghost-active-hover': { light: '#2f8fd83d', dark: '#7cc4f53d' },
  '--dsw-alias-bg-multi-select': { light: '#2f8fd829', dark: '#7cc4f529' },
  '--dsw-specific-input-major': { light: '#ffffffa6', dark: '#14222fb3' },
  '--dsw-specific-menu': { light: '#f4f9fec7', dark: '#1a2b3cc7' },
  '--dsw-specific-sidebar-fill': { light: '#00000000', dark: '#00000000' },
  // Hover / selection are brand-tinted glass highlights instead of solid grey or white blocks.
  '--dsw-alias-interactive-bg-hover-solid': { light: '#2f8fd81f', dark: '#7cc4f51f' },
  '--dsw-specific-selector': { light: '#2f8fd824', dark: '#7cc4f524' },
  '--dsw-specific-sidebar-nav-item-hover': { light: '#2f8fd81f', dark: '#7cc4f51f' },
  '--dsw-specific-sidebar-nav-item-active': { light: '#2f8fd833', dark: '#7cc4f52e' },
  '--dsw-specific-sidebar-nav-item-active-accent': { light: '#2f8fd83d', dark: '#7cc4f538' },
};

// @prism-wallpaper:start — 构建时用内联 data URI 替换 Node 文件读取。
const wallpaper = `data:image/webp;base64,${require('node:fs').readFileSync(require('node:path').join(__dirname, '../assets/wallpaper.webp')).toString('base64')}`;
// @prism-wallpaper:end
const embeddedWallpaper = wallpaper;

// Slot attributes and shell regions are checked against the pinned DSH version.
const frame = '[data-slot="root"] > div:has(> [data-shell-bottom]):has([data-prism-theme])';
// The settings dialog is portalled to <body>, outside the frame, so it is targeted by its own attributes.
const settingsDialog = '[role="dialog"][data-shortcut-modal="settings"]';
// DSH 0.3 测量副本没有 data-natural；不能改变它的高度或滚动距离。
const pluginBar = '[data-plugin-panel] [data-plugin-bar][data-natural]';
const pluginContent = `${pluginBar} ~ :not([data-plugin-bar])`;
const pluginClip = '(animation-timeline:view(block)) and (animation-range:exit-crossing)';
// 官方「自动化任务」（dsh-client-ui-schedule）的实色面：页根、详情栏及其底栏 / 提示、指令输入框、搜索框、
// 时区搜索、会话里的「已创建定时任务」卡片。详情栏也会作为右栏标签页单独出现、时区菜单 portal 到 body，
// 二者都不在任务页 section 内，因此用组件自有属性定位：详情页签 data-detail-tab、菜单输入 data-menu-field。
const automation = 'section[data-testid="task-manager-page"]';
const taskDetail = 'aside:has([data-detail-tab])';
const taskSearch = `${automation} div:has(> span > input[type=search])`;
const taskInstruction = `:is(${automation},${taskDetail}) textarea`;
const taskMenuField = 'input[data-menu-field]';
const taskCard = 'div[data-tool="schedule_create"]';

/** 按偏好生成分区样式；默认偏好下与此前版本一致。`image` 为所选预设或上传图片的 blob 地址，缺省用内置壁纸。 */
export function buildSurfaceStyles(settings: unknown = DEFAULTS, image = wallpaper) {
  const { appearance: a, pages } = normalize(settings);
  const blur = a.glass ? ';backdrop-filter:blur(18px) saturate(140%)' : '';
  const veil = 'color-mix(in srgb,var(--dsw-alias-bg-base) var(--prism-veil),transparent)';
  const field = `background:color-mix(in srgb,var(--dsw-alias-bg-base) 32%,transparent)${blur}`;
  const card = (percent: number) => `color-mix(in srgb,var(--dsw-alias-bg-layer-1) ${percent}%,transparent)`;
  const cardFill = `--card-fill:${card(45)};--card-hover:${card(70)}`;
  return [
    `${frame}{--prism-radius:8px;--prism-gap:${a.gap}px;--prism-edge:${a.edge}px;--prism-veil:${a.veil}%;background-image:linear-gradient(${veil},${veil}),url("${image}");background-size:cover;background-position:center}`,
    `[data-ds-dark-theme] ${frame}{--prism-veil:${a.veilDark}%}`,
    `${frame} > div:has(> [data-slot="sidebar"]){--dsw-specific-sidebar-fill:transparent;margin:var(--prism-edge) calc(var(--prism-gap) / 2) var(--prism-edge) var(--prism-edge);border:1px solid var(--dsw-alias-border-l1);border-radius:var(--prism-radius);background:color-mix(in srgb,var(--dsw-alias-bg-layer-1) ${a.glass ? 42 : 88}%,transparent)${blur}}`,
    `${frame} [data-slot="sidebar"] > div{max-width:100%}`,
    `${frame}[data-sidebar-collapsed] [data-slot="sidebar"] > div{--dsh-sidebar-inline-padding:4px}`,
    `${frame} > div:has(> [data-slot="main"]){margin:var(--prism-edge) calc(var(--prism-gap) / 2);border:1px solid var(--dsw-alias-border-l1);border-radius:var(--prism-radius);background:color-mix(in srgb,var(--dsw-alias-bg-base) 64%,transparent)}`,
    `${frame}[data-rightbar-collapsed] > div:has(> [data-slot="main"]){margin-right:var(--prism-edge)}`,
    `${frame} [data-slot="main.conversation"] > [data-phase]{background:transparent}`,
    `${pluginBar}::before{background:transparent}`,
    `${pluginBar}[data-compact]::after{border-bottom:none}`,
    // 列表越过宿主的滚动安全线时，按越界比例裁去顶部；壁纸和标题本身都不参与滚动遮罩。
    `@supports ${pluginClip}{`,
    '@keyframes prism-plugin-clip{from{clip-path:inset(0 -24px -8px)}to{clip-path:inset(100% -24px -8px)}}',
    `${pluginContent}{animation:prism-plugin-clip linear forwards;animation-duration:auto;animation-timeline:view(block var(--plugin-header-scroll-padding,0px) 0px);animation-range:exit-crossing}`,
    '}',
    `@supports not (${pluginClip}){`,
    `${pluginContent}{clip-path:inset(var(--prism-clip-top,-8px) -24px -8px)}`,
    '}',
    `${frame} [data-sidebar-right-panel="push"][data-sidebar-right-open]{top:var(--prism-edge);bottom:var(--prism-edge);right:var(--prism-edge);max-width:calc(100% - var(--prism-edge) - var(--prism-gap));box-sizing:border-box;border:1px solid var(--dsw-alias-border-l1);border-radius:var(--prism-radius);background:var(--dsw-alias-bg-layer-1)${blur}}`,
    ...pages.automation ? [
      `${automation}{background:transparent}`,
      `${taskDetail}{background:color-mix(in srgb,var(--dsw-alias-bg-base) 38%,transparent)${blur}}`,
      `${taskDetail} :is(footer,p[role]){background:transparent}`,
      // 右栏标签宿主自身也是 bg-base 实色，只在承载任务详情时放开，其他右栏标签不动。
      `[data-dockkit-content]:has(${taskDetail}){background:transparent}`,
      // 搜索框只给圆角外框上色；内层 Input 外壳与 input 透明，避免框内叠出直角色块。
      `${taskSearch}{${field}}`,
      `${automation} :is(span:has(> input[type=search]),input[type=search]){background:transparent}`,
      `${taskInstruction}{${field}}`,
      `${taskMenuField}{${field}}`,
      // 卡片明暗两套各写死一组 static-neutral 实色变量，深色那条带 body[data-ds-dark-theme] 前缀，须同权重覆盖。
      `${taskCard}{${cardFill}${blur}}`,
      `body[data-ds-dark-theme] ${taskCard}{${cardFill}}`,
    ] : [],
    ...pages.settingsGlass ? [
      'div:has(> [data-shortcut-modal="settings"]){--dsw-mask-blur:blur(6px)}',
      // 模糊放在不接收事件的背景层，避免弹窗成为 fixed 拖拽浮层的定位包含块。
      `${settingsDialog}{background:transparent;backdrop-filter:none;isolation:isolate;border:1px solid #ffffff8c;box-shadow:inset 0 1px 0 #ffffffa6,0 18px 48px #0f2a4433;--dsw-alias-settings-card-fill:color-mix(in srgb,var(--dsw-alias-bg-layer-1) 45%,transparent)}`,
      `${settingsDialog}::before{content:"";position:absolute;inset:0;z-index:-1;pointer-events:none;border-radius:inherit;background:color-mix(in srgb,var(--dsw-alias-bg-base) 28%,transparent);backdrop-filter:blur(36px) saturate(170%)}`,
      `[data-ds-dark-theme] ${settingsDialog}{border-color:#ffffff1f;box-shadow:inset 0 1px 0 #ffffff14,0 18px 48px #0006}`,
      `[data-ds-dark-theme] ${settingsDialog}::before{background:color-mix(in srgb,var(--dsw-alias-bg-base) 38%,transparent)}`,
    ] : [],
    '@media(max-width:767px){',
    `${frame}{--prism-edge:${Math.min(a.edge, 2)}px}`,
    '}',
    '@media(prefers-reduced-transparency:reduce){',
    `${frame} > div:has(> [data-slot="sidebar"]){background:var(--dsw-alias-bg-layer-1)}`,
    `${frame} > div:has(> [data-slot="main"]){background:var(--dsw-alias-bg-base)}`,
    ...pages.settingsGlass ? [`${settingsDialog}::before,[data-ds-dark-theme] ${settingsDialog}::before{background:var(--dsw-alias-bg-base);backdrop-filter:none}`] : [],
    ...pages.automation ? [
      `${taskDetail},${taskSearch},${taskInstruction},${taskMenuField}{background:var(--dsw-alias-bg-base);backdrop-filter:none}`,
      `${taskCard},body[data-ds-dark-theme] ${taskCard}{--card-fill:var(--dsw-alias-bg-layer-2);--card-hover:var(--dsw-alias-bg-layer-3);backdrop-filter:none}`,
    ] : [],
    '}',
  ].join('\n');
}
export const surfaceStyles = buildSurfaceStyles();

const styles = `
.prism-profile{position:relative;min-width:0;flex:1;font:inherit;color:var(--dsw-alias-label-primary)}
.prism-profile-trigger{display:flex;align-items:center;gap:11px;width:100%;padding:9px 10px;border:1px solid transparent;border-radius:8px;background:transparent;color:inherit;font:inherit;text-align:left;cursor:pointer;transition:background .16s,border-color .16s}
.prism-profile-trigger:hover,.prism-profile-trigger[aria-expanded=true]{background:var(--dsw-alias-bg-layer-2);border-color:var(--dsw-alias-border-l1)}
.prism-profile-trigger:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:3px}
.prism-profile-avatar{position:relative;display:flex;flex:none;align-items:center;justify-content:center;width:38px;height:38px;border-radius:50%;background:var(--dsw-alias-bg-layer-2);border:1px solid var(--dsw-alias-border-l1);overflow:hidden}
.prism-profile-avatar svg{display:block;width:100%;height:100%}
.prism-profile-avatar img{display:block;width:100%;height:100%;object-fit:cover}
.prism-profile-copy{display:flex;flex:1;min-width:0;flex-direction:column;gap:3px}
.prism-profile-name{font-size:13px;font-weight:600;line-height:18px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.prism-profile-subtitle{display:flex;align-items:center;gap:5px;font-size:10px;line-height:14px;letter-spacing:.04em;color:var(--dsw-alias-label-secondary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.prism-profile[data-source=account] .prism-profile-subtitle::before{content:'';flex:none;width:6px;height:6px;border-radius:50%;background:#14b8a6;box-shadow:0 0 0 2px #14b8a626}
.prism-profile-settings{display:flex;flex:none;align-items:center;color:var(--dsw-alias-label-secondary)}
.prism-profile[data-rail=true] .prism-profile-trigger{justify-content:center;padding:7px 1px}
.prism-profile[data-rail=true] .prism-profile-avatar{width:34px;height:34px;border-radius:50%}
@media(prefers-reduced-motion:reduce){.prism-profile-trigger{transition:none}}
`;

const LOCAL_IDENTITY = resolveIdentity(normalize(DEFAULTS));

export interface LauncherProps {
  wide?: boolean;
  settingsOpen?: boolean;
  openSettings?(): void;
  identity?: Identity;
}

export function createComponents(React: typeof import('react')) {
  const h = React.createElement;

  /** 账号图失败回落本地头像，资源不可用时保留不依赖网络的帆船。 */
  function Avatar({ avatar }: { avatar?: AvatarView }): React.ReactElement {
    const [failed, setFailed] = React.useState<string>();
    if (avatar && failed !== avatar.src) {
      return h('img', { src: avatar.src, alt: '', draggable: false, referrerPolicy: 'no-referrer', decoding: 'async',
        onLoad: failed ? () => setFailed(undefined) : undefined, onError: () => setFailed(avatar.src) });
    }
    if (avatar?.fallback) return h(Avatar, { avatar: avatar.fallback });
    return h('svg', { viewBox: '0 0 40 40', 'aria-hidden': true },
      h('circle', { cx: 20, cy: 20, r: 20, fill: '#aad4d6' }),
      h('path', { d: 'M19 6 7 24 19 25Z', fill: '#cf5133' }),
      h('path', { d: 'M21 8Q30 16 32 24L21 25Z', fill: '#fff2ce' }),
      h('path', { d: 'M6 26Q20 29 34 26L29 32H12Z', fill: '#214960' }));
  }

  function SettingsIcon() {
    return h('svg', { width: 17, height: 17, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, 'aria-hidden': true },
      h('path', { d: 'm10 3-.6 2.4-2 .9-2.2-.7L3 9.4 4.7 11v2L3 14.6l2.2 3.8 2.2-.7 2 .9L10 21h4l.6-2.4 2-.9 2.2.7 2.2-3.8-1.7-1.6v-2L21 9.4l-2.2-3.8-2.2.7-2-.9L14 3z' }),
      h('circle', { cx: 12, cy: 12, r: 3 }));
  }

  function ProfileLauncher({ wide, settingsOpen, openSettings, identity = LOCAL_IDENTITY }: LauncherProps) {
    const label = `${identity.name} · 设置`;
    return h('div', { className: 'prism-profile', 'data-rail': String(!wide), 'data-source': identity.source },
      h('style', null, styles),
      h('button', {
        type: 'button', className: 'prism-profile-trigger',
        'aria-label': label, 'aria-haspopup': 'dialog', 'aria-expanded': settingsOpen,
        title: label, onClick: openSettings,
      }, h('span', { className: 'prism-profile-avatar' }, h(Avatar, { avatar: identity.avatar })),
      wide ? h('span', { className: 'prism-profile-copy' },
        h('span', { className: 'prism-profile-name', 'data-prism-nickname': true }, identity.name),
        identity.subtitle ? h('span', { className: 'prism-profile-subtitle' }, identity.subtitle) : null) : null,
      wide ? h('span', { className: 'prism-profile-settings', 'aria-hidden': true }, h(SettingsIcon)) : null));
  }
  function ThemeSurface({ css = surfaceStyles }: { css?: string } = {}) {
    return h('style', { 'data-prism-theme': true }, css);
  }
  return { Avatar, ProfileLauncher, ThemeSurface };
}

// 浏览器端单例：本插件只在一个页面上下文里激活一次。
let store: SettingsClient | undefined;
const getStore = () => (store ??= createSettingsClient());

let components: ReturnType<typeof createComponents> | undefined;
let page: ReturnType<typeof createSettingsPage> | undefined;
const ui = () => {
  const React = require('react');
  components ??= createComponents(React);
  page ??= createSettingsPage(React, { store: getStore(), components, resolveIdentity });
  return { React, components, page };
};
const useSnapshot = (React: typeof import('react')) => React.useSyncExternalStore(getStore().subscribe, getStore().getSnapshot);

function ProfileLauncher(props: LauncherProps) {
  const { React, components: c } = ui();
  const snapshot = useSnapshot(React);
  const identity = resolveIdentity(snapshot.settings, snapshot.account);
  return React.createElement(c.ProfileLauncher, { ...props, identity });
}

/** 无滚动时间线时沿用宿主的吸顶安全线；先读取所有位置，再写样式，避免交替触发布局。 */
export function bindPluginClipping(doc: Document) {
  const items = () => Array.from(doc.querySelectorAll<HTMLElement>(pluginContent));
  const update = () => {
    const rows = items();
    const cuts = rows.map(row => {
      const body = row.parentElement!;
      const inset = parseFloat(body.style.getPropertyValue('--plugin-header-scroll-padding')) || 0;
      return body.scrollTop + inset - row.offsetTop;
    });
    rows.forEach((row, i) => {
      if (cuts[i] > 0) row.style.setProperty('--prism-clip-top', `${cuts[i]}px`);
      else row.style.removeProperty('--prism-clip-top');
    });
  };
  const scroll = ({ target }: Event) => {
    if ((target as Element | null)?.hasAttribute?.('data-plugin-body')) update();
  };
  update();
  doc.addEventListener('scroll', scroll, { capture: true, passive: true });
  doc.defaultView?.addEventListener('resize', update);
  return () => {
    doc.removeEventListener('scroll', scroll, { capture: true });
    doc.defaultView?.removeEventListener('resize', update);
    for (const row of items()) row.style.removeProperty('--prism-clip-top');
  };
}

function ThemeSurface() {
  const { React, components: c } = ui();
  React.useEffect(() => {
    if (typeof document !== 'undefined' && !globalThis.CSS?.supports?.(pluginClip)) return bindPluginClipping(document);
  }, []);
  const { settings, backgroundUrl } = useSnapshot(React);
  const css = React.useMemo(() => buildSurfaceStyles(settings, backgroundUrl), [settings, backgroundUrl]);
  return React.createElement(c.ThemeSurface, { css });
}

function SettingsPage() {
  const { React, page: p } = ui();
  return React.createElement(p.SettingsPage);
}

interface IconProps {
  size?: number;
  active?: boolean;
}

let usageView: ReturnType<typeof createUsageView> | undefined;
const usage = () => (usageView ??= createUsageView(require('react')));
function UsagePage() {
  return require('react').createElement(usage().UsagePage);
}
function UsageIcon(props: IconProps) {
  return require('react').createElement(usage().UsageIcon, props);
}

const USAGE_PANEL = 'horizon.usage';
const SETTINGS_SECTION = 'dsh-prism';
// 仅在用户开启头像入口后覆盖官方 settings.launcher，避免与默认优先级 0 冲突。
const SHADOW = -1;

type Dispose = () => void;
interface Feature<State> {
  wanted(state: State): boolean;
  start(): Dispose;
}

/** 按偏好启停功能，只在开关翻转时注册或释放。 */
export function reconcileFeatures<State>(features: Record<string, Feature<State>>) {
  const active = new Map<string, Dispose>();
  return {
    sync(settings: State) {
      for (const [key, feature] of Object.entries(features)) {
        const wanted = feature.wanted(settings);
        const stop = active.get(key);
        if (wanted && !stop) active.set(key, feature.start());
        else if (!wanted && stop) {
          stop();
          active.delete(key);
        }
      }
    },
    dispose() {
      [...active.values()].reverse().forEach(dispose => dispose());
      active.clear();
    },
  };
}

/** 在 store 变化时驱动 reconcileFeatures，返回释放函数。 */
export function bindFeatures(settingsStore: Pick<SettingsClient, 'getSnapshot' | 'subscribe'>, features: Record<string, Feature<Settings>>) {
  const controller = reconcileFeatures(features);
  let last: Settings | undefined;
  const sync = () => {
    const { settings } = settingsStore.getSnapshot();
    if (settings === last) return;
    last = settings;
    controller.sync(settings);
  };
  sync();
  const unsubscribe = settingsStore.subscribe(sync);
  return () => {
    unsubscribe();
    controller.dispose();
  };
}

type SlotName = 'settings.launcher' | 'shell.overlay' | 'sidebar.panellist' | 'settings.section' | 'main';
interface SlotOptions { id?: string; order?: number; priority?: number; label?: string; key?: string }
interface Slots {
  inject(name: SlotName, register: () => unknown): Dispose;
  register<Props>(options: SlotOptions & { name: SlotName }, component: React.Component<Props>): unknown;
}
interface BrowserContext {
  slots: Slots;
  theme: { overrideTokens(owner: string, tokens: typeof themeTokens): Dispose };
  effect(activate: () => Dispose, description: string): void;
  inject(names: ['layout'], activate: (ctx: { slots: Slots }) => Dispose): void;
  inject(names: ['remote', 'remote.account', 'locale'], activate: (ctx: AccountContext) => Dispose): void;
}

export const inject = ['theme', 'slots'];
export function apply(ctx: BrowserContext) {
  const { slots } = ctx;
  const settingsStore = getStore();
  const slot = <Props,>(name: SlotName, options: SlotOptions, component: React.Component<Props>) =>
    () => slots.inject(name, () => slots.register({ name, ...options }, component));
  ctx.effect(() => bindFeatures(settingsStore, {
    tokens: { wanted: s => s.appearance.enabled, start: () => ctx.theme.overrideTokens(SETTINGS_SECTION, themeTokens) },
    launcher: { wanted: s => s.nav.launcher, start: slot('settings.launcher', { priority: SHADOW }, ProfileLauncher) },
    surface: { wanted: s => s.appearance.enabled, start: slot('shell.overlay', { id: 'horizon.theme' }, ThemeSurface) },
  }), 'prism: preference-driven features');
  // 设置页签常驻，关掉的功能可随时在这里打开。
  ctx.effect(slot('settings.section', { id: SETTINGS_SECTION, order: 50, label: '用量与主题' }, SettingsPage), 'prism: settings section');
  ctx.effect(() => {
    settingsStore.load();
    return () => settingsStore.flush();
  }, 'prism: shared preferences');
  // 主面板与侧栏入口须在 layout 就绪后登记，写法与官方 QQ 插件一致。
  ctx.inject(['layout'], layoutCtx => bindFeatures(settingsStore, {
    usage: {
      wanted: s => s.usage.enabled,
      start() {
        const stopMain = layoutCtx.slots.inject('main', () => layoutCtx.slots.register({ name: 'main', key: USAGE_PANEL }, UsagePage));
        const stopEntry = layoutCtx.slots.inject('sidebar.panellist', () => layoutCtx.slots.register({
          name: 'sidebar.panellist', id: USAGE_PANEL, order: 1, label: '使用分析',
        }, UsageIcon));
        return () => {
          stopEntry();
          stopMain();
        };
      },
    },
  }));
  // 账号状态与官方账号界面无关，由宿主账号控制器提供；不可用时头像入口保持本地资料。
  ctx.inject(['remote', 'remote.account', 'locale'], accountCtx => watchAccount(accountCtx, settingsStore));
}

export { themeTokens, embeddedWallpaper as wallpaper, USAGE_PANEL, SETTINGS_SECTION };
