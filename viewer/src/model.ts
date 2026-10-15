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

/** 계층형 배치의 행. 서버가 layer 를 내려주기 전까지 노드 유형과 스테레오타입으로 정한다 (docs/09-api.md 9.6). */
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
