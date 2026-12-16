/** Prism 服务端偏好、壁纸存储与官方开关；路由沿用 DSH Connection 的默认鉴权。 */
import { lstat, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import type { ConnectionContext } from '../types/host-connection.js';
import type { HostState, HostToggleKey, HostToggleResult, HostToggleStatus } from './contracts.js';
import { checkedImage } from './image.mjs';
import { AVATARS, DEFAULTS, LIMITS, WALLPAPERS, hostErrorCode, mergePatch, normalize, type Settings } from './model.cjs';

export const SETTINGS_PATH = '/api/horizon.settings';
export const BACKGROUND_PATH = '/api/horizon.background';
export const HOST_PATH = '/api/horizon.host';

/** 仅接受用户单项修改，不提供插件侧的官方默认值。 */
export const HOST_TOGGLES = {
  account: { kind: 'plugin', patchId: 'ui-settings-account' },
  feedback: { kind: 'plugin', patchId: 'ui-message-feedback' },
  onboarding: { kind: 'config', patchId: 'ui-settings-models', field: 'credentialOnboarding' },
} as const satisfies Record<HostToggleKey, object>;

interface HostPlugin {
  patchId: string;
  entryId: string;
  enabled: boolean;
  readOnlyReason?: string;
}
type HostChange = Omit<HostToggleResult, 'key'>;
interface HostEditorEntry { options: { id: string; config?: Record<string, unknown> }; readOnlyReason?: string }
interface HostEditor {
  entries(): readonly HostEditorEntry[];
  edit(entry: HostEditorEntry, update: (current: Record<string, unknown>, inherited: Record<string, unknown>) => Record<string, unknown>): Promise<unknown>;
}
interface HostPluginManager {
  listPlugins(): Promise<readonly HostPlugin[]>;
  setPluginEnabled(id: string, enabled: boolean): Promise<HostChange>;
}
export interface HostServices {
  configEditor: HostEditor;
  pluginManager: HostPluginManager;
}
interface HostServiceContext { get<K extends keyof HostServices>(key: K): HostServices[K] | undefined }
export interface SettingsContext extends ConnectionContext, HostServiceContext {
  profileContext: { dir: string };
}

const NO_STORE = { 'cache-control': 'no-store' };
const jsonError = (status: number, error: string) => Response.json({ error }, { status, headers: NO_STORE });

async function atomicWrite(path: string, data: string | Uint8Array) {
  const temporary = `${path}.${crypto.randomUUID()}.tmp`;
  try {
    await writeFile(temporary, data, { mode: 0o600 });
    await rename(temporary, path);
  } catch (error) {
    await rm(temporary, { force: true });
    throw error;
  }
}

async function readOptional<T>(read: () => Promise<T>) {
  try {
    return await read();
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return undefined;
    throw error;
  }
}

/** 串行更新偏好。新壁纸先按版本独立落盘，再用 settings.json 原子切换指针。 */
export function createSettingsStore(dir: string) {
  const settingsFile = join(dir, 'settings.json');
  const backgroundFile = (rev: number) => join(dir, `background.${rev}.bin`);
  let queue: Promise<unknown> = Promise.resolve();
  function serial<T>(task: () => Promise<T>) {
    const run = queue.then(task);
    // 错误通过 run 返回给当前请求；不要阻塞之后的写入。
    queue = run.catch(() => undefined);
    return run;
  }
  async function readStored() {
    const raw = await readOptional(() => readFile(settingsFile, 'utf8'));
    let parsed: { background?: { versioned?: unknown; checksum?: unknown } } | null = null;
    if (raw !== undefined) {
      try {
        parsed = JSON.parse(raw);
      } catch {
        console.warn('[prism] settings.json is not valid JSON; defaults are used until the next save');
      }
    }
    const background = parsed?.background;
    const managed = background?.versioned === true
      ? { versioned: true, checksum: typeof background.checksum === 'string' ? background.checksum : undefined }
      : undefined;
    return { settings: normalize(parsed), managed };
  }
  async function write(settings: Settings, managed?: { versioned: boolean; checksum?: string }) {
    await mkdir(dir, { recursive: true, mode: 0o700 });
    // 标记仅存盘，不接受浏览器补丁。新版图片即使缺失也不能回退到另一张旧图。
    const record = managed ? { ...settings, background: { ...settings.background, ...managed } } : settings;
    await atomicWrite(settingsFile, `${JSON.stringify(record, null, 2)}\n`);
    return settings;
  }
  async function readImageFile(path: string) {
    const stat = await readOptional(() => lstat(path));
    if (!stat?.isFile()) return;
    return readOptional(() => readFile(path));
  }
  async function fingerprint(bytes: Uint8Array<ArrayBuffer>) {
    const hash = await crypto.subtle.digest('SHA-256', bytes);
    return Array.from(new Uint8Array(hash), value => value.toString(16).padStart(2, '0')).join('');
  }
  // 仅按已提交记录或本次暂存记录回收，不扫描目录，也不删除内容已被外部替换的同名文件。
  async function retire(rev: number, checksum?: string) {
    if (!checksum) return;
    const path = backgroundFile(rev);
    try {
      const bytes = await readImageFile(path);
      if (bytes && await fingerprint(bytes) === checksum) await rm(path, { force: true });
    } catch {
      console.warn('[prism] failed to retire background revision');
    }
  }
  async function nextRevision(previous: number) {
    let rev = previous + 1;
    while (Number.isSafeInteger(rev)) {
      if (!await readOptional(() => lstat(backgroundFile(rev)))) return rev;
      rev++;
    }
    throw new Error('background revision exhausted');
  }
  return {
    dir,
    read: async () => (await readStored()).settings,
    update: (patch: unknown) => serial(async () => {
      const { settings, managed } = await readStored();
      return write(mergePatch(settings, patch), managed);
    }),
    reset: () => serial(async () => {
      const { settings, managed } = await readStored();
      const defaults = normalize(DEFAULTS);
      defaults.appearance.wallpaper = settings.appearance.wallpaper;
      return write({ ...defaults, background: settings.background }, managed);
    }),
    async readBackground(requested?: string) {
      const { settings: { background }, managed } = await readStored();
      if (!background.custom || (requested !== undefined && requested !== String(background.rev))) return;
      const bytes = await readImageFile(managed ? backgroundFile(background.rev) : join(dir, 'background.bin'));
      if (!bytes || !checkedImage(bytes, background.type)) return;
      if (managed?.checksum && await fingerprint(bytes) !== managed.checksum) return;
      return { bytes, type: background.type };
    },
    saveBackground: (bytes: Uint8Array<ArrayBuffer>, declared: string) => serial(async () => {
      const type = checkedImage(bytes, declared);
      if (!type) return;
      const { settings, managed } = await readStored();
      const rev = await nextRevision(settings.background.rev);
      const checksum = await fingerprint(bytes);
      await mkdir(dir, { recursive: true, mode: 0o700 });
      await atomicWrite(backgroundFile(rev), bytes);
      const next: Settings = { ...settings, appearance: { ...settings.appearance, wallpaper: 'auto' }, background: { custom: true, type, rev } };
      try {
        await write(next, { versioned: true, checksum });
      } catch (error) {
        await retire(rev, checksum);
        throw error;
      }
      await retire(settings.background.rev, managed?.checksum);
      return next;
    }),
    clearBackground: () => serial(async () => {
      const { settings, managed } = await readStored();
      const rev = await nextRevision(settings.background.rev);
      const next = await write({ ...settings, appearance: { ...settings.appearance, wallpaper: 'auto' }, background: { custom: false, type: '', rev } });
      await retire(settings.background.rev, managed?.checksum);
      return next;
    }),
  };
}

/** 官方开关只操作白名单，写入 profile 用户层补丁；卸载插件不会撤回手动修改。 */
export function createHostControls(ctx: HostServiceContext) {
  interface Target { status: HostToggleStatus; apply?: (enabled: boolean) => Promise<HostChange> }
  const applications = new Set(['applied', 'reload-required', 'restart-required', 'overridden', 'cancelled']);
  const blocked = (reason: string, enabled?: boolean): Target => ({ status: {
    available: false, reason: hostErrorCode(reason) ?? 'read-only', enabled: typeof enabled === 'boolean' ? enabled : undefined,
  } });

  // 展示与写入共用定位规则。写前重新定位，不能复用页面打开时可能已经过期的句柄。
  async function inspect() {
    const manager = ctx.get('pluginManager');
    const editor = ctx.get('configEditor');
    const rows = await manager?.listPlugins?.() ?? [];
    return (key: HostToggleKey): Target => {
      const toggle = HOST_TOGGLES[key];
      const matches = rows.filter(row => row.patchId === toggle.patchId);
      if (matches.length > 1) return blocked('ambiguous');
      const row = matches[0];
      if (toggle.kind === 'plugin') {
        if (!manager?.setPluginEnabled) return blocked('no-plugin-manager');
        if (!row) return blocked('not-found');
        if (row.readOnlyReason !== undefined) return blocked(row.readOnlyReason, row.enabled);
        if (typeof row.enabled !== 'boolean' || typeof row.entryId !== 'string' || !row.entryId.trim()) return blocked('unaddressable');
        if (rows.some(item => item !== row && item.entryId === row.entryId)) return blocked('ambiguous');
        return { status: { available: true, enabled: row.enabled }, apply: enabled => manager.setPluginEnabled(row.entryId, enabled) };
      }
      if (!editor?.edit || !editor.entries) return blocked('no-config-editor');
      const entries = editor.entries().filter(entry => entry.options?.id === toggle.patchId);
      if (entries.length !== 1) return blocked(entries.length ? 'ambiguous' : 'not-found');
      const entry = entries[0];
      const config = entry.options.config;
      if (config !== undefined && (!config || typeof config !== 'object' || Array.isArray(config))) return blocked('unknown-value');
      // 宿主原有规则：模型条目存在但未显式配置此字段时，引导默认启用。
      const current = config && Object.hasOwn(config, toggle.field) ? config[toggle.field] : true;
      if (typeof current !== 'boolean') return blocked('unknown-value');
      const reason = entry.readOnlyReason ?? row?.readOnlyReason;
      if (reason !== undefined) return blocked(reason, current);
      return {
        status: { available: true, enabled: current },
        async apply(enabled) {
          await editor.edit(entry, config => ({ ...config, [toggle.field]: enabled }));
          return { application: 'reload-required' };
        },
      };
    };
  }

  async function state(): Promise<HostState> {
    const target = await inspect();
    return { account: target('account').status, feedback: target('feedback').status, onboarding: target('onboarding').status };
  }

  async function set(key: HostToggleKey, enabled: boolean): Promise<HostToggleResult> {
    try {
      const { status, apply } = (await inspect())(key);
      if (!apply) return { key, application: 'failed', error: { code: status.reason } };
      const { application, error } = await apply(enabled);
      if (applications.has(application)) return { key, application };
      return { key, application: 'failed', error: { code: hostErrorCode(error?.code) ?? 'operation-error' } };
    } catch {
      return { key, application: 'failed', error: { code: 'operation-error' } };
    }
  }
  return { state, set };
}

const contentType = (request: Request) => (request.headers.get('content-type') ?? '').split(';')[0].trim();
async function readJson(request: Request, limit: number): Promise<{ error: Response; value?: never } | { value: Record<string, unknown> | null; error?: never }> {
  if (contentType(request) !== 'application/json') return { error: jsonError(415, 'expected-json') };
  const body = new Uint8Array(await request.arrayBuffer());
  if (body.byteLength > limit) return { error: jsonError(413, 'too-large') };
  try {
    const value: unknown = JSON.parse(new TextDecoder().decode(body));
    return { value: value !== null && typeof value === 'object' ? value as Record<string, unknown> : null };
  } catch {
    return { error: jsonError(400, 'invalid-json') };
  }
}

async function bundledImage(folder: 'backgrounds' | 'usage' | 'avatars', file: string) {
  const bytes = await readOptional(() => readFile(join(import.meta.dirname, '../../assets', folder, file)));
  if (!bytes || !checkedImage(bytes, 'image/webp')) return jsonError(404, 'missing-preset');
  return new Response(bytes, { headers: { 'content-type': 'image/webp', 'cache-control': 'private, max-age=3600', 'x-content-type-options': 'nosniff' } });
}

/** 构造三个路由处理函数，与宿主 context 解耦。 */
export function createSettingsHandlers(store: ReturnType<typeof createSettingsStore>, host: ReturnType<typeof createHostControls>) {
  const handlers = {
    async settings(request: Request) {
      if (request.method === 'GET') return Response.json({ settings: await store.read() }, { headers: NO_STORE });
      if (request.method !== 'POST') return jsonError(405, 'expected-post');
      const { value, error } = await readJson(request, LIMITS.settingsBytes);
      if (error) return error;
      if (value?.reset === true) return Response.json({ settings: await store.reset() }, { headers: NO_STORE });
      if (typeof value?.patch !== 'object' || value.patch === null) return jsonError(400, 'expected-patch');
      return Response.json({ settings: await store.update(value.patch) }, { headers: NO_STORE });
    },
    async background(request: Request) {
      const params = new URL(request.url).searchParams;
      if (params.has('avatar')) {
        if (request.method !== 'GET') return jsonError(405, 'read-only-avatar');
        if (params.size !== 1) return jsonError(400, 'invalid-avatar-query');
        const id = params.get('avatar');
        const preset = AVATARS.find(item => item.id === id);
        return preset ? bundledImage('avatars', `${preset.id}.webp`) : jsonError(404, 'unknown-avatar');
      }
      if (params.has('illustration')) {
        if (request.method !== 'GET') return jsonError(405, 'read-only-illustration');
        const theme = params.get('illustration');
        if (params.size !== 1 || (theme !== 'light' && theme !== 'dark')) return jsonError(400, 'invalid-illustration');
        return bundledImage('usage', `lake-${theme}.webp`);
      }
      const presetRequest = params.has('preset') || params.has('thumb');
      if (presetRequest && request.method !== 'GET') return jsonError(405, 'read-only-preset');
      if (request.method === 'GET') {
        if (presetRequest) {
          const presets = params.getAll('preset'), thumbs = params.getAll('thumb');
          if (presets.length !== 1 || thumbs.length > 1 || (thumbs.length && thumbs[0] !== '1') || params.size !== 1 + thumbs.length) {
            return jsonError(400, 'invalid-preset-query');
          }
          const preset = WALLPAPERS.find(item => item.id === presets[0]);
          if (!preset || (preset.id === 'whale' && !thumbs.length)) return jsonError(404, 'unknown-preset');
          const file = `${preset.id}${thumbs.length ? '.thumb' : ''}.webp`;
          return bundledImage('backgrounds', file);
        }
        const versions = params.getAll('v');
        const image = versions.length > 1 ? undefined : await store.readBackground(versions[0]);
        if (!image) return new Response(null, { status: 404, headers: NO_STORE });
        return new Response(image.bytes, { headers: { ...NO_STORE, 'content-type': image.type, 'x-content-type-options': 'nosniff' } });
      }
      if (request.method !== 'POST') return jsonError(405, 'expected-post');
      const type = contentType(request);
      if (type === 'application/json') {
        const { value, error } = await readJson(request, 1024);
        if (error) return error;
        if (value?.reset !== true) return jsonError(400, 'expected-reset');
        return Response.json({ settings: await store.clearBackground() }, { headers: NO_STORE });
      }
      const declared = Number(request.headers.get('content-length'));
      if (Number.isFinite(declared) && declared > LIMITS.backgroundBytes) return jsonError(413, 'too-large');
      const bytes = new Uint8Array(await request.arrayBuffer());
      if (bytes.byteLength === 0) return jsonError(400, 'empty');
      if (bytes.byteLength > LIMITS.backgroundBytes) return jsonError(413, 'too-large');
      const settings = await store.saveBackground(bytes, type);
      if (!settings) return jsonError(415, 'unsupported-image');
      return Response.json({ settings }, { headers: NO_STORE });
    },
    async host(request: Request) {
      if (request.method === 'GET') return Response.json({ host: await host.state() }, { headers: NO_STORE });
      if (request.method !== 'POST') return jsonError(405, 'expected-post');
      const { value, error } = await readJson(request, 1024);
      if (error) return error;
      if (!value || Object.keys(value).length !== 2 || typeof value.key !== 'string'
        || !Object.hasOwn(HOST_TOGGLES, value.key) || typeof value.enabled !== 'boolean') return jsonError(400, 'expected-toggle');
      const result = await host.set(value.key as HostToggleKey, value.enabled);
      return Response.json({ results: [result], host: await host.state() }, { headers: NO_STORE });
    },
  };
  // 文件系统和宿主异常可能携带完整路径或凭据，不交给上层错误页回显。
  const guard = (handle: (request: Request) => Promise<Response>) => (request: Request) =>
    handle(request).catch(() => jsonError(500, 'operation-error'));
  return { settings: guard(handlers.settings), background: guard(handlers.background), host: guard(handlers.host) };
}

/** 沿用 `<profile>/data/auralis`，改名不迁移现有偏好或壁纸。 */
export function registerSettingsRoutes(ctx: SettingsContext) {
  const store = createSettingsStore(join(ctx.profileContext.dir, 'data', 'auralis'));
  const handlers = createSettingsHandlers(store, createHostControls(ctx));
  for (const [path, fetch] of [[SETTINGS_PATH, handlers.settings], [BACKGROUND_PATH, handlers.background], [HOST_PATH, handlers.host]] as const) {
    ctx.connection.fetch.register({ path, methods: ['GET', 'POST'], requestBody: 'buffered', fetch });
  }
}
