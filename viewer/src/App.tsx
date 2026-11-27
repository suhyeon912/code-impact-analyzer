import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { fmtTime, indexNodes, refLabel, repoName, shortSha } from './model';
import { ApiError, listAnalyses, loadAnalysis, type AnalysisListItem } from './api';
import { ImpactReport } from './components/ImpactReport';
import { GraphView } from './components/GraphView';
import { ChangesView } from './components/ChangesView';
import { TestSupportView } from './components/TestSupportView';
import { CompareView } from './components/CompareView';
import { HistoryView } from './components/HistoryView';
import { DashboardView } from './components/DashboardView';
import { HomeView } from './components/HomeView';
import { Dropdown } from './components/Dropdown';
import { type AnalysisTab, type Route, FILTER_DEFAULTS, formatRoute, parseRoute } from './route';
import { Banner } from './components/Feedback';
import { RiskChip } from './components/Tags';
import { IconButton } from './components/Button';
import { Loading } from './components/Loading';
import { RadialMenu } from './components/RadialMenu';
import { TopMenu, ResultTabs } from './components/Nav';
import type { AnalysisOutput } from './types';

// 서버에 연결되지 않을 때 보여 주는 예제 데이터 (엔진 CLI 가 내보낸 JSON)
const SAMPLES = [
  { id: 'sample:default', label: '예제 · 기본 분석', file: 'data/sample-default.json' },
  { id: 'sample:control', label: '예제 · 대조군 (데이터 결합 끔)', file: 'data/sample-control.json' },
];

/** 전역 메뉴 : 가운데 떠 있는 알약 (아이콘만, 이름은 말풍선) + 어디서든 우클릭하면 같은 항목의 원형 메뉴. 분석 결과의 화면 4개는 결과 머리의 밑줄 탭 (캔버스 검토 C-0). */
const MAIN_TABS = [
  { view: 'dashboard', label: '대시보드', icon: 'space_dashboard' },
  { view: 'compare', label: '새 분석', icon: 'add_circle' },
  { view: 'history', label: '분석 이력', icon: 'history' },
  { view: 'analysis', label: '분석 결과', icon: 'insights' },
] as const;
const ANALYSIS_TABS: { tab: AnalysisTab; label: string; icon: string }[] = [
  { tab: 'report', label: '영향 보고', icon: 'summarize' },
  { tab: 'graph', label: '의존 그래프', icon: 'account_tree' },
  { tab: 'changes', label: '변경사항', icon: 'difference' },
  { tab: 'tests', label: '테스트 지원', icon: 'fact_check' },
];

/** 결과 머리의 「#번호」 자리 : 서버 분석은 번호, 예제 · 파일은 그 이름 */
function sourceTag(source: string) {
  if (source.startsWith('api:')) return `#${source.slice(4)}`;
  if (source.startsWith('sample:')) return source === 'sample:control' ? '예제 · 대조군' : '예제';
  return source === 'file' ? '파일' : '';
}

