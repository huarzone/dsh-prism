/**
 * Prism 浏览器端设置状态：服务端偏好、自定义背景、官方开关与登录账号。
 * 核心：createSettingsClient 管理乐观更新与合并保存；watchAccount 订阅宿主账号流；resolveIdentity 解析显示资料。
 */
import type { HostState, HostToggleKey, HostToggleResult } from './contracts.js';
import { DEFAULTS, DEFAULT_AVATAR, LIMITS, IMAGE_TYPES, activeWallpaper, hostErrorCode, mergePatch, normalize, validDimensions, type AvatarId, type Settings } from './model.cjs';

export const SETTINGS_ROUTE = 'api/horizon.settings';
export const BACKGROUND_ROUTE = 'api/horizon.background';
export const HOST_ROUTE = 'api/horizon.host';
// 保留旧缓存键以避免改名后首屏闪烁；最终以服务端偏好为准。
export const CACHE_KEY = 'auralis.settings.cache';
const SAVE_DELAY = 350;
/** 账号元数据来自宿主发布清单，不使用插件版本。缺少发布信息的旧宿主沿用兼容值。 */
function clientVersion() {
  const boot = (globalThis as { __DSH_BOOT__?: { release?: { version?: unknown } } }).__DSH_BOOT__;
  const version = boot?.release?.version;
  return typeof version === 'string' && version.trim() ? version : '0.2.1-rc.5';
}

export type SettingsPatch = { [Group in keyof Settings]?: Partial<Settings[Group]> };
type StoreListener = () => void;
type StorageAccess = Pick<Storage, 'getItem' | 'setItem'> & Partial<Pick<Storage, 'removeItem'>>;

interface SettingsClientOptions {
  fetch?: (path: string, init?: RequestInit) => Promise<Response>;
  storage?: StorageAccess;
  urls?: Pick<typeof URL, 'createObjectURL' | 'revokeObjectURL'>;
  decodeImage?: (file: File) => Promise<Pick<ImageBitmap, 'width' | 'height' | 'close'>>;
}
interface AccountProfile { name?: string; contact?: string; avatarUrl?: string }
export type AccountState = { status: 'signed-in'; profile?: AccountProfile }
  | { status: 'unavailable' | 'loading' | 'signed-out' | 'error' };
export type AvatarView = { kind: 'image'; src: string; fallback?: AvatarView };
export const avatarUrl = (id: AvatarId) => `${BACKGROUND_ROUTE}?avatar=${id}`;
export interface Identity {
  source: 'local' | 'account';
  name: string;
  subtitle: string;
  avatar: AvatarView;
}
interface Snapshot {
  settings: Settings;
  ready: boolean;
  saving: boolean;
  error: string;
  backgroundUrl?: string;
  host?: HostState;
  hostBusy: HostToggleKey | '';
  hostNotes: Partial<Record<HostToggleKey, HostToggleResult>>;
  hostError: string;
  account: AccountState;
}
interface HostResponse { host?: HostState }
interface HostMutationResponse extends HostResponse { results: HostToggleResult[] }
interface SettingsResponse { settings: unknown }

// 同源的不同 DSH 配置共用浏览器存储；首屏只复用界面偏好，不复用资料和上传记录。
function uiPreferences({ appearance, nav, usage, pages }: Settings) {
  return { appearance, nav, usage, pages };
}

function writeCache(storage: StorageAccess | undefined, settings: Settings, previous?: string) {
  if (!storage) return;
  const value = JSON.stringify(uiPreferences(settings));
  if (previous === value) return;
  try {
    storage.setItem(CACHE_KEY, value);
  } catch {
    console.warn('[prism] settings cache not written');
    try {
      storage.removeItem?.(CACHE_KEY);
    } catch {
      console.warn('[prism] settings cache not removed');
    }
  }
}

function readCache(storage: StorageAccess | undefined) {
  let raw: string | null | undefined;
  let settings = normalize(DEFAULTS);
  try {
    raw = storage?.getItem(CACHE_KEY);
    if (raw != null) settings = normalize(uiPreferences(JSON.parse(raw)));
  } catch {
    console.warn('[prism] settings cache unreadable');
  }
  if (raw != null) writeCache(storage, settings, raw);
  return settings;
}

