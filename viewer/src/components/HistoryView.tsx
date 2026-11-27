import { Table, Row } from './Table';
import { useEffect, useState } from 'react';
import { ApiError, deleteAnalysis, isFinished, listProjects, searchAnalyses, type AnalysisListItem, type HistoryFilter, type Project } from '../api';
import { fmtTime } from '../model';

import { Pager } from './Nav';
import { Panel } from './Surface';
import { Banner, ConfirmDialog } from './Feedback';
import { RiskChip, StatusChip, CompareRange } from './Tags';
import { IconButton } from './Button';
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
  const [delId, setDelId] = useState<number | null>(null);   // 지우기 확인 대화상자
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
    try {
      await deleteAnalysis(id);
      setReload((n) => n + 1);
      onChanged();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : String(e));
    }
  };
  const pages = Math.max(1, Math.ceil(total / PAGE));
  // 프로젝트가 하나뿐이거나 하나로 거른 때는 모든 행이 같은 이름이라 열을 뺀다
  const oneProject = projects.length <= 1 || filter.projectId != null;

  return (
    <Panel className="history">
      <div className="filters">
        <Dropdown label="프로젝트" value={filter.projectId ?? 0} onChange={(v) => set({ projectId: v || undefined })}
                  options={[{ value: 0, label: '프로젝트 전체' }, ...projects.map((p) => ({ value: p.id, label: p.name, hint: p.rootPath }))]} />
        <Dropdown label="Risk 등급" value={filter.level ?? ''} onChange={(v) => set({ level: v || undefined })}
                  options={[{ value: '', label: 'Risk 전체' }, ...['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'].map((l) => ({ value: l, label: l }))]} />
        <Dropdown label="기간" value={filter.days ?? 0} onChange={(v) => set({ days: v || undefined })}
                  options={[{ value: 7, label: '최근 7일' }, { value: 30, label: '최근 30일' }, { value: 90, label: '최근 90일' }, { value: 0, label: '전체 기간' }]} />
        <span className="muted count">{total}건</span>
      </div>
      {error && <Banner tone="warn">{error}</Banner>}
      {!loaded ? <Loading /> : rows.length === 0 ? <p className="muted">조건에 맞는 분석이 없습니다.</p> : (
        <Table cols={oneProject ? ['xs', 'l', 'm', 'm', 'm', 'grow'] : ['xs', 'l', 'l', 'm', 'm', 'm', 'grow']}
               head={<><th>#</th>{!oneProject && <th>프로젝트</th>}<th>비교</th><th>Risk</th><th>변경 / 영향</th><th>일시</th><th className="actions-cell" /></>}>
            {rows.map((a) => (
              // 고정 강조 대신 행 전체를 누르면 결과가 열린다 (오버 시에만 바탕). 지금 연 분석은 # 옆 「보는 중」 글자로 표시 (E-8 · 9 : 점만으로는 뜻을 알 수 없음)
              <Row key={a.id} onOpen={a.status.startsWith('COMPLETED') ? () => onOpen(a.id) : undefined}>
                <td>{a.id}{current === `api:${a.id}` && <span className="open-tag" title="지금 결과 화면에 열려 있는 분석">보는 중</span>}</td>
                {!oneProject && <td className="name">{a.projectName}</td>}
                <td><CompareRange a={a} /></td>
                <td>{a.riskLevel
                  ? <RiskChip level={a.riskLevel} total={a.riskTotal} />
                  : <StatusChip status={a.status}>{STATUS_LABEL[a.status] ?? `${a.status} ${a.progress}%`}</StatusChip>}</td>
                <td>{a.status.startsWith('COMPLETED') ? `${a.changedFiles} / ${a.impactedNodes}` : '-'}</td>
                <td className="muted">{fmtTime(a.createdAt)}</td>
                <td className="actions-cell" onClick={(e) => e.stopPropagation()}>
                  <div className="row-actions">
                    {a.status.startsWith('COMPLETED') && <IconButton icon="open_in_new" label="결과 보기" onClick={() => onOpen(a.id)} />}
                    {isFinished(a.status) && <IconButton icon="delete" label="삭제" danger onClick={() => setDelId(a.id)} />}
                  </div>
                </td>
              </Row>
            ))}
          </Table>
      )}
      <Pager page={page} pages={pages} onChange={setPage} />
      {delId != null && (
        <ConfirmDialog title="분석 결과 지우기" message={`분석 #${delId} 의 결과를 지웁니다. 되돌릴 수 없습니다.`} confirmLabel="삭제"
                       onConfirm={() => remove(delId)} onClose={() => setDelId(null)} />
      )}
    </Panel>
  );
}
