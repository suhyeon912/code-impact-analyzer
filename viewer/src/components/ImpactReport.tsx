import { Fragment, useMemo, useState } from 'react';
import type { AnalysisOutput, GraphNode, Impacted, Kind } from '../types';
import { KIND_HINT, KIND_LABEL, byKind, combineRisk, displayName, limitCoupled, location, riskLevel } from '../model';
import { ApiError, recalculateRisk } from '../api';
import type { RiskScore } from '../types';
import { EvidencePath } from './EvidencePath';
import { Icon } from './Icon';
import { Dropdown } from './Dropdown';

const SUB_LABEL: Record<string, string> = {
  change: '변경 규모', dependency: '의존 범위', data: '데이터 영향', api: 'API 계약', test: '테스트 부재',
};

/** 화면 안 다른 위치로 이동 (docs/10 10.1 "모든 수치는 근거로 이동 가능해야 한다"). */
function scrollToId(id: string) {
  document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function Card({ label, icon, value, sub, tone, onClick }: {
  label: string; icon: string; value: string | number; sub?: string; tone?: string; onClick?: () => void;
}) {
  return (
    <button type="button" className={`card ${tone ?? ''}`} onClick={onClick} disabled={!onClick}>
      <div className="card-label"><Icon name={icon} />{label}</div>
      <div className="card-value">{value}</div>
      {sub && <div className="card-sub">{sub}</div>}
    </button>
  );
}

/**
 * 기능 = 영향이 닿은 화면(SCREEN). 백엔드만 분석해 화면이 없으면 API endpoint 를 기능 단위로 쓴다.
 * 파일·메서드 목록 대신 "어느 기능을 확인하라" 는 지시로 바꾸는 것이 영향 보고의 목적이다 (docs/10 10.2).
 */
interface Feature {
  node: Impacted;
  changed?: string;       // 경로의 시작 (변경 지점)
  sharedTable?: string;   // 데이터 결합이면 공유 테이블
  gaps: number;           // 경로 위 노드 중 테스트가 커버하지 않는 것
}

function useFeatures(out: AnalysisOutput, nodes: Map<string, GraphNode>, impacted: Impacted[]) {
  return useMemo(() => {
    const screens = impacted.filter((n) => n.nodeType === 'SCREEN');
    const unit: 'SCREEN' | 'API' = screens.length > 0 ? 'SCREEN' : 'API';
    const entries = unit === 'SCREEN' ? screens : impacted.filter((n) => n.nodeType === 'API');
    const gapKeys = new Set((out.testSupport?.gaps ?? []).map((g) => g.nodeKey));

    const features: Feature[] = entries
      .map((n) => {
        const table = [...n.evidencePath].reverse().find((s) => s.nodeType === 'TABLE');
        return {
          node: n,
          changed: n.evidencePath[0] ? displayName(n.evidencePath[0].nodeKey, n.evidencePath[0].nodeName, nodes) : undefined,
          sharedTable: n.kind === 'DATA_COUPLED' ? table?.nodeName : undefined,
          gaps: n.evidencePath.filter((s) => gapKeys.has(s.nodeKey)).length,
        };
      })
      .sort((a, b) => b.node.confidence - a.node.confidence);

    // 어느 기능의 경로에도 들어가지 않는 영향 (배치·유틸·테스트 코드 등)
    const onPath = new Set(features.flatMap((f) => f.node.evidencePath.map((s) => s.nodeKey)));
    const unattached = impacted.filter((n) => !onPath.has(n.nodeKey) && n.nodeType !== unit);
    return { unit, features, unattached };
  }, [out, nodes, impacted]);
}

function FeatureList({ unit, features, unattached, selected, onSelect, nodes }: {
  unit: 'SCREEN' | 'API'; features: Feature[]; unattached: Impacted[];
  selected?: Impacted; onSelect: (n: Impacted) => void; nodes: Map<string, GraphNode>;
}) {
  return (
    <section className="panel" id="sec-features">
      <h3>
        <Icon name="widgets" />영향받는 기능 {features.length}건
        <span className="muted hint">
          {unit === 'SCREEN' ? '영향이 닿은 화면' : '화면이 없어 API 단위로 묶음'}
        </span>
      </h3>
      {features.length === 0 ? <p className="muted empty">화면이나 API 까지 이어진 영향이 없습니다.</p> : (
        <ul className="features">
          {features.map((f) => {
            const active = selected?.nodeKey === f.node.nodeKey;
            return (
              <Fragment key={f.node.nodeKey}>
                <li className={`feature ${active ? 'selected' : ''}`} onClick={() => onSelect(f.node)}>
                  <div className="feature-head">
                    <span className="feature-name">{displayName(f.node.nodeKey, f.node.name, nodes)}</span>
                    {f.node.kind === 'DATA_COUPLED' && <span className="kind-tag kind-DATA_COUPLED"><Icon name="link" />데이터 결합</span>}
                    <span className="feature-conf">
                      <span className="conf-bar"><span style={{ width: `${f.node.confidence * 100}%` }} /></span>
                      <span className="conf">{f.node.confidence.toFixed(2)}</span>
                    </span>
                    {f.gaps > 0
                      ? <span className="gap-tag" title="경로 위 노드 중 테스트가 커버하지 않는 수"><Icon name="report" />테스트 공백 {f.gaps}</span>
                      : <span className="muted gap-ok"><Icon name="check_circle" />테스트 공백 없음</span>}
                  </div>
                  <div className="muted feature-sub">
                    {f.sharedTable
                      ? <>변경 지점 {f.changed} · 공유 테이블 <b>{f.sharedTable}</b> · 코드 호출 연결 없음</>
                      : <>변경 지점 {f.changed} · 호출 {f.node.evidencePath.length - 1}단계</>}
                  </div>
                </li>
                {active && <li className="inline-evidence"><EvidencePath target={f.node} nodes={nodes} /></li>}
              </Fragment>
            );
          })}
        </ul>
      )}
      {unattached.length > 0 && (
        <p className="muted unattached">
          기능에 연결되지 않은 영향 {unattached.length}건 (배치·내부 유틸·테스트 코드 등){' '}
          <button className="link inline" onClick={() => scrollToId('sec-CODE_IMPACT')}>상세 목록<Icon name="arrow_downward" /></button>
        </p>
      )}
    </section>
  );
}

type SortKey = 'conf' | 'type' | 'name' | 'loc';
const PAGE = 50;

/**
 * 노드 단위 목록. 머리글을 누르면 정렬, 50건씩 더 보기 (3차 UI 개선 — 저장소 B 처럼 영향 노드가 수백 건일 때).
 */
function ImpactTable({ kind, rows, nodes, selected, onSelect }: {
  kind: Kind; rows: Impacted[]; nodes: Map<string, GraphNode>;
  selected?: Impacted; onSelect: (n: Impacted) => void;
}) {
  const [sort, setSort] = useState<{ key: SortKey; desc: boolean }>({ key: 'conf', desc: true });
  const [limit, setLimit] = useState(PAGE);
  const sorted = useMemo(() => {
    const value = (n: Impacted): string | number =>
      sort.key === 'conf' ? n.confidence
        : sort.key === 'type' ? n.nodeType
          : sort.key === 'name' ? displayName(n.nodeKey, n.name, nodes).toLowerCase()
            : (location(n.nodeKey, nodes) ?? '').toLowerCase();
    return [...rows].sort((a, b) => {
      const va = value(a), vb = value(b);
      const c = va < vb ? -1 : va > vb ? 1 : 0;
      return sort.desc ? -c : c;
    });
  }, [rows, sort, nodes]);
  const head = (key: SortKey, label: string, style?: React.CSSProperties) => (
    <th style={style} className="sortable" aria-sort={sort.key === key ? (sort.desc ? 'descending' : 'ascending') : 'none'}
        onClick={() => setSort({ key, desc: sort.key === key ? !sort.desc : key === 'conf' })}>
      {label}{sort.key === key && <Icon name={sort.desc ? 'arrow_downward' : 'arrow_upward'} className="sort-icon" />}
    </th>
  );

  return (
    <section className="panel" id={`sec-${kind}`}>
      <h3>
        <span className={`kind-tag kind-${kind}`}>{KIND_LABEL[kind]}</span> {rows.length}건
        <span className="muted hint">{KIND_HINT[kind]}</span>
      </h3>
      {rows.length === 0 ? <p className="muted empty">해당 없음</p> : (
        <>
          <table className="list">
            <thead><tr>{head('conf', '신뢰도', { width: 120 })}{head('type', '유형', { width: 84 })}{head('name', '대상')}{head('loc', '위치', { width: '28%' })}</tr></thead>
            <tbody>
              {sorted.slice(0, limit).map((n) => {
                const active = selected?.nodeKey === n.nodeKey;
                return (
                  <Fragment key={n.nodeKey}>
                    <tr className={active ? 'selected' : ''} onClick={() => onSelect(n)}>
                      <td>
                        <div className="conf-bar"><span style={{ width: `${n.confidence * 100}%` }} /></div>
                        <span className="conf">{n.confidence.toFixed(2)}</span>
                      </td>
                      <td><span className="type-tag">{n.nodeType}</span></td>
                      <td className="name">{displayName(n.nodeKey, n.name, nodes)}</td>
                      <td className="muted">{location(n.nodeKey, nodes)}</td>
                    </tr>
                    {/* 좁은 화면에서는 옆 패널이 목록 아래로 밀리므로, 고른 행 바로 아래에 경로를 펼친다 */}
                    {active && <tr className="inline-evidence"><td colSpan={4}><EvidencePath target={n} nodes={nodes} /></td></tr>}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
          {sorted.length > limit && (
            <div className="more">
              <button className="btn" onClick={() => setLimit(limit + PAGE)}><Icon name="expand_more" />더 보기 ({limit} / {sorted.length})</button>
              <button className="link inline" onClick={() => setLimit(sorted.length)}>모두 펼치기</button>
            </div>
          )}
        </>
      )}
    </section>
  );
}

export function ImpactReport({ out, nodes, analysisId, onNavigate }: {
  out: AnalysisOutput; nodes: Map<string, GraphNode>; analysisId?: number; onNavigate?: (tab: 'changes' | 'tests') => void;
}) {
  // 보기 필터 : 최소 신뢰도, 데이터 결합 상위 N 개 공유 SQL (0 = 전체). 분석을 다시 돌리지 않고 화면에서만 거른다.
  const [minConf, setMinConf] = useState(0.15);
  const [topN, setTopN] = useState(0);
  const [query, setQuery] = useState('');
  const matches = (n: Impacted) => {
    const q = query.trim().toLowerCase();
    if (!q) return true;
    return [displayName(n.nodeKey, n.name, nodes), location(n.nodeKey, nodes) ?? '', n.nodeKey].some((t) => t.toLowerCase().includes(q));
  };
  const allCode = useMemo(() => byKind(out, 'CODE_IMPACT'), [out]);
  const allCoupled = useMemo(() => byKind(out, 'DATA_COUPLED'), [out]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const code = useMemo(() => allCode.filter((n) => n.confidence >= minConf && matches(n)), [allCode, minConf, query]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const coupled = useMemo(() => limitCoupled(allCoupled.filter((n) => n.confidence >= minConf), topN).filter(matches), [allCoupled, minConf, topN, query]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const footprint = useMemo(() => byKind(out, 'DATA_FOOTPRINT').filter(matches), [out, query]);
  const visible = useMemo(() => [...code, ...coupled], [code, coupled]);
  const { unit, features, unattached } = useFeatures(out, nodes, visible);
  const filtered = code.length < allCode.length || coupled.length < allCoupled.length;
  const [selected, setSelected] = useState<Impacted | undefined>(features[0]?.node ?? coupled[0] ?? code[0]);
  const risk = out.risk;
  const s = out.impact?.stats;

  // 결과가 비었을 때도 이유(없는 브랜치 등)가 보이도록 경고는 맨 먼저 그린다
  const warnings = out.warnings.length > 0 && (
    <details className="banner muted warnings" open={!out.impact}>
      <summary><Icon name="info" />분석 경고 {out.warnings.length}건 — 해석하지 못한 구간은 결과에서 제외되었습니다 <span className="link inline">자세히<Icon name="expand_more" /></span></summary>
      <ul>{out.warnings.map((w, i) => <li key={i}>{w}</li>)}</ul>
    </details>
  );
  if (!out.impact) {
    return (
      <div className="report">
        {warnings}
        <p className="muted">영향 분석 결과가 없습니다. Base 와 Compare 사이에 바뀐 선언이 없거나, 위 경고 때문에 비교하지 못했습니다.</p>
      </div>
    );
  }

  const coupledFeatures = features.filter((f) => f.node.kind === 'DATA_COUPLED').length;
  return (
    <div className="report">
      <div className="cards cards-5">
        <Card label="변경 파일" icon="description" value={out.changes?.files.length ?? 0} sub={`변경 심볼 ${out.changes?.symbols.length ?? 0}`}
              onClick={onNavigate && (() => onNavigate('changes'))} />
        <Card label="영향 기능" icon="widgets" value={features.length} sub={unit === 'SCREEN' ? '화면' : 'API (화면 없음)'}
              onClick={() => scrollToId('sec-features')} />
        <Card label="영향 코드" icon="code" value={code.length} sub={code.length < allCode.length ? `전체 ${allCode.length} 중` : '재테스트 대상'} onClick={() => scrollToId('sec-CODE_IMPACT')} />
        <Card label="데이터 결합" icon="dataset_linked" value={coupled.length} sub={coupled.length < allCoupled.length ? `전체 ${allCoupled.length} 중` : `쓰기 테이블 ${s?.writtenTables ?? 0}`} tone={coupled.length ? 'warn' : ''}
              onClick={() => scrollToId('sec-DATA_COUPLED')} />
        <Card label="위험도" icon="speed" value={risk ? `${risk.level} ${risk.total.toFixed(1)}` : '-'} sub="/ 100 · 우선순위 지표" tone={`risk risk-${risk?.level}`}
              onClick={risk ? () => scrollToId('sec-risk') : undefined} />
      </div>

      {!!s?.dataCoupled && (
        <div className="banner caution">
          <Icon name="warning" />코드 호출로 연결되지 않았지만 같은 테이블을 쓰는 대상 {s.dataCoupled}건이 추가로 영향받을 수 있습니다
          {coupledFeatures > 0 && ` (기능 ${coupledFeatures}건)`}.
        </div>
      )}
      {s?.truncated && <div className="banner"><Icon name="content_cut" />탐색 상한에 도달하여 결과 일부가 잘렸습니다.</div>}
      {warnings}

      <div className="view-filter">
        <span className="search-wrap"><Icon name="search" /><input type="search" className="search" placeholder="이름 · 파일 검색" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="영향 대상 검색" /></span>
        <label>최소 신뢰도
          <input type="range" min={0.15} max={0.95} step={0.05} value={minConf} onChange={(e) => setMinConf(Number(e.target.value))} />
          <span className="conf">{minConf.toFixed(2)}</span>
        </label>
        <div className="field" title="같은 테이블을 쓰는 SQL 중 신뢰도 상위 N 개에서 이어진 대상만 표시">
          데이터 결합
          <Dropdown label="데이터 결합 범위" value={topN} onChange={setTopN}
                    options={[{ value: 0, label: '전체' }, ...[1, 3, 5, 10].map((n) => ({ value: n, label: `공유 SQL 상위 ${n}개` }))]} />
        </div>
        {filtered
          ? <span className="muted">숨긴 대상 {allCode.length + allCoupled.length - code.length - coupled.length}건 <button className="link inline" onClick={() => { setMinConf(0.15); setTopN(0); setQuery(''); }}><Icon name="filter_alt_off" />모두 보기</button></span>
          : null}
      </div>

      <div className="report-body">
        <div className="report-main">
          <FeatureList unit={unit} features={features} unattached={unattached} selected={selected} onSelect={setSelected} nodes={nodes} />
          {/* 위험도는 본문과 함께 스크롤한다. 오른쪽 패널은 증거 경로만 두고 따라오게 한다 (좌우가 따로 스크롤되던 문제) */}
          {risk && <RiskPanel risk={risk} analysisId={analysisId} onTests={onNavigate && (() => onNavigate('tests'))} />}
          <h4 className="section-title">상세 목록 <span className="muted hint">노드 단위</span></h4>
          <ImpactTable kind="CODE_IMPACT" rows={code} nodes={nodes} selected={selected} onSelect={setSelected} />
          <ImpactTable kind="DATA_COUPLED" rows={coupled} nodes={nodes} selected={selected} onSelect={setSelected} />
          <ImpactTable kind="DATA_FOOTPRINT" rows={footprint} nodes={nodes} selected={selected} onSelect={setSelected} />
        </div>
        <aside className="report-side">
          <section className="panel side-evidence">
            <h3><Icon name="route" />증거 경로 <span className="muted hint">왜 영향받는가</span></h3>
            {selected && <EvidencePath target={selected} nodes={nodes} />}
          </section>
        </aside>
      </div>
    </div>
  );
}

/**
 * 위험도 상세 + 가중치 조정 (docs/10 10.2 [가중치 조정], API 9.7).
 * 하위 점수는 저장되어 있으므로 가중치만 바꿔 총점을 다시 낸다. 저장하지 않는다.
 * 서버 분석이면 API 로, 예제·파일이면 같은 식으로 화면에서 계산한다.
 */
function RiskPanel({ risk, analysisId, onTests }: { risk: RiskScore; analysisId?: number; onTests?: () => void }) {
  const [tuning, setTuning] = useState(false);
  const [weights, setWeights] = useState<Record<string, number>>(risk.weights);
  const [result, setResult] = useState<{ total: number; level: string } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const names = risk.subScores.map((x) => x.name);
  const sum = names.reduce((n, k) => n + (weights[k] ?? 0), 0);
  const normalized: Record<string, number> = Object.fromEntries(names.map((k) => [k, sum ? (weights[k] ?? 0) / sum : 0]));

  const apply = async () => {
    setError(null);
    // 서버는 합이 정확히 1 이어야 받는다. 반올림 오차는 마지막 항목에 몰아 준다.
    const rounded: Record<string, number> = Object.fromEntries(names.map((k) => [k, Math.round(normalized[k] * 1000) / 1000]));
    const last = names[names.length - 1];
    const drift = 1 - names.reduce((n, k) => n + rounded[k], 0);
    rounded[last] = Math.round((rounded[last] + drift) * 1000) / 1000;
    if (analysisId == null) {
      const total = combineRisk(risk.subScores, rounded);
      setResult({ total, level: riskLevel(total) });
      return;
    }
    try {
      const r = await recalculateRisk(analysisId, rounded);
      setResult({ total: r.total, level: r.level });
    } catch (e) {
      setError(e instanceof ApiError ? e.message : String(e));
    }
  };
  const reset = () => { setWeights(risk.weights); setResult(null); setError(null); };

  return (
    <section className="panel" id="sec-risk">
      <h3>
        <Icon name="speed" />위험도 상세
        <button className="link inline tune-toggle" onClick={() => setTuning(!tuning)}><Icon name={tuning ? 'close' : 'tune'} />{tuning ? '닫기' : '가중치 조정'}</button>
      </h3>
      {risk.subScores.map((sub) => (
        <div key={sub.name} className="sub-score">
          <span className="sub-label">{SUB_LABEL[sub.name] ?? sub.name}</span>
          <div className="bar"><span style={{ width: `${sub.measurable ? sub.value : 0}%` }} /></div>
          <span className="sub-value">{sub.measurable ? sub.value.toFixed(1) : '측정 불가'}</span>
          <span className="muted sub-weight">×{(tuning ? normalized[sub.name] : risk.weights[sub.name])?.toFixed(2)}</span>
          {tuning && (
            <input className="weight-slider" type="range" min={0} max={0.5} step={0.01} value={weights[sub.name] ?? 0}
                   disabled={!sub.measurable} aria-label={`${SUB_LABEL[sub.name] ?? sub.name} 가중치`}
                   onChange={(e) => { setWeights({ ...weights, [sub.name]: Number(e.target.value) }); setResult(null); }} />
          )}
          {sub.note && <div className="muted sub-note">{sub.note}</div>}
        </div>
      ))}
      {tuning && (
        <div className="tune-box">
          <p className="muted hint">가중치는 합이 1 이 되도록 자동으로 맞춥니다. 측정 불가 항목은 계산에서 빠집니다. 결과는 저장하지 않습니다.</p>
          <div className="tune-actions">
            <button className="btn btn-primary" onClick={apply}><Icon name="calculate" />다시 계산</button>
            <button className="btn" onClick={reset}><Icon name="restart_alt" />기본값</button>
            {result && (
              <span className="tune-result">
                <span className={`risk-chip risk-${result.level}`}>{result.level} {result.total.toFixed(1)}</span>
                <span className="muted"> (원래 {risk.level} {risk.total.toFixed(1)}, {result.total - risk.total >= 0 ? '+' : ''}{(result.total - risk.total).toFixed(1)})</span>
              </span>
            )}
          </div>
          {error && <div className="banner warn">{error}</div>}
        </div>
      )}
      <h4>주요 요인</h4>
      <ul className="contributors">
        {risk.contributors.map((c) => (
          <li key={c.factor}><span>{c.factor}</span><span className="muted">{c.value}</span><span>기여 {c.impact.toFixed(1)}</span></li>
        ))}
      </ul>
    </section>
  );
}
