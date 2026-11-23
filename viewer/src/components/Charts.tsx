import { useState, useRef, useEffect } from 'react';
import { fmtTime } from '../model';
import type { AnalysisListItem } from '../api';

/**
 * 앱 공통 차트 (시안 9 · Charts). 눈금은 실제 값 그대로, 위에 올리면 검정 말풍선.
 *  - LevelBar    : 등급 분포 막대 (칸 안에 건수)
 *  - LevelLegend : 등급 범례 (동그라미 8)
 *  - TrendChart  : Risk 점 띠 (분석 한 건 = 한 줄, 누르면 결과 열기)
 */
export const LEVELS = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'] as const;
// 위험 등급 색 : styles.css 의 --risk-* 와 같은 값 (색 역할 4)
export const LEVEL_COLOR: Record<string, string> = { LOW: '#1d7a3a', MEDIUM: '#946200', HIGH: '#b3262b', CRITICAL: '#5a1313' };

/** 등급 범례 : 카드 오른쪽 위 */
export function LevelLegend() {
  return (
    <ul className="level-legend" aria-label="등급 범례">
      {LEVELS.map((l) => <li key={l}><i style={{ background: LEVEL_COLOR[l] }} />{l}</li>)}
    </ul>
  );
}

/** 등급 분포 막대 : 칸 안에 건수를 바로 적는다 (0건 등급은 칸 없음, 좁은 칸은 숫자만). 범례는 카드 오른쪽 위. */
export function LevelBar({ byLevel }: { byLevel: Record<string, number> }) {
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
export function TrendChart({ items, onOpen }: { items: AnalysisListItem[]; onOpen: (id: number) => void }) {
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

/** 신뢰도 막대 + 값 (0 ~ 1) : 목록 카드 · 표에서 같은 모양 */
export function ConfBar({ value, className, bar = true }: { value: number; className?: string; bar?: boolean }) {
  return (
    <span className={className ?? 'feature-conf'}>
      {bar && <span className="conf-bar"><span style={{ width: `${value * 100}%` }} /></span>}
      <span className="conf">{value.toFixed(2)}</span>
    </span>
  );
}

/** 신뢰도 등급 (E-4 · 3) : 높음 0.8↑ · 보통 0.5 ~ 0.8 · 낮음 0.5↓. 색은 쓰지 않고 점의 채움으로만 구분한다 */
export const CONF_BANDS = [
  { key: 'high', label: '높음', range: '0.8 이상', min: 0.8 },
  { key: 'mid', label: '보통', range: '0.5 ~ 0.8', min: 0.5 },
  { key: 'low', label: '낮음', range: '0.5 미만', min: 0 },
] as const;
export const confBand = (v: number) => CONF_BANDS.find((b) => v >= b.min) ?? CONF_BANDS[2];
export const CONF_HELP = '이 대상이 정말 영향받는지에 대한 근거의 강도 (대상마다 하나). 변경 1.00 에서 연결 단계마다 곱해 줄어든다. 위험하다는 뜻이 아니다. 높음 0.8↑ · 보통 0.5~0.8 · 낮음 0.5↓';

/** 신뢰도 점 + 숫자 : 표 · 카드의 신뢰도 칸 (등급 이름은 말풍선 · 범례로) */
export function ConfDot({ value }: { value: number }) {
  const b = confBand(value);
  return <span className={`conf-dot cd-${b.key}`} title={`신뢰도 ${b.label} (${b.range})`}><i aria-hidden="true" />{value.toFixed(2)}</span>;
}

/** 신뢰도 범례 한 줄 */
export function ConfLegend() {
  return (
    <span className="conf-legend">신뢰도{CONF_BANDS.map((b) => <span key={b.key} className={`conf-dot cd-${b.key}`}><i aria-hidden="true" />{b.label} {b.range}</span>)}</span>
  );
}
