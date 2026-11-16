// 화면 주소 (#/...). 서버가 정적 파일만 내려 주므로 해시 주소를 쓴다 (새로고침해도 서버에 경로가 가지 않는다).
//
//   #/dashboard                 대시보드
//   #/new                       새 분석 (저장소 · 비교)
//   #/history                   분석 이력
//   #/analysis/12/report        분석 12 의 영향 보고 (graph · changes · tests)
//   #/sample/default/graph      예제 데이터
//   #/file/report               불러온 결과 파일

export type AnalysisTab = 'report' | 'graph' | 'changes' | 'tests';
export type Route =
  | { view: 'dashboard' | 'compare' | 'history' }
  | { view: 'analysis'; source: string; tab: AnalysisTab };

const TABS: AnalysisTab[] = ['report', 'graph', 'changes', 'tests'];
const asTab = (t: string | undefined): AnalysisTab => (TABS.includes(t as AnalysisTab) ? (t as AnalysisTab) : 'report');

export function parseRoute(hash: string): Route {
  const [head, a, b] = hash.replace(/^#\/?/, '').split('/');
  switch (head) {
    case 'new': return { view: 'compare' };
    case 'history': return { view: 'history' };
    case 'analysis': return /^\d+$/.test(a ?? '') ? { view: 'analysis', source: `api:${a}`, tab: asTab(b) } : { view: 'dashboard' };
    case 'sample': return { view: 'analysis', source: `sample:${a || 'default'}`, tab: asTab(b) };
    case 'file': return { view: 'analysis', source: 'file', tab: asTab(a) };
    default: return { view: 'dashboard' };
  }
}

export function formatRoute(r: Route): string {
  if (r.view === 'compare') return '#/new';
  if (r.view === 'history') return '#/history';
  if (r.view !== 'analysis') return '#/dashboard';
  if (r.source.startsWith('api:')) return `#/analysis/${r.source.slice(4)}/${r.tab}`;
  if (r.source.startsWith('sample:')) return `#/sample/${r.source.slice(7)}/${r.tab}`;
  if (r.source === 'file') return `#/file/${r.tab}`;
  return '#/dashboard';
}
