import { useEffect, useState } from 'react';
import { ApiError, getAnalysis, isFinished, startAnalysis, type AnalysisView } from '../api';

const STATUS_LABEL: Record<string, string> = {
  PENDING: '대기', PARSING: '소스 분석', BUILDING_GRAPH: '그래프 저장', PROPAGATING: '영향 전파', SCORING: '위험도 산정',
  COMPLETED: '완료', FAILED: '실패',
};
const LAST_PATH = 'impact.lastProjectPath';

/**
 * 분석 실행. 프로젝트 폴더와 비교 기준을 넣으면 서버가 비동기로 분석하고, 2초마다 진행률을 확인한다 (docs/09-api.md 9.3).
 * 저장소를 등록해 목록에서 고르는 방식은 저장소 등록 API 와 함께 붙인다. 지금은 폴더 경로를 직접 넣는다.
 */
export function NewAnalysisPanel({ onFinished, onClose }: { onFinished: (id: number, ok: boolean) => void; onClose: () => void }) {
  const [projectPath, setProjectPath] = useState(() => readLast());
  const [baseRef, setBaseRef] = useState('develop');
  const [compareRef, setCompareRef] = useState('');
  const [coupling, setCoupling] = useState(true);
  const [threshold, setThreshold] = useState(0.15);
  const [running, setRunning] = useState<AnalysisView | null>(null);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      const r = await startAnalysis({
        projectPath: projectPath.trim(), baseRef: baseRef.trim(), compareRef: compareRef.trim() || undefined,
        config: { confidenceThreshold: threshold, enableDataCoupling: coupling },
      });
      try { localStorage.setItem(LAST_PATH, projectPath.trim()); } catch { /* 저장 못 해도 동작에는 지장 없음 */ }
      setRunning(await getAnalysis(r.id));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : String(err));
    }
  };

  // 진행률 폴링 : 끝나면 멈추고 결과를 연다
  useEffect(() => {
    if (!running || isFinished(running.status)) return;
    const t = setTimeout(async () => {
      try {
        const next = await getAnalysis(running.id);
        setRunning(next);
        if (isFinished(next.status)) {
          if (next.status === 'FAILED') setError(next.errorMessage ?? '분석이 실패했습니다.');
          onFinished(next.id, next.status !== 'FAILED');
        }
      } catch (err) {
        setError(err instanceof ApiError ? err.message : String(err));
      }
    }, 2000);
    return () => clearTimeout(t);
  }, [running, onFinished]);

  const busy = !!running && !isFinished(running.status);
  return (
    <section className="panel new-analysis">
      <h3>새 분석 <button className="btn btn-ghost close" onClick={onClose}>닫기</button></h3>
      <form onSubmit={submit} className="form-grid">
        <label className="wide">프로젝트 폴더
          <input value={projectPath} onChange={(e) => setProjectPath(e.target.value)} placeholder="D:/workspace/my-project" required disabled={busy} />
          <span className="muted hint">폴더 아래의 Git 저장소를 모두 찾아 함께 분석합니다.</span>
        </label>
        <label>비교 기준 (Base)
          <input value={baseRef} onChange={(e) => setBaseRef(e.target.value)} placeholder="develop" required disabled={busy} />
        </label>
        <label>비교 대상 (Compare)
          <input value={compareRef} onChange={(e) => setCompareRef(e.target.value)} placeholder="비우면 작업 트리" disabled={busy} />
        </label>
        <label>신뢰도 기준값 τ
          <input type="number" step="0.05" min="0" max="0.55" value={threshold} onChange={(e) => setThreshold(Number(e.target.value))} disabled={busy} />
        </label>
        <label className="check">
          <input type="checkbox" checked={coupling} onChange={(e) => setCoupling(e.target.checked)} disabled={busy} />
          데이터 결합 탐지 (끄면 대조군)
        </label>
        <div className="actions">
          <button className="btn btn-primary" type="submit" disabled={busy}>{busy ? '분석 중…' : '분석 실행'}</button>
        </div>
      </form>
      {running && (
        <div className="progress-box">
          <div className="progress"><div className="bar" style={{ width: `${running.progress}%` }} /></div>
          <span className="muted">#{running.id} · {STATUS_LABEL[running.status] ?? running.status} · {running.progress}%</span>
        </div>
      )}
      {error && <div className="banner warn">{error}</div>}
    </section>
  );
}

function readLast() {
  try { return localStorage.getItem(LAST_PATH) ?? ''; } catch { return ''; }
}
