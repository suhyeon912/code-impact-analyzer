import { LevelLegend, LevelBar, TrendChart } from './Charts';
import { Table, Row } from './Table';
import { useEffect, useState } from 'react';
import { ApiError, getDashboard, type Dashboard } from '../api';
import { fmtTime } from '../model';
import { Icon } from './Icon';
import { Panel } from './Surface';
import { Banner, InfoTip } from './Feedback';
import { RiskChip, StatusChip, CompareRange } from './Tags';
import { Button, IconButton } from './Button';
import { Dropdown } from './Dropdown';
import { Loading } from './Loading';


/** 대시보드 (docs/10-frontend.md 10.7) : 프로젝트별 분석 수, 기간 통계, 위험도 추이, 최근 분석. */
export function DashboardView({ serverUp, onOpen, onNew }: { serverUp: boolean; onOpen: (id: number) => void; onNew: () => void }) {
  const [days, setDays] = useState(30);
  const [data, setData] = useState<Dashboard | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!serverUp) return;
    getDashboard(days).then(setData).catch((e) => setError(e instanceof ApiError ? e.message : String(e)));
  }, [serverUp, days]);

  if (!serverUp) return <p className="muted">분석 서버에 연결되지 않아 대시보드를 표시할 수 없습니다.</p>;
  if (error) return <Banner tone="warn">{error}</Banner>;
  if (!data) return <Loading />;
  if (data.projects.length === 0) {
    return (
      <Panel className="empty-state">
        <h3>아직 등록한 프로젝트가 없습니다</h3>
        <Button variant="primary" icon="add_circle" onClick={onNew}>새 분석</Button>
      </Panel>
    );
  }

  const p = data.period;
  const oneProject = data.projects.length <= 1;
  // 최근 분석이 모두 Risk 추이에 이미 있으면 (분석이 적을 때) 같은 목록을 두 번 보여 주지 않는다 (E-8 · 4). 추이 행을 누르면 결과가 열린다
  const recentShown = data.recent.length > 0 && data.recent.every((a) => data.trend.some((t) => t.id === a.id));
  const serious = (p.byLevel.HIGH ?? 0) + (p.byLevel.CRITICAL ?? 0);
  return (
    <div className="dashboard">
      <div className="dash-top">
        <Panel>
          <h3><Icon name="folder" />프로젝트 {data.projects.length}개</h3>
          <Table className="compact">
              {data.projects.map((pr) => (
                <Row key={pr.id}>
                  <td className="name" title={pr.rootPath}>{pr.name}<div className="muted path-hint">{shortPath(pr.rootPath)}</div></td>
                  <td className="num">{pr.analysisCount}건</td>
                  <td>{pr.lastRiskLevel ? <RiskChip level={pr.lastRiskLevel} total={pr.lastRiskTotal} /> : <span className="muted">-</span>}</td>
                  <td className="muted">{fmtTime(pr.lastAnalyzedAt)}</td>
                </Row>
              ))}
            </Table>
        </Panel>
        <Panel>
          {/* 제목 줄 오른쪽에 등급 범례, 건수는 아래 막대 칸 안에 */}
          <div className="panel-head">
            <h3>
              최근
              <Dropdown label="기간" value={days} onChange={setDays} className="dd-inline"
                        options={[7, 30, 90].map((d) => ({ value: d, label: `${d}일` }))} />
              분석 {p.analyses}건
              <InfoTip text="평균과 등급 분포는 데이터 결합을 끈 대조군 실행을 빼고 셉니다." />
            </h3>
            <LevelLegend />
          </div>
          <div className="stat-row">
            <div><span className="stat">{p.avgRisk?.toFixed(1) ?? '-'}</span><span className="muted">평균 Risk</span></div>
            <div><span className={`stat ${serious ? 'warn' : ''}`}>{serious}</span><span className="muted">HIGH 이상</span></div>
            <div><span className="stat">{p.failed}</span><span className="muted">실패</span></div>
          </div>
          <LevelBar byLevel={p.byLevel} />
        </Panel>
      </div>

      <Panel>
        <h3><Icon name="linear_scale" />Risk 추이 <span className="muted hint">완료된 분석 최근 {data.trend.length}건 · 위가 최신 · 행을 누르면 결과</span></h3>
        <TrendChart items={data.trend} onOpen={onOpen} />
      </Panel>

      {!recentShown && <Panel>
        <h3><Icon name="schedule" />최근 분석</h3>
        <Table cols={oneProject ? ['xs', 'l', 'm', 'm', 'm', 'grow'] : ['xs', 'l', 'l', 'm', 'm', 'm', 'grow']}
               head={<><th>#</th>{!oneProject && <th>프로젝트</th>}<th>비교</th><th>Risk</th><th>변경 / 영향</th><th>일시</th><th className="actions-cell" /></>}>
            {data.recent.map((a) => (
              <Row key={a.id}>
                <td>{a.id}</td>
                {!oneProject && <td className="name">{a.projectName}</td>}
                <td><CompareRange a={a} /></td>
                <td>{a.riskLevel ? <RiskChip level={a.riskLevel} total={a.riskTotal} /> : <StatusChip status={a.status}>{a.status}</StatusChip>}</td>
                <td>{a.changedFiles} / {a.impactedNodes}</td>
                <td className="muted">{fmtTime(a.createdAt)}</td>
                <td className="actions-cell"><div className="row-actions">{a.status.startsWith('COMPLETED') && <IconButton icon="open_in_new" label="결과 보기" onClick={() => onOpen(a.id)} />}</div></td>
              </Row>
            ))}
          </Table>
      </Panel>}
    </div>
  );
}

/** 긴 폴더 경로는 끝 두 단계만 보여 준다 (이름이 같은 프로젝트를 구분하는 용도, 전체 경로는 툴팁). */
export function shortPath(p: string) {
  const parts = p.split('/').filter(Boolean);
  return parts.length <= 2 ? p : '…/' + parts.slice(-2).join('/');
}




