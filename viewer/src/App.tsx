import { useCallback, useEffect, useMemo, useState } from 'react';
import type { AnalysisOutput } from './types';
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
import { type AnalysisTab, type Route, formatRoute, parseRoute } from './route';
import { Icon } from './components/Icon';
import { Loading } from './components/Loading';

// 서버에 연결되지 않을 때 보여 주는 예제 데이터 (엔진 CLI 가 내보낸 JSON)
const SAMPLES = [
  { id: 'sample:default', label: '예제 · 기본 분석', file: 'data/sample-default.json' },
  { id: 'sample:control', label: '예제 · 대조군 (데이터 결합 끔)', file: 'data/sample-control.json' },
];

/** 위 단 : 전체 메뉴. 분석 결과를 고르면 아래 단에 그 분석의 화면 4개가 열린다 (2차 UI 개선). */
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
  const go = useCallback((next: Route) => {
    const hash = formatRoute(next);
    if (window.location.hash !== hash) window.location.hash = hash;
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
  // 새 화면은 맨 위에서 시작한다 (앞 화면의 스크롤 위치가 남지 않게)
  useEffect(() => { window.scrollTo(0, 0); }, [screen]);
  // 서버 확인 전에는 서버 화면을 그리지 않는다 (「연결되지 않음」 문구가 번쩍이지 않게)
  const checking = serverUp === null && route.view !== 'home' && route.view !== 'analysis';

  const nodes = useMemo(() => (out ? indexNodes(out) : new Map()), [out]);

  const openFile = async (file: File | undefined) => {
    if (!file) return;
    try {
      setUploaded(JSON.parse(await file.text()));
      go({ view: 'analysis', source: 'file', tab: 'report' });
    } catch {
      setError('엔진이 출력한 JSON 파일이 아닙니다.');
    }
  };

  const openAnalysis = (id: number, t: AnalysisTab = 'report') => go({ view: 'analysis', source: `api:${id}`, tab: t });
  const finished = (id: number) => { refresh(id); openAnalysis(id); };

  const completed = analyses.filter((a) => a.status.startsWith('COMPLETED'));
  const repo = out?.changes?.repositories[0];
  return (
    <div className="app">
      {/* 홈은 로고 · 비교 한 줄만 둔다. 다른 화면은 로고를 누르면 홈으로 간다 */}
      {route.view !== 'home' && <header className="top">
        <a className="brand" href="#/" aria-label="Code Impact Analyzer 홈">Code Impact Analyzer</a>
        <nav className="main-tabs">
          {MAIN_TABS.map((t) => (
            <button key={t.view} className={route.view === t.view ? 'active' : ''}
                    disabled={t.view !== 'analysis' && !serverUp}
                    onClick={() => go(t.view === 'analysis'
                      ? { view: 'analysis', source: lastSource, tab: 'report' }
                      : { view: t.view })}>
              <Icon name={t.icon} />{t.label}
            </button>
          ))}
        </nav>
      </header>}

      {route.view === 'analysis' && (
        <div className="sub-bar">
          <Dropdown label="분석 선택" value={source} onChange={(v) => go({ view: 'analysis', source: v, tab })} className="analysis-pick"
                    options={[
                      ...completed.map((a) => ({
                        value: `api:${a.id}`, group: '분석 결과 (서버)',
                        label: `#${a.id} ${a.projectName} · ${fmtTime(a.finishedAt ?? a.createdAt)}${a.riskLevel ? ` · ${a.riskLevel} ${a.riskTotal?.toFixed(1)}` : ''}`,
                      })),
                      ...SAMPLES.map((d) => ({ value: d.id, label: d.label, group: '예제 데이터' })),
                      ...(uploaded ? [{ value: 'file', label: '불러온 파일', group: '파일' }] : []),
                    ]} />
          {out && (
            <div className="context" title={repo ? `${repoName(out)} · ${refLabel(repo.baseRef)} → ${refLabel(repo.compareRef)}` : repoName(out)}>
              <strong>{repoName(out)}</strong>
              {repo && <span className="muted">{refLabel(repo.baseRef)} → {refLabel(repo.compareRef)} · {shortSha(repo.baseSha)}..{shortSha(repo.compareSha)}</span>}
            </div>
          )}
          <nav className="tabs sub-tabs">
            {ANALYSIS_TABS.map((t) => (
              <button key={t.tab} className={tab === t.tab ? 'active' : ''} onClick={() => go({ view: 'analysis', source, tab: t.tab })}><Icon name={t.icon} />{t.label}</button>
            ))}
          </nav>
          <label className="btn btn-ghost file-open" title="엔진 CLI 가 내보낸 결과 JSON"><Icon name="upload_file" />파일 열기
            <input type="file" accept=".json" hidden onChange={(e) => openFile(e.target.files?.[0])} />
          </label>
        </div>
      )}

      <main>
        {serverUp === false && (
          <div className="banner muted"><Icon name="cloud_off" />분석 서버에 연결되지 않아 예제 데이터를 표시합니다.</div>
        )}
        {error && route.view === 'analysis' && <div className="banner warn"><Icon name="error" />{error}</div>}
        {/* 메뉴 · 탭이 바뀌면 짧게 나타난다 (styles.css 17). 분석만 바꾸면 흐린 앞 결과가 새 결과로 바뀐다 */}
        <div className="screen" key={route.view === 'analysis' ? `analysis:${tab}` : route.view}>
        {checking ? <Loading /> : route.view === 'home' ? (
          <HomeView serverUp={serverUp} analyses={analyses} onOpen={openAnalysis} onFinished={finished}
                    onRegister={() => go({ view: 'compare', register: true })}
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
              <ImpactReport key={outSrc} out={out} nodes={nodes}
                            analysisId={source.startsWith('api:') ? Number(source.slice(4)) : undefined}
                            onNavigate={(t) => go({ view: 'analysis', source, tab: t })} />
            )}
            {tab === 'graph' && (
              <GraphView key={outSrc} out={out} nodes={nodes}
                         focus={route.view === 'analysis' ? route.focus : undefined}
                         onFocus={(key) => go({ view: 'analysis', source, tab: 'graph', focus: key ?? undefined })} />
            )}
            {tab === 'changes' && (
              <ChangesView out={out} analysisId={source.startsWith('api:') ? Number(source.slice(4)) : undefined}
                           onFocus={(key) => go({ view: 'analysis', source, tab: 'graph', focus: key })} />
            )}
            {tab === 'tests' && <TestSupportView key={outSrc} out={out} nodes={nodes} />}
          </div>
        )}
        </div>
      </main>
    </div>
  );
}
