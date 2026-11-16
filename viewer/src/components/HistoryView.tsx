import { useEffect, useState } from 'react';
import { ApiError, deleteAnalysis, isFinished, listProjects, searchAnalyses, type AnalysisListItem, type HistoryFilter, type Project } from '../api';
import { fmtTime } from '../model';
import { Compare } from './DashboardView';
import { Icon } from './Icon';

const STATUS_LABEL: Record<string, string> = { COMPLETED: '완료', FAILED: '실패', PENDING: '대기' };
const PAGE = 20;

/**
 * 분석 이력 (docs/10-frontend.md 10.8). 프로젝트·Risk 등급·기간으로 거르고, 행의 [보기] 로 결과를 연다.
 * 결과는 DB 에 보존되어 있으므로 재분석 없이 바로 열린다.
 */
export function HistoryView({ serverUp, current, onOpen, onChanged }: {
  serverUp: boolean; current: string; onOpen: (id: number) => void; onChanged: () => void;
}) {
  const [projects, setProjects] = useState<Project[]>([]);
  const [filter, setFilter] = useState<HistoryFilter>({ days: 30 });
  const [page, setPage] = useState(0);
  const [rows, setRows] = useState<AnalysisListItem[]>([]);
  const [total, setTotal] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);

  useEffect(() => { if (serverUp) listProjects().then(setProjects).catch(() => {}); }, [serverUp]);
  useEffect(() => {
    if (!serverUp) return;
    searchAnalyses(filter, page, PAGE)
      .then((r) => { setRows(r.content); setTotal(r.page.totalElements); setError(null); })
      .catch((e) => setError(e instanceof ApiError ? e.message : String(e)));
  }, [serverUp, filter, page, reload]);

  if (!serverUp) return <p className="muted">분석 서버에 연결되지 않아 이력을 볼 수 없습니다.</p>;

  const set = (patch: Partial<HistoryFilter>) => { setFilter({ ...filter, ...patch }); setPage(0); };
  const remove = async (id: number) => {
    if (!confirm(`분석 #${id} 의 결과를 지웁니다. 되돌릴 수 없습니다.`)) return;
    try {
      await deleteAnalysis(id);
      setReload((n) => n + 1);
      onChanged();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : String(e));
    }
  };
  const pages = Math.max(1, Math.ceil(total / PAGE));

  return (
    <section className="panel history">
      <div className="filters">
        <select value={filter.projectId ?? ''} onChange={(e) => set({ projectId: e.target.value ? Number(e.target.value) : undefined })}>
          <option value="">프로젝트 전체</option>
          {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
        <select value={filter.level ?? ''} onChange={(e) => set({ level: e.target.value || undefined })}>
          <option value="">Risk 전체</option>
          {['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'].map((l) => <option key={l} value={l}>{l}</option>)}
        </select>
        <select value={filter.days ?? ''} onChange={(e) => set({ days: e.target.value ? Number(e.target.value) : undefined })}>
          <option value="7">최근 7일</option>
          <option value="30">최근 30일</option>
          <option value="90">최근 90일</option>
          <option value="">전체 기간</option>
        </select>
        <span className="muted count">{total}건</span>
      </div>
      {error && <div className="banner warn">{error}</div>}
      {rows.length === 0 ? <p className="muted">조건에 맞는 분석이 없습니다.</p> : (
        <table className="list">
          <thead><tr><th>#</th><th>프로젝트</th><th>비교</th><th>Risk</th><th>변경 / 영향</th><th>일시</th><th className="actions-cell" /></tr></thead>
          <tbody>
            {rows.map((a) => (
              <tr key={a.id} className={current === `api:${a.id}` ? 'sel' : ''}>
                <td>{a.id}</td>
                <td className="name">{a.projectName}</td>
                <td><Compare a={a} /></td>
                <td>{a.riskLevel
                  ? <span className={`risk-chip risk-${a.riskLevel}`}>{a.riskLevel} {a.riskTotal?.toFixed(1)}</span>
                  : <span className={`status status-${a.status}`}>{STATUS_LABEL[a.status] ?? `${a.status} ${a.progress}%`}</span>}</td>
                <td>{a.status.startsWith('COMPLETED') ? `${a.changedFiles} / ${a.impactedNodes}` : '-'}</td>
                <td className="muted">{fmtTime(a.createdAt)}</td>
                <td className="actions-cell">
                  <div className="row-actions">
                    {a.status.startsWith('COMPLETED') && <button className="btn icon-btn" data-tip="결과 보기" aria-label="결과 보기" onClick={() => onOpen(a.id)}><Icon name="open_in_new" /></button>}
                    {isFinished(a.status) && <button className="btn btn-ghost icon-btn danger" data-tip="삭제" aria-label="삭제" onClick={() => remove(a.id)}><Icon name="delete" /></button>}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {pages > 1 && (
        <div className="pager">
          <button className="btn btn-ghost" disabled={page === 0} onClick={() => setPage(page - 1)}><Icon name="chevron_left" />이전</button>
          <span className="muted">{page + 1} / {pages}</span>
          <button className="btn btn-ghost" disabled={page + 1 >= pages} onClick={() => setPage(page + 1)}>다음<Icon name="chevron_right" /></button>
        </div>
      )}
    </section>
  );
}
