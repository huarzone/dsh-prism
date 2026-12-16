/** Prism 服务端入口：组合使用分析与设置路由，鉴权沿用 DSH Connection。 */
import { registerSettingsRoutes, type SettingsContext } from './settings/server.mjs';
import { registerUsageRoute, type UsageContext } from './usage/server.mjs';

export const name = 'dsh-prism';
export const inject = ['connection', 'sessionQuery', 'profileContext'];

export function apply(ctx: SettingsContext & UsageContext) {
  registerUsageRoute(ctx);
  registerSettingsRoutes(ctx);
}
