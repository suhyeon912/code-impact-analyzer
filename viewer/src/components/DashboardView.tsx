import { useEffect, useRef, useState } from 'react';
import { ApiError, getDashboard, type AnalysisListItem, type Dashboard } from '../api';
import { fmtTime, refLabel } from '../model';
import { Icon } from './Icon';
import { Dropdown } from './Dropdown';
import { Loading } from './Loading';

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
  if (!data) return <Loading />;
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
          {/* 제목 줄 오른쪽에 등급 범례, 건수는 아래 막대 칸 안에 */}
          <div className="panel-head">
            <h3>
              최근
              <Dropdown label="기간" value={days} onChange={setDays} className="dd-inline"
                        options={[7, 30, 90].map((d) => ({ value: d, label: `${d}일` }))} />
              분석 {p.analyses}건
            </h3>
            <ul className="level-legend" aria-label="등급 범례">
              {LEVELS.map((l) => <li key={l}><i style={{ background: LEVEL_COLOR[l] }} />{l}</li>)}
            </ul>
          </div>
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
        <h3><Icon name="linear_scale" />Risk 추이 <span className="muted hint">완료된 분석 최근 {data.trend.length}건 · 위가 최신</span></h3>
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

/** 등급 분포 막대 : 칸 안에 건수를 바로 적는다 (0건 등급은 칸 없음, 좁은 칸은 숫자만). 범례는 카드 오른쪽 위. */
function LevelBar({ byLevel }: { byLevel: Record<string, number> }) {
  const [tip, setTip] = useState<{ x: number; level: string } | null>(null);
  const total = LEVELS.reduce((n, l) => n + (byLevel[l] ?? 0), 0);
  if (!total) return null;
  const show = (e: React.MouseEvent<HTMLSpanElement>, level: string) => {
    const box = e.currentTarget.parentElement!.getBoundingClientRect(), r = e.currentTarget.getBoundingClientRect();
    setTip({ x: r.left - box.left + r.width / 2, level });
  };
  return (
    <div className="chart-tip-host">
      <div className="level-bar" role="img" aria-label={`등급 분포: ${LEVELS.map((l) => `${l} ${byLevel[l] ?? 0}`).join(', ')}`}
           onMouseLeave={() => setTip(null)}>
        {LEVELS.map((l) => byLevel[l] ? (
          <span key={l} style={{ flex: byLevel[l], background: LEVEL_COLOR[l] }} onMouseEnter={(e) => show(e, l)}>
            {byLevel[l] / total >= 0.3 ? `${l} ${byLevel[l]}건` : byLevel[l]}
          </span>
        ) : null)}
      </div>
      {tip && (
        <div className="chart-tip" style={{ left: tip.x, top: -8 }} role="tooltip">
          <b><i style={{ background: LEVEL_COLOR[tip.level] }} />{tip.level}</b>
          <span>{byLevel[tip.level]}건 · {Math.round((byLevel[tip.level] / total) * 100)}%</span>
        </div>
      )}
    </div>
  );
}

/** 등급 구간 [하한, 상한, 이름] : 실제 점수 폭 그대로 (30 · 30 · 20 · 20) */
const BANDS: [number, number, string][] = [[0, 30, 'LOW'], [30, 60, 'MEDIUM'], [60, 80, 'HIGH'], [80, 100, 'CRITICAL']];

/**
 * Risk 점 띠 : 분석 한 건 = 한 줄 (위가 최신). 0~100 실제 눈금 위에 등급 구간을 실제 폭으로 깔고 점수를 점으로 찍는다.
 * 등급마다 높이를 같게 한 선 그래프는 눈금이 휘어 점 사이 거리가 실제 점수 차와 달라지므로 쓰지 않는다.
 * 컨테이너 실제 폭으로 그려 글자가 늘어나지 않게 한다. 점 색은 등급, 빈 점은 대조군. 줄을 누르면 그 분석을 연다.
 */
