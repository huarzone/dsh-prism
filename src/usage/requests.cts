/** 请求明细的下钻条件和排序。总览分母不跟随明细筛选改变，时间段使用点击时的绝对时间。 */
import { modelKey } from './aggregate.cjs';
import type { UsageCall, UsageSession } from './contracts.js';
import { formatMs, formatTime, isSpeedSample } from './data.cjs';

type Lookup = ReadonlyMap<string, UsageSession>;
export interface Scope {
  title: string;
  start?: number;
  end?: number;
  inclusive?: boolean;
  session?: string;
  error?: string;
  model?: string;
  provider?: string;
  speedModels?: readonly string[];
  id?: string;
  status?: string;
  sort?: string;
}
export type Drill = (selection: Scope) => void;
const exact = (n: number) => n.toLocaleString('en');
const timestamp = (time: number) => `${formatTime(time)}.${String(Math.floor(time % 1000)).padStart(3, '0')}`;
const statusNames = { all: '全部状态', ok: '成功', failed: '未成功', retry: '重试', recovered: '重试恢复', final: '最终失败', aborted: '中断' };
const sortNames = { time: '最新优先', duration: '耗时最长', ttft: '首字最慢', total: 'Token 最多' };
const outcome = (row: UsageCall) => row.outcome === 'recovered' ? '重试恢复' : row.outcome === 'aborted' ? '中断'
  : row.outcome === 'failed' ? '最终失败' : !row.ok ? row.code ?? row.finish
  : row.finish === 'tool-calls' ? '工具调用' : row.finish === 'max-tokens' ? '达到上限' : '完成';

export function matchesScope(row: UsageCall, scope: Scope) {
  if (scope.id !== undefined && row.id !== scope.id) return false;
  if (scope.session !== undefined && row.session !== scope.session) return false;
  if (scope.provider !== undefined && row.provider !== scope.provider) return false;
  if (scope.speedModels && (!isSpeedSample(row) || !scope.speedModels.includes(modelKey(row)))) return false;
  if (scope.model !== undefined && modelKey(row) !== scope.model) return false;
  if (scope.error !== undefined && (row.ok || (row.code ?? row.finish) !== scope.error)) return false;
  if (scope.start !== undefined && row.time < scope.start) return false;
  if (scope.end !== undefined && (scope.inclusive ? row.time > scope.end : row.time >= scope.end)) return false;
  switch (scope.status) {
    case 'ok': return row.ok;
    case 'failed': return !row.ok;
    case 'retry': return !!row.retry;
    case 'recovered': return row.outcome === 'recovered';
    case 'final': return row.outcome === 'failed';
    case 'aborted': return row.outcome === 'aborted' || row.finish === 'aborted';
    default: return true;
  }
}

