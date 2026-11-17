import { useEffect, useRef, useState } from 'react';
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

/** 등급 구간: [하한, 상한, 이름]. 구간 폭은 달라도 그래프에서는 같은 높이로 그린다. */
const BANDS: [number, number, string][] = [[0, 30, 'LOW'], [30, 60, 'MEDIUM'], [60, 80, 'HIGH'], [80, 100, 'CRITICAL']];

/**
 * 순수 SVG 추이 그래프. 세로축은 등급 구간마다 같은 높이(구간 안에서는 비례), 축 눈금은 경계값 0·30·60·80·100.
 * 컨테이너 실제 폭으로 그려 글자가 늘어나지 않게 한다. 점 색은 등급, 빈 점은 대조군.
 */
function TrendChart({ items, onOpen }: { items: AnalysisListItem[]; onOpen: (id: number) => void }) {
  const boxRef = useRef<HTMLDivElement>(null);
  const [W, setW] = useState(760);
  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setW(Math.max(320, Math.round(e.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  if (items.length === 0) return <div ref={boxRef}><p className="muted">완료된 분석이 없습니다.</p></div>;
  const BAND_H = 40, T = 12, L = 40, R = 110;
  const H = T + BAND_H * BANDS.length + 28;
  const bottom = T + BAND_H * BANDS.length;
  const x = (i: number) => L + (items.length === 1 ? (W - L - R) / 2 : (i * (W - L - R)) / (items.length - 1));
  const y = (v: number) => {
    const c = Math.min(100, Math.max(0, v));
    const k = BANDS.findIndex(([, hi]) => c <= hi);
    const [lo, hi] = BANDS[k];
    return bottom - k * BAND_H - ((c - lo) / (hi - lo)) * BAND_H;
  };
  const line = items.map((a, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(a.riskTotal ?? 0).toFixed(1)}`).join(' ');
  const hasControl = items.some((a) => !a.dataCoupling);
  return (
    <div ref={boxRef}>
    <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} className="trend" role="img"
         aria-label="Risk 추이: 등급 구간마다 같은 높이">
      {BANDS.map(([lo, hi, name], k) => {
        const top = bottom - (k + 1) * BAND_H;
        return (
          <g key={name}>
            <rect x={L} y={top} width={W - L - R} height={BAND_H} fill={LEVEL_COLOR[name]} fillOpacity={0.035} />
            <line x1={L} x2={W - R} y1={top} y2={top} stroke={hi === 100 ? '#e8e8e8' : '#d9d9d9'} strokeDasharray={hi === 100 ? undefined : '3 3'} />
            <text x={L - 8} y={top + 4} textAnchor="end" fontSize="12" fill="#636363">{hi}</text>
            <text x={W - R + 14} y={top + BAND_H / 2 + 4} fontSize="12" fill={LEVEL_COLOR[name]} fontWeight="700">{name}</text>
            {lo === 0 && <>
              <line x1={L} x2={W - R} y1={bottom} y2={bottom} stroke="#c2c2c2" />
              <text x={L - 8} y={bottom + 4} textAnchor="end" fontSize="12" fill="#636363">0</text>
            </>}
          </g>
        );
      })}
      <path d={line} fill="none" stroke="#c2c2c2" strokeWidth="2" />
      {items.map((a, i) => (
        <g key={a.id} className="trend-pt" onClick={() => onOpen(a.id)}>
          <circle cx={x(i)} cy={y(a.riskTotal ?? 0)} r="12" fill="transparent" />
          <circle cx={x(i)} cy={y(a.riskTotal ?? 0)} r="5" fill={a.dataCoupling ? LEVEL_COLOR[a.riskLevel ?? 'LOW'] : '#fff'}
                  stroke={a.dataCoupling ? '#fff' : LEVEL_COLOR[a.riskLevel ?? 'LOW']} strokeWidth="2" />
          <text x={x(i)} y={H - 6} textAnchor="middle" fontSize="12" fill="#636363">#{a.id}</text>
          <title>{`#${a.id} ${a.projectName} · ${a.riskLevel} ${a.riskTotal?.toFixed(1)}${a.dataCoupling ? '' : ' · 대조군'} · ${fmtTime(a.createdAt)}`}</title>
        </g>
      ))}
    </svg>
    <div className="trend-legend"><span><i className="dot" />기본 실행</span>{hasControl && <span><i className="dot hollow" />대조군 (데이터 결합 끔)</span>}<span className="muted">등급 구간(0–30 · 30–60 · 60–80 · 80–100)은 폭이 달라도 같은 높이로 그림</span></div>
    </div>
  );
}