function TrendChart({ items, onOpen }: { items: AnalysisListItem[]; onOpen: (id: number) => void }) {
  const boxRef = useRef<HTMLDivElement>(null);
  const [W, setW] = useState(760);
  const [hover, setHover] = useState<number | null>(null);   // 마우스가 올라간 줄 (말풍선)
  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setW(Math.max(360, Math.round(e.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  if (items.length === 0) return <div ref={boxRef}><p className="muted">완료된 분석이 없습니다.</p></div>;
  const rows = [...items].reverse();               // 위가 최신
  const narrow = W < 560;                          // 휴대폰 폭 : 이름 칸을 줄이고 좁은 구간은 등급 첫 글자만
  const LBL = narrow ? 72 : 110, VAL = narrow ? 48 : 70, T = 26, ROW = 28, BAR = 16;
  const x0 = LBL + 20, x1 = W - VAL;
  const x = (v: number) => x0 + (Math.min(100, Math.max(0, v)) / 100) * (x1 - x0);
  const H = T + rows.length * ROW + 26;
  const hasControl = items.some((a) => !a.dataCoupling);
  const hv = hover != null ? rows[hover] : null;
  return (
    <div ref={boxRef} className="chart-tip-host" onMouseLeave={() => setHover(null)}>
      <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} className="trend" role="img"
           aria-label={`Risk 점 띠: ${rows.map((a) => `#${a.id} ${a.riskTotal?.toFixed(1)}`).join(', ')}`}>
        {BANDS.map(([lo, hi, name]) => (
          <g key={name}>
            <text x={(x(lo) + x(hi)) / 2} y={14} textAnchor="middle" fontSize="12" fontWeight="700" fill={LEVEL_COLOR[name]}
                  aria-label={`${name} ${lo}–${hi}`}>
              {x(hi) - x(lo) < name.length * 8 + 8 ? name[0] : name}
            </text>
            {lo > 0 && <line x1={x(lo)} x2={x(lo)} y1={T - 4} y2={T + rows.length * ROW} stroke="#d9d9d9" strokeDasharray="3 3" />}
            <text x={x(lo)} y={H - 6} textAnchor="middle" fontSize="12" fill="#636363">{lo}</text>
            {hi === 100 && <text x={x(100)} y={H - 6} textAnchor="middle" fontSize="12" fill="#636363">100</text>}
          </g>
        ))}
        {rows.map((a, i) => {
          const cy = T + i * ROW + ROW / 2;
          const color = LEVEL_COLOR[a.riskLevel ?? 'LOW'];
          return (
            <g key={a.id} className={`trend-pt${hover === i ? ' on' : ''}`} onClick={() => onOpen(a.id)} onMouseEnter={() => setHover(i)}>
              <rect x={0} y={cy - ROW / 2} width={W} height={ROW} fill="transparent" />
              <text x={LBL} y={cy + 4} textAnchor="end" fontSize="12" fill="#3d3d3d">#{a.id}{a.dataCoupling ? '' : ' 대조군'}</text>
              {BANDS.map(([lo, hi, name]) => (
                <rect key={name} x={x(lo) + (lo ? 1 : 0)} y={cy - BAR / 2} width={x(hi) - x(lo) - (lo ? 1 : 0) - (hi < 100 ? 1 : 0)}
                      height={BAR} rx={3} fill={LEVEL_COLOR[name]} fillOpacity={name === 'MEDIUM' ? 0.14 : 0.12} />
              ))}
              <circle cx={x(a.riskTotal ?? 0)} cy={cy} r="6" fill={a.dataCoupling ? color : '#fff'}
                      stroke={a.dataCoupling ? '#fff' : color} strokeWidth="2" />
              <text x={x1 + 14} y={cy + 4} fontSize="12" fontWeight="700" fill={color}>{a.riskTotal?.toFixed(1)}</text>
            </g>
          );
        })}
      </svg>
      {hv && (
        <div className="chart-tip" role="tooltip"
             style={{ left: x(hv.riskTotal ?? 0), top: T + (hover ?? 0) * ROW + ROW / 2 - 12 }}>
          <b><i style={{ background: LEVEL_COLOR[hv.riskLevel ?? 'LOW'] }} />#{hv.id} {hv.riskLevel} {hv.riskTotal?.toFixed(1)}</b>
          <span>{hv.projectName} · {fmtTime(hv.createdAt)}{hv.dataCoupling ? '' : ' · 대조군'}</span>
          <span className="tip-hint">누르면 결과 열기</span>
        </div>
      )}
      <div className="trend-legend"><span><i className="dot" />기본 실행</span>{hasControl && <span><i className="dot hollow" />대조군 (데이터 결합 끔)</span>}<span className="muted">띠는 실제 점수 눈금 (LOW 0–30 · MEDIUM 30–60 · HIGH 60–80 · CRITICAL 80–100)</span></div>
    </div>
  );
}
