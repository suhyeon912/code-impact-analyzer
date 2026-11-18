// 화면 주소 (#/...). 서버가 정적 파일만 내려 주므로 해시 주소를 쓴다 (새로고침해도 서버에 경로가 가지 않는다).
//
//   #/                                  홈 (로고 + 비교 한 줄 + 최근 분석)
//   #/dashboard                         대시보드
//   #/new                               새 분석 (저장소 · 비교)
//   #/new?register                      새 분석 + 저장소 등록 폼 열림 (홈의 [+ 새 저장소 등록])
//   #/history                           분석 이력
//   #/analysis/12/report                분석 12 의 영향 보고 (graph · changes · tests)
//   #/analysis/12/graph?focus=<노드 키>  그 노드를 지나는 경로만 본 그래프
//   #/analysis/12/graph?node=<노드 키>   그 노드를 고른 그래프 (경로 강조 + 상세). 참조 · 검색으로 옮기면 뒤로 가기로 돌아온다
//   #/sample/default/graph              예제 데이터
//   #/file/report                       불러온 결과 파일

export type AnalysisTab = 'report' | 'graph' | 'changes' | 'tests';
export type Route =
  | { view: 'home' | 'dashboard' | 'history' }
  | { view: 'compare'; register?: boolean }
  | { view: 'analysis'; source: string; tab: AnalysisTab; focus?: string; node?: string };

const TABS: AnalysisTab[] = ['report', 'graph', 'changes', 'tests'];
const asTab = (t: string | undefined): AnalysisTab => (TABS.includes(t as AnalysisTab) ? (t as AnalysisTab) : 'report');

export function parseRoute(hash: string): Route {
  const [pathPart, query = ''] = hash.replace(/^#\/?/, '').split('?');
  const params = new URLSearchParams(query);
  const focus = params.get('focus') ?? undefined;
  const node = params.get('node') ?? undefined;
  const [head, a, b] = pathPart.split('/');
  switch (head) {
    case 'dashboard': return { view: 'dashboard' };
    case 'new': return { view: 'compare', register: new URLSearchParams(query).has('register') };
    case 'history': return { view: 'history' };
    case 'analysis': return /^\d+$/.test(a ?? '') ? { view: 'analysis', source: `api:${a}`, tab: asTab(b), focus, node } : { view: 'home' };
    case 'sample': return { view: 'analysis', source: `sample:${a || 'default'}`, tab: asTab(b), focus, node };
    case 'file': return { view: 'analysis', source: 'file', tab: asTab(a), focus, node };
    default: return { view: 'home' };
  }
}

export function formatRoute(r: Route): string {
  if (r.view === 'compare') return r.register ? '#/new?register' : '#/new';
  if (r.view === 'history') return '#/history';
  if (r.view === 'home') return '#/';
  if (r.view !== 'analysis') return '#/dashboard';
  const p = new URLSearchParams();
  if (r.tab === 'graph' && r.focus) p.set('focus', r.focus);
  if (r.tab === 'graph' && r.node) p.set('node', r.node);
  const q = p.toString() ? `?${p}` : '';
  if (r.source.startsWith('api:')) return `#/analysis/${r.source.slice(4)}/${r.tab}${q}`;
  if (r.source.startsWith('sample:')) return `#/sample/${r.source.slice(7)}/${r.tab}${q}`;
  if (r.source === 'file') return `#/file/${r.tab}${q}`;
  return '#/dashboard';
}
