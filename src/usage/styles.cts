/** 湖畔观测手记：日夜插画止于页头，方格纸只承载趋势。使用宿主主题与容器宽度。 */
import { BACKGROUND_ROUTE } from '../settings/client.cjs';

export const usageStyles = `
.prism-usage-page{
  width:100%;height:100%;min-width:0;min-height:0;flex:1 1 auto;overflow:auto;scrollbar-width:none;box-sizing:border-box;container-type:inline-size;
  --prism-inset:clamp(14px,3cqw,46px);--prism-lake:url("${BACKGROUND_ROUTE}?illustration=light");
  --prism-title-font:'Songti SC','Noto Serif CJK SC',STSong,SimSun,serif;
  font:inherit;font-size:13px;font-variant-numeric:tabular-nums;
  --prism-ink:#20282f;--prism-muted:#66685f;--prism-blue:#295b91;--prism-wash:#659bd0;--prism-ochre:#96522f;
  --prism-paper:#faf8ed;--prism-grid:rgb(107 91 55 / 9%);--prism-usage-line:#d7d5c8;--prism-usage-surface:#fcfbf5;
  --prism-1:#245299;--prism-2:#b73316;--prism-3:#109394;--prism-4:#c08615;--prism-5:#8970ec;
  --prism-usage-muted:var(--prism-muted);--prism-usage-heat-1:#dbeafe;--prism-usage-heat-2:#93c5fd;--prism-usage-heat-3:#60a5fa;--prism-usage-heat-4:#3b82f6;--prism-usage-heat-5:#1d4ed8;
  color:var(--prism-ink);background:var(--prism-usage-surface);color-scheme:light;
}
[data-ds-dark-theme] .prism-usage-page{
  --prism-lake:url("${BACKGROUND_ROUTE}?illustration=dark");
  --prism-ink:#e4edf5;--prism-muted:#a8b6c2;--prism-blue:#94c6fa;--prism-wash:#4c95d3;--prism-ochre:#f4bc83;
  --prism-paper:#15212d;--prism-grid:rgb(146 182 210 / 9%);--prism-usage-line:#344656;--prism-usage-surface:#121d27;
  --prism-1:#4162bf;--prism-2:#b64319;--prism-3:#109394;--prism-4:#ba8b25;--prism-5:#9d7dee;
  --prism-usage-heat-1:#1e3a5f;--prism-usage-heat-2:#23549b;--prism-usage-heat-3:#2563eb;--prism-usage-heat-4:#3b82f6;--prism-usage-heat-5:#7cc4f5;color-scheme:dark;
}
.prism-usage-page::-webkit-scrollbar{display:none;width:0;height:0}
.prism-usage-page *{box-sizing:border-box}
.prism-usage-page > div{max-width:1500px;margin-inline:auto;padding:0 var(--prism-inset) 48px;position:relative}
.prism-usage-page button{background:transparent;color:inherit;font:inherit;cursor:pointer;border:0;padding:0}
.prism-usage-page button:disabled{opacity:.6;cursor:default}
.prism-usage-page :is(button,a,input,select,summary,[tabindex]):focus-visible{outline:2px solid var(--prism-blue);outline-offset:2px}
.prism-usage-head{position:relative;isolation:isolate;display:flex;flex-direction:column;justify-content:center;min-height:clamp(120px,15.6cqw,173px);padding-block:16px}
.prism-lake{position:absolute;inset:0 calc(-1 * var(--prism-inset)) 0 auto;width:min(68cqw,755px);pointer-events:none;z-index:-1;
  background:linear-gradient(90deg,var(--prism-usage-surface),transparent 41%),linear-gradient(0deg,var(--prism-usage-surface),transparent 17%),var(--prism-lake) 76% center/auto 100% no-repeat}
.prism-title{display:flex;align-items:center;gap:16px;flex-wrap:wrap;margin-bottom:8px}
.prism-title h1{font:600 clamp(26px,3.25cqw,40px)/1.25 var(--prism-title-font);letter-spacing:.06em;margin:0}
.prism-usage-head p,.prism-usage-note{margin:6px 0;font-size:12px;line-height:1.7;color:var(--prism-muted)}
.prism-usage-head p{margin:0;max-width:45%;color:var(--prism-ink)}
.prism-usage-head .prism-refresh-note{color:var(--prism-muted);font-size:11px}
.prism-usage-page .prism-title button{display:inline-flex;align-items:center;gap:5px;min-height:30px;border-color:transparent;color:var(--prism-blue)}
.prism-title button:hover{background:var(--prism-paper);text-decoration:underline;text-underline-offset:3px}
.prism-quiet{text-align:center;padding-bottom:28px}
.prism-lake-state{display:grid;justify-items:center;text-align:center;gap:8px;font-size:13px;color:var(--prism-muted);padding:clamp(36px,9cqw,120px) 12px}
.prism-quiet .prism-lake-state{padding:18px 12px 14px}
.prism-lake-state strong{color:var(--prism-ink);font-size:16px;font-weight:580}
.prism-lake-state svg{color:var(--prism-blue)}
.prism-lake-state progress{accent-color:var(--prism-blue);width:min(220px,80%);height:6px;margin-top:8px}
.prism-trend-head,.prism-usage-section-head{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:12px}
.prism-usage-tools,.prism-usage-seg,.prism-readout,.prism-pager{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.prism-usage-tools{justify-content:space-between;gap:8px 24px;padding:12px 0;border-bottom:1px solid var(--prism-usage-line)}
.prism-usage-seg{gap:2px}
.prism-usage-page .prism-usage-btn,.prism-usage-seg button,.prism-pager button{font-size:12px;white-space:nowrap;color:var(--prism-muted);padding:6px 8px}
.prism-usage-page .prism-usage-btn,.prism-pager button{border:1px solid var(--prism-usage-line);border-radius:5px;color:var(--prism-ink)}
.prism-usage-seg button{border-radius:4px;min-height:30px}
.prism-usage-seg button[aria-pressed=true]{color:var(--prism-blue);font-weight:600;background:color-mix(in srgb,var(--prism-wash) 16%,transparent);box-shadow:inset 0 -2px var(--prism-blue)}
.prism-usage-seg button:hover,.prism-usage-jumps a:hover{color:var(--prism-blue);text-decoration:underline;text-underline-offset:4px}
.prism-usage-jumps{display:flex;flex-wrap:wrap;gap:4px 17px;font-size:12px}
.prism-usage-jumps a{color:var(--prism-muted);text-decoration:none;line-height:26px}
.prism-readout span:last-child{margin-left:auto}
.prism-usage-section{scroll-margin-top:18px;margin-bottom:22px;min-width:0}
.prism-usage-section-head h2,.prism-usage-card h2{display:flex;align-items:baseline;gap:6px 14px;flex-wrap:wrap;font-size:16px;font-weight:600;margin:0 0 14px}
.prism-usage-card h2 small{font-size:12px;color:var(--prism-muted);font-weight:400}
.prism-usage-alert{margin-block:12px;padding:10px 14px;border-left:3px solid var(--prism-ochre);background:color-mix(in srgb,var(--prism-ochre) 7%,transparent);font-size:12px;line-height:1.5;overflow-wrap:anywhere}
.prism-usage-alert summary,.prism-fold summary{cursor:pointer}
.prism-usage-alert ul{max-height:140px;overflow:auto}
.prism-usage-card{min-width:0;padding:16px 0 4px}
.prism-overview{display:grid;grid-template-columns:minmax(0,3fr) minmax(175px,1fr);gap:20px;margin-top:22px;align-items:center}
.prism-usage-kpis{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px;margin:0}
.prism-rates{display:grid;gap:8px;margin:0;border-left:1px solid var(--prism-usage-line);padding-left:clamp(14px,3cqw,42px);font-size:12px}
.prism-rates > div{display:flex;align-items:baseline;justify-content:space-between;gap:6px;flex-wrap:wrap}
.prism-rates dt{color:var(--prism-muted)}.prism-rates dd{margin:0;font-weight:570;overflow-wrap:anywhere}
.prism-usage-kpi{min-width:0}
.prism-usage-kpi :is(dt,small){font-size:12px;color:var(--prism-muted);font-weight:400}
.prism-usage-kpi dd{margin:0;overflow-wrap:anywhere}
.prism-usage-kpi button{display:block;text-align:left}
.prism-usage-kpi strong{display:block;font-size:clamp(23px,3.25cqw,39px);line-height:1.3;margin:4px 0;letter-spacing:-.035em;font-weight:570}
.prism-usage-kpi button{max-width:100%}.prism-usage-kpi button:hover strong{text-decoration:underline;text-decoration-thickness:1px;text-underline-offset:4px}
.prism-usage-kpi button:hover strong,.prism-usage-rank-row:hover,.prism-usage-page .prism-usage-btn:hover{color:var(--prism-blue)}
.prism-usage-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:clamp(12px,3cqw,44px);margin:6px 0 14px}
.prism-usage-grid>.prism-usage-card{border-top:1px solid var(--prism-usage-line)}
.prism-trend{padding:0}
.prism-trend-head{padding:0 0 10px}
.prism-trend-head h2{margin:0}
.prism-paper{background-color:var(--prism-paper);background-image:linear-gradient(var(--prism-grid) 1px,transparent 1px),linear-gradient(90deg,var(--prism-grid) 1px,transparent 1px);background-size:22px 22px;border:1px solid var(--prism-usage-line);border-radius:4px;padding:12px 0 0;overflow:hidden}
.prism-readout{gap:6px 18px;font-size:12px;color:var(--prism-muted);padding:0 18px 12px}
.prism-usage-chart-frame{width:100%;height:260px;min-width:0}
.prism-usage-chart{display:block;width:100%;height:260px;overflow:visible}
.prism-paper :is(.prism-usage-chart-frame,.prism-usage-chart){height:clamp(218px,25cqw,334px)}
.prism-usage-chart text{fill:var(--prism-muted);font-family:inherit}
.prism-usage-chart [role=button],.prism-usage-donut [role=button]{cursor:pointer}
.prism-fold{border-top:1px solid var(--prism-usage-line);margin-top:12px}
.prism-fold summary{font-size:13px;color:var(--prism-blue);padding:11px 0;list-style-position:inside}
.prism-usage-page .prism-usage-rank-row{width:100%;text-align:left}
.prism-scope{color:var(--prism-blue);max-width:100%;overflow-wrap:anywhere}
.prism-request-info{display:flex;flex-wrap:wrap;gap:6px 18px;white-space:normal;overflow-wrap:anywhere;max-width:80cqw;padding:8px}
.prism-request-info p{margin:0;white-space:pre-wrap;color:var(--prism-ochre)}
.prism-pager{justify-content:center;padding-block:10px}
.prism-usage-legend{display:flex;flex-wrap:wrap;align-items:center;gap:8px 14px;margin-top:12px;font-size:12px;color:var(--prism-usage-muted)}
.prism-usage-legend button{display:inline-flex;align-items:center;gap:5px;border:1px solid transparent;border-radius:7px;padding:5px 7px;background:transparent;color:inherit;font:inherit;cursor:pointer;text-align:left}
.prism-usage-legend button:hover{background:var(--dsw-alias-interactive-bg-hover-solid)}
.prism-usage-area-legend button[aria-pressed=false]{text-decoration:line-through}
.prism-usage-area-legend button[aria-pressed=false] .prism-usage-swatch{background:transparent;border:1px solid currentColor}
.prism-usage-legend b{font-weight:650;color:var(--prism-ink)}
.prism-usage-swatch{display:inline-block;flex:none;width:8px;height:8px;margin-right:5px;border-radius:3px;background:var(--c)}
.prism-usage-empty{padding:35px 8px;text-align:center;font-size:12px;color:var(--prism-usage-muted)}
.prism-usage-split{display:flex;flex-wrap:wrap;align-items:center;gap:18px}
.prism-usage-split > .prism-usage-scroll{flex:1;min-width:220px}
.prism-usage-donut{flex:none;width:160px;height:160px;overflow:visible}
.prism-usage-donut text{fill:var(--prism-ink);text-anchor:middle}
.prism-usage-donut :is(path,circle){transition:transform .18s,opacity .18s}
.prism-usage-scroll{overflow:auto;max-height:420px;scrollbar-width:none}
.prism-usage-scroll::-webkit-scrollbar{display:none;width:0;height:0}
.prism-usage-table{width:100%;border-collapse:collapse;font-size:12px}
.prism-usage-table th{position:sticky;top:0;z-index:1;padding:8px;text-align:left;font-weight:500;white-space:nowrap;color:var(--prism-usage-muted);background:var(--prism-usage-surface);border-bottom:1px solid var(--prism-usage-line)}
.prism-usage-table td{padding:8px;white-space:nowrap;border-bottom:1px solid color-mix(in srgb,var(--prism-usage-line) 60%,transparent)}
.prism-usage-table tbody tr:hover td:not(.prism-usage-heat-cell){background:var(--dsw-alias-interactive-bg-hover-solid)}
.prism-usage-table button{max-width:220px;overflow:hidden;text-overflow:ellipsis;border:0;background:transparent;color:inherit;font:inherit;text-align:left;cursor:pointer}
.prism-usage-table .prism-usage-num{text-align:right}
.prism-usage-clip{display:inline-block;max-width:220px;overflow:hidden;text-overflow:ellipsis;vertical-align:bottom}
.prism-usage-dim{color:var(--prism-usage-muted)}
.prism-usage-badge{display:inline-block;padding:2px 8px;border-radius:4px;font-size:10px;background:#22c55e24;color:#15803d}
.prism-usage-badge[data-bad]{background:#ef444424;color:#dc2626}
.prism-usage-tag{margin-left:6px;padding:0 5px;border-radius:4px;font-size:10px;background:var(--dsw-alias-button-ghost-active-fill);color:var(--prism-blue)}
[data-ds-dark-theme] .prism-usage-badge{color:#4ade80}[data-ds-dark-theme] .prism-usage-badge[data-bad]{color:#f87171}
.prism-usage-rank{display:grid;gap:12px}
.prism-usage-rank-row{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:5px 10px;font-size:12px}
.prism-usage-rank-row > span:first-child{overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
.prism-usage-meter{grid-column:1/-1;height:5px;border-radius:3px;background:color-mix(in srgb,var(--prism-blue) 12%,transparent);overflow:hidden}
.prism-usage-meter > span{display:block;height:100%;border-radius:inherit;background:var(--c,var(--prism-blue))}
.prism-usage-filters{display:flex;flex-wrap:wrap;gap:8px;margin-bottom:12px}
.prism-usage-filters select,.prism-usage-filters input{min-width:0;padding:6px 9px;border:1px solid var(--prism-usage-line);border-radius:8px;background:var(--prism-usage-surface);color:inherit;font:inherit;font-size:12px}
.prism-usage-filters input{flex:1 1 180px}
.prism-usage-more{display:flex;justify-content:center;margin-top:12px}
.prism-usage-heat-summary{display:flex;align-items:baseline;justify-content:space-between;gap:10px;margin-bottom:12px}
.prism-usage-heat-summary strong{font-size:24px;font-weight:600;letter-spacing:-.03em;color:var(--prism-blue)}
.prism-usage-heat-summary span{font-size:12px;color:var(--prism-usage-muted)}
.prism-usage-heat-scroll{overflow-x:auto;padding:6px 2px}
.prism-usage-heat{display:grid;grid-template-rows:repeat(7,1fr);grid-template-columns:repeat(52,minmax(0,1fr));grid-auto-flow:column;gap:clamp(1px,.32cqw,3px);aspect-ratio:52/7;min-height:56px}
.prism-usage-heat button{padding:0;border:0;border-radius:2px;background:var(--cell);cursor:pointer;transition:transform .15s,opacity .15s}
.prism-usage-heat button:hover,.prism-usage-heat button:focus-visible{transform:scaleY(1.6);opacity:.85}
.prism-usage-heat-key{display:flex;align-items:center;justify-content:flex-end;gap:4px;margin-top:8px;font-size:10px;color:var(--prism-usage-muted)}
.prism-usage-heat-key i{display:block;width:9px;height:9px;border-radius:2px;background:var(--cell)}
.prism-usage-card:has(.prism-usage-heat){position:relative}
.prism-usage-heat-detail{position:absolute;bottom:0;margin:0;max-width:100%;padding:6px 9px;border:1px solid var(--prism-usage-line);background:var(--prism-usage-surface);font-size:12px;line-height:1.55;pointer-events:none}
.prism-usage-section-head h2 small{font:400 12px/1.5 system-ui,sans-serif;color:var(--prism-muted)}
.prism-usage-grid>.prism-usage-card:only-child{grid-column:1/-1}
.prism-throughput-info{margin:8px 0 14px;color:var(--prism-muted);font-size:12px}
.prism-throughput-info summary{cursor:pointer;width:fit-content}
.prism-comparison{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px 18px;margin:0}
.prism-comparison dt{font-size:12px;color:var(--prism-muted)}
.prism-comparison dd{font-size:clamp(17px,2cqw,25px);font-weight:550;margin:4px 0;overflow-wrap:anywhere}
.prism-providers .prism-usage-meter{display:block;height:3px;margin-top:4px}
.prism-providers :is(th,td):not(:first-child),.prism-performance :is(th,td):not(:first-child){text-align:right}
.prism-performance{max-height:170px}
.prism-history{border-top:1px solid var(--prism-usage-line);margin-bottom:20px}
.prism-history select{color:inherit;background:var(--prism-usage-surface);border:1px solid var(--prism-usage-line);border-radius:5px;padding:5px 8px;font-size:12px;max-width:min(360px,100%)}
.prism-history .prism-usage-legend button{overflow-wrap:anywhere;max-width:100%;flex-wrap:wrap}
.prism-history .prism-usage-legend button[aria-pressed=true]{text-decoration:underline;text-underline-offset:4px}
.prism-usage-page .prism-usage-heat button{min-width:0;min-height:0}
.prism-usage-token-progress{margin-top:5px}
.prism-usage-model-legend,.prism-usage-token-legend{flex:1;display:grid;align-content:center;gap:8px;min-width:160px;margin-top:0}
.prism-usage-model-legend button{display:flex;justify-content:space-between;flex-wrap:wrap;min-width:0;overflow-wrap:anywhere}
.prism-usage-token-legend > div{font-size:12px;line-height:1.6}
.prism-usage-token-part{width:100%;min-width:0}.prism-usage-token-part-label{display:flex;align-items:center;flex-wrap:wrap;gap:4px}
.prism-usage-token-progress{overflow:hidden}
.prism-usage-area-legend button{flex-wrap:wrap;overflow-wrap:anywhere;max-width:100%}
.prism-usage-linked-row[data-active=true] td,.prism-usage-legend-button[data-active=true]{background:var(--dsw-alias-interactive-bg-hover-solid)}
.prism-usage-legend .prism-usage-swatch-line{width:16px;height:0;border-top:2px dashed var(--c);border-radius:0;background:transparent;vertical-align:middle}
.prism-usage-ribbon-rows{min-width:0}.prism-usage-ribbon-row{min-width:0;border-bottom:1px solid var(--prism-usage-line);padding-left:10px}
.prism-usage-ribbon-row .prism-usage-clip{display:block;max-width:100%;font-size:12px;font-weight:600}
.prism-usage-ribbon-row .prism-usage-dim{font-size:10px;line-height:1.5;overflow-wrap:anywhere}
.prism-usage-speed{max-height:330px;margin-top:10px}.prism-usage-speed-row,.prism-usage-speed-scale{font-size:12px;min-width:340px}
.prism-usage-speed-row{border-bottom:1px solid var(--prism-usage-line)}.prism-usage-speed-row > *{min-width:0}
.prism-usage-speed-scale{padding:8px 0}.prism-usage-speed .prism-usage-num{text-align:right;font-size:10px}
.prism-usage-speed-row .prism-usage-dim{font-size:10px;margin-top:3px}
.prism-usage-matrix{border-collapse:separate;border-spacing:4px;min-width:520px}
.prism-usage-matrix tbody th{position:static;background:transparent;backdrop-filter:none}
.prism-usage-matrix td{border:0;border-radius:5px;min-width:75px}
.prism-usage-matrix th{font-size:12px}.prism-usage-matrix .prism-usage-heat-cell{font-weight:600}
.prism-usage-matrix thead th:not(:first-child):not(:last-child){max-width:180px;white-space:normal;overflow-wrap:anywhere}
.prism-usage-chart-tooltip rect{fill:var(--prism-usage-surface);stroke:var(--prism-usage-line)}
.prism-usage-chart [data-p95-axis] rect{fill:var(--prism-usage-surface)}
@container(max-width:900px){.prism-usage-grid{grid-template-columns:minmax(0,1fr)}.prism-readout span:last-child{margin-left:0}.prism-usage-tools{gap:5px}}
@container(max-width:760px){
  .prism-overview{grid-template-columns:minmax(0,1fr);gap:14px}
  .prism-rates{grid-template-columns:repeat(3,minmax(0,1fr));gap:12px;padding:0;border:0}
  .prism-rates > div{justify-content:start}
  .prism-lake{width:60cqw;background-position:center,center,72% center}
}
@container(max-width:540px){
  .prism-usage-head{min-height:0;padding:0 0 2px}.prism-title{min-height:82px;margin:0;gap:4px}
  .prism-lake{height:82px;width:55cqw;background-position:center,center,75% center}
  .prism-title h1{font-size:23px}.prism-title button{font-size:11px}.prism-title button svg{display:none}
  .prism-usage-head p{max-width:100%}.prism-refresh-note{display:none}
  .prism-usage-kpi strong{font-size:clamp(17px,5cqw,23px)}.prism-usage-kpi small{font-size:11px}
  .prism-rates > div{display:grid;gap:3px}.prism-usage-seg button{padding:5px 6px}
  .prism-usage-clip{max-width:150px}.prism-usage-filters select{max-width:100%}.prism-usage-jumps{gap:2px 14px}
  .prism-readout{font-size:11px;flex-direction:column;align-items:start}
}
@container(max-width:360px){
  .prism-lake{height:66px;width:51cqw}.prism-title{min-height:70px}.prism-title h1{font-size:20px}
  .prism-usage-kpis,.prism-rates{gap:6px}.prism-usage-kpi dt,.prism-rates dt{font-size:11px}
  .prism-title .prism-usage-btn{padding-inline:4px}
}
@container(min-width:1500px){.prism-lake{mask-image:linear-gradient(90deg,black 88%,transparent)}}
@media(prefers-reduced-motion:reduce){.prism-usage-page *{transition:none}.prism-usage-heat button:hover{transform:none}}
@media(prefers-reduced-transparency:reduce){.prism-usage-page .prism-usage-table th{backdrop-filter:none}.prism-paper{background-image:none}}
@media(forced-colors:active){.prism-usage-chart path,.prism-usage-chart line,.prism-usage-chart circle{stroke:CanvasText}.prism-usage-heat button{border:1px solid ButtonText}}
`;
