import { useEffect, useMemo, useState } from 'react';
import type { AnalysisOutput } from './types';
import { indexNodes, repoName, shortSha } from './model';
import { ImpactReport } from './components/ImpactReport';
import { GraphView } from './components/GraphView';
import { ChangesView } from './components/ChangesView';
import { TestSupportView } from './components/TestSupportView';

// 분석 결과 데이터. REST API 가 준비되기 전까지는 엔진 CLI 가 내보낸 JSON 을 읽는다.
const DATASETS = [
  { id: 'default', label: '기본 분석', file: 'data/sample-default.json' },
  { id: 'control', label: '대조군 (데이터 결합 끔)', file: 'data/sample-control.json' },
];
const TABS = [
  { id: 'report', label: '영향 보고' },
  { id: 'graph', label: '의존 그래프' },
  { id: 'changes', label: '변경사항' },
  { id: 'tests', label: '테스트 지원' },
] as const;
type Tab = (typeof TABS)[number]['id'];

export function App() {
  const [dataset, setDataset] = useState(DATASETS[0].id);
  const [uploaded, setUploaded] = useState<AnalysisOutput | null>(null);
  const [out, setOut] = useState<AnalysisOutput | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>('report');

  useEffect(() => {
    if (dataset === 'file') { setOut(uploaded); return; }
    const d = DATASETS.find((x) => x.id === dataset)!;
    setError(null);
    fetch(d.file).then((r) => { if (!r.ok) throw new Error(`${d.file} 를 읽지 못했습니다 (${r.status})`); return r.json(); })
      .then(setOut).catch((e) => setError(String(e.message ?? e)));
  }, [dataset, uploaded]);

  const nodes = useMemo(() => (out ? indexNodes(out) : new Map()), [out]);

  const openFile = async (file: File | undefined) => {
    if (!file) return;
    try {
      setUploaded(JSON.parse(await file.text()));
      setDataset('file');
    } catch {
      setError('엔진이 출력한 JSON 파일이 아닙니다.');
    }
  };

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
          <select value={dataset} onChange={(e) => setDataset(e.target.value)}>
            {DATASETS.map((d) => <option key={d.id} value={d.id}>{d.label}</option>)}
            {uploaded && <option value="file">불러온 파일</option>}
          </select>
          <label className="btn">결과 파일 열기
            <input type="file" accept=".json" hidden onChange={(e) => openFile(e.target.files?.[0])} />
          </label>
        </div>
      </header>
      <nav className="tabs">
        {TABS.map((t) => <button key={t.id} className={tab === t.id ? 'active' : ''} onClick={() => setTab(t.id)}>{t.label}</button>)}
      </nav>
      <main>
        {error && <div className="banner warn">{error}</div>}
        {!out ? <p className="muted">불러오는 중…</p> : (
          <>
            {tab === 'report' && <ImpactReport key={dataset} out={out} nodes={nodes} />}
            {tab === 'graph' && <GraphView key={dataset} out={out} nodes={nodes} />}
            {tab === 'changes' && <ChangesView out={out} />}
            {tab === 'tests' && <TestSupportView key={dataset} out={out} nodes={nodes} />}
          </>
        )}
      </main>
      <footer className="foot muted">
        정적 분석 결과는 판단을 돕는 자료이며 최종 판단을 대체하지 않습니다. 신뢰도는 0~1 사이 값입니다.
      </footer>
    </div>
  );
}
