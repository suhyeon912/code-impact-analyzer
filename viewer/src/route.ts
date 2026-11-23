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
//   #/analysis/12/report?node=<노드 키>  그 노드를 고른 영향 보고 (증거 경로 · 표 행). 보고 ↔ 그래프가 같은 선택을 쓴다
//   ?min=0.3&cpl=5                      공통 필터 (최소 신뢰도 · 데이터 결합 상위 N). 보고 · 그래프가 같은 값, 기본값이면 생략
//   #/sample/default/graph              예제 데이터
//   #/file/report                       불러온 결과 파일

export type AnalysisTab = 'report' | 'graph' | 'changes' | 'tests';
export type Route =
  | { view: 'home' | 'dashboard' | 'history' }
  | { view: 'compare'; register?: boolean }
  | { view: 'analysis'; source: string; tab: AnalysisTab; focus?: string; node?: string; min?: number; cpl?: number };

/** 공통 필터 기본값 (보고 · 그래프 같은 값) */
export const FILTER_DEFAULTS = { min: 0.15, cpl: 0 };

const TABS: AnalysisTab[] = ['report', 'graph', 'changes', 'tests'];
const asTab = (t: string | undefined): AnalysisTab => (TABS.includes(t as AnalysisTab) ? (t as AnalysisTab) : 'report');
const num = (v: string | null, lo: number, hi: number) => {
  const n = v == null ? NaN : Number(v);
  return Number.isFinite(n) && n >= lo && n <= hi ? n : undefined;
};

export function parseRoute(hash: string): Route {
  const [pathPart, query = ''] = hash.replace(/^#\/?/, '').split('?');
  const params = new URLSearchParams(query);
  const extra = {
    focus: params.get('focus') ?? undefined,
    node: params.get('node') ?? undefined,
    min: num(params.get('min'), 0, 1),
    cpl: num(params.get('cpl'), 0, 100),
  };
  const [head, a, b] = pathPart.split('/');
  switch (head) {
    case 'dashboard': return { view: 'dashboard' };
    case 'new': return { view: 'compare', register: new URLSearchParams(query).has('register') };
    case 'history': return { view: 'history' };
    case 'analysis': return /^\d+$/.test(a ?? '') ? { view: 'analysis', source: `api:${a}`, tab: asTab(b), ...extra } : { view: 'home' };
    case 'sample': return { view: 'analysis', source: `sample:${a || 'default'}`, tab: asTab(b), ...extra };
    case 'file': return { view: 'analysis', source: 'file', tab: asTab(a), ...extra };
    default: return { view: 'home' };
  }
}

export function formatRoute(r: Route): string {
  if (r.view === 'compare') return r.register ? '#/new?register' : '#/new';
  if (r.view === 'history') return '#/history';
  if (r.view === 'home') return '#/';
  if (r.view !== 'analysis') return '#/dashboard';
  const p = new URLSearchParams();
  // 선택 · 공통 필터는 보고 · 그래프가 읽지만, 변경사항 · 테스트 탭을 거쳐 돌아와도 남도록 모든 결과 탭 주소에 둔다
  if (r.tab === 'graph' && r.focus) p.set('focus', r.focus);
  if (r.node) p.set('node', r.node);
  if (r.min != null && r.min !== FILTER_DEFAULTS.min) p.set('min', String(r.min));
  if (r.cpl != null && r.cpl !== FILTER_DEFAULTS.cpl) p.set('cpl', String(r.cpl));
  const q = p.toString() ? `?${p}` : '';
  if (r.source.startsWith('api:')) return `#/analysis/${r.source.slice(4)}/${r.tab}${q}`;
  if (r.source.startsWith('sample:')) return `#/sample/${r.source.slice(7)}/${r.tab}${q}`;
  if (r.source === 'file') return `#/file/${r.tab}${q}`;
  return '#/dashboard';
}
