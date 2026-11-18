// 증거 경로를 "영향이 번지는 방향" 으로 읽히게 바꾼다 (캔버스 검토 C-2 · C-7).
//  - 단계마다 앞 노드와의 관계를 앞 노드 기준 문장으로 : ↓ 호출을 따라 (앞 노드가 부름) · ↑ 부르는 쪽으로 (앞 노드를 부름)
//  - 데이터 결합은 「같은 테이블 X 를 읽는 SQL」 한 단계로 합친다 (엔진은 테이블 · 결합 · SQL 세 단계로 기록)
//  - 단계마다 누적 신뢰도와 앞 단계 대비 배수 (경로 신뢰도 = 엣지 가중치의 곱, docs/06 6.5)
import type { GraphEdge, GraphNode, Impacted, Step } from '../types';
import { displayName, isCouplingRelation } from '../model';
import { relationLabel } from '../components/EvidencePath';

export type Dir = '' | 'down' | 'up' | 'cpl';
export interface PathStep {
  no: number;          // 그래프 노드 위 번호와 같다
  key: string;
  name: string;        // 화면 이름 (클래스.메서드)
  type: string;
  dir: Dir;
  text: string;        // 앞 노드 기준 관계 문장
  conf: number;        // 누적 신뢰도
  ratio?: number;      // 앞 단계 대비 배수 (1 보다 작을 때만)
  changed?: boolean;
}

/** 관계 방향을 알기 위한 엣지 색인 : "source|target|relation" */
export function edgeIndex(edges: GraphEdge[]) {
  return new Set(edges.map((e) => `${e.source}|${e.target}|${e.relation}`));
}

const VERB: Record<string, string> = { READS: '읽는', WRITES: '쓰는' };
const SHORT: Record<string, string> = { READS: '읽기', WRITES: '쓰기' };

const TEXT: Record<string, [string, string]> = {
  // [호출을 따라 (앞 → 이것 엣지), 부르는 쪽으로 (이것 → 앞 엣지)]
  CALLS: ['앞 메서드가 부르는 메서드', '앞 메서드를 부르는 메서드'],
  EXECUTES: ['앞 메서드가 실행하는 SQL', '앞 SQL 을 실행하는 메서드'],
  WRITES: ['앞 SQL 이 쓰는 테이블', '앞 테이블에 쓰는 SQL'],
  READS: ['앞 SQL 이 읽는 테이블', '앞 테이블을 읽는 SQL'],
  HANDLES: ['앞 API 가 넘기는 메서드', '앞 메서드를 처리하는 API'],
  IMPLEMENTS: ['앞 구현이 따르는 인터페이스', '앞 인터페이스를 구현한 쪽'],
  EXTENDS: ['앞 클래스의 부모', '앞 클래스를 상속한 쪽'],
  REQUESTS: ['앞 화면 코드가 요청하는 API', '앞 API 를 요청하는 화면 코드'],
  RENDERS: ['앞 라우터가 그리는 화면', '앞 화면을 그리는 라우터'],
};

/** 데이터 결합 단계의 원인 : 테이블 이름과 「쓰기 → 읽기」. 엔진 경로 [.. 테이블(WRITES), 테이블(DATA_COUPLING(READS)), SQL(CHANGED)] */
export function couplingOf(path: Step[], sqlIndex: number) {
  const c = path[sqlIndex - 1];
  if (!c || !isCouplingRelation(c.relation)) return undefined;
  const mode = /\((\w+)\)/.exec(c.relation)?.[1] ?? 'READS';
  const before = path[sqlIndex - 2]?.relation;
  return {
    table: c.nodeName,
    verb: VERB[mode] ?? '쓰는',
    label: `데이터 결합 · ${c.nodeName} ${SHORT[before ?? ''] ?? '사용'} → ${SHORT[mode] ?? '사용'}`,
  };
}

/**
 * 앞 노드 → 이 노드 관계의 방향. 엔진 JSON 은 전체 엣지가 있어 그것으로 정하고,
 * 서버 결과처럼 엣지가 없으면 노드 유형(메서드 → SQL → 테이블)과 계층 순서로 정한다.
 */
function directionOf(rel: string, from: Step, cur: Step, idx: Set<string>, layerIdx?: (key: string) => number): 'down' | 'up' | '' {
  if (idx.has(`${from.nodeKey}|${cur.nodeKey}|${rel}`)) return 'down';
  if (idx.has(`${cur.nodeKey}|${from.nodeKey}|${rel}`)) return 'up';
  if (rel === 'EXECUTES') return from.nodeType === 'SQL' ? 'up' : 'down';
  if (rel === 'WRITES' || rel === 'READS') return cur.nodeType === 'TABLE' ? 'down' : 'up';
  if (rel === 'HANDLES') return cur.nodeType === 'API' ? 'up' : 'down';
  if (!TEXT[rel] || !layerIdx) return '';
  const a = layerIdx(from.nodeKey), b = layerIdx(cur.nodeKey);
  // 같은 계층이면 영향 전파의 기본인 「부르는 쪽으로」
  return b > a ? 'down' : 'up';
}

