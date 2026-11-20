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
import { RadialMenu } from './components/RadialMenu';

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

  const wide = route.view === 'analysis' && tab === 'graph';
  const completed = analyses.filter((a) => a.status.startsWith('COMPLETED'));
  const repo = out?.changes?.repositories[0];
  const listed = source.startsWith('api:') ? analyses.find((a) => `api:${a.id}` === source) : undefined;
  const when = fmtTime(listed?.finishedAt ?? listed?.createdAt ?? out?.meta.generatedAt);
  return (
    <div className={`app${wide ? '' : ' narrow'}`}>{/* 본문은 가운데 1024 (검토 B). 의존 그래프만 화면 폭 그대로 */}
      {/* 홈은 로고 · 비교 한 줄만 둔다. 다른 화면은 가운데 알약 메뉴 (집 = 홈) */}
      {route.view !== 'home' && (
        <header className="ptop">
          <nav className="pnav" aria-label="주 메뉴">
            <a className="pi pi-home tip-b" href="#/" aria-label="Code Impact Analyzer 홈" data-tip="홈">
              <Icon name="home" className="house" />
            </a>
            <span className="psep" aria-hidden="true" />
            {MAIN_TABS.map((t) => (
              <button key={t.view} className={`pi tip-b${route.view === t.view ? ' on' : ''}`} aria-label={t.label} data-tip={t.label}
                      aria-current={route.view === t.view ? 'page' : undefined}
                      disabled={t.view !== 'analysis' && !serverUp}
                      onClick={() => go(t.view === 'analysis'
                        ? { view: 'analysis', source: lastSource, tab: 'report' }
                        : { view: t.view })}>
                <Icon name={t.icon} /><span className="lb">{t.label}</span>
              </button>
            ))}
          </nav>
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
            {out?.risk && <span className={`risk-chip risk-${out.risk.level}`}>{out.risk.level} {out.risk.total.toFixed(1)}</span>}
          </div>
          <nav className="utabs" aria-label="분석 결과 화면">
            {ANALYSIS_TABS.map((t) => (
              <button key={t.tab} className={`ut${tab === t.tab ? ' on' : ''}`} aria-current={tab === t.tab ? 'page' : undefined}
                      onClick={() => go({ view: 'analysis', source, tab: t.tab })}>{t.label}</button>
            ))}
          </nav>
          <label className="btn icon-btn fil tip-r" aria-label="파일 열기" data-tip="파일 열기 (엔진 CLI 결과 JSON)"><Icon name="upload_file" />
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
                         onFocus={(key) => go({ view: 'analysis', source, tab: 'graph', focus: key ?? undefined, node: route.view === 'analysis' ? route.node : undefined })}
                         selected={route.view === 'analysis' ? route.node : undefined}
                         onSelect={(key, push) => go({ view: 'analysis', source, tab: 'graph', focus: route.view === 'analysis' ? route.focus : undefined, node: key ?? undefined }, { replace: !push })}
                         onNavigate={(t) => go({ view: 'analysis', source, tab: t })} />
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
