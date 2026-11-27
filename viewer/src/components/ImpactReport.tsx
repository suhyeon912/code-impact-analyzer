import { ScoreRow, TuneBox } from './ReportParts';
import { SortTh, Table, Row, VirtualTable } from './Table';
import { CONF_HELP, ConfDot } from './Charts';
import { Fragment, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { combineRisk, displayName, limitCoupled, location, riskLevel } from '../model';
import { ApiError, recalculateRisk } from '../api';
import { EvidencePath } from './EvidencePath';
import { Icon } from './Icon';
import { ChipTabs, LoadMore } from './Nav';
import { Panel, StatCard, ListCards, ListCard, ListCardDetail, SelectionBar } from './Surface';
import { Banner, Disclosure, InfoTip } from './Feedback';
import { KindTag, KindDot, RiskChip, GapTag, NameCell, PathStepTag } from './Tags';
import { PanelNote } from './GraphPanel';
import { Slider } from './Choice';
import { Button, LinkButton } from './Button';
import { SearchField } from './SearchField';
import { Dropdown } from './Dropdown';
import { useBreakpoint, useSessionState } from '../viewState';
import { FILTER_DEFAULTS } from '../route';
import type { AnalysisOutput, GraphNode, Impacted, Kind } from '../types';
import type { RiskScore } from '../types';

const SUB_LABEL: Record<string, string> = {
  change: '변경 규모', dependency: '의존 범위', data: '데이터 영향', api: 'API 계약', test: '테스트 부재',
};
const RISK_HELP = '이 변경 전체를 얼마나 조심해야 하는지 (분석마다 하나, 0~100). 요소 점수의 가중 합이며 높을수록 검토 · 테스트를 꼼꼼히. 신뢰도와는 다른 질문이다.';
const KIND_SHORT: Record<Kind, string> = { CHANGED: '변경', CODE_IMPACT: '코드', DATA_COUPLED: '결합', DATA_FOOTPRINT: '발자국' };
const TABLE_KINDS = ['CODE_IMPACT', 'DATA_COUPLED', 'DATA_FOOTPRINT'] as const;
type KindTab = 'ALL' | (typeof TABLE_KINDS)[number];

/** 화면 안 다른 위치로 이동 (docs/10 10.1 "모든 수치는 근거로 이동 가능해야 한다"). */
function scrollToId(id: string) {
  document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}
/** 그 노드의 줄 · 카드가 화면 밖일 때만 가운데로 (이미 보이면 움직이지 않음) */
function revealNode(key: string) {
  const el = document.querySelector<HTMLElement>(`[data-node="${CSS.escape(key)}"]`);
  if (!el) return false;
  const r = el.getBoundingClientRect();
  if (r.top < 64 || r.bottom > window.innerHeight - 24) el.scrollIntoView({ block: 'center' });
  el.classList.remove('flash'); void el.offsetWidth; el.classList.add('flash');
  return true;
}

/**
 * 기능 = 영향이 닿은 화면(SCREEN). 백엔드만 분석해 화면이 없으면 API endpoint 를 기능 단위로 쓴다.
 * 파일·메서드 목록 대신 "어느 기능을 확인하라" 는 지시로 바꾸는 것이 영향 보고의 목적이다 (docs/10 10.2).
 */
interface Feature {
  node: Impacted;
  name: string;
  changed?: string;       // 경로의 시작 (변경 지점)
  sharedTable?: string;   // 데이터 결합이면 공유 테이블
  gaps: number;           // 경로 위 노드 중 테스트가 커버하지 않는 것
}

/** 상세 표 한 줄 : 분석을 열 때 한 번 만든다 (E-3 · 3 — 검색 문자열 · 닿는 기능 · 테스트를 미리) */
interface RowModel {
  n: Impacted;
  name: string;
  loc: string;         // 파일이름:줄
  path: string;        // 전체 경로:줄 (말풍선)
  hay: string;         // 검색용 소문자 (이름 + 경로 + 키)
  feats: string[];     // 닿는 기능
  test: 'gap' | 'ok' | 'none';
}

const PAGE = 50;
const VIRTUAL_FROM = 500;   // 이 수를 넘게 펼치면 보이는 행만 그린다 (E-4 측정 · E-5)

export function ImpactReport({ out, nodes, analysisId, viewKey, selectedKey, onSelect, filters, onFilters, onNavigate }: {
  out: AnalysisOutput; nodes: Map<string, GraphNode>; analysisId?: number;
  /** 탭 안 보기 상태를 저장할 이름 (분석마다 다르게) */
  viewKey: string;
  /** 주소 ?node — 보고 · 그래프 공통 선택 */
  selectedKey?: string; onSelect: (key: string | null) => void;
  /** 주소 ?min · ?cpl — 보고 · 그래프 공통 필터 */
  filters: { min: number; cpl: number }; onFilters: (f: { min?: number; cpl?: number }) => void;
  onNavigate?: (tab: 'changes' | 'tests' | 'graph') => void;
}) {
  const bp = useBreakpoint();
  // 성능 측정 기준점 : 이 분석의 보고가 처음 그려짐
  useEffect(() => { performance.mark('cia:report:ready'); }, []);
  // E-9 : 본문이 1024 로 고정이라 오른쪽 증거 경로 칸을 두지 않는다 (근거는 늘 고른 행 바로 아래)
  const wide = false;
  const store = (k: string) => `cia.view.${viewKey}.report.${k}`;
  const [queryIn, setQuery] = useSessionState(store('q'), '');
  const query = useDeferredValue(queryIn);   // 입력은 바로 보이고 표 그리기만 뒤로 (E-4 · 결론 1)
  const [kindTab, setKindTab] = useSessionState<KindTab>(store('tab'), 'ALL');
  const [sort, setSort] = useSessionState<{ key: 'conf' | 'name' | 'loc'; desc: boolean }>(store('sort'), { key: 'conf', desc: true });
  const [limit, setLimit] = useSessionState(store('limit'), PAGE);
  const [moreFeatures, setMoreFeatures] = useState(false);
  const [pinned, setPinned] = useState<string | null>(null);   // 필터에 가려진 선택을 잠시 표시
  const { min: minConf, cpl: topN } = filters;

  const impacted = out.impact?.nodes ?? [];
  const byKey = useMemo(() => new Map(impacted.map((n) => [n.nodeKey, n])), [impacted]);

  // ── 분석을 열 때 한 번 : 기능 · 줄 모델 · 정렬 순서 ──
  const { unit, allFeatures, rows, order } = useMemo(() => {
    const screens = impacted.filter((n) => n.nodeType === 'SCREEN');
    const u: 'SCREEN' | 'API' = screens.length > 0 ? 'SCREEN' : 'API';
    const entries = u === 'SCREEN' ? screens : impacted.filter((n) => n.nodeType === 'API');
    const gapKeys = new Set((out.testSupport?.gaps ?? []).map((g) => g.nodeKey));
    const feats: Feature[] = entries.map((n) => {
      const table = [...n.evidencePath].reverse().find((s) => s.nodeType === 'TABLE');
      return {
        node: n,
        name: displayName(n.nodeKey, n.name, nodes),
        changed: n.evidencePath[0] ? displayName(n.evidencePath[0].nodeKey, n.evidencePath[0].nodeName, nodes) : undefined,
        sharedTable: n.kind === 'DATA_COUPLED' ? table?.nodeName : undefined,
        gaps: n.evidencePath.filter((s) => gapKeys.has(s.nodeKey)).length,
      };
    }).sort((a, b) => confRank(b.node) - confRank(a.node) || a.name.localeCompare(b.name) || a.node.nodeKey.localeCompare(b.node.nodeKey));
    // 닿는 기능 : 그 노드가 어느 기능의 증거 경로 위에 있나
    const reach = new Map<string, string[]>();
    for (const f of feats) for (const s of f.node.evidencePath) {
      const list = reach.get(s.nodeKey) ?? [];
      if (!list.includes(f.name)) list.push(f.name);
      reach.set(s.nodeKey, list);
    }
    const hasTests = !!out.testSupport;
    const list: RowModel[] = impacted.filter((n) => (TABLE_KINDS as readonly string[]).includes(n.kind)).map((n) => {
      const node = nodes.get(n.nodeKey);
      const name = displayName(n.nodeKey, n.name, nodes);
      const path = node?.filePath ? `${node.filePath}${node.startLine ? `:${node.startLine}` : ''}` : '';
      const isFeature = entries.includes(n);
      return {
        n, name, path,
        loc: location(n.nodeKey, nodes) ?? '',
        hay: `${name} ${path} ${n.nodeKey}`.toLowerCase(),
        feats: isFeature ? ['(기능 자신)'] : reach.get(n.nodeKey) ?? [],
        // 테스트 : 공백 목록에 있으면 ! · 코드 노드이면서 공백이 아니면 ✓ · 그 밖(SQL · 테이블 · 테스트 자신)은 —
        test: !hasTests || n.nodeType === 'TEST' ? 'none'
          : gapKeys.has(n.nodeKey) ? 'gap'
            : ['METHOD', 'FUNCTION', 'CLASS', 'COMPONENT'].includes(n.nodeType) ? 'ok' : 'none',
      };
    });
    // 정렬 순서는 열 · 방향마다 한 번만 만들고 기억한다 (E-4 · 결론 3).
    // 방향은 첫 기준에만 적용하고, 같은 값끼리의 보조 기준은 어느 열 · 방향에서나 같다 (화면 신뢰도 → 이름 → 노드 키).
    const tie = (a: RowModel, b: RowModel) => confRank(b.n) - confRank(a.n) || byName(a, b);
    const PRIMARY: Record<'conf' | 'name' | 'loc', (a: RowModel, b: RowModel) => number> = {
      conf: (a, b) => confRank(a.n) - confRank(b.n),
      name: (a, b) => a.n.nodeType.localeCompare(b.n.nodeType) || a.name.localeCompare(b.name),
      loc: (a, b) => a.path.localeCompare(b.path, undefined, { numeric: true }),
    };
    const cache = new Map<string, RowModel[]>();
    const ord = (k: 'conf' | 'name' | 'loc', desc: boolean) => {
      const id = `${k}${desc ? '-' : '+'}`;
      let o = cache.get(id);
      if (!o) {
        const sign = desc ? -1 : 1;
        // 위치가 없는 행은 방향과 관계없이 맨 아래
        o = [...list].sort((a, b) => (k === 'loc' ? (a.loc ? 0 : 1) - (b.loc ? 0 : 1) : 0) || sign * PRIMARY[k](a, b) || tie(a, b));
        cache.set(id, o);
      }
      return o;
    };
    return { unit: u, allFeatures: feats, rows: list, order: ord };
  }, [out, nodes, impacted]);

  // 데이터 결합 상위 N 개 공유 SQL (0 = 전체)
  const keepCoupled = useMemo(() => {
    if (!topN) return null;
    const coupled = impacted.filter((n) => n.kind === 'DATA_COUPLED' && n.confidence >= minConf);
    return new Set(limitCoupled(coupled, topN).map((n) => n.nodeKey));
  }, [impacted, minConf, topN]);

  // ── 한 번 훑기 : 필터 · 검색 · 종류별 개수 (E-3 · 3) ──
  const pass = useMemo(() => {
    const q = query.trim().toLowerCase();
    const counts: Record<KindTab, number> = { ALL: 0, CODE_IMPACT: 0, DATA_COUPLED: 0, DATA_FOOTPRINT: 0 };
    const visibleKeys = new Set<string>();
    const base = order(sort.key, sort.desc);
    const list: RowModel[] = [];
    for (const r of base) {
      const k = r.n.kind as KindTab;
      // 발자국(변경 코드가 실행하는 SQL · 테이블)은 신뢰도로 거르지 않는다 (예전과 같음)
      const passFilter = (k === 'DATA_FOOTPRINT' || r.n.confidence >= minConf) && (k !== 'DATA_COUPLED' || !keepCoupled || keepCoupled.has(r.n.nodeKey));
      const passQuery = !q || r.hay.includes(q);
      if ((!passFilter || !passQuery) && r.n.nodeKey !== pinned) continue;
      visibleKeys.add(r.n.nodeKey);
      counts.ALL++; counts[k]++;
      if (kindTab === 'ALL' || kindTab === k) list.push(r);
    }
    return { list, counts, visibleKeys };
  }, [order, sort, query, minConf, keepCoupled, kindTab, pinned]);

  const allCounts = useMemo(() => {
    const c = { CODE_IMPACT: 0, DATA_COUPLED: 0 };
    for (const r of rows) if (r.n.kind === 'CODE_IMPACT' || r.n.kind === 'DATA_COUPLED') c[r.n.kind]++;
    return c;
  }, [rows]);
  const features = useMemo(() => allFeatures.filter((f) => pass.visibleKeys.has(f.node.nodeKey)), [allFeatures, pass]);
  const unattached = pass.list.length && kindTab === 'ALL' ? pass.list.filter((r) => r.feats.length === 0).length : 0;

  // ── 선택 : 주소 ?node 하나. 없으면 첫 기능 (주소는 바꾸지 않음) ──
  const selected = (selectedKey ? byKey.get(selectedKey) : undefined) ?? features[0]?.node ?? pass.list[0]?.n;
  const selKey = selected?.nodeKey;
  const selHidden = !!selKey && !pass.visibleKeys.has(selKey);
  const selOtherTab = !!selKey && !selHidden && kindTab !== 'ALL' && selected!.kind !== kindTab
    && (TABLE_KINDS as readonly string[]).includes(selected!.kind);
  const pick = (key: string) => { setPinned(null); onSelect(key); };

  // 다른 화면(그래프 등)에서 고른 채 들어오면 그 줄까지 한 번만 이동. 경로 단계를 눌렀을 때도 같은 규칙.
  const reveal = useRef<string | null>(selectedKey ?? null);
  useEffect(() => {
    const k = reveal.current;
    if (!k || k !== selKey) return;
    reveal.current = null;
    requestAnimationFrame(() => revealNode(k));
  }, [selKey, pass]);
  const pickFromPath = (key: string) => { reveal.current = key; pick(key); };

  // 폭 기준이 바뀔 때 고른 항목이 화면 속 같은 자리에 남도록 (E-3 · 5)
  const anchor = useRef<{ key: string; top: number } | null>(null);
  useEffect(() => {
    const save = () => {
      if (!selKey) return;
      const el = document.querySelector<HTMLElement>(`[data-node="${CSS.escape(selKey)}"]`);
      const top = el?.getBoundingClientRect().top;
      anchor.current = top != null && top > 0 && top < window.innerHeight ? { key: selKey, top } : null;
    };
    save();
    window.addEventListener('scroll', save, { passive: true });
    return () => window.removeEventListener('scroll', save);
  }, [selKey]);
  const prevBp = useRef(bp);
  useLayoutEffect(() => {
    if (prevBp.current === bp) return;
    prevBp.current = bp;
    const a = anchor.current;
    const el = a && document.querySelector<HTMLElement>(`[data-node="${CSS.escape(a.key)}"]`);
    if (a && el) window.scrollBy(0, el.getBoundingClientRect().top - a.top);
  }, [bp]);

  // 좁은 화면 : 펼친 경로가 화면 밖이면 아래 고정 띠
  const [inlineOff, setInlineOff] = useState(false);
  useEffect(() => {
    if (wide || !selKey) { setInlineOff(false); return; }
    const el = document.querySelector('.inline-evidence');
    if (!el) { setInlineOff(false); return; }
    const io = new IntersectionObserver(([e]) => setInlineOff(!e.isIntersecting));
    io.observe(el);
    return () => io.disconnect();
  }, [wide, selKey, pass, limit, bp]);

  const risk = out.risk;
  const s = out.impact?.stats;
  const tests = out.testSupport;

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

  const codeCount = pass.counts.CODE_IMPACT, coupledCount = pass.counts.DATA_COUPLED;
  const filtered = minConf !== FILTER_DEFAULTS.min || topN !== FILTER_DEFAULTS.cpl || !!queryIn;
  const hiddenCount = rows.length - pass.counts.ALL;
  const pathGaps = (n: Impacted) => {
    const gapKeys = new Set((tests?.gaps ?? []).map((g) => g.nodeKey));
    return n.evidencePath.filter((st) => gapKeys.has(st.nodeKey)).length;
  };
  // 고른 대상의 증거 경로 위 노드 → 단계 번호 (상세 목록에 「경로 n」 으로 표시, 고른 대상 자신은 빼고)
  const pathSteps = useMemo(() => {
    const m = new Map<string, number[]>();
    selected?.evidencePath.forEach((st, i) => {
      if (st.nodeKey === selected.nodeKey) return;
      m.set(st.nodeKey, [...(m.get(st.nodeKey) ?? []), i + 1]);
    });
    return m;
  }, [selected]);
  const evidence = (n: Impacted, compact: boolean) => (
    <EvidencePath target={n} nodes={nodes} compact={compact} onStep={pickFromPath} canSelect={(k) => byKey.has(k)}
                  footer={(
                    <div className="evidence-foot">
                      {tests && <span className="ef-tests"><b>이 경로의 테스트</b> 공백 {pathGaps(n)}
                        {onNavigate && <LinkButton inline iconEnd="arrow_forward" onClick={() => onNavigate('tests')}>테스트 지원</LinkButton>}</span>}
                      {onNavigate && <LinkButton inline icon="account_tree" onClick={() => onNavigate('graph')}>의존 그래프에서 보기</LinkButton>}
                    </div>
                  )} />
  );

  return (
    <div className="report">
      <SummaryRow risk={risk} features={features.length} unit={unit} code={codeCount} codeAll={allCounts.CODE_IMPACT}
                  coupled={coupledCount} coupledAll={allCounts.DATA_COUPLED} writtenTables={s?.writtenTables ?? 0}
                  files={out.changes?.files.length ?? 0} symbols={out.changes?.symbols.length ?? 0}
                  tests={tests ? { run: tests.existingTests.length, gaps: tests.gaps.length } : undefined}
                  onNavigate={onNavigate} />

      {s?.truncated && <Banner icon="content_cut">탐색 상한에 도달하여 결과 일부가 잘렸습니다.</Banner>}
      {warnings}

      <div className="report-body">
        <div className="report-main">
          <div className="view-filter">
            <SearchField className="vf-search" value={queryIn} onChange={setQuery} placeholder="이름 · 파일 검색" label="영향 대상 검색" />
            <label>최소 신뢰도
              <Slider min={0.15} max={0.95} step={0.05} value={minConf} onChange={(v) => onFilters({ min: v })} />
              <span className="conf">{minConf.toFixed(2)}</span>
            </label>
            <div className="field" title="같은 테이블을 쓰는 SQL 중 신뢰도 상위 N 개에서 이어진 대상만 표시">
              데이터 결합
              <Dropdown label="데이터 결합 범위" value={topN} onChange={(v) => onFilters({ cpl: v })}
                        options={[{ value: 0, label: '전체' }, ...[1, 3, 5, 10].map((n) => ({ value: n, label: `공유 SQL 상위 ${n}개` }))]} />
            </div>
            {filtered && hiddenCount > 0
              ? <span className="muted">숨긴 대상 {hiddenCount}건 <LinkButton inline icon="filter_alt_off" onClick={() => { onFilters({ ...FILTER_DEFAULTS }); setQuery(''); }}>기본값으로</LinkButton></span>
              : null}
          </div>

          <FeatureList unit={unit} features={features} more={moreFeatures} onMore={() => setMoreFeatures(true)}
                       selectedKey={selKey} onSelect={pick} inline={!wide} evidence={(n) => evidence(n, true)} />

          <Panel id="sec-list" className="detail-list" state={`${query}|${minConf}|${topN}|${kindTab}|${sort.key}${sort.desc ? '-' : '+'}|${limit}`}>
            <h3><Icon name="list" />상세 목록 <span className="muted hint">노드 단위 · 행을 누르면 {wide ? '오른쪽' : '바로 아래'} 증거 경로가 그 대상으로</span></h3>
            <div className="dl-tabs">
              <ChipTabs label="영향 종류" value={kindTab} onChange={(v) => { setKindTab(v); setLimit(PAGE); }}
                        tabs={[{ value: 'ALL' as KindTab, label: '전체', count: pass.counts.ALL },
                               ...TABLE_KINDS.map((k) => ({ value: k as KindTab, label: <KindDot kind={k} />, count: pass.counts[k] }))]} />
            </div>
            {selHidden && (
              <PanelNote icon="filter_alt_off">고른 대상 <b>{displayName(selected!.nodeKey, selected!.name, nodes)}</b> 이 지금 필터에서 숨겨져 있습니다. <LinkButton inline onClick={() => setPinned(selKey!)}>잠시 표시</LinkButton></PanelNote>
            )}
            {selOtherTab && (
              <PanelNote icon="tab">고른 대상은 <b>{KIND_SHORT[selected!.kind]}</b> 탭에 있습니다. <LinkButton inline onClick={() => setKindTab(selected!.kind as KindTab)}>그 탭에서 보기</LinkButton></PanelNote>
            )}
            {unattached > 0 && bp === 'mobile' && <p className="muted hint dl-unattached">기능에 연결되지 않은 영향 {unattached}건 — 「닿는 기능」 이 — 인 행 (배치 · 내부 유틸 · 테스트 코드 등)</p>}
            <DetailList rows={pass.list} limit={limit} setLimit={setLimit} sort={sort} setSort={setSort}
                        mobile={bp === 'mobile'} selectedKey={selKey} onSelect={pick} inline={!wide} pathSteps={pathSteps} unattached={unattached}
                        evidence={(n) => evidence(n, true)} />
          </Panel>

          {risk && <RiskPanel risk={risk} analysisId={analysisId} />}
        </div>
        {wide && (
          <aside className="report-side">
            <Panel className="side-evidence">
              <h3><Icon name="route" />증거 경로 <span className="muted hint">왜 영향받는가</span></h3>
              {selected ? evidence(selected, true) : <p className="muted">기능이나 상세 목록의 행을 고르면 근거가 보입니다.</p>}
            </Panel>
          </aside>
        )}
      </div>

      {!wide && selected && inlineOff && (
        <SelectionBar onJump={() => revealNode(selected.nodeKey)} onClear={() => onSelect(null)}>
          <b>{displayName(selected.nodeKey, selected.name, nodes)}</b> {selected.confidence.toFixed(2)}
        </SelectionBar>
      )}
    </div>
  );
}

/** 요약 줄 (E-2 · 1 · 2) : 위험도 판정 카드 + 숫자 카드 5 개 */
function SummaryRow({ risk, features, unit, code, codeAll, coupled, coupledAll, writtenTables, files, symbols, tests, onNavigate }: {
  risk: RiskScore | null; features: number; unit: 'SCREEN' | 'API';
  code: number; codeAll: number; coupled: number; coupledAll: number; writtenTables: number;
  files: number; symbols: number; tests?: { run: number; gaps: number };
  onNavigate?: (tab: 'changes' | 'tests' | 'graph') => void;
}) {
  const ranked = risk ? rankSubScores(risk) : [];
  return (
    <div className="cards summary">
      <StatCard variant="verdict" label="위험도" icon="speed" tone={risk ? `risk risk-${risk.level}` : ''}
                info={<><InfoTip text={RISK_HELP} className="tip-l" />{risk && <LinkButton inline iconEnd="arrow_downward" className="vw-more" onClick={() => scrollToId('sec-risk')}>상세</LinkButton>}</>}
                value={risk ? <>{risk.total.toFixed(1)}<span className="verdict-level">{risk.level}</span><span className="verdict-of">이 변경 전체 · 100 중</span></> : '-'}>
        {risk && (
          <>
            <div className="verdict-scale" aria-label={`0~100 중 ${risk.total.toFixed(1)}`}>
              {[['LOW', 30], ['MEDIUM', 30], ['HIGH', 20], ['CRITICAL', 20]].map(([lv, w]) => (
                <i key={lv} className={lv === risk.level ? `on risk-${lv}` : ''} style={{ flexGrow: w as number }} />
              ))}
              <span className="pin" style={{ left: `${Math.min(100, Math.max(0, risk.total))}%` }} />
            </div>
            <div className="verdict-ticks"><span style={{ flexGrow: 30 }}>LOW 0</span><span style={{ flexGrow: 30 }}>MEDIUM 30</span><span style={{ flexGrow: 20 }}>HIGH 60</span><span style={{ flexGrow: 20 }}>CRITICAL 80</span></div>
            {ranked[0] && (
              <div className="verdict-why">
                <Icon name="trending_up" />가장 큰 요인 <b>{SUB_LABEL[ranked[0].name] ?? ranked[0].name} +{contribution(ranked[0], risk.weights).toFixed(1)}</b>
                {ranked[1] && <span className="muted vw-next">그다음 {SUB_LABEL[ranked[1].name] ?? ranked[1].name} +{contribution(ranked[1], risk.weights).toFixed(1)}</span>}
              </div>
            )}
          </>
        )}
      </StatCard>
      <StatCard label="영향 기능" icon="widgets" value={features} sub={unit === 'SCREEN' ? '화면' : 'API (화면 없음)'}
                onClick={() => scrollToId('sec-features')} />
      <StatCard label="영향 코드" icon="code" value={code} sub={code < codeAll ? `전체 ${codeAll} 중` : '재테스트 대상'} onClick={() => scrollToId('sec-list')} />
      <StatCard label="데이터 결합" icon="dataset_linked" value={coupled} tone={coupled ? 'warn' : ''} onClick={() => scrollToId('sec-list')}
                sub={`${coupled < coupledAll ? `전체 ${coupledAll} 중` : `쓰기 테이블 ${writtenTables}`} · 같은 테이블을 써서 함께 영향받을 수 있음`} />
      <StatCard label="변경 파일" icon="description" value={<>{files}<small>심볼 {symbols}</small></>} sub={`변경 심볼 ${symbols}`}
                onClick={onNavigate && (() => onNavigate('changes'))} />
      <StatCard label="다시 돌릴 테스트" icon="fact_check" tone="tests" value={tests ? <>{tests.run}<small>공백 {tests.gaps}</small></> : '-'}
                sub="재실행 권장 · 공백 = 테스트 없는 영향 노드"
                onClick={tests && onNavigate ? () => onNavigate('tests') : undefined} />
    </div>
  );
}

/** 상세 목록 신뢰도 열 ⓘ : 신뢰도 뜻 + 표 읽는 법 (예전 범례 줄을 여기로 모음) */
const LIST_CONF_HELP = `${CONF_HELP}

행 왼쪽 띠 = 영향 종류 (탭의 색 점과 같은 색) · 「경로 n」 = 고른 대상의 증거 경로에서 n 번째 단계`;

/** 위치 글 (파일:줄) : 파일 이름은 진하게, 줄 번호는 흐리게 */
function LocText({ loc }: { loc: string }) {
  const m = /^(.*?)(:\d+)$/.exec(loc);
  return m ? <><span className="loc-file">{m[1]}</span><span className="loc-line">{m[2]}</span></> : <span className="loc-file">{loc}</span>;
}

/** 정렬용 신뢰도 = 화면에 보이는 두 자리. 0.9999 와 0.9975 처럼 둘 다 1.00 으로 보이면 같은 값으로 보고 보조 기준(이름)을 쓴다 */
const confRank = (n: Impacted) => Math.round(n.confidence * 100);
const byName = (a: RowModel, b: RowModel) => a.name.localeCompare(b.name) || a.n.nodeKey.localeCompare(b.n.nodeKey);

/** 위험도 요소 하나가 총점에 더한 몫 (점수 × 가중치). 측정 불가는 계산에서 빠진다 */
const contribution = (s: RiskScore['subScores'][number], weights: Record<string, number>) => (s.measurable ? s.value * (weights[s.name] ?? 0) : 0);

/** 위험도 요소를 기여 큰 순서로. 측정 불가는 맨 아래, 같은 기여는 점수 순 */
function rankSubScores(risk: RiskScore) {
  return [...risk.subScores].sort((a, b) =>
    (b.measurable ? 1 : 0) - (a.measurable ? 1 : 0) || contribution(b, risk.weights) - contribution(a, risk.weights) || b.value - a.value);
}

function FeatureList({ unit, features, more, onMore, selectedKey, onSelect, inline, evidence }: {
  unit: 'SCREEN' | 'API'; features: Feature[]; more: boolean; onMore: () => void;
  selectedKey?: string; onSelect: (key: string) => void; inline: boolean; evidence: (n: Impacted) => ReactNode;
}) {
  const SHOW = 6;
  // 고른 기능이 접힌 쪽에 있으면 그것까지 보인다
  const selIdx = features.findIndex((f) => f.node.nodeKey === selectedKey);
  const shown = more ? features : features.slice(0, Math.max(SHOW, selIdx + 1));
  return (
    <Panel id="sec-features">
      <h3>
        <Icon name="widgets" />영향받는 기능 {features.length}건
        <span className="muted hint">
          {unit === 'SCREEN' ? '영향이 닿은 화면' : '화면이 없어 API 단위로 묶음'} · 누르면 {inline ? '아래' : '오른쪽'}에 근거
        </span>
      </h3>
      {features.length === 0 ? <p className="muted empty">화면이나 API 까지 이어진 영향이 없습니다.</p> : (
        <ListCards grid>
          {shown.map((f) => {
            const active = selectedKey === f.node.nodeKey;
            return (
              <Fragment key={f.node.nodeKey}>
                <ListCard selected={active} onSelect={() => onSelect(f.node.nodeKey)} nodeKey={f.node.nodeKey}
                          title={<>{f.node.kind === 'DATA_COUPLED' && <KindTag kind="DATA_COUPLED"><Icon name="link" />결합</KindTag>}{f.name}</>}
                          meta={<>
                            <ConfDot value={f.node.confidence} />
                            <GapTag gaps={f.gaps} />
                          </>}
                          sub={f.sharedTable
                            ? <>변경 지점 {f.changed} · 공유 테이블 <b>{f.sharedTable}</b> · 코드 호출 연결 없음</>
                            : <>변경 지점 {f.changed} · 호출 {f.node.evidencePath.length - 1}단계</>} />
                {active && inline && <ListCardDetail>{evidence(f.node)}</ListCardDetail>}
              </Fragment>
            );
          })}
        </ListCards>
      )}
      {!more && features.length > shown.length && (
        <LoadMore shown={shown.length} total={features.length} onMore={onMore} />
      )}
    </Panel>
  );
}

/**
 * 상세 목록 (E-5 · 1) : 신뢰도 · 대상 · 위치 · 닿는 기능 · 테스트 5 열, 종류는 행 왼쪽 띠.
 * 50 행씩 더 보기, 500 행을 넘게 펼치면 보이는 행만 그린다. 768 미만은 접이식 카드.
 */
function DetailList({ rows, limit, setLimit, sort, setSort, mobile, selectedKey, onSelect, inline, pathSteps, unattached, evidence }: {
  rows: RowModel[]; limit: number; setLimit: (n: number) => void;
  sort: { key: 'conf' | 'name' | 'loc'; desc: boolean }; setSort: (s: { key: 'conf' | 'name' | 'loc'; desc: boolean }) => void;
  mobile: boolean; selectedKey?: string; onSelect: (key: string) => void; inline: boolean;
  pathSteps: Map<string, number[]>; unattached: number; evidence: (n: Impacted) => ReactNode;
}) {
  if (rows.length === 0) return <p className="muted empty">조건에 맞는 대상이 없습니다.</p>;
  const shown = Math.min(limit, rows.length);
  const virtual = shown > VIRTUAL_FROM;
  const head = (key: 'conf' | 'name' | 'loc', label: string, dir: [string, string], info?: ReactNode) => (
    <SortTh label={label} active={sort.key === key} desc={sort.desc} dirLabel={dir} info={info}
            onClick={() => setSort({ key, desc: sort.key === key ? !sort.desc : key === 'conf' })} />
  );
  const testCell = (t: RowModel['test']) => t === 'gap'
    ? <td className="t-gap" title="테스트 공백 : 이 노드를 지나는 테스트가 없음">!</td>
    : t === 'ok' ? <td className="t-ok" title="공백 목록에 없음 (테스트가 지나감)">✓</td>
      : <td className="t-none" title="해당 없음 (SQL · 테이블 · 테스트 자신, 또는 테스트 정보 없음)">—</td>;
  const featText = (f: string[]) => (f.length === 0 ? '—' : f.length === 1 ? f[0] : `${f[0]} 외 ${f.length - 1}`);

  if (mobile) {
    // 768 미만 : 닫힌 카드 = 종류 · 이름 · 신뢰도 한 줄, 연 카드(= 선택) = 위치 · 닿는 기능 · 테스트 + 경로
    return (
      <>
        <ListCards>
          {rows.slice(0, shown).map((r) => {
            const active = r.n.nodeKey === selectedKey;
            return (
              <Fragment key={r.n.nodeKey}>
                <ListCard selected={active} onSelect={() => onSelect(r.n.nodeKey)} nodeKey={r.n.nodeKey}
                          title={<NameCell name={r.name} type={r.n.nodeType} title={`${r.name}\n${r.path}`} />}
                          meta={<>{pathSteps.has(r.n.nodeKey) && <PathStepTag steps={pathSteps.get(r.n.nodeKey)!} />}<KindTag kind={r.n.kind}>{KIND_SHORT[r.n.kind]}</KindTag><ConfDot value={r.n.confidence} /></>}
                          sub={<>{r.n.nodeType} · {r.loc || '위치 없음'}<br />닿는 기능 {featText(r.feats)} · 테스트 {r.test === 'gap' ? '공백 !' : r.test === 'ok' ? '✓' : '—'}</>} />
                {active && <ListCardDetail>{evidence(r.n)}</ListCardDetail>}
              </Fragment>
            );
          })}
        </ListCards>
        <LoadMore shown={shown} total={rows.length} onMore={() => setLimit(limit + PAGE)} />
      </>
    );
  }

  const headCells = <>
    {head('conf', '신뢰도', ['높은 순', '낮은 순'], <InfoTip text={LIST_CONF_HELP} className="tip-l" />)}
    {head('name', '대상', ['유형 → 이름 순', '역순'])}
    {head('loc', '위치', ['파일 → 줄 순', '역순'])}
    <th className="c-feat"><span className="th-in">닿는 기능{unattached > 0 && <InfoTip text={`기능에 연결되지 않은 영향 ${unattached}건 — 이 칸이 「—」 인 행 (배치 · 내부 유틸 · 테스트 코드 등)`} />}</span></th>
    <th className="c-test">테스트</th>
  </>;
  const rowEl = (r: RowModel) => {
    const active = r.n.nodeKey === selectedKey;
    return (
      <Fragment key={r.n.nodeKey}>
        <Row selected={active} onOpen={() => onSelect(r.n.nodeKey)} className={`kb-${r.n.kind}`} nodeKey={r.n.nodeKey}>
          <td className="c-conf"><ConfDot value={r.n.confidence} />{pathSteps.has(r.n.nodeKey) && <PathStepTag steps={pathSteps.get(r.n.nodeKey)!} />}</td>
          <td className="c-name"><NameCell name={r.name} type={r.n.nodeType} title={`${r.name}${r.path ? `\n${r.path}` : ''}`} /></td>
          <td className="c-loc" title={r.path || undefined}>{r.loc ? <LocText loc={r.loc} /> : '—'}</td>
          <td className="c-feat" title={r.feats.join('\n') || undefined}>{featText(r.feats)}</td>
          {testCell(r.test)}
        </Row>
        {/* 오른쪽 칸이 없는 폭에서는 고른 행 바로 아래 표 전체 폭으로 경로를 펼친다 */}
        {active && inline && !virtual && <Row className="inline-evidence"><td colSpan={5}>{evidence(r.n)}</td></Row>}
      </Fragment>
    );
  };
  const colgroup = (
    <colgroup><col className="w-conf" /><col /><col className="w-loc" /><col className="w-feat" /><col className="w-test" /></colgroup>
  );

  if (virtual) {
    const selIdx = rows.findIndex((r) => r.n.nodeKey === selectedKey);
    const sel = selIdx >= 0 ? rows[selIdx] : undefined;
    return (
      <>
        <VirtualTable head={headCells} count={shown} renderRow={(i) => rowEl(rows[i])} scrollTo={selIdx} />
        <LoadMore shown={shown} total={rows.length} onMore={() => setLimit(limit + PAGE * 10)} onAll={() => setLimit(rows.length)} />
        {inline && sel && <div className="inline-evidence vt-evidence">{evidence(sel.n)}</div>}
      </>
    );
  }
  return (
    <>
      <Table head={headCells} className="detail" colgroup={colgroup}>{rows.slice(0, shown).map(rowEl)}</Table>
      <LoadMore shown={shown} total={rows.length} onMore={() => setLimit(limit + PAGE)} onAll={() => setLimit(rows.length)} />
    </>
  );
}

/**
 * 위험도 상세 + 가중치 조정 (docs/10 10.2 [가중치 조정], API 9.7).
 * 하위 점수는 저장되어 있으므로 가중치만 바꿔 총점을 다시 낸다. 저장하지 않는다.
 * 서버 분석이면 API 로, 예제·파일이면 같은 식으로 화면에서 계산한다.
 * 요소는 기여(점수 × 가중치) 큰 순서, 1위는 굵게 (등급 색은 판정 카드에만 · E-5 · 3).
 */
function RiskPanel({ risk, analysisId }: { risk: RiskScore; analysisId?: number }) {
  const [tuning, setTuning] = useState(false);
  const [weights, setWeights] = useState<Record<string, number>>(risk.weights);
  const [result, setResult] = useState<{ total: number; level: string } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const names = risk.subScores.map((x) => x.name);
  const sum = names.reduce((n, k) => n + (weights[k] ?? 0), 0);
  const normalized: Record<string, number> = Object.fromEntries(names.map((k) => [k, sum ? (weights[k] ?? 0) / sum : 0]));
  const ranked = rankSubScores(risk);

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
        <Icon name="speed" />위험도 상세 <span className="muted hint">총점에 더한 몫(점수 × 가중치)이 큰 순서{tuning ? ' · 조정 중에는 순서 고정' : ''}</span>
        <LinkButton inline className="tune-toggle" icon={tuning ? 'close' : 'tune'} onClick={() => setTuning(!tuning)}>{tuning ? '닫기' : '가중치 조정'}</LinkButton>
      </h3>
      {ranked.map((sub, i) => (
        <ScoreRow key={sub.name} label={SUB_LABEL[sub.name] ?? sub.name} value={sub.value} measurable={sub.measurable} note={sub.note}
                  lead={i === 0 && sub.measurable}
                  contribution={sub.measurable ? contribution(sub, tuning ? normalized : risk.weights) : undefined}
                  weight={tuning ? normalized[sub.name] : undefined}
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
      {risk.contributors.length > 0 && (
        <Disclosure tone="fold" summary={`주요 요인 ${risk.contributors.length}개`}>
          <ul className="contributors">
            {risk.contributors.map((c) => (
              <li key={c.factor}><span>{c.factor}</span><span className="muted">{c.value}</span><span>기여 {c.impact.toFixed(1)}</span></li>
            ))}
          </ul>
        </Disclosure>
      )}
    </Panel>
  );
}