export function explainPath(target: Impacted, nodes: Map<string, GraphNode>, idx: Set<string>, layerIdx?: (key: string) => number): PathStep[] {
  const path = target.evidencePath;
  const out: PathStep[] = [];
  path.forEach((s, i) => {
    if (i > 0 && isCouplingRelation(s.relation)) return; // 다음 SQL 단계에 합친다
    const prev = out[out.length - 1];
    const name = displayName(s.nodeKey, s.nodeName, nodes);
    let dir: Dir = '';
    let text = '변경된 코드';
    if (i > 0) {
      const cpl = s.relation === 'CHANGED' ? couplingOf(path, i) : undefined;
      if (cpl) { dir = 'cpl'; text = `같은 테이블 ${cpl.table} 를 ${cpl.verb} ${s.nodeType === 'SQL' ? 'SQL' : '코드'}`; }
      else {
        const d = directionOf(s.relation, path[i - 1], s, idx, layerIdx);
        const t = TEXT[s.relation];
        dir = d;
        text = t && d ? t[d === 'down' ? 0 : 1] : relationLabel(s.relation, i);
      }
    }
    const ratio = prev && prev.conf > 0 && s.confidence < prev.conf - 1e-6 ? s.confidence / prev.conf : undefined;
    out.push({ no: out.length + 1, key: s.nodeKey, name, type: s.nodeType, dir, text, conf: s.confidence, ratio, changed: i === 0 });
  });
  return out;
}

/**
 * 참조 목록용 엣지. 엔진 JSON 은 전체 엣지를 쓰고, 서버 결과(엣지 없음)는 증거 경로의 이웃 단계로 만든다
 * (그래프에 있는 노드끼리만 나오므로 모두 눌러서 이동할 수 있다).
 */
export function pathEdges(targets: Impacted[], idx: Set<string>, layerIdx: (key: string) => number): GraphEdge[] {
  const out = new Map<string, GraphEdge>();
  for (const t of targets) t.evidencePath.forEach((s, i) => {
    if (i === 0 || isCouplingRelation(s.relation) || s.relation === 'CHANGED') return;
    const from = t.evidencePath[i - 1];
    if (from.nodeKey === s.nodeKey) return;
    const d = directionOf(s.relation, from, s, idx, layerIdx);
    if (!d) return;
    const [a, b] = d === 'down' ? [from.nodeKey, s.nodeKey] : [s.nodeKey, from.nodeKey];
    out.set(`${a}|${b}|${s.relation}`, { source: a, target: b, relation: s.relation, confidence: s.confidence });
  });
  return [...out.values()];
}

/** 신뢰도를 가장 크게 줄인 단계 (배수가 가장 작은 곳) */
export function biggestDrop(steps: PathStep[]) {
  return steps.reduce<PathStep | undefined>((m, s) => (s.ratio !== undefined && (!m || s.ratio < (m.ratio ?? 1)) ? s : m), undefined);
}

export type Shown = { step: PathStep } | { fold: PathStep[] };
const TYPE_WORD: Record<string, string> = { METHOD: '메서드', FUNCTION: '함수', SQL: 'SQL', API: 'API', TEST: '테스트', COMPONENT: '컴포넌트', SCREEN: '화면' };

/** 6단계를 넘으면 변경 · 데이터 결합 · 끝 2단계만 펼치고 나머지는 접는다 */
export function foldSteps(steps: PathStep[]): Shown[] {
  if (steps.length <= 6) return steps.map((step) => ({ step }));
  const keep = (s: PathStep, i: number) => i === 0 || s.dir === 'cpl' || i >= steps.length - 2;
  const out: Shown[] = [];
  steps.forEach((s, i) => {
    if (keep(s, i)) { out.push({ step: s }); return; }
    const last = out[out.length - 1];
    if (last && 'fold' in last) last.fold.push(s); else out.push({ fold: [s] });
  });
  return out.map((x) => ('fold' in x && x.fold.length === 1 ? { step: x.fold[0] } : x));
}

export function foldSummary(steps: PathStep[]) {
  return steps.map((s) => (s.type === 'TABLE' ? `테이블 ${s.name}` : TYPE_WORD[s.type] ?? s.type)).join(' → ');
}
