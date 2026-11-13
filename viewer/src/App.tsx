import { useCallback, useEffect, useMemo, useState } from 'react';
import type { AnalysisOutput } from './types';
import { fmtTime, indexNodes, repoName, shortSha } from './model';
import { ApiError, listAnalyses, loadAnalysis, type AnalysisListItem } from './api';
import { ImpactReport } from './components/ImpactReport';
import { GraphView } from './components/GraphView';
import { ChangesView } from './components/ChangesView';
import { TestSupportView } from './components/TestSupportView';
import { NewAnalysisPanel } from './components/NewAnalysisPanel';
import { HistoryView } from './components/HistoryView';

// 서버에 연결되지 않을 때 보여 주는 예제 데이터 (엔진 CLI 가 내보낸 JSON)
const SAMPLES = [
  { id: 'sample:default', label: '예제 · 기본 분석', file: 'data/sample-default.json' },
  { id: 'sample:control', label: '예제 · 대조군 (데이터 결합 끔)', file: 'data/sample-control.json' },
];
const TABS = [
  { id: 'report', label: '영향 보고' },
  { id: 'graph', label: '의존 그래프' },
  { id: 'changes', label: '변경사항' },
  { id: 'tests', label: '테스트 지원' },
  { id: 'history', label: '분석 이력' },
] as const;
type Tab = (typeof TABS)[number]['id'];

/** 선택한 데이터 출처. api:<id> = 서버의 분석 결과, sample:* = 예제 JSON, file = 불러온 파일 */
type Source = string;

export function App() {
  const [analyses, setAnalyses] = useState<AnalysisListItem[]>([]);
  const [serverUp, setServerUp] = useState<boolean | null>(null);
  const [source, setSource] = useState<Source>('');
  const [uploaded, setUploaded] = useState<AnalysisOutput | null>(null);
  const [out, setOut] = useState<AnalysisOutput | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>('report');
  const [showNew, setShowNew] = useState(false);

  // 분석 이력을 읽는다. 서버가 없으면 예제 데이터로 시작한다.
  const refresh = useCallback(async (select?: number) => {
    try {
      const list = await listAnalyses();
      setAnalyses(list);
      setServerUp(true);
      const done = list.filter((a) => a.status.startsWith('COMPLETED'));
      setSource((cur) => (select ? `api:${select}` : cur || (done[0] ? `api:${done[0].id}` : SAMPLES[0].id)));
    } catch {
      setServerUp(false);
      setSource((cur) => cur || SAMPLES[0].id);
    }
  }, []);
  useEffect(() => { refresh(); }, [refresh]);

  useEffect(() => {
    if (!source) return;
    if (source === 'file') { setOut(uploaded); return; }
    setLoading(true);
    setError(null);
    const load: Promise<AnalysisOutput> = source.startsWith('api:')
      ? loadAnalysis(Number(source.slice(4)))
      : fetch(SAMPLES.find((s) => s.id === source)!.file).then((r) => {
          if (!r.ok) throw new Error(`예제 데이터를 읽지 못했습니다 (${r.status})`);
          return r.json();
        });
    load.then(setOut)
      .catch((e) => { setOut(null); setError(e instanceof ApiError || e instanceof Error ? e.message : String(e)); })
      .finally(() => setLoading(false));
  }, [source, uploaded]);

  const nodes = useMemo(() => (out ? indexNodes(out) : new Map()), [out]);

  const openFile = async (file: File | undefined) => {
    if (!file) return;
    try {
      setUploaded(JSON.parse(await file.text()));
      setSource('file');
    } catch {
      setError('엔진이 출력한 JSON 파일이 아닙니다.');
    }
  };

  const finished = (id: number, ok: boolean) => {
    refresh(ok ? id : undefined);
    if (ok) { setShowNew(false); setTab('report'); }
  };

  const completed = analyses.filter((a) => a.status.startsWith('COMPLETED'));
  const repo = out?.changes?.repositories[0];
  return (
    <div className="app">
      <header className="top">
        <div className="brand">Code Impact Analyzer</div>
        {out && (
          <div className="context">
            <strong>{repoName(out)}</strong>
            {repo && <span className="muted">{repo.baseRef} → {repo.compareRef} · {shortSha(repo.baseSha)}..{shortSha(repo.compareSha)}</span>}
          </div>
        )}
        <div className="source">
          <select value={source} onChange={(e) => setSource(e.target.value)}>
            {completed.length > 0 && (
              <optgroup label="분석 결과 (서버)">
                {completed.map((a) => (
                  <option key={a.id} value={`api:${a.id}`}>
                    #{a.id} {a.projectName} · {fmtTime(a.finishedAt ?? a.createdAt)}{a.riskLevel ? ` · ${a.riskLevel} ${a.riskTotal?.toFixed(1)}` : ''}
                  </option>
                ))}
              </optgroup>
            )}
            <optgroup label="예제 데이터">
              {SAMPLES.map((d) => <option key={d.id} value={d.id}>{d.label}</option>)}
            </optgroup>
            {uploaded && <option value="file">불러온 파일</option>}
          </select>
          {serverUp && <button className="btn" onClick={() => setShowNew((v) => !v)}>새 분석</button>}
          <label className="btn btn-ghost">결과 파일 열기
            <input type="file" accept=".json" hidden onChange={(e) => openFile(e.target.files?.[0])} />
          </label>
        </div>
      </header>
      <nav className="tabs">
        {TABS.map((t) => <button key={t.id} className={tab === t.id ? 'active' : ''} onClick={() => setTab(t.id)}>{t.label}</button>)}
      </nav>
      <main>
        {serverUp === false && (
          <div className="banner muted">분석 서버에 연결되지 않아 예제 데이터를 보여 줍니다. 서버를 켜면 새 분석과 분석 이력을 쓸 수 있습니다.</div>
        )}
        {showNew && serverUp && <NewAnalysisPanel onFinished={finished} onClose={() => setShowNew(false)} />}
        {error && <div className="banner warn">{error}</div>}
        {tab === 'history' ? (
          <HistoryView items={analyses} serverUp={!!serverUp} current={source}
                       onOpen={(id) => { setSource(`api:${id}`); setTab('report'); }} onChanged={() => refresh()} />
        ) : loading ? <p className="muted">불러오는 중…</p> : !out ? null : (
          <>
            {tab === 'report' && <ImpactReport key={source} out={out} nodes={nodes} />}
            {tab === 'graph' && <GraphView key={source} out={out} nodes={nodes} />}
            {tab === 'changes' && <ChangesView out={out} />}
            {tab === 'tests' && <TestSupportView key={source} out={out} nodes={nodes} />}
          </>
        )}
      </main>
      <footer className="foot muted">
        정적 분석 결과는 판단을 돕는 자료이며 최종 판단을 대체하지 않습니다. 신뢰도는 0~1 사이 값입니다.
      </footer>
    </div>
  );
}