// 仅本模块和设置页生成的提示可直接显示；宿主、网络和解码器异常可能包含私有路径或凭据。
export class SettingsError extends Error {}
const ERROR_CODES = new Set([
  'too-large', 'empty', 'unsupported-image',
  'expected-json', 'invalid-json', 'expected-post', 'expected-patch', 'expected-reset', 'expected-toggle',
  'read-only-avatar', 'invalid-avatar-query', 'unknown-avatar', 'read-only-illustration', 'invalid-illustration',
  'read-only-preset', 'invalid-preset-query', 'unknown-preset', 'missing-preset',
]);
export function knownCode(code: unknown) {
  return typeof code === 'string' && ERROR_CODES.has(code) ? code : hostErrorCode(code);
}

function errorMessage(error: unknown) {
  return error instanceof SettingsError ? error.message : '操作未完成，请重试';
}

function responseError(body: unknown, status: number) {
  const code = body !== null && typeof body === 'object' && 'error' in body ? knownCode(body.error) : undefined;
  return code ?? `HTTP ${status}`;
}

export function createSettingsClient({
  fetch = (...args) => globalThis.fetch(...args), storage, urls = globalThis.URL,
  decodeImage = file => createImageBitmap(file),
}: SettingsClientOptions = {}) {
  try {
    storage ??= globalThis.localStorage;
  } catch {
    console.warn('[prism] settings cache unavailable');
  }
  const listeners = new Set<StoreListener>();
  let confirmed = readCache(storage);
  let state: Snapshot = {
    settings: confirmed,
    ready: false, saving: false, error: '',
    backgroundUrl: undefined,
    host: undefined, hostBusy: '', hostNotes: {}, hostError: '',
    account: { status: 'unavailable' },
  };
  let pending: SettingsPatch | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let flushing = Promise.resolve();
  let backgroundSource: string | undefined;
  let backgroundRequest = 0;
  let readGeneration = 0;
  let hostGeneration = 0;
  let disposed = false;
  const errors = { read: '', settings: '', background: '', image: '' };
  const queue: { patch?: SettingsPatch; reset?: boolean }[] = [];

  function set(partial: Partial<Snapshot>) {
    if (disposed) return;
    state = { ...state, ...partial, error: Object.values(errors).filter(Boolean).join('；') };
    listeners.forEach(listener => listener());
  }
  function accept(settings: unknown) {
    if (disposed) return;
    if (!settings || typeof settings !== 'object' || Array.isArray(settings)) throw new SettingsError('设置响应无效');
    confirmed = normalize(settings);
    errors.read = '';
    writeCache(storage, confirmed);
  }
  // 乐观视图包括已发出、已排队和仍在防抖中的修改，服务端快照只在确认后更新。
  function publish() {
    let settings = confirmed;
    for (const item of queue) {
      if (item.reset) settings = { ...normalize(DEFAULTS), appearance: { ...DEFAULTS.appearance, wallpaper: settings.appearance.wallpaper }, background: settings.background };
      else if (item.patch) settings = mergePatch(settings, item.patch);
    }
    if (pending) settings = mergePatch(settings, pending);
    set({ settings, ready: true, saving: Boolean(pending || queue.length) });
    if (!disposed) void syncBackground(settings);
  }

  async function request<Result>(path: string, init: RequestInit = {}): Promise<Result> {
    const response = await fetch(path, { credentials: 'same-origin', cache: 'no-store', ...init });
    const body: unknown = response.headers.get('content-type')?.includes('application/json') ? await response.json() : undefined;
    if (!response.ok) throw new SettingsError(responseError(body, response.status));
    // 这里只调用同包提供的路由；外部存储和用户输入的偏好仍交给 normalize 验证。
    return body as Result;
  }
  const post = <Result,>(path: string, value: unknown) => request<Result>(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(value) });

  function replaceBackground(backgroundUrl?: string) {
    if (state.backgroundUrl) urls.revokeObjectURL(state.backgroundUrl);
    set({ backgroundUrl });
  }

  async function syncBackground(settings: Settings) {
    const selected = activeWallpaper(settings);
    if (!settings.appearance.enabled || selected === 'whale') {
      backgroundSource = undefined;
      backgroundRequest++;
      if (state.backgroundUrl || errors.image) {
        errors.image = '';
        replaceBackground();
      }
      return;
    }
    // 预设之间切换不会改变上传图的 rev；必须用完整来源判重。
    const source = selected === 'custom' ? `v=${settings.background.rev}` : `preset=${selected}`;
    if (backgroundSource === source) return;
    backgroundSource = source;
    const id = ++backgroundRequest;
    try {
      const response = await fetch(`${BACKGROUND_ROUTE}?${source}`, {
        credentials: 'same-origin', redirect: 'error', cache: selected === 'custom' ? 'no-store' : 'default',
      });
      if (!response.ok) throw new SettingsError(`HTTP ${response.status}`);
      const blob = await response.blob();
      if (id !== backgroundRequest) return;
      if (selected !== 'custom') {
        if (blob.type !== 'image/webp' || !blob.size) throw new SettingsError('预设图片格式无效');
        if (typeof createImageBitmap === 'function') (await createImageBitmap(blob)).close();
      }
      if (id !== backgroundRequest) return;
      errors.image = '';
      replaceBackground(urls.createObjectURL(blob));
    } catch (error) {
      if (id !== backgroundRequest) return;
      backgroundSource = undefined;
      errors.image = `背景读取失败：${errorMessage(error)}。暂时显示云海蓝鲸。`;
      replaceBackground();
    }
  }

  async function refresh(generation: number) {
    try {
      const response = await request<SettingsResponse>(SETTINGS_ROUTE);
      if (generation === readGeneration) accept(response.settings);
    } catch (error) {
      if (generation === readGeneration) errors.read = `读取设置失败：${errorMessage(error)}`;
    }
  }

  async function load() {
    if (queue.length) await flushing;
    if (disposed) return;
    const generation = ++readGeneration;
    // 不同配置的上传版本号可能相同。重新加载时先清掉上次资料和图片，再等待服务端。
    if (state.ready) {
      confirmed = normalize(uiPreferences(confirmed));
      publish();
    }
    await refresh(generation);
    if (generation === readGeneration) publish();
  }

  function enqueue(kind: 'settings' | 'background', label: string, send: () => Promise<SettingsResponse>, item: typeof queue[number] = {}) {
    queue.push(item);
    flushing = flushing.then(async () => {
      try {
        accept((await send()).settings);
        // 确认写入后再淘汰旧读取；本地图片解码失败不应让首屏偏好丢失。
        readGeneration++;
        errors[kind] = '';
      } catch (error) {
        errors[kind] = `${label}：${errorMessage(error)}`;
        if (kind === 'settings' && !disposed) await refresh(++readGeneration);
      } finally {
        queue.shift();
        publish();
      }
    });
    set({ saving: true });
    return flushing;
  }

  function flush() {
    clearTimeout(timer);
    timer = undefined;
    if (!pending) return flushing;
    const patch = pending;
    pending = undefined;
    return enqueue('settings', '保存失败', () => post(SETTINGS_ROUTE, { patch }), { patch });
  }

  return {
    getSnapshot: () => state,
    subscribe(listener: StoreListener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    load,
    flush,
    /** 立即应用到界面，合并后延迟保存；连续拖动滑块只发一次请求。 */
    update(patch: SettingsPatch) {
      const queued = pending;
      pending = queued ? Object.fromEntries((Object.keys(DEFAULTS) as (keyof Settings)[]).filter(key => queued[key] || patch[key])
        .map(key => [key, { ...queued[key], ...patch[key] }])) : patch;
      const settings = mergePatch(state.settings, patch);
      set({ settings, saving: true });
      if (!disposed && patch.appearance) void syncBackground(settings);
      clearTimeout(timer);
      timer = setTimeout(flush, SAVE_DELAY);
    },
    reset() {
      flush();
      return enqueue('settings', '恢复默认失败', () => post(SETTINGS_ROUTE, { reset: true }), { reset: true });
    },
    uploadBackground(file: File) {
      flush();
      return enqueue('background', '背景上传失败', async () => {
        if (!IMAGE_TYPES.some(type => type === file.type)) throw new SettingsError('仅支持 PNG、JPEG 或 WebP。');
        if (!file.size) throw new SettingsError('文件为空，请重新选择。');
        if (file.size > LIMITS.backgroundBytes) throw new SettingsError(`文件不能超过 ${LIMITS.backgroundBytes / 1024 / 1024} MiB。`);
        const image = await decodeImage(file);
        try {
          if (!validDimensions(image.width, image.height)) throw new SettingsError('图片尺寸过大，请缩小后重试。');
        } finally {
          image.close();
        }
        return request<SettingsResponse>(BACKGROUND_ROUTE, { method: 'POST', headers: { 'Content-Type': file.type }, body: file });
      });
    },
    clearBackground() {
      flush();
      return enqueue('background', '恢复默认背景失败', () => post(BACKGROUND_ROUTE, { reset: true }));
    },
    async loadHost() {
      if (state.hostBusy) return;
      const generation = ++hostGeneration;
      try {
        const { host } = await request<HostResponse>(HOST_ROUTE);
        if (generation === hostGeneration) set({ host, hostError: '' });
      } catch (error) {
        if (generation === hostGeneration) set({ host: undefined, hostError: `读取官方开关失败：${errorMessage(error)}` });
      }
    },
    async setHost(key: HostToggleKey, enabled: boolean) {
      if (state.hostBusy || !state.host?.[key]?.available) return;
      hostGeneration++;
      set({ hostBusy: key, hostError: '' });
      try {
        const { results, host } = await post<HostMutationResponse>(HOST_ROUTE, { key, enabled });
        set({ host, hostNotes: { ...state.hostNotes, [key]: results[0] } });
      } catch (error) {
        set({ hostError: `修改失败：${errorMessage(error)}` });
      } finally {
        set({ hostBusy: '' });
      }
    },
    setAccount(account: AccountState) {
      set({ account });
    },
    dispose() {
      disposed = true;
      readGeneration++;
      hostGeneration++;
      clearTimeout(timer);
      backgroundRequest++;
      if (state.backgroundUrl) urls.revokeObjectURL(state.backgroundUrl);
      listeners.clear();
    },
  };
}

