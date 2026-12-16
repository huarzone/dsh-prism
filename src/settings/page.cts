/** DSH 原生设置页。createSettingsPage 复用宿主 React 和头像组件，低频选项及官方开关按需展开。 */
import type * as React from 'react';

import type { LauncherProps } from '../client.cjs';
import { BACKGROUND_ROUTE, SettingsError, avatarUrl, knownCode, type AvatarView, type SettingsClient, type resolveIdentity } from './client.cjs';
import type { HostToggleKey, HostToggleResult } from './contracts.js';
import { AVATARS, AVATAR_GROUPS, DEFAULTS, DEFAULT_AVATAR, IMAGE_TYPES, LIMITS, WALLPAPERS, activeWallpaper, type AvatarChoice, type Settings } from './model.cjs';

const AVATAR_SIZE = 128;
const styles = `
.prism-settings{display:grid;grid-template-columns:minmax(0,1fr);gap:14px;padding:2px 2px 24px;color:var(--dsw-alias-label-primary);font:inherit;font-size:13px;line-height:1.5;container-type:inline-size}
.prism-settings *{box-sizing:border-box}
.prism-settings-preview{display:flex;align-items:center;gap:8px;width:min(100%,276px);pointer-events:none}
.prism-settings-preview-wide{min-width:0;flex:1}
.prism-settings-preview-rail{width:48px;border-left:1px solid var(--dsw-alias-border-l1);padding-left:6px}
.prism-settings-group{min-width:0;padding:2px 14px;border-radius:10px;background:var(--dsw-alias-settings-card-fill,var(--dsw-alias-bg-layer-1))}
.prism-settings-group > h3,.prism-settings summary{font:inherit;font-weight:600;margin:0;padding:10px 0}
.prism-settings-group > h3{padding-bottom:0;color:var(--dsw-alias-label-secondary)}
.prism-settings summary{cursor:pointer}
.prism-settings-row{display:flex;align-items:center;justify-content:space-between;gap:10px 18px;padding:10px 0;border-bottom:1px solid var(--dsw-alias-border-l1)}
.prism-settings-row:last-child{border-bottom:0}
.prism-settings-row-copy{min-width:0;overflow-wrap:anywhere}
.prism-settings-row-desc,.prism-settings-note{margin-top:2px;font-size:12px;color:var(--dsw-alias-label-secondary)}
.prism-settings-note{color:var(--dsw-alias-brand-primary)}
.prism-settings-note[data-tone=warn]{color:inherit}
.prism-settings-note[data-tone=bad],.prism-settings-error{color:inherit;border-left:3px solid #dc5353;padding-left:8px}
.prism-settings-switch{position:relative;flex:none;width:38px;height:22px;padding:0;border:0;border-radius:11px;background:var(--dsw-alias-border-l2);cursor:pointer;transition:background .16s}
.prism-settings-switch::after{content:'';position:absolute;top:3px;left:3px;width:16px;height:16px;border-radius:50%;background:#fff;transition:transform .16s}
.prism-settings-switch[aria-checked=true]{background:var(--dsw-alias-brand-primary)}
.prism-settings-switch[aria-checked=true]::after{transform:translateX(16px)}
.prism-settings-range{display:flex;align-items:center;gap:10px;max-width:100%}
.prism-settings-range input{min-width:0;width:150px;accent-color:var(--dsw-alias-brand-primary)}
.prism-settings-range output{min-width:38px;text-align:right;font-variant-numeric:tabular-nums;color:var(--dsw-alias-label-secondary)}
.prism-settings-input{width:220px;max-width:100%;min-width:0;padding:7px 10px;border:1px solid var(--dsw-alias-border-l1);border-radius:8px;background:var(--dsw-specific-input-major);color:inherit;font:inherit}
.prism-settings-actions{display:flex;flex-wrap:wrap;align-items:center;justify-content:flex-end;gap:8px;max-width:100%}
.prism-settings-actions .prism-profile-avatar{width:34px;height:34px}
.prism-settings-btn{padding:6px 12px;border:1px solid var(--dsw-alias-border-l1);border-radius:8px;background:var(--dsw-alias-bg-layer-1);color:inherit;font:inherit;font-size:12px;cursor:pointer}
.prism-settings-btn:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover-solid)}
.prism-settings button:disabled{opacity:.5;cursor:default}
.prism-settings :is(summary,button,input):focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}
.prism-wallpapers{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px 10px;padding:6px 0 12px}
.prism-wallpapers button{display:grid;position:relative;gap:5px;min-width:0;padding:0;border:0;background:none;color:inherit;text-align:left;cursor:pointer;font:inherit;font-size:12px}
.prism-wallpapers img{display:block;width:100%;height:auto;aspect-ratio:16/9;object-fit:cover;border-radius:6px;background:var(--dsw-alias-bg-layer-2)}
.prism-wallpapers button:is(:hover,[aria-pressed=true]) img{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}
.prism-wallpapers [aria-pressed=true]::before{position:absolute;top:5px;right:5px;content:'✓';width:20px;line-height:20px;text-align:center;background:#163957;color:#fff;border-radius:50%}
.prism-wallpapers button[aria-pressed=true]{font-weight:600}
.prism-wallpapers .prism-upload-choice{grid-column:1/-1;display:flex;align-items:center;gap:10px;width:max-content;max-width:100%;padding:6px 10px;border:1px solid var(--dsw-alias-border-l1);border-radius:6px}
.prism-wallpapers .prism-upload-choice[aria-pressed=true]{padding-right:32px;border-color:var(--dsw-alias-brand-primary)}
@container(max-width:340px){.prism-wallpapers{grid-template-columns:repeat(2,minmax(0,1fr))}}
.prism-settings-status{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;font-size:12px;color:var(--dsw-alias-label-secondary)}
.prism-settings-error{font-size:12px;overflow-wrap:anywhere}
@container(max-width:460px){.prism-settings-row:not(:has(> .prism-settings-switch)){flex-wrap:wrap}.prism-settings-input{width:100%}.prism-settings-actions{justify-content:flex-start}}
.prism-portrait{--ink:#1e3443;--paper:#fcfaf2;--lake:#245d78;--edge:#d9ddd8;--soft:#e2eef0;
  width:min(438px,calc(100vw - 28px));max-width:none;max-height:calc(100dvh - 40px);margin:auto;padding:0;
  border:1px solid var(--edge);border-radius:18px;color:var(--ink);background:var(--paper);font:inherit;box-shadow:0 16px 52px #071a353d;overflow:auto;overscroll-behavior:contain}
[data-ds-dark-theme] .prism-portrait{--ink:#e1edf4;--paper:#182733;--lake:#a0dbec;--edge:#354956;--soft:#294553;color-scheme:dark}
.prism-portrait::backdrop{background:rgb(10 23 38 / 42%)}
.prism-portrait-body{padding:clamp(14px,4vw,24px);container-type:inline-size}
.prism-portrait-head,.prism-portrait-groups,.prism-portrait-sources{display:flex;align-items:center;gap:8px}
.prism-portrait-head{justify-content:space-between}
.prism-portrait-head h3{font:600 18px/1.4 'Songti SC','Noto Serif CJK SC',serif;letter-spacing:.04em;margin:0}
.prism-portrait button{border:none;cursor:pointer;background:transparent;color:inherit;font:inherit;padding:0;min-width:0}
.prism-portrait button:focus-visible{outline:2px solid var(--lake);outline-offset:3px}
.prism-portrait-head button{width:32px;height:32px;display:grid;place-items:center;border-radius:50%}
.prism-portrait-groups{gap:6px;margin:15px 0 18px}
.prism-portrait-groups button{min-height:32px;padding:4px 14px;border-radius:16px}
.prism-portrait button:hover,.prism-portrait button[aria-pressed=true]{color:var(--lake);background:var(--soft)}
.prism-portrait button[aria-pressed=true]{font-weight:600}
.prism-portrait-grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px 6px}
.prism-portrait-grid button{display:grid;gap:7px;justify-items:center;padding:6px 2px;font-size:12px;line-height:1.4;border-radius:10px}
.prism-portrait-grid button[aria-pressed=true]{background:none}
.prism-portrait-frame{position:relative;display:block;width:min(68px,100%);aspect-ratio:1}
.prism-portrait-frame img,.prism-portrait-sources img{display:block;border-radius:50%;object-fit:cover;background:var(--soft)}
.prism-portrait-frame img{width:100%;height:100%}
.prism-portrait-grid [aria-pressed=true] img{outline:2px solid var(--lake);outline-offset:2px}
.prism-portrait-grid [aria-pressed=true] .prism-portrait-frame::after{position:absolute;right:-1px;bottom:0;content:'✓';width:18px;line-height:18px;border-radius:50%;background:var(--lake);color:var(--paper);border:2px solid var(--paper)}
.prism-portrait-sources{flex-wrap:wrap;border-top:1px solid var(--edge);margin-top:16px;padding-top:14px}
.prism-portrait-sources button{display:flex;align-items:center;gap:6px;border-radius:8px;padding:5px 10px;min-height:36px;font-size:12px}
.prism-portrait-sources [aria-pressed=true]::after{content:'✓'}
@container(max-width:300px){.prism-portrait-grid{grid-template-columns:repeat(3,minmax(0,1fr))}.prism-portrait-groups button{padding-inline:10px}}
@media(prefers-reduced-motion:reduce){.prism-settings-switch,.prism-settings-switch::after{transition:none}}
`;

