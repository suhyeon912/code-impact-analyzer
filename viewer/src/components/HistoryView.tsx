import { useEffect, useState } from 'react';
import { ApiError, deleteAnalysis, isFinished, listProjects, searchAnalyses, type AnalysisListItem, type HistoryFilter, type Project } from '../api';
import { fmtTime } from '../model';
import { Compare } from './DashboardView';
import { Icon } from './Icon';
import { Dropdown } from './Dropdown';
import { Loading } from './Loading';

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
  const [loaded, setLoaded] = useState(false);   // 첫 결과 전에는 「없습니다」 대신 불러오는 중

  useEffect(() => { if (serverUp) listProjects().then(setProjects).catch(() => {}); }, [serverUp]);
  useEffect(() => {
    if (!serverUp) return;
    searchAnalyses(filter, page, PAGE)
      .then((r) => { setRows(r.content); setTotal(r.page.totalElements); setError(null); })
      .finally(() => setLoaded(true))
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
        <Dropdown label="프로젝트" value={filter.projectId ?? 0} onChange={(v) => set({ projectId: v || undefined })}
                  options={[{ value: 0, label: '프로젝트 전체' }, ...projects.map((p) => ({ value: p.id, label: p.name, hint: p.rootPath }))]} />
        <Dropdown label="Risk 등급" value={filter.level ?? ''} onChange={(v) => set({ level: v || undefined })}
                  options={[{ value: '', label: 'Risk 전체' }, ...['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'].map((l) => ({ value: l, label: l }))]} />
        <Dropdown label="기간" value={filter.days ?? 0} onChange={(v) => set({ days: v || undefined })}
                  options={[{ value: 7, label: '최근 7일' }, { value: 30, label: '최근 30일' }, { value: 90, label: '최근 90일' }, { value: 0, label: '전체 기간' }]} />
        <span className="muted count">{total}건</span>
      </div>
      {error && <div className="banner warn">{error}</div>}
      {!loaded ? <Loading /> : rows.length === 0 ? <p className="muted">조건에 맞는 분석이 없습니다.</p> : (
        <table className="list">
          <thead><tr><th>#</th><th>프로젝트</th><th>비교</th><th>Risk</th><th>변경 / 영향</th><th>일시</th><th className="actions-cell" /></tr></thead>
          <tbody>
            {rows.map((a) => (
              // 고정 강조 대신 행 전체를 누르면 결과가 열린다 (오버 시에만 바탕). 지금 연 분석은 # 옆 점으로만 표시
              <tr key={a.id} className={a.status.startsWith('COMPLETED') ? 'row-link' : ''}
                  onClick={a.status.startsWith('COMPLETED') ? () => onOpen(a.id) : undefined}>
                <td>{a.id}{current === `api:${a.id}` && <span className="open-dot" title="지금 연 분석" aria-label="지금 연 분석" />}</td>
                <td className="name">{a.projectName}</td>
                <td><Compare a={a} /></td>
                <td>{a.riskLevel
                  ? <span className={`risk-chip risk-${a.riskLevel}`}>{a.riskLevel} {a.riskTotal?.toFixed(1)}</span>
                  : <span className={`status status-${a.status}`}>{STATUS_LABEL[a.status] ?? `${a.status} ${a.progress}%`}</span>}</td>
                <td>{a.status.startsWith('COMPLETED') ? `${a.changedFiles} / ${a.impactedNodes}` : '-'}</td>
                <td className="muted">{fmtTime(a.createdAt)}</td>
                <td className="actions-cell" onClick={(e) => e.stopPropagation()}>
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