export type SettingsClient = ReturnType<typeof createSettingsClient>;

type AccountWatch = { status?: string } | { type: 'snapshot' | 'credentials-changed'; state: { status: string } };
interface AccountFrame { value?: AccountWatch | null; accept(): void }
interface AccountStream extends AsyncIterable<AccountFrame> { dispose(): void }
interface ProfileRequest { version: string; locale: string; timezoneOffsetSeconds: number }
interface ProfileResult { ok: boolean; value?: { status: string; value?: AccountProfile } }
export interface AccountContext {
  remote: {
    $stream(options: { name: string; open(signal: AbortSignal): unknown; ended(): Error }): AccountStream;
    account: { watch(signal: AbortSignal): unknown; getProfile(meta: ProfileRequest): Promise<ProfileResult> };
  };
  locale: { getSnapshot(): { active: string } };
}

/** 订阅宿主账号状态；资料读取失败时仍按已登录显示，头像回落本地。 */
export function watchAccount(ctx: AccountContext, client: Pick<SettingsClient, 'setAccount'>) {
  let disposed = false;
  let generation = 0;
  const stream = ctx.remote.$stream({
    name: 'prism-account',
    open: signal => ctx.remote.account.watch(signal),
    ended: () => new Error('Account stream ended'),
  });
  const meta = () => ({ version: clientVersion(), locale: ctx.locale.getSnapshot().active, timezoneOffsetSeconds: -new Date().getTimezoneOffset() * 60 });
  async function readProfile(id: number) {
    let result: ProfileResult | undefined;
    try {
      result = await ctx.remote.account.getProfile(meta());
    } catch {
      console.warn('[prism] account profile unavailable');
    }
    if (disposed || id !== generation) return;
    const profile = result?.ok && result.value?.status === 'ready' ? result.value.value : undefined;
    client.setAccount({ status: 'signed-in', profile });
  }
  client.setAccount({ status: 'loading' });
  (async () => {
    for await (const frame of stream) {
      const update = frame.value;
      const view = update && 'state' in update ? update.state : update;
      frame.accept();
      const id = ++generation;
      if (view?.status === 'credential-stored') {
        client.setAccount({ status: 'signed-in' });
        readProfile(id);
      } else client.setAccount({ status: view?.status === 'signed-out' ? 'signed-out' : 'loading' });
    }
  })().catch(() => {
    if (disposed) return;
    generation++;
    console.error('[prism] account stream failed');
    client.setAccount({ status: 'error' });
  });
  return () => {
    disposed = true;
    generation++;
    client.setAccount({ status: 'unavailable' });
    return stream.dispose();
  };
}

/** 登录且允许时显示账号；其余（未登录、读取中、出错、关闭）显示本地资料。 */
export function resolveIdentity(settings: Settings, account?: AccountState): Identity {
  const local = settings.profile;
  const choice = local.avatarChoice;
  const src = choice === 'auto' || choice === 'upload' ? local.avatar || avatarUrl(DEFAULT_AVATAR) : avatarUrl(choice);
  const localAvatar: AvatarView = { kind: 'image', src };
  if (local.preferAccount && account?.status === 'signed-in') {
    const profile = account.profile;
    return {
      source: 'account',
      name: profile?.name?.trim() || '已登录账号',
      subtitle: 'DeepSeek 账号',
      avatar: choice === 'auto' && profile?.avatarUrl ? { kind: 'image', src: profile.avatarUrl, fallback: localAvatar } : localAvatar,
    };
  }
  return { source: 'local', name: local.name, subtitle: local.subtitle, avatar: localAvatar };
}