export function App() {
  const [analyses, setAnalyses] = useState<AnalysisListItem[]>([]);
  const [serverUp, setServerUp] = useState<boolean | null>(null);
  const [route, setRoute] = useState<Route>(() => parseRoute(window.location.hash));
  const [lastSource, setLastSource] = useState<string>('');   // "분석 결과" 탭을 눌렀을 때 열 분석
  const [uploaded, setUploaded] = useState<AnalysisOutput | null>(null);
  const [out, setOut] = useState<AnalysisOutput | null>(null);
  const [outSrc, setOutSrc] = useState('');   // out 이 어느 분석의 결과인지 (불러오는 동안은 source 와 다르다)
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // 주소(#/...)와 화면 상태를 맞춘다. 새로고침·뒤로 가기·링크 공유가 되게 하기 위함이다.
  // replace : 기록을 남기지 않고 주소만 바꾼다 (그래프에서 노드를 직접 누를 때 — 뒤로 가기가 너무 잘게 나뉘지 않게)
  const go = useCallback((next: Route, opts?: { replace?: boolean }) => {
    const hash = formatRoute(next);
    if (window.location.hash !== hash) {
      if (opts?.replace) window.history.replaceState(null, '', hash);
      else window.location.hash = hash;
    }
    setRoute(next);
  }, []);
  useEffect(() => {
    const onHash = () => setRoute(parseRoute(window.location.hash));
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  // 분석 목록을 읽는다. 서버가 없으면 예제 데이터로 시작한다.
  const refresh = useCallback(async (select?: number) => {
    try {
      const list = await listAnalyses();
      setAnalyses(list);
      setServerUp(true);
      const done = list.find((a) => a.status.startsWith('COMPLETED'));
      setLastSource((cur) => (select ? `api:${select}` : cur || (done ? `api:${done.id}` : SAMPLES[0].id)));
    } catch {
      setServerUp(false);
      setLastSource((cur) => cur || SAMPLES[0].id);
      setRoute((r) => (r.view === 'analysis' || r.view === 'home' ? r : { view: 'analysis', source: SAMPLES[0].id, tab: 'report' }));
    }
  }, []);
  useEffect(() => { refresh(); }, [refresh]);

  const source = route.view === 'analysis' ? route.source || lastSource : '';
  const tab: AnalysisTab = route.view === 'analysis' ? route.tab : 'report';
  useEffect(() => { if (source) setLastSource(source); }, [source]);

  useEffect(() => {
    if (!source) return;
    if (source === 'file') { setOut(uploaded); setOutSrc('file'); return; }
    setLoading(true);
    setError(null);
    const sample = SAMPLES.find((s) => s.id === source);
    const load: Promise<AnalysisOutput> = source.startsWith('api:')
      ? loadAnalysis(Number(source.slice(4)))
      : sample
        ? fetch(sample.file).then((r) => {
            if (!r.ok) throw new Error(`예제 데이터를 읽지 못했습니다 (${r.status})`);
            return r.json();
          })
        : Promise.reject(new Error('주소의 분석을 찾을 수 없습니다.'));
    load.then((o) => { setOut(o); setOutSrc(source); })
      .catch((e) => { setOut(null); setError(e instanceof ApiError || e instanceof Error ? e.message : String(e)); })
      .finally(() => setLoading(false));
  }, [source, uploaded]);

  // 화면 단위 : 메뉴 · 분석 결과 탭 · 분석이 바뀔 때만 새 화면으로 본다 (그래프 안 초점 이동은 같은 화면)
  const screen = route.view === 'analysis' ? `analysis:${source}:${tab}` : route.view;
  // 화면이 바뀌면 맨 위에서 시작한다. 단, 같은 분석의 결과 탭끼리 오가면 그 탭에서 보던 위치로 돌아간다 (E-3 · 5).
  const scrolls = useRef(new Map<string, number>());
  const screenRef = useRef(screen);
  const settling = useRef(false);   // 화면이 바뀌는 동안 생기는 스크롤(내용이 짧아져 밀림)은 저장하지 않는다
  useEffect(() => {
    const save = () => { if (!settling.current) scrolls.current.set(screenRef.current, window.scrollY); };
    window.addEventListener('scroll', save, { passive: true });
    return () => window.removeEventListener('scroll', save);
  }, []);
  if (screenRef.current !== screen) {
    // 렌더 중 화면이 바뀌었음을 알면 바로 막는다 (이 렌더가 그려지며 생기는 스크롤 이벤트보다 먼저)
    settling.current = true;
    screenRef.current = screen;
  }
  useEffect(() => {
    const y = scrolls.current.get(screen) ?? 0;
    // 새 탭 내용이 그려진 다음 프레임에 맞추고, 늦게 그려지는 부분(그래프 등)을 위해 한 번 더
    const r1 = requestAnimationFrame(() => window.scrollTo(0, y));
    const t = window.setTimeout(() => { window.scrollTo(0, y); settling.current = false; }, 120);
    return () => { cancelAnimationFrame(r1); window.clearTimeout(t); };
  }, [screen]);
  // 서버 확인 전에는 서버 화면을 그리지 않는다 (「연결되지 않음」 문구가 번쩍이지 않게)
  const checking = serverUp === null && route.view !== 'home' && route.view !== 'analysis';

  const nodes = useMemo(() => (out ? indexNodes(out) : new Map()), [out]);

  const openFile = async (file: File | undefined) => {
    if (!file) return;
    try {
      performance.mark('cia:open:start');
      const text = await file.text();
      performance.mark('cia:open:read');
      const parsed = JSON.parse(text);
      performance.mark('cia:open:parsed');
      setUploaded(parsed);
      go({ view: 'analysis', source: 'file', tab: 'report' });
    } catch {
      setError('엔진이 출력한 JSON 파일이 아닙니다.');
    }
  };

  const openAnalysis = (id: number, t: AnalysisTab = 'report') => go({ view: 'analysis', source: `api:${id}`, tab: t });
  const finished = (id: number) => { refresh(id); openAnalysis(id); };

  // E-9 : 모든 화면 본문 가운데 1024 (영향 보고 · 의존 그래프도). 넓은 배치(report-wide · 그래프 화면 폭)는 쓰지 않는다
  const wide = false;
  const reportWide = false;
  // 결과 화면이 공유하는 주소 상태 (선택 노드 · 공통 필터)
  const analysisRoute = route.view === 'analysis' ? { ...route, source } : { view: 'analysis' as const, source, tab };
  const filters = { min: analysisRoute.min ?? FILTER_DEFAULTS.min, cpl: analysisRoute.cpl ?? FILTER_DEFAULTS.cpl };
  // 같은 화면 안 선택 · 필터는 기록을 남기지 않는다 (replace). 다른 화면으로 넘어갈 때만 push (E-5 · 2)
  const setShared = (patch: { node?: string | null; min?: number; cpl?: number }, push = false) => {
    const next = { ...analysisRoute, ...('node' in patch ? { node: patch.node ?? undefined } : {}),
                   ...(patch.min != null ? { min: patch.min } : {}), ...(patch.cpl != null ? { cpl: patch.cpl } : {}) };
    if (next.node === analysisRoute.node && next.min === analysisRoute.min && next.cpl === analysisRoute.cpl) return;
    go(next, { replace: !push });
  };
  const completed = analyses.filter((a) => a.status.startsWith('COMPLETED'));
  const repo = out?.changes?.repositories[0];
  const listed = source.startsWith('api:') ? analyses.find((a) => `api:${a.id}` === source) : undefined;
  const when = fmtTime(listed?.finishedAt ?? listed?.createdAt ?? out?.meta.generatedAt);
  return (
    <div className={`app${wide ? '' : ' narrow'}${reportWide ? ' report-wide' : ''}`}>{/* 본문은 가운데 1024 (검토 B). 의존 그래프만 화면 폭 그대로 */}
      {/* 홈은 로고 · 비교 한 줄만 둔다. 다른 화면은 가운데 알약 메뉴 (집 = 홈) */}
      {route.view !== 'home' && (
        <header className="ptop">
          <TopMenu homeHref="#/" items={MAIN_TABS.map((t) => ({
            key: t.view, label: t.label, icon: t.icon, on: route.view === t.view,
            disabled: t.view !== 'analysis' && !serverUp,
            onSelect: () => go(t.view === 'analysis' ? { view: 'analysis', source: lastSource, tab: 'report' } : { view: t.view }),
          }))} />
        </header>
      )}

      {/* 결과 머리 : 맥락(무엇을 보고 있나) 글자 + 밑줄 탭(이 분석의 어느 면) 한 줄 */}
      {route.view === 'analysis' && (
        <div className="phd">
          <div className="ctx">
            <Dropdown label="분석 선택" value={source} onChange={(v) => go({ view: 'analysis', source: v, tab })} className="asw" variant="pill"
                      display={<><b>{out ? repoName(out) : '분석 선택'}</b><span className="an">{sourceTag(source)}</span></>}
                      options={[
                        ...completed.map((a) => ({
                          value: `api:${a.id}`, group: '분석 결과 (서버)',
                          label: `#${a.id} ${a.projectName}`,
                          hint: `${fmtTime(a.finishedAt ?? a.createdAt)}${a.riskLevel ? ` · ${a.riskLevel} ${a.riskTotal?.toFixed(1)}` : ''}`,
                        })),
                        ...SAMPLES.map((d) => ({ value: d.id, label: d.label, group: '예제 데이터' })),
                        ...(uploaded ? [{ value: 'file', label: '불러온 파일', group: '파일' }] : []),
                      ]} />
            {out && (
              <span className="meta" title={repo ? `${refLabel(repo.baseRef)} → ${refLabel(repo.compareRef)} · ${shortSha(repo.baseSha)}..${shortSha(repo.compareSha)}` : undefined}>
                {[when, repo && `${refLabel(repo.baseRef)} → ${refLabel(repo.compareRef)}`].filter(Boolean).join(' · ')}
              </span>
            )}
            {out?.risk && <RiskChip level={out.risk.level} total={out.risk.total} />}
          </div>
          <ResultTabs label="분석 결과 화면" value={tab} onChange={(t) => go({ ...analysisRoute, tab: t, focus: undefined })}
                      tabs={ANALYSIS_TABS.map((t) => ({ value: t.tab, label: t.label }))} />
          <IconButton icon="upload_file" label="파일 열기" tip="파일 열기 (엔진 CLI 결과 JSON)" tipSide="right" className="fil"
                      file={{ accept: '.json', onPick: openFile }} />
        </div>
      )}

      <main>
        {serverUp === false && (
          <Banner tone="muted" icon="cloud_off">분석 서버에 연결되지 않아 예제 데이터를 표시합니다.</Banner>
        )}
        {error && route.view === 'analysis' && <Banner tone="warn" icon="error">{error}</Banner>}
        {/* 메뉴 · 탭이 바뀌면 짧게 나타난다 (styles.css 17). 분석만 바꾸면 흐린 앞 결과가 새 결과로 바뀐다 */}
        <div className="screen" key={route.view === 'analysis' ? `analysis:${tab}` : route.view}>
        {checking ? <Loading /> : route.view === 'home' ? (
          <HomeView serverUp={serverUp} analyses={analyses} onOpen={openAnalysis} onFinished={finished}
                    onSample={() => go({ view: 'analysis', source: SAMPLES[0].id, tab: 'report' })} />
        ) : route.view === 'dashboard' ? (
          <DashboardView serverUp={!!serverUp} onOpen={openAnalysis} onNew={() => go({ view: 'compare' })} />
        ) : route.view === 'compare' ? (
          <CompareView serverUp={!!serverUp} onFinished={finished} openRegister={route.view === 'compare' && !!route.register} />
        ) : route.view === 'history' ? (
          <HistoryView serverUp={!!serverUp} current={lastSource} onOpen={openAnalysis} onChanged={() => refresh()} />
        ) : !out ? (loading ? <Loading /> : null) : (
          // 다른 분석을 고르면 새 결과가 올 때까지 앞 결과를 흐리게 둔다 (빈 화면으로 바뀌지 않게)
          <div className={`result${loading ? ' stale' : ''}`} aria-busy={loading}>
            {tab === 'report' && (
              <ImpactReport key={outSrc} out={out} nodes={nodes} viewKey={outSrc}
                            analysisId={source.startsWith('api:') ? Number(source.slice(4)) : undefined}
                            selectedKey={analysisRoute.node} onSelect={(key) => setShared({ node: key })}
                            filters={filters} onFilters={(f) => setShared(f)}
                            onNavigate={(t) => go({ ...analysisRoute, tab: t, focus: undefined })} />
            )}
            {tab === 'graph' && (
              <GraphView key={outSrc} out={out} nodes={nodes}
                         focus={route.view === 'analysis' ? route.focus : undefined}
                         onFocus={(key) => go({ ...analysisRoute, tab: 'graph', focus: key ?? undefined })}
                         selected={analysisRoute.node}
                         onSelect={(key, push) => go({ ...analysisRoute, tab: 'graph', node: key ?? undefined }, { replace: !push })}
                         filters={filters} onFilters={(f) => setShared(f)}
                         onNavigate={(t) => go({ ...analysisRoute, tab: t, focus: undefined })} />
            )}
            {tab === 'changes' && (
              <ChangesView out={out} analysisId={source.startsWith('api:') ? Number(source.slice(4)) : undefined}
                           onFocus={(key) => go({ ...analysisRoute, tab: 'graph', focus: key })} />
            )}
            {tab === 'tests' && <TestSupportView key={outSrc} out={out} nodes={nodes} />}
          </div>
        )}
        </div>
      </main>
      {/* 우클릭 원형 메뉴 : 어디서든 우클릭 → 커서 둘레에 전역 메뉴 (상단 알약과 같은 항목) */}
      <RadialMenu hintEnabled={route.view !== 'home'} items={[
        { key: 'home', label: '홈', icon: 'home', on: route.view === 'home', onSelect: () => go({ view: 'home' }) },
        ...MAIN_TABS.map((t) => ({
          key: t.view, label: t.label, icon: t.icon, on: route.view === t.view,
          disabled: t.view !== 'analysis' && !serverUp,
          onSelect: () => go(t.view === 'analysis' ? { view: 'analysis', source: lastSource, tab: 'report' } : { view: t.view }),
        })),
      ]} />
    </div>
  );
}
