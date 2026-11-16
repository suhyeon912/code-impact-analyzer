import { useEffect, useState } from 'react';
import { ApiError, getDashboard, type AnalysisListItem, type Dashboard } from '../api';
import { fmtTime, refLabel } from '../model';
import { Icon } from './Icon';

const LEVELS = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'] as const;
// 위험 등급 색 : styles.css 의 --risk-* 와 같은 값 (색 역할 4)
const LEVEL_COLOR: Record<string, string> = { LOW: '#1d7a3a', MEDIUM: '#946200', HIGH: '#b3262b', CRITICAL: '#5a1313' };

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
  if (error) return <div className="banner warn">{error}</div>;
  if (!data) return <p className="muted">불러오는 중…</p>;
  if (data.projects.length === 0) {
    return (
      <section className="panel empty-state">
        <h3>아직 등록한 프로젝트가 없습니다</h3>
        <button className="btn btn-primary" onClick={onNew}><Icon name="add_circle" />새 분석</button>
      </section>
    );
  }

  const p = data.period;
  const serious = (p.byLevel.HIGH ?? 0) + (p.byLevel.CRITICAL ?? 0);
  return (
    <div className="dashboard">
      <div className="dash-top">
        <section className="panel">
          <h3><Icon name="folder" />프로젝트 {data.projects.length}개</h3>
          <table className="list compact">
            <tbody>
              {data.projects.map((pr) => (
                <tr key={pr.id}>
                  <td className="name" title={pr.rootPath}>{pr.name}<div className="muted path-hint">{shortPath(pr.rootPath)}</div></td>
                  <td className="num">{pr.analysisCount}건</td>
                  <td>{pr.lastRiskLevel ? <span className={`risk-chip risk-${pr.lastRiskLevel}`}>{pr.lastRiskLevel} {pr.lastRiskTotal?.toFixed(1)}</span> : <span className="muted">-</span>}</td>
                  <td className="muted">{fmtTime(pr.lastAnalyzedAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
        <section className="panel">
          <h3>
            최근
            <select value={days} onChange={(e) => setDays(Number(e.target.value))} className="inline-select">
              {[7, 30, 90].map((d) => <option key={d} value={d}>{d}일</option>)}
            </select>
            분석 {p.analyses}건
          </h3>
          <div className="stat-row">
            <div><span className="stat">{p.avgRisk?.toFixed(1) ?? '-'}</span><span className="muted">평균 Risk</span></div>
            <div><span className={`stat ${serious ? 'warn' : ''}`}>{serious}</span><span className="muted">HIGH 이상</span></div>
            <div><span className="stat">{p.failed}</span><span className="muted">실패</span></div>
          </div>
          <LevelBar byLevel={p.byLevel} />
          <p className="muted hint">평균과 등급 분포는 데이터 결합을 끈 대조군 실행을 빼고 셉니다.</p>
        </section>
      </div>

      <section className="panel">
        <h3><Icon name="show_chart" />Risk 추이 <span className="muted hint">완료된 분석 최근 {data.trend.length}건</span></h3>
        <TrendChart items={data.trend} onOpen={onOpen} />
      </section>

      <section className="panel">
        <h3><Icon name="schedule" />최근 분석</h3>
        <table className="list">
          <thead><tr><th>#</th><th>프로젝트</th><th>비교</th><th>Risk</th><th>변경 / 영향</th><th>일시</th><th className="actions-cell" /></tr></thead>
          <tbody>
            {data.recent.map((a) => (
              <tr key={a.id}>
                <td>{a.id}</td>
                <td className="name">{a.projectName}</td>
                <td><Compare a={a} /></td>
                <td>{a.riskLevel ? <span className={`risk-chip risk-${a.riskLevel}`}>{a.riskLevel} {a.riskTotal?.toFixed(1)}</span> : <span className={`status status-${a.status}`}>{a.status}</span>}</td>
                <td>{a.changedFiles} / {a.impactedNodes}</td>
                <td className="muted">{fmtTime(a.createdAt)}</td>
                <td className="actions-cell"><div className="row-actions">{a.status.startsWith('COMPLETED') && <button className="btn icon-btn" data-tip="결과 보기" aria-label="결과 보기" onClick={() => onOpen(a.id)}><Icon name="open_in_new" /></button>}</div></td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  );
}

/** 긴 폴더 경로는 끝 두 단계만 보여 준다 (이름이 같은 프로젝트를 구분하는 용도, 전체 경로는 툴팁). */
export function shortPath(p: string) {
  const parts = p.split('/').filter(Boolean);
  return parts.length <= 2 ? p : '…/' + parts.slice(-2).join('/');
}

export function Compare({ a }: { a: AnalysisListItem }) {
  if (!a.baseRef) return <span className="muted">-</span>;
  return (
    <span>
      {refLabel(a.baseRef)} → {refLabel(a.compareRef)}
      {a.repositories > 1 && <span className="muted"> · 저장소 {a.repositories}</span>}
      {!a.dataCoupling && <span className="type-tag">대조군</span>}
    </span>
  );
}

function LevelBar({ byLevel }: { byLevel: Record<string, number> }) {
  const total = LEVELS.reduce((n, l) => n + (byLevel[l] ?? 0), 0);
  if (!total) return null;
  return (
    <div>
      <div className="level-bar">
        {LEVELS.map((l) => byLevel[l] ? <span key={l} style={{ flex: byLevel[l], background: LEVEL_COLOR[l] }} title={`${l} ${byLevel[l]}건`} /> : null)}
      </div>
      <div className="level-legend">
        {LEVELS.map((l) => <span key={l}><i style={{ background: LEVEL_COLOR[l] }} />{l} {byLevel[l] ?? 0}</span>)}
      </div>
    </div>
  );
}

/** 순수 SVG 추이 그래프. 축은 0·50·100, 등급 경계(30·60·80)는 점선과 오른쪽 등급 이름, 점 색은 등급, 빈 점은 대조군. */
function TrendChart({ items, onOpen }: { items: AnalysisListItem[]; onOpen: (id: number) => void }) {
  if (items.length === 0) return <p className="muted">완료된 분석이 없습니다.</p>;
  const W = 760, H = 220, L = 36, R = 74, T = 12, B = 28;
  const x = (i: number) => L + (items.length === 1 ? (W - L - R) / 2 : (i * (W - L - R)) / (items.length - 1));
  const y = (v: number) => T + ((100 - v) * (H - T - B)) / 100;
  const line = items.map((a, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(a.riskTotal ?? 0).toFixed(1)}`).join(' ');
  const bands: [number, string][] = [[30, 'LOW'], [60, 'MEDIUM'], [80, 'HIGH'], [100, 'CRITICAL']];
  const hasControl = items.some((a) => !a.dataCoupling);
  return (
    <>
    <svg viewBox={`0 0 ${W} ${H}`} className="trend" role="img" aria-label="Risk 추이">
      {[0, 50, 100].map((v) => (
        <g key={v}>
          <line x1={L} x2={W - R} y1={y(v)} y2={y(v)} stroke={v === 0 ? '#c2c2c2' : '#f0f0f0'} />
          <text x={L - 6} y={y(v) + 4} textAnchor="end" fontSize="11" fill="#636363">{v}</text>
        </g>
      ))}
      {bands.map(([v, name], i) => {
        const lo = i === 0 ? 0 : bands[i - 1][0];
        return (
          <g key={name}>
            {v < 100 && <line x1={L} x2={W - R} y1={y(v)} y2={y(v)} stroke="#d9d9d9" strokeDasharray="3 3" />}
            <text x={W - R + 8} y={y((lo + v) / 2) + 4} fontSize="10" fill={LEVEL_COLOR[name]} fontWeight="700">{name}</text>
          </g>
        );
      })}
      <path d={line} fill="none" stroke="#c2c2c2" strokeWidth="1.5" />
      {items.map((a, i) => (
        <g key={a.id} className="trend-pt" onClick={() => onOpen(a.id)}>
          <circle cx={x(i)} cy={y(a.riskTotal ?? 0)} r="6" fill={a.dataCoupling ? LEVEL_COLOR[a.riskLevel ?? 'LOW'] : '#fff'}
                  stroke={LEVEL_COLOR[a.riskLevel ?? 'LOW']} strokeWidth="2" />
          <text x={x(i)} y={H - 8} textAnchor="middle" fontSize="11" fill="#636363">#{a.id}</text>
          <title>{`#${a.id} ${a.projectName} · ${a.riskLevel} ${a.riskTotal?.toFixed(1)}${a.dataCoupling ? '' : ' · 대조군'} · ${fmtTime(a.createdAt)}`}</title>
        </g>
      ))}
    </svg>
    <div className="trend-legend muted"><span><i className="dot" />기본 실행</span>{hasControl && <span><i className="dot hollow" />대조군 (데이터 결합 끔)</span>}<span>점선 = 위험 등급 경계 (30 · 60 · 80)</span></div>
    </>
  );
}
