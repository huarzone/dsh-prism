/**
 * Prism 偏好模型，浏览器与服务端共用。
 * 核心：normalize（将未知输入规范为偏好）、mergePatch（按分组浅合并）、sniffImage（识别图片格式）。
 */
export const LIMITS = {
  // 允许 8K 壁纸，同时限制超长边和解码后的像素量。
  backgroundBytes: 8 * 1024 * 1024,
  backgroundEdge: 16384,
  backgroundPixels: 32 * 1024 * 1024,
  // 本地头像在浏览器端缩放成 128px 后以 data URL 存入偏好。
  avatarChars: 256 * 1024,
  // 偏好 JSON 请求体上限（含头像 data URL）。
  settingsBytes: 400 * 1024,
  nameChars: 24,
  subtitleChars: 40,
};

// 仅传递宿主错误码，原始诊断可能含路径、账号或请求内容。
const HOST_ERROR_CODES = new Set([
  'ambiguous', 'not-found', 'unaddressable', 'no-plugin-manager', 'no-config-editor', 'unknown-value',
  'locked', 'read-only', 'operation-error', 'disk-full', 'rejected',
]);
export function hostErrorCode(value: unknown) {
  return typeof value === 'string' && HOST_ERROR_CODES.has(value) ? value : undefined;
}

export const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp'] as const;
export type ImageType = (typeof IMAGE_TYPES)[number];

export function validDimensions(width: number, height: number) {
  return Number.isInteger(width) && Number.isInteger(height) && width > 0 && height > 0
    && Math.max(width, height) <= LIMITS.backgroundEdge && width * height <= LIMITS.backgroundPixels;
}

/** ID 同时用于偏好和随包资源的白名单；上传记录与当前选中的内置图互不覆盖。 */
export const WALLPAPERS = [
  { id: 'whale', name: '云海蓝鲸' },
  { id: 'paper-lake', name: '湖畔放映室' },
  { id: 'rain-port', name: '霓虹雨港' },
  { id: 'sky-isles', name: '风车浮岛' },
  { id: 'pear-cove', name: '梨湾假日' },
  { id: 'snow-line', name: '雪国夜行' },
  { id: 'tidal-song', name: '深海鲸歌' },
  { id: 'dawn-karst', name: '云岫听松' },
  { id: 'observatory', name: '星野观测站' },
] as const;
export type Wallpaper = typeof WALLPAPERS[number]['id'];

export function activeWallpaper({ appearance, background }: Settings): Wallpaper | 'custom' {
  if (appearance.wallpaper !== 'auto') return appearance.wallpaper;
  return background.custom ? 'custom' : 'whale';
}

export const AVATAR_GROUPS = ['动物', '手绘', '折纸'] as const;
export const AVATARS = [
  { id: 'sailor', name: '水手橘猫', group: '动物' },
  { id: 'fox', name: '松林小狐', group: '动物' },
  { id: 'whale', name: '落日蓝鲸', group: '动物' },
  { id: 'penguin', name: '红帽企鹅', group: '动物' },
  { id: 'bear', name: '眼镜小熊', group: '动物' },
  { id: 'rabbit', name: '花间白兔', group: '动物' },
  { id: 'owl', name: '守夜猫头鹰', group: '动物' },
  { id: 'puffin', name: '海鹦', group: '动物' },
  { id: 'lighthouse', name: '灯塔', group: '手绘' },
  { id: 'sail', name: '湖上红帆', group: '手绘' },
  { id: 'balloon', name: '热气球', group: '手绘' },
  { id: 'observatory', name: '观星台', group: '手绘' },
  { id: 'meadow', name: '向阳花', group: '手绘' },
  { id: 'cabin', name: '雪夜木屋', group: '手绘' },
  { id: 'summit', name: '山间湖', group: '手绘' },
  { id: 'coffee', name: '晨间咖啡', group: '手绘' },
  { id: 'crane', name: '纸鹤', group: '折纸' },
  { id: 'ribbon', name: '回环', group: '折纸' },
  { id: 'pinwheel', name: '风车', group: '折纸' },
  { id: 'shard', name: '棱晶', group: '折纸' },
  { id: 'pleat', name: '折霞', group: '折纸' },
  { id: 'wave', name: '叠浪', group: '折纸' },
  { id: 'moth', name: '蝶翼', group: '折纸' },
  { id: 'eclipse', name: '日轨', group: '折纸' },
] as const satisfies readonly { id: string; name: string; group: typeof AVATAR_GROUPS[number] }[];
export type AvatarId = typeof AVATARS[number]['id'];
export type AvatarChoice = AvatarId | 'auto' | 'upload';
export const DEFAULT_AVATAR: AvatarId = 'sailor';

export interface Settings {
  appearance: { enabled: boolean; glass: boolean; veil: number; veilDark: number; gap: number; edge: number; wallpaper: Wallpaper | 'auto' };
  background: { custom: boolean; type: ImageType | ''; rev: number };
  nav: { launcher: boolean };
  usage: { enabled: boolean };
  pages: { automation: boolean; settingsGlass: boolean };
  profile: { name: string; subtitle: string; avatar: string; avatarChoice: AvatarChoice; preferAccount: boolean };
}

