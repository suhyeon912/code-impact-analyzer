import { useState } from 'react';
import { ApiError, deleteAnalysis, isFinished, type AnalysisListItem } from '../api';
import { fmtTime } from '../model';

const STATUS_LABEL: Record<string, string> = { COMPLETED: '완료', FAILED: '실패', PENDING: '대기' };

/** 분석 이력. 서버에 저장된 분석을 최신순으로 보여 주고, 열거나 지울 수 있다 (docs/10-frontend.md 분석 이력). */
export function HistoryView({ items, serverUp, current, onOpen, onChanged }: {
  items: AnalysisListItem[]; serverUp: boolean; current: string;
  onOpen: (id: number) => void; onChanged: () => void;
}) {
  const [error, setError] = useState<string | null>(null);
  if (!serverUp) return <p className="muted">분석 서버에 연결되지 않아 이력을 볼 수 없습니다.</p>;
  if (items.length === 0) return <p className="muted">아직 실행한 분석이 없습니다. 위의 <strong>새 분석</strong> 으로 시작하십시오.</p>;

  const remove = async (id: number) => {
    if (!confirm(`분석 #${id} 의 결과를 지웁니다. 되돌릴 수 없습니다.`)) return;
    try {
      await deleteAnalysis(id);
      onChanged();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : String(e));
    }
  };

  return (
    <section className="panel">
      <h3>분석 이력 {items.length}건</h3>
      {error && <div className="banner warn">{error}</div>}
      <table className="list">
        <thead><tr><th>#</th><th>프로젝트</th><th>상태</th><th>위험도</th><th>요청</th><th>완료</th><th /></tr></thead>
        <tbody>
          {items.map((a) => (
            <tr key={a.id} className={current === `api:${a.id}` ? 'sel' : ''}>
              <td>{a.id}</td>
              <td className="name">{a.projectName}</td>
              <td><span className={`status status-${a.status}`}>{STATUS_LABEL[a.status] ?? `${a.status} ${a.progress}%`}</span></td>
              <td>{a.riskLevel ? <span className={`risk-chip risk-${a.riskLevel}`}>{a.riskLevel} {a.riskTotal?.toFixed(1)}</span> : '-'}</td>
              <td className="muted">{fmtTime(a.createdAt)}</td>
              <td className="muted">{fmtTime(a.finishedAt)}</td>
              <td className="row-actions">
                {a.status.startsWith('COMPLETED') && <button className="btn" onClick={() => onOpen(a.id)}>열기</button>}
                {isFinished(a.status) && <button className="btn btn-ghost" onClick={() => remove(a.id)}>삭제</button>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
