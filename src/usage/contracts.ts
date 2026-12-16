/** 使用分析的快照协议：服务端产出，同源浏览器请求并聚合。 */
export interface TokenTotals {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  total: number;
}

export interface UsageCall extends TokenTotals {
  /** 会话与事件序号组成的行标识，同毫秒内也能定位单次调用。 */
  id?: string;
  time: number;
  session: string;
  turn?: number;
  step?: number;
  provider: string;
  model: string;
  effort?: string;
  reasoning: number;
  /** 从本次尝试起点计时，不含上次失败与退避。 */
  ttft?: number;
  duration?: number;
  /** 有明确步骤起点和终态时，从 step/start 到终态的总等待（含退避）。 */
  stepDuration?: number;
  retry?: boolean;
  /** 仅标记有证据的步骤结果；普通成功和单独的失败尝试没有此标记。 */
  outcome?: 'recovered' | 'failed' | 'aborted';
  finish: string;
  ok: boolean;
  code?: string;
  error?: string;
}

export interface UsageSession {
  id: string;
  cwd?: string;
  createdAt: number;
  parent?: string;
  subagent: boolean;
  live: boolean;
  title?: string;
}

export interface UsageSnapshot {
  generatedAt: number;
  /** 下次增量请求的 `since`；服务端仅接受当前索引最近发放的兼容游标。 */
  cursor: number;
  /** 重启或游标之前的历史变动时更换，并回传全量。 */
  epoch?: string;
  /** 已返回旧快照，后台仍在汇总；浏览器短轮询一次接收新结果。 */
  refreshing?: boolean;
  /** 后台刷新失败，仍展示上次成功汇总的快照。 */
  stale?: boolean;
  /** 增量响应时出现：calls 只含时间不早于 since 的调用，浏览器用它替换本地同区间数据。 */
  since?: number;
  sessions: UsageSession[];
  calls: UsageCall[];
  skipped: { id: string; reason: string }[];
  /** 首次建索引尚未完成时出现；此时 calls 为空，浏览器应稍后再取。 */
  indexing?: { done: number; total: number };
}