interface Feedback { tone: 'ok' | 'warn' | 'bad'; text: string }

/** 把宿主的 ChangeResult 和配置编辑器的 reload-required 翻译成可执行的提示。 */
export function describeHostResult(result?: Pick<HostToggleResult, 'application' | 'error'>): Feedback | undefined {
  if (!result) return undefined;
  switch (result.application) {
    case 'applied': return { tone: 'ok', text: '已保存并应用；若界面未变化请刷新页面。' };
    case 'reload-required': return { tone: 'warn', text: '已保存，刷新页面后生效。' };
    case 'restart-required': return { tone: 'warn', text: '已保存，需重启 DSH 后生效。' };
    case 'overridden': return { tone: 'warn', text: '已保存，但被更高层配置（home 或命令行）覆盖，当前不生效。' };
    case 'cancelled': return { tone: 'warn', text: '操作已取消。' };
    default: return { tone: 'bad', text: `修改失败：${knownCode(result.error?.code) ?? '请重试'}` };
  }
}

/** 头像居中裁剪后缩放到 128px，偏好中只存压缩后的 data URL。 */
async function shrinkAvatar(file: File) {
  if (!IMAGE_TYPES.some(type => type === file.type) || !file.size) throw new SettingsError('请选择 PNG、JPEG 或 WebP 图片');
  if (file.size > LIMITS.backgroundBytes) throw new SettingsError('图片不能超过 8 MiB');
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = AVATAR_SIZE;
  const context = canvas.getContext('2d');
  if (!context) throw new SettingsError('此浏览器无法创建头像画布');
  const bitmap = await createImageBitmap(file);
  try {
    const side = Math.min(bitmap.width, bitmap.height);
    context.drawImage(bitmap, (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side, 0, 0, AVATAR_SIZE, AVATAR_SIZE);
  } finally {
    bitmap.close();
  }
  const url = canvas.toDataURL('image/webp', 0.9);
  if (url.length > LIMITS.avatarChars) throw new SettingsError('头像压缩后仍过大');
  return url;
}

interface SettingsPageOptions {
  store: SettingsClient;
  components: {
    ProfileLauncher: React.Component<LauncherProps>;
    Avatar: React.Component<{ avatar?: AvatarView }>;
  };
  resolveIdentity: typeof resolveIdentity;
}

interface SwitchProps { checked?: boolean; onChange(value: boolean): void; label: string; disabled?: boolean }
interface RowProps { title: string; desc?: string; note?: Feedback; children?: React.ReactNode }
interface GroupProps { title: string; children?: React.ReactNode }
interface FileButtonProps { label: string; onFile(file: File): void; disabled?: boolean }
interface InputChange { target: HTMLInputElement }
interface TextProps { label: string; value: string; limit: number; onChange(value: string): void }

export function createSettingsPage(React: typeof import('react'), { store, components, resolveIdentity }: SettingsPageOptions) {
  const h = React.createElement;
  const { ProfileLauncher, Avatar } = components;

  function Switch({ checked, onChange, label, disabled }: SwitchProps) {
    return h('button', {
      type: 'button', role: 'switch', className: 'prism-settings-switch', 'aria-checked': Boolean(checked), 'aria-label': label,
      disabled, onClick: () => onChange(!checked),
    });
  }
  function Row({ title, desc, note, children }: RowProps) {
    return h('div', { className: 'prism-settings-row' },
      h('div', { className: 'prism-settings-row-copy' },
        h('div', null, title),
        desc ? h('div', { className: 'prism-settings-row-desc' }, desc) : null,
        note ? h('div', { className: 'prism-settings-note', 'data-tone': note.tone, role: 'status' }, note.text) : null),
      children);
  }
  function Group({ title, children }: GroupProps) {
    return h('section', { className: 'prism-settings-group', 'aria-label': title }, h('h3', null, title), children);
  }
  function ProfileText({ label, value, limit, onChange }: TextProps) {
    // 保留输入中的空串和末尾空格；失焦后才展示规范化过的资料。
    const [draft, setDraft] = React.useState<string>();
    return h('input', {
      className: 'prism-settings-input', value: draft ?? value, maxLength: limit, 'aria-label': label,
      onChange: ({ target }: InputChange) => { setDraft(target.value); onChange(target.value); },
      onBlur: () => setDraft(undefined),
    });
  }
  function FileButton({ label, onFile, disabled }: FileButtonProps) {
    const input = React.useRef<HTMLInputElement | null>(null);
    return h(React.Fragment, null,
      h('input', {
        ref: input, type: 'file', accept: IMAGE_TYPES.join(','), hidden: true,
        onChange: (event: InputChange) => {
          const file = event.target.files?.[0];
          event.target.value = '';
          if (file) onFile(file);
        },
      }),
      h('button', { type: 'button', className: 'prism-settings-btn', disabled, onClick: () => input.current?.click() }, label));
  }

  function AvatarPicker({ profile, choose, close }: {
    profile: Settings['profile']; choose(choice: AvatarChoice): void; close(): void;
  }) {
    const dialog = React.useRef<HTMLDialogElement | null>(null);
    const title = React.useId();
    const [group, setGroup] = React.useState<typeof AVATAR_GROUPS[number]>(() =>
      AVATARS.find(item => item.id === profile.avatarChoice)?.group ?? AVATAR_GROUPS[0]);
    const [missing, setMissing] = React.useState<ReadonlySet<string>>(() => new Set());
    React.useEffect(() => {
      const panel = dialog.current!;
      panel.showModal();
      return () => panel.close();
    }, []);
    const active = profile.avatarChoice === 'auto' && !profile.preferAccount
      ? profile.avatar ? 'upload' : DEFAULT_AVATAR : profile.avatarChoice;
    function dismiss() {
      dialog.current?.close();
      close();
    }
    const option = (id: AvatarChoice) => ({ key: id, type: 'button', 'data-avatar': id,
      'aria-pressed': active === id, onClick: () => { choose(id); dismiss(); } });
    return h('dialog', { ref: dialog, className: 'prism-portrait', 'aria-labelledby': title,
      onCancel: (event: Event) => { event.preventDefault(); dismiss(); },
      onClick: (event: MouseEvent) => { if (event.target === event.currentTarget) dismiss(); },
      // DSH 在 document 监听 Esc 和 Tab，交给当前原生模态框处理，避免父设置页一并关闭。
      onKeyDown: (event: KeyboardEvent) => { if (event.key === 'Escape' || event.key === 'Tab') event.stopPropagation(); },
    }, h('div', { className: 'prism-portrait-body' },
      h('div', { className: 'prism-portrait-head' }, h('h3', { id: title }, '选择头像'),
        h('button', { type: 'button', 'aria-label': '关闭头像选择', onClick: dismiss },
          h('svg', { viewBox: '0 0 20 20', width: 18, height: 18, 'aria-hidden': true },
            h('path', { d: 'M5 5l10 10M15 5 5 15', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round' })))),
      h('div', { className: 'prism-portrait-groups', role: 'group', 'aria-label': '头像分类' },
        AVATAR_GROUPS.map(name => h('button', { key: name, type: 'button', 'aria-pressed': name === group, onClick: () => setGroup(name) }, name))),
      h('div', { className: 'prism-portrait-grid', role: 'group', 'aria-label': `${group}头像` },
        AVATARS.filter(item => item.group === group).map(({ id, name }) => h('button', {
          ...option(id), disabled: missing.has(id), title: missing.has(id) ? '图片加载失败' : name,
        }, h('span', { className: 'prism-portrait-frame' }, missing.has(id) ? '加载失败' : h('img', {
          src: avatarUrl(id), alt: '', width: 68, height: 68, decoding: 'async', draggable: false,
          onError: () => setMissing(previous => new Set(previous).add(id)),
        })), name))),
      (profile.avatar || profile.preferAccount) && h('div', { className: 'prism-portrait-sources' },
        profile.preferAccount && h('button', option('auto'), '跟随账号'),
        profile.avatar && h('button', option('upload'), h('img', { src: profile.avatar, width: 26, height: 26, alt: '' }), '我的上传'))));
  }

  function SettingsPage() {
    const snapshot = React.useSyncExternalStore(store.subscribe, store.getSnapshot);
    const [avatarError, setAvatarError] = React.useState('');
    const [pickerOpen, setPickerOpen] = React.useState(false);
    const [processing, setProcessing] = React.useState(false);
    const avatarRequest = React.useRef(0);
    React.useEffect(() => () => { avatarRequest.current++; store.flush(); }, []);
    const { settings, account, host, hostNotes, hostBusy } = snapshot;
    const { appearance, nav, usage, pages, profile } = settings;
    const identity = resolveIdentity(settings, account);
    const update = <Group extends keyof Settings>(group: Group, values: Partial<Settings[Group]>) => store.update({ [group]: values });
    const toggle = (title: string, checked: boolean, onChange: SwitchProps['onChange'], desc?: string) => h(Row, { title, desc },
      h(Switch, { label: title, checked, onChange }));
    const range = (title: string, key: 'veil' | 'veilDark' | 'gap' | 'edge', unit: '%' | 'px') => h(Row, { title },
      h('div', { className: 'prism-settings-range' },
        h('input', { type: 'range', min: 0, max: unit === '%' ? 90 : 16, value: appearance[key], 'aria-label': title,
          onChange: ({ target }: InputChange) => update('appearance', { [key]: Number(target.value) }) }),
        h('output', null, `${appearance[key]}${unit}`)));
    const accountText = !profile.preferAccount ? '始终显示本地资料' : {
      'signed-in': profile.avatarChoice === 'auto' ? '已登录，使用账号资料' : '账号资料 · 自选头像',
      'signed-out': '未登录，使用本地资料', loading: '正在读取登录状态…',
      error: '登录状态读取失败，使用本地资料', unavailable: '预览使用本地资料',
    }[account.status];
    const hostRow = (key: HostToggleKey, title: string, desc: string) => {
      const item = host?.[key];
      const note: Feedback | undefined = item && !item.available
        ? { tone: 'warn', text: `当前不可修改（${knownCode(item.reason) ?? '只读'}）` } : describeHostResult(hostNotes[key]);
      return h(Row, { title, desc, note },
        h(Switch, { label: title, checked: item?.enabled, disabled: !item?.available || Boolean(hostBusy), onChange: value => store.setHost(key, value) }));
    };
    function chooseAvatar(avatarChoice: AvatarChoice) {
      avatarRequest.current++;
      setAvatarError('');
      update('profile', { avatarChoice });
    }
    async function uploadAvatar(file: File) {
      if (processing) return;
      const id = ++avatarRequest.current;
      setProcessing(true);
      setAvatarError('');
      try {
        const avatar = await shrinkAvatar(file);
        if (id === avatarRequest.current) update('profile', { avatar, avatarChoice: 'upload' });
      } catch (error) {
        if (id === avatarRequest.current) setAvatarError(`头像处理失败：${error instanceof SettingsError ? error.message : '请重新选择图片'}`);
      } finally {
        setProcessing(false);
      }
    }
    const syncStatus = snapshot.error ? '未同步' : snapshot.saving ? '保存中…' : snapshot.ready ? '已同步到服务端' : '读取中…';

    return h('div', { className: 'prism-settings' },
      h('style', null, styles),
      h('div', { className: 'prism-settings-status' },
        h('span', { role: 'status' }, syncStatus), h('span', null, '同一 DSH 配置下的浏览器共享设置')),
      snapshot.error ? h('div', { className: 'prism-settings-error', role: 'alert' }, snapshot.error) : null,

      h(Group, { title: '使用分析' },
        toggle('启用使用分析', usage.enabled, enabled => update('usage', { enabled }), '在侧栏显示用量、延迟与重试分析。')),

      h(Group, { title: '外观' },
        toggle('启用自定义主题', appearance.enabled, enabled => update('appearance', { enabled }), '关闭后恢复官方配色、背景与布局。'),
        h(Row, { title: '背景画廊', desc: appearance.enabled ? '选择即生效，切换预设不会删除上传的图片。' : '启用自定义主题后显示所选背景。' },
          h(FileButton, { label: '上传背景', onFile: file => store.uploadBackground(file) })),
        h('div', { className: 'prism-wallpapers', role: 'group', 'aria-label': '背景预设' },
          WALLPAPERS.map(({ id, name }) => h('button', {
            key: id, type: 'button', 'data-wallpaper': id, 'aria-pressed': activeWallpaper(settings) === id,
            onClick: () => update('appearance', { wallpaper: id }),
          }, h('img', { src: `${BACKGROUND_ROUTE}?preset=${id}&thumb=1`, alt: '', width: 256, height: 144, loading: 'lazy', decoding: 'async' }), name)),
          settings.background.custom && h('button', {
            className: 'prism-upload-choice', type: 'button', 'data-wallpaper': 'custom', 'aria-pressed': activeWallpaper(settings) === 'custom',
            onClick: () => update('appearance', { wallpaper: 'auto' }),
          }, activeWallpaper(settings) === 'custom' && snapshot.backgroundUrl && h('img', {
            src: snapshot.backgroundUrl, alt: '', width: 48, height: 27, style: { width: 48, height: 27, outline: 'none' },
          }), '我的上传')),
        h(Row, { title: '自定义背景', desc: `PNG、JPEG 或 WebP，最大 ${LIMITS.backgroundBytes / 1024 / 1024} MiB。新上传会替换上一次上传。` },
          settings.background.custom && h('button', { type: 'button', className: 'prism-settings-btn', onClick: () => {
            if (window.confirm('移除已上传的背景并切回云海蓝鲸？仅切换预设不需要移除。')) void store.clearBackground();
          } }, '移除上传')),
        toggle('毛玻璃', appearance.glass, glass => update('appearance', { glass }), '关闭模糊效果可减轻 GPU 负担。'),
        h('details', null, h('summary', null, '遮罩、间距与页面透明'),
          range('浅色遮罩', 'veil', '%'), range('深色遮罩', 'veilDark', '%'), range('分区缝隙', 'gap', 'px'), range('外边距', 'edge', 'px'),
          toggle('自动化任务页透明', pages.automation, automation => update('pages', { automation })),
          toggle('设置窗口毛玻璃', pages.settingsGlass, settingsGlass => update('pages', { settingsGlass })))),

      h(Group, { title: '本地资料' },
        toggle('头像入口', nav.launcher, launcher => update('nav', { launcher }), '开启后，用下方资料替换左下角的官方入口。'),
        h(Row, { title: '头像入口预览', desc: accountText },
          h('div', { className: 'prism-settings-preview', inert: true },
            h('div', { className: 'prism-settings-preview-wide' }, h(ProfileLauncher, { wide: true, identity })),
            h('div', { className: 'prism-settings-preview-rail' }, h(ProfileLauncher, { wide: false, identity })))),
        h(Row, { title: '昵称', desc: `留空恢复 ${DEFAULTS.profile.name}。` },
          h(ProfileText, { label: '昵称', limit: LIMITS.nameChars, value: profile.name, onChange: name => update('profile', { name }) })),
        h(Row, { title: '签名' },
          h(ProfileText, { label: '签名', limit: LIMITS.subtitleChars, value: profile.subtitle, onChange: subtitle => update('profile', { subtitle }) })),
        h(Row, { title: '头像', note: avatarError ? { tone: 'bad', text: avatarError } : undefined },
          h('div', { className: 'prism-settings-actions' },
            h('span', { className: 'prism-profile-avatar' }, h(Avatar, { avatar: identity.avatar })),
            h('button', { type: 'button', className: 'prism-settings-btn', 'aria-haspopup': 'dialog', 'aria-expanded': pickerOpen,
              onClick: () => setPickerOpen(true) }, '预设头像'),
            h(FileButton, { label: processing ? '处理中…' : '上传头像', onFile: uploadAvatar, disabled: processing }))),
        pickerOpen && h(AvatarPicker, { profile, choose: chooseAvatar, close: () => setPickerOpen(false) }),
        toggle('登录时显示账号资料', profile.preferAccount, preferAccount => update('profile', { preferAccount }), '关闭后始终显示本地资料。')),

      h('details', { className: 'prism-settings-group', onToggle: ({ currentTarget }: { currentTarget: HTMLDetailsElement }) => {
        if (currentTarget.open) store.loadHost();
      } },
        h('summary', null, '高级：官方功能'),
        h('div', { className: 'prism-settings-row-desc' }, '只在手动切换时修改 DSH 配置。恢复插件默认或卸载插件都不会撤销这些修改。'),
        snapshot.hostError ? h('div', { className: 'prism-settings-note', 'data-tone': 'bad', role: 'alert' }, snapshot.hostError) : null,
        hostRow('account', '官方账号界面', '控制账号菜单和设置中的账号页。要显示官方入口，请关闭上方的头像入口。'),
        hostRow('feedback', '消息反馈按钮', '在回复下方显示赞和踩。'),
        hostRow('onboarding', '模型首次引导', '未配置模型时显示引导弹窗。')),

      h('footer', { className: 'prism-settings-status' },
        h('span', null, '恢复默认会重置本地资料和插件设置，保留背景与官方功能。'),
        h('button', { type: 'button', className: 'prism-settings-btn', onClick: () => {
          avatarRequest.current++;
          setAvatarError('');
          store.reset();
        } }, '恢复插件默认')));
  }
  return { SettingsPage, describeHostResult };
}
