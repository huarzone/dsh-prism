/** 使用分析的观测仪表与湖畔插画。纸绘横幅由主题 CSS 选择，线稿不依赖数据和网络。 */

export function createArtwork(React: typeof import('react')) {
  const h = React.createElement;

  function UsageIcon({ size = 16, active = false }: { size?: number; active?: boolean }) {
    return h('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor',
      strokeWidth: 1.9, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true },
      h('path', { d: 'M3.1 17a10 10 0 1 1 17.8 0', fill: 'currentColor', fillOpacity: active ? .15 : 0 }),
      h('path', { d: 'M5.1 11.5l1.3.3M7.6 7.2l.9 1M12 5.8v1.4M18.9 11.5l-1.3.3' }),
      h('path', { d: 'M11.1 13.2l5.5-5.7-3.4 7', fill: 'currentColor', strokeWidth: 1.3 }),
      h('circle', { cx: 12, cy: 14.2, r: 2, fill: 'currentColor', stroke: 'none' }),
      h('path', { d: 'M4.8 20c2.5 0 3.3-2.1 6.9-.7 3.3 1.4 4.7 1.3 7.5-.2' }));
  }

  function Masthead({ caption, refresh, loading, retry, cadence }: {
    caption: string; refresh(): void; loading?: boolean; retry?: boolean; cadence?: string;
  }) {
    return h('header', { className: 'prism-usage-head' },
      h('div', { className: 'prism-lake', 'aria-hidden': true }),
      h('div', { className: 'prism-title' },
        h('h1', null, '使用分析'),
        h('button', { type: 'button', className: 'prism-usage-btn', onClick: refresh, disabled: loading },
          h('svg', { width: 14, height: 14, viewBox: '0 0 20 20', fill: 'none', stroke: 'currentColor', strokeWidth: 1.7,
            strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true },
          h('path', { d: 'M16.6 8A7 7 0 1 0 16 14M16.6 3.5V8h-4.5' })),
          loading ? '刷新中…' : retry ? '重试' : '刷新')),
      h('p', null, caption), cadence && h('p', { className: 'prism-refresh-note' }, cadence));
  }

  function LakeState({ title, note, progress }: { title: string; note: string; progress?: { done: number; total: number } }) {
    return h('div', { className: 'prism-lake-state', role: 'status' },
      h('svg', { viewBox: '0 0 150 90', width: 140, height: 84, fill: 'none', stroke: 'currentColor',
        strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true },
      h('path', { d: 'M9 65q43-8 129 1-49 16-129-1', fill: 'var(--prism-wash)', opacity: .18, stroke: 'none' }),
      h('path', { d: 'M72 57 74 9l-16 4 15 2', strokeWidth: 1.7 }),
      h('path', { d: 'M68 21Q53 41 40 50l27 3Z', fill: 'var(--prism-ochre)', stroke: 'none' }),
      h('path', { d: 'M78 14q17 18 25 38l-26 2q4-17 1-40Z', fill: 'var(--prism-wash)', fillOpacity: .55, strokeWidth: 1.6 }),
      h('path', { d: 'M33 54q32 9 81 1l-10 10-59-1Z', fill: 'currentColor' }),
      h('path', { d: 'M8 70q24-3 43-1m5 4q17-2 39 0m-21 6 12-1m11-9q15-2 40 0m-25-40 6 3 7-5', strokeWidth: 1.4 })),
      h('strong', null, title), h('span', null, note),
      progress && progress.total > 0 ? h('progress', { value: progress.done, max: progress.total, 'aria-label': '索引进度' }) : null);
  }
  return { UsageIcon, Masthead, LakeState };
}
