/** 官方功能开关的设置接口协议：由服务端产出，浏览器用于展示状态与操作结果。 */
export type HostToggleKey = 'account' | 'feedback' | 'onboarding';

export interface HostToggleStatus {
  available: boolean;
  enabled?: boolean;
  reason?: string;
}

export type HostState = Record<HostToggleKey, HostToggleStatus>;

export interface HostToggleResult {
  key: HostToggleKey;
  application: string;
  error?: { code?: string };
}
