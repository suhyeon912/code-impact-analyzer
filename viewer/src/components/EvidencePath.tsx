import { KindTag } from './Tags';
import { displayName, isCouplingRelation, location } from '../model';
import type { GraphNode, Impacted } from '../types';

const RELATION_LABEL: Record<string, string> = {
  CHANGED: '변경',
  CALLS: '호출됨',
  HANDLES: 'endpoint 처리',
  EXECUTES: 'SQL 실행',
  WRITES: '테이블 쓰기',
  READS: '테이블 읽기',
  IMPLEMENTS: '구현',
  EXTENDS: '상속',
  REQUESTS: 'API 요청',
  RENDERS: '화면 렌더링',
};

export function relationLabel(relation: string, index = 0) {
  if (isCouplingRelation(relation)) return '데이터 결합 (같은 테이블 사용)';
  // Phase C 는 공유 테이블을 쓰는 SQL 에서 재전파를 시작하며, 엔진은 그 지점을 CHANGED 로 표시한다.
  if (relation === 'CHANGED' && index > 0) return '공유 테이블을 쓰는 SQL (재전파 시작)';
  return RELATION_LABEL[relation] ?? relation;
}

/** 변경 지점부터 대상 노드까지의 근거. 모든 영향 판정은 이 경로로 설명되어야 한다. */
export function EvidencePath({ target, nodes }: { target: Impacted; nodes: Map<string, GraphNode> }) {
  // 단계마다 2줄 : 굵은 이름 / 회색 「관계 · 파일:줄」. 신뢰도는 마지막 단계만.
  const last = target.evidencePath.length - 1;
  return (
    <div className="evidence">
      <div className="evidence-head">
        <KindTag kind={target.kind} />
        <strong>{displayName(target.nodeKey, target.name, nodes)}</strong>
        <span className="muted">신뢰도 {target.confidence.toFixed(2)}</span>
      </div>
      <ol className="steps">
        {target.evidencePath.map((s, i) => (
          <li key={i} className={isCouplingRelation(s.relation) || (s.relation === 'CHANGED' && i > 0) ? 'step coupling' : 'step'}>
            <span className="step-name" title={s.nodeType}>
              {displayName(s.nodeKey, s.nodeName, nodes)}
              {i === last && <span className="conf">{s.confidence.toFixed(2)}</span>}
            </span>
            <span className="step-meta">
              <span className="step-rel">{relationLabel(s.relation, i)}</span>
              {location(s.nodeKey, nodes) && <> · {location(s.nodeKey, nodes)}</>}
            </span>
          </li>
        ))}
      </ol>
    </div>
  );
}