export const DEFAULTS = Object.freeze({
  appearance: Object.freeze({ enabled: true, glass: true, veil: 28, veilDark: 58, gap: 2, edge: 4, wallpaper: 'auto' }),
  background: Object.freeze({ custom: false, type: '', rev: 0 }),
  nav: Object.freeze({ launcher: false }),
  usage: Object.freeze({ enabled: true }),
  pages: Object.freeze({ automation: true, settingsGlass: true }),
  profile: Object.freeze({ name: '本地用户', subtitle: '个人工作台', avatar: '', avatarChoice: 'auto', preferAccount: true }),
}) satisfies Settings;

const isObject = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);
const flag = (value: unknown, fallback: boolean) => typeof value === 'boolean' ? value : fallback;
function integer(value: unknown, fallback: number, min: number, max: number) {
  return typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(min, Math.round(value))) : fallback;
}
function text(value: unknown, fallback: string, max: number, allowEmpty: boolean) {
  if (typeof value !== 'string') return fallback;
  const clean = value.replace(/[\u0000-\u001f\u007f]/g, '').trim();
  if (!clean && !allowEmpty) return fallback;
  return [...clean].slice(0, max).join('');
}
const AVATAR_PATTERN = /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/;
function avatar(value: unknown) {
  return typeof value === 'string' && value.length <= LIMITS.avatarChars && AVATAR_PATTERN.test(value) ? value : DEFAULTS.profile.avatar;
}

/** 未知字段丢弃，类型不符回落默认，数值钳制在可用区间。 */
export function normalize(raw: unknown): Settings {
  const source = isObject(raw) ? raw : {};
  const group = (name: keyof Settings) => {
    const value = source[name];
    return isObject(value) ? value : {};
  };
  const a = group('appearance');
  const b = group('background');
  const n = group('nav');
  const u = group('usage');
  const p = group('pages');
  const f = group('profile');
  // 旧 pixel 和空值都视为没有上传；切换预设只改来源，不把图片写进预设字段。
  const upload = avatar(f.avatar);
  const choice = f.avatarChoice === 'upload' && upload ? 'upload' : AVATARS.find(item => item.id === f.avatarChoice)?.id ?? 'auto';
  const d = DEFAULTS;
  const type = IMAGE_TYPES.find(type => type === b.type);
  const custom = flag(b.custom, false) && type !== undefined;
  return {
    appearance: {
      enabled: flag(a.enabled, d.appearance.enabled),
      glass: flag(a.glass, d.appearance.glass),
      veil: integer(a.veil, d.appearance.veil, 0, 90),
      veilDark: integer(a.veilDark, d.appearance.veilDark, 0, 90),
      gap: integer(a.gap, d.appearance.gap, 0, 16),
      edge: integer(a.edge, d.appearance.edge, 0, 16),
      wallpaper: WALLPAPERS.find(item => item.id === a.wallpaper)?.id ?? 'auto',
    },
    background: { custom, type: custom ? type : '', rev: integer(b.rev, 0, 0, Number.MAX_SAFE_INTEGER) },
    nav: { launcher: flag(n.launcher, d.nav.launcher) },
    usage: { enabled: flag(u.enabled, d.usage.enabled) },
    pages: { automation: flag(p.automation, d.pages.automation), settingsGlass: flag(p.settingsGlass, d.pages.settingsGlass) },
    profile: {
      name: text(f.name, d.profile.name, LIMITS.nameChars, false),
      subtitle: text(f.subtitle, d.profile.subtitle, LIMITS.subtitleChars, true),
      avatar: upload, avatarChoice: choice,
      preferAccount: flag(f.preferAccount, d.profile.preferAccount),
    },
  };
}

/** 按分组浅合并补丁；`background` 只能由服务端改写。 */
export function mergePatch(current: unknown, patch: unknown, { trusted = false } = {}): Settings {
  const base = normalize(current);
  if (!isObject(patch)) return base;
  const next: Record<string, unknown> = { ...base };
  for (const key of Object.keys(DEFAULTS) as (keyof Settings)[]) {
    if (key === 'background' && !trusted) continue;
    const group = patch[key];
    if (isObject(group)) next[key] = { ...base[key], ...group };
  }
  return normalize(next);
}

/** 依据文件头识别图片类型；不认识返回 undefined。 */
export function sniffImage(bytes: ArrayLike<number>): ImageType | undefined {
  const at = (offset: number, values: number[]) => values.every((value, index) => bytes[offset + index] === value);
  if (bytes.length >= 8 && at(0, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'image/png';
  if (bytes.length >= 3 && at(0, [0xff, 0xd8, 0xff])) return 'image/jpeg';
  if (bytes.length >= 12 && at(0, [0x52, 0x49, 0x46, 0x46]) && at(8, [0x57, 0x45, 0x42, 0x50])) return 'image/webp';
  return undefined;
}