export function createRequests(React: typeof import('react')) {
  const { createElement: h, useState, useMemo } = React;
  const option = ([value, label]: string[]) => h('option', { key: value, value }, label);
  const cell = (n: number, title?: string) => h('td', { className: 'prism-usage-num', title }, exact(n));
  const details = (row: UsageCall, info?: UsageSession) => h('td', { colSpan: 11 },
    h('div', { className: 'prism-request-info' },
      h('strong', null, info?.title ?? row.session), h('span', null, `${modelKey(row)} · ${timestamp(row.time)}`),
      h('span', null, `会话 ${row.session} · 轮 ${row.turn ?? '—'} · 步 ${row.step ?? '—'}${row.retry ? ' · 重试' : ''}`),
      h('span', null, `首字 ${row.ttft ?? '—'} ms · 本次耗时 ${row.duration ?? '—'} ms · 整步耗时 ${row.stepDuration ?? '—'} ms · 推理 ${exact(row.reasoning ?? 0)}（已含在输出）`),
      row.error || row.code ? h('p', null, [row.code, row.error].filter(Boolean).join('：')) : null));
  return function Requests({ rows, lookup, scope, clear }: { rows: readonly UsageCall[]; lookup: Lookup; scope: Scope; clear(): void }) {
    const [chosenModel, setModel] = useState<string>();
    const [chosenStatus, setStatus] = useState<string>();
    const [chosenSort, setSort] = useState<string>();
    const model = chosenModel ?? scope.model ?? '', status = chosenStatus ?? scope.status ?? 'all', sort = chosenSort ?? scope.sort ?? 'time';
    const [query, setQuery] = useState('');
    const [limit, setLimit] = useState(100);
    const [opened, setOpened] = useState<string | undefined>(scope.id);
    const models = useMemo(() => {
      const available = scope.provider === undefined ? rows : rows.filter(row => row.provider === scope.provider);
      const keys = scope.speedModels ?? available.map(modelKey);
      return [...new Set([...keys, ...(model ? [model] : [])])].sort();
    }, [rows, model, scope.provider, scope.speedModels]);
    const ordered = useMemo(() => {
      const field = sort === 'ttft' || sort === 'duration' || sort === 'total' ? sort : 'time';
      return [...rows].sort((a, b) => (b[field] ?? -1) - (a[field] ?? -1) || b.time - a.time);
    }, [rows, sort]);
    const filtered = useMemo(() => {
      const needle = query.trim().toLowerCase();
      const selection = { ...scope, status, model: model || undefined };
      return ordered.filter(row => matchesScope(row, selection) && (!needle ||
        `${lookup.get(row.session)?.title ?? ''} ${row.session} ${row.code ?? ''} ${row.error ?? ''}`.toLowerCase().includes(needle)));
    }, [ordered, model, status, query, lookup, scope]);
    const change = (setter: (value: string) => void) => (event: { target: { value: string } }) => {
      setter(event.target.value); setOpened(undefined); setLimit(100);
    };
    const constrained = !!(scope.title || model || query || status !== 'all' || sort !== 'time');
    return h('section', { className: 'prism-usage-card' },
      h('h2', null, '请求明细', h('small', { 'aria-live': 'polite' }, `${filtered.length} / ${rows.length} 条`)),
      h('div', { className: 'prism-usage-filters' },
        (scope.provider !== undefined || scope.error !== undefined || scope.start !== undefined || scope.session !== undefined) && h('span', { className: 'prism-scope' }, scope.title),
        h('select', { 'aria-label': '按模型筛选', value: model, onChange: change(setModel) },
          h('option', { value: '' }, '全部模型'), models.map(name => option([name, name]))),
        h('select', { 'aria-label': '按状态筛选', value: status, onChange: change(setStatus) }, Object.entries(statusNames).map(option)),
        h('input', { type: 'search', 'aria-label': '按会话搜索', placeholder: '会话、错误码或错误摘要', value: query, onChange: change(setQuery) }),
        h('select', { 'aria-label': '请求排序', value: sort, onChange: change(setSort) }, Object.entries(sortNames).map(option)),
        constrained && h('button', { className: 'prism-usage-btn', type: 'button', onClick: clear }, '清除筛选')),
      !filtered.length ? h('div', { className: 'prism-usage-empty' }, '当前范围没有符合条件的请求。') :
        h('div', { className: 'prism-usage-scroll', tabIndex: 0, role: 'region', 'aria-label': '请求记录' }, h('table', { className: 'prism-usage-table' },
          h('thead', null, h('tr', null, ['时间', '会话', '模型', '输入', '缓存读', '缓存写', '输出', '总计', '首字', '耗时', '状态'].map((label, index) =>
            h('th', { key: label, scope: 'col', className: index > 2 && index < 10 ? 'prism-usage-num' : undefined }, label)))),
          h('tbody', null, filtered.slice(0, limit).flatMap((row, index) => {
            const info = lookup.get(row.session), id = row.id ?? `${row.session}-${row.time}-${row.turn}-${row.step}-${index}`;
            const expanded = id === opened;
            const record = h('tr', { key: id, 'data-request-id': id },
              h('td', null, h('button', { type: 'button', 'aria-expanded': expanded, onClick: () => setOpened(expanded ? undefined : id) }, `${expanded ? '−' : '+'} ${timestamp(row.time)}`)),
              h('td', { title: info?.title ?? row.session }, h('span', { className: 'prism-usage-clip' }, info?.title ?? row.session.slice(0, 18)), info?.subagent && h('span', { className: 'prism-usage-tag' }, '子代理')),
              h('td', { title: row.provider }, row.model, row.effort && h('span', { className: 'prism-usage-dim' }, ` · ${row.effort}`)),
              cell(row.input), cell(row.cacheRead), cell(row.cacheWrite), cell(row.output, `推理 ${exact(row.reasoning ?? 0)}`), cell(row.total),
              ...[row.ttft, row.duration].map((value, i) => h('td', { key: i, className: 'prism-usage-num' }, formatMs(value))),
              h('td', { title: row.error }, h('span', { className: 'prism-usage-badge', 'data-bad': !row.ok }, outcome(row))));
            return expanded ? [record, h('tr', { key: `${id}-detail` }, details(row, info))] : [record];
          })))),
      filtered.length > limit && h('div', { className: 'prism-usage-more' }, h('button', {
        type: 'button', className: 'prism-usage-btn', onClick: () => setLimit(limit + 200),
      }, `显示更多（剩余 ${filtered.length - limit}）`)));
  };
}
