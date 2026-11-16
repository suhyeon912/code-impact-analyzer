// 엔진 출력에서 화면이 쓰는 파생 데이터를 만든다.
import type { AnalysisOutput, GraphNode, Impacted, Kind } from './types';

export const KIND_LABEL: Record<Kind, string> = {
  CHANGED: '변경',
  CODE_IMPACT: '코드 영향',
  DATA_FOOTPRINT: '데이터 발자국',
  DATA_COUPLED: '데이터 결합',
};

export const KIND_HINT: Record<Kind, string> = {
  CHANGED: '직접 변경된 선언',
  CODE_IMPACT: '변경 코드를 호출하는 쪽 · 재테스트 대상',
  DATA_FOOTPRINT: '변경 코드가 실행하는 SQL 과 테이블',
  DATA_COUPLED: '같은 테이블을 쓰는 다른 기능 · 코드 호출 연결 없음',
};

/** 계층형 배치의 행. API 에서 온 노드는 서버가 정한 layer 를 쓰고, 엔진 JSON 은 노드 유형과 스테레오타입으로 정한다 (docs/09-api.md 9.6). */
export const LAYERS = ['SCREEN', 'COMPONENT', 'API', 'CONTROLLER', 'SERVICE', 'MAPPER', 'SQL', 'TABLE', 'OTHER', 'TEST'] as const;
export type Layer = (typeof LAYERS)[number];

export const LAYER_LABEL: Record<Layer, string> = {
  SCREEN: '화면', COMPONENT: '컴포넌트', API: 'API', CONTROLLER: 'Controller', SERVICE: 'Service',
  MAPPER: 'Mapper', SQL: 'SQL', TABLE: '테이블', OTHER: '기타 코드', TEST: '테스트',
};

export function indexNodes(out: AnalysisOutput): Map<string, GraphNode> {
  return new Map(out.nodes.map((n) => [n.key, n]));
}

export function layerOf(key: string, type: string, nodes: Map<string, GraphNode>): Layer {
  const fromServer = nodes.get(key)?.metadata?.layer as Layer | undefined;
  if (fromServer && (LAYERS as readonly string[]).includes(fromServer)) return fromServer;
  switch (type) {
    case 'SCREEN': return 'SCREEN';
    case 'COMPONENT': case 'FUNCTION': return 'COMPONENT';
    case 'API': return 'API';
    case 'SQL': return 'SQL';
    case 'TABLE': return 'TABLE';
    case 'TEST': return 'TEST';
  }
  const node = nodes.get(key);
  if (node?.metadata?.test === true || node?.metadata?.testSource === true) return 'TEST';
  const owner = node?.metadata?.owner as string | undefined;
  const cls = owner ? nodes.get(`class:${owner}`) : node?.type === 'CLASS' ? node : undefined;
  const stereotype = cls?.metadata?.stereotype as string | undefined;
  if (stereotype === 'CONTROLLER') return 'CONTROLLER';
  if (stereotype === 'SERVICE') return 'SERVICE';
  if (stereotype === 'MAPPER') return 'MAPPER';
  return 'OTHER';
}

/** 메서드라면 '클래스.메서드' 로, 그 외에는 이름 그대로 보여준다. */
export function displayName(key: string, fallback: string, nodes: Map<string, GraphNode>): string {
  const node = nodes.get(key);
  const owner = node?.metadata?.owner as string | undefined;
  if (owner) return `${owner.substring(owner.lastIndexOf('.') + 1)}.${fallback}`;
  return fallback;
}

export function location(key: string, nodes: Map<string, GraphNode>): string | undefined {
  const node = nodes.get(key);
  if (!node?.filePath) return undefined;
  const file = node.filePath.substring(node.filePath.lastIndexOf('/') + 1);
  return node.startLine ? `${file}:${node.startLine}` : file;
}

export function byKind(out: AnalysisOutput, kind: Kind): Impacted[] {
  return (out.impact?.nodes ?? []).filter((n) => n.kind === kind).sort((a, b) => b.confidence - a.confidence);
}

export const isCouplingRelation = (relation: string) => relation.startsWith('DATA_COUPLING');

export function shortSha(sha: string | undefined) {
  return sha ? sha.substring(0, 7) : '';
}

export function repoName(out: AnalysisOutput) {
  return out.changes?.repositories[0]?.name ?? out.meta.projectRoot.split('/').pop() ?? '';
}

/** 11.13 16:50 형식. 분석 목록·이력에 쓴다. */
export function fmtTime(iso?: string) {
  if (!iso) return '';
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getMonth() + 1)}.${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** 비교 기준이 커밋 해시(40자리)면 7자리로 줄인다. 브랜치 이름은 그대로. */
export function refLabel(ref: string | undefined) {
  if (!ref || ref === 'WORKTREE' || ref === '(작업 트리)') return '작업 트리';
  return /^[0-9a-f]{40}$/.test(ref) ? ref.substring(0, 7) : ref;
}

/**
 * 데이터 결합 노드가 어느 공유 SQL 에서 재전파를 시작했는지 (경로에서 두 번째 CHANGED 단계).
 * 같은 SQL 에서 시작한 노드는 함께 보이거나 함께 숨겨진다.
 */
export function coupledSqlOf(n: Impacted): string | undefined {
  return n.evidencePath.find((s, i) => i > 0 && s.relation === 'CHANGED')?.nodeKey;
}

/**
 * 데이터 결합 대상을 공유 SQL 상위 N 개로 줄인다. 엔진의 maxCoupledSql 과 같은 기준(시작 신뢰도 순).
 * 14주차 민감도 분석에서 Precision·Recall 을 실제로 조절하는 손잡이가 이 값이었다 (docs/12 12.5.2).
 * topN 이 0 이면 전체.
 */
export function limitCoupled(coupled: Impacted[], topN: number): Impacted[] {
  if (!topN) return coupled;
  const start = new Map<string, number>();
  for (const n of coupled) {
    const sql = coupledSqlOf(n);
    if (!sql) continue;
    const conf = n.evidencePath.find((s) => s.nodeKey === sql)?.confidence ?? n.confidence;
    start.set(sql, Math.max(start.get(sql) ?? 0, conf));
  }
  const keep = new Set([...start.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, topN).map(([k]) => k));
  return coupled.filter((n) => keep.has(coupledSqlOf(n) ?? ''));
}

/** 서버 RiskScorer.combine 과 같은 식 : 측정 가능한 하위 점수만 가중 평균. */
export function combineRisk(subScores: { name: string; value: number; measurable: boolean }[], weights: Record<string, number>) {
  let sum = 0, weighted = 0;
  for (const s of subScores) {
    if (!s.measurable) continue;
    const w = weights[s.name] ?? 0;
    sum += w;
    weighted += w * s.value;
  }
  return sum === 0 ? 0 : Math.round((weighted / sum) * 10) / 10;
}

/** 서버 RiskScore.levelOf 와 같은 경계. */
export function riskLevel(total: number) {
  return total <= 30 ? 'LOW' : total <= 60 ? 'MEDIUM' : total <= 80 ? 'HIGH' : 'CRITICAL';
}
