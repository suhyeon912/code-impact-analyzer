import { ScoreRow, TuneBox } from './ReportParts';
import { SortTh, Table, Row } from './Table';
import { ConfBar } from './Charts';
import { Fragment, useMemo, useState } from 'react';
import { KIND_HINT, KIND_LABEL, byKind, combineRisk, displayName, limitCoupled, location, riskLevel } from '../model';
import { ApiError, recalculateRisk } from '../api';
import { EvidencePath } from './EvidencePath';
import { Icon } from './Icon';
import { LoadMore } from './Nav';
import { Panel, StatCard, ListCards, ListCard, ListCardDetail } from './Surface';
import { Banner, Disclosure } from './Feedback';
import { KindTag, RiskChip, TypeTag, GapTag } from './Tags';
import { Slider } from './Choice';
import { Button, LinkButton } from './Button';
import { SearchField } from './SearchField';
import { Dropdown } from './Dropdown';
import type { AnalysisOutput, GraphNode, Impacted, Kind } from '../types';
import type { RiskScore } from '../types';

const SUB_LABEL: Record<string, string> = {
  change: '변경 규모', dependency: '의존 범위', data: '데이터 영향', api: 'API 계약', test: '테스트 부재',
};

/** 화면 안 다른 위치로 이동 (docs/10 10.1 "모든 수치는 근거로 이동 가능해야 한다"). */
function scrollToId(id: string) {
  document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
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
    <Panel id="sec-features">
      <h3>
        <Icon name="widgets" />영향받는 기능 {features.length}건
        <span className="muted hint">
          {unit === 'SCREEN' ? '영향이 닿은 화면' : '화면이 없어 API 단위로 묶음'}
        </span>
      </h3>
      {features.length === 0 ? <p className="muted empty">화면이나 API 까지 이어진 영향이 없습니다.</p> : (
        <ListCards>
          {features.map((f) => {
            const active = selected?.nodeKey === f.node.nodeKey;
            return (
              <Fragment key={f.node.nodeKey}>
                <ListCard selected={active} onSelect={() => onSelect(f.node)}
                          title={displayName(f.node.nodeKey, f.node.name, nodes)}
                          meta={<>
                            {f.node.kind === 'DATA_COUPLED' && <KindTag kind="DATA_COUPLED"><Icon name="link" />데이터 결합</KindTag>}
                            <ConfBar value={f.node.confidence} />
                            <GapTag gaps={f.gaps} />
                          </>}
                          sub={f.sharedTable
                            ? <>변경 지점 {f.changed} · 공유 테이블 <b>{f.sharedTable}</b> · 코드 호출 연결 없음</>
                            : <>변경 지점 {f.changed} · 호출 {f.node.evidencePath.length - 1}단계</>} />
                {active && <ListCardDetail><EvidencePath target={f.node} nodes={nodes} /></ListCardDetail>}
              </Fragment>
            );
          })}
        </ListCards>
      )}
      {unattached.length > 0 && (
        <p className="muted unattached">
          기능에 연결되지 않은 영향 {unattached.length}건 (배치·내부 유틸·테스트 코드 등){' '}
          <LinkButton inline iconEnd="arrow_downward" onClick={() => scrollToId('sec-CODE_IMPACT')}>상세 목록</LinkButton>
        </p>
      )}
    </Panel>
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
    <SortTh label={label} style={style} active={sort.key === key} desc={sort.desc}
            onClick={() => setSort({ key, desc: sort.key === key ? !sort.desc : key === 'conf' })} />
  );

  return (
    <Panel id={`sec-${kind}`}>
      <h3>
        <KindTag kind={kind} /> {rows.length}건
        <span className="muted hint">{KIND_HINT[kind]}</span>
      </h3>
      {rows.length === 0 ? <p className="muted empty">해당 없음</p> : (
        <>
          <Table head={<>{head('conf', '신뢰도', { width: 120 })}{head('type', '유형', { width: 84 })}{head('name', '대상')}{head('loc', '위치', { width: '28%' })}</>}>
              {sorted.slice(0, limit).map((n) => {
                const active = selected?.nodeKey === n.nodeKey;
                return (
                  <Fragment key={n.nodeKey}>
                    <Row selected={active} onOpen={() => onSelect(n)}>
                      <td><ConfBar value={n.confidence} className="conf-cell" /></td>
                      <td><TypeTag>{n.nodeType}</TypeTag></td>
                      <td className="name">{displayName(n.nodeKey, n.name, nodes)}</td>
                      <td className="muted">{location(n.nodeKey, nodes)}</td>
                    </Row>
                    {/* 좁은 화면에서는 옆 패널이 목록 아래로 밀리므로, 고른 행 바로 아래에 경로를 펼친다 */}
                    {active && <Row className="inline-evidence"><td colSpan={4}><EvidencePath target={n} nodes={nodes} /></td></Row>}
                  </Fragment>
                );
              })}
            </Table>
          <LoadMore shown={limit} total={sorted.length} onMore={() => setLimit(limit + PAGE)} onAll={() => setLimit(sorted.length)} />
        </>
      )}
    </Panel>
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
    <Disclosure className="warnings" icon="info" defaultOpen={!out.impact}
                summary={<>분석 경고 {out.warnings.length}건 — 해석하지 못한 구간은 결과에서 제외되었습니다</>}>
      <ul>{out.warnings.map((w, i) => <li key={i}>{w}</li>)}</ul>
    </Disclosure>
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
        <StatCard label="변경 파일" icon="description" value={out.changes?.files.length ?? 0} sub={`변경 심볼 ${out.changes?.symbols.length ?? 0}`}
              onClick={onNavigate && (() => onNavigate('changes'))} />
        <StatCard label="영향 기능" icon="widgets" value={features.length} sub={unit === 'SCREEN' ? '화면' : 'API (화면 없음)'}
              onClick={() => scrollToId('sec-features')} />
        <StatCard label="영향 코드" icon="code" value={code.length} sub={code.length < allCode.length ? `전체 ${allCode.length} 중` : '재테스트 대상'} onClick={() => scrollToId('sec-CODE_IMPACT')} />
        <StatCard label="데이터 결합" icon="dataset_linked" value={coupled.length} sub={coupled.length < allCoupled.length ? `전체 ${allCoupled.length} 중` : `쓰기 테이블 ${s?.writtenTables ?? 0}`} tone={coupled.length ? 'warn' : ''}
              onClick={() => scrollToId('sec-DATA_COUPLED')} />
        <StatCard label="위험도" icon="speed" value={risk ? `${risk.level} ${risk.total.toFixed(1)}` : '-'} sub="/ 100 · 우선순위 지표" tone={`risk risk-${risk?.level}`}
              onClick={risk ? () => scrollToId('sec-risk') : undefined} />
      </div>

      {!!s?.dataCoupled && (
        <Banner tone="caution" icon="warning">
          코드 호출로 연결되지 않았지만 같은 테이블을 쓰는 대상 {s.dataCoupled}건이 추가로 영향받을 수 있습니다
          {coupledFeatures > 0 && ` (기능 ${coupledFeatures}건)`}.
        </Banner>
      )}
      {s?.truncated && <Banner icon="content_cut">탐색 상한에 도달하여 결과 일부가 잘렸습니다.</Banner>}
      {warnings}

      <div className="view-filter">
        <SearchField className="vf-search" value={query} onChange={setQuery} placeholder="이름 · 파일 검색" label="영향 대상 검색" />
        <label>최소 신뢰도
          <Slider min={0.15} max={0.95} step={0.05} value={minConf} onChange={setMinConf} />
          <span className="conf">{minConf.toFixed(2)}</span>
        </label>
        <div className="field" title="같은 테이블을 쓰는 SQL 중 신뢰도 상위 N 개에서 이어진 대상만 표시">
          데이터 결합
          <Dropdown label="데이터 결합 범위" value={topN} onChange={setTopN}
                    options={[{ value: 0, label: '전체' }, ...[1, 3, 5, 10].map((n) => ({ value: n, label: `공유 SQL 상위 ${n}개` }))]} />
        </div>
        {filtered
          ? <span className="muted">숨긴 대상 {allCode.length + allCoupled.length - code.length - coupled.length}건 <LinkButton inline icon="filter_alt_off" onClick={() => { setMinConf(0.15); setTopN(0); setQuery(''); }}>모두 보기</LinkButton></span>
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
          <Panel className="side-evidence">
            <h3><Icon name="route" />증거 경로 <span className="muted hint">왜 영향받는가</span></h3>
            {selected && <EvidencePath target={selected} nodes={nodes} />}
          </Panel>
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
    <Panel id="sec-risk">
      <h3>
        <Icon name="speed" />위험도 상세
        <LinkButton inline className="tune-toggle" icon={tuning ? 'close' : 'tune'} onClick={() => setTuning(!tuning)}>{tuning ? '닫기' : '가중치 조정'}</LinkButton>
      </h3>
      {risk.subScores.map((sub) => (
        <ScoreRow key={sub.name} label={SUB_LABEL[sub.name] ?? sub.name} value={sub.value} measurable={sub.measurable} note={sub.note}
                  weight={tuning ? normalized[sub.name] : risk.weights[sub.name]}
                  slider={tuning && (
                    <Slider className="weight-slider" min={0} max={0.5} step={0.01} value={weights[sub.name] ?? 0}
                            disabled={!sub.measurable} label={`${SUB_LABEL[sub.name] ?? sub.name} 가중치`}
                            onChange={(v) => { setWeights({ ...weights, [sub.name]: v }); setResult(null); }} />
                  )} />
      ))}
      {tuning && (
        <TuneBox hint="가중치는 합이 1 이 되도록 자동으로 맞춥니다. 측정 불가 항목은 계산에서 빠집니다. 결과는 저장하지 않습니다."
                 actions={<>
                   <Button variant="primary" icon="calculate" onClick={apply}>다시 계산</Button>
                   <Button icon="restart_alt" onClick={reset}>기본값</Button>
                   {result && (
                     <span className="tune-result">
                       <RiskChip level={result.level} total={result.total} />
                       <span className="muted"> (원래 {risk.level} {risk.total.toFixed(1)}, {result.total - risk.total >= 0 ? '+' : ''}{(result.total - risk.total).toFixed(1)})</span>
                     </span>
                   )}
                 </>}>
          {error && <Banner tone="warn">{error}</Banner>}
        </TuneBox>
      )}
      <h4>주요 요인</h4>
      <ul className="contributors">
        {risk.contributors.map((c) => (
          <li key={c.factor}><span>{c.factor}</span><span className="muted">{c.value}</span><span>기여 {c.impact.toFixed(1)}</span></li>
        ))}
      </ul>
    </Panel>
  );
}
