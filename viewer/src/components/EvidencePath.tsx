import { useState } from 'react';
import { KindTag } from './Tags';
import { CONF_HELP, ConfDot } from './Charts';
import { InfoTip } from './Feedback';
import { LinkButton } from './Button';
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

/** 이보다 작은 비율(= 10% 넘게 줄어듦)일 때만 「가장 큰 감소」 를 붙인다. ×0.95 같은 작은 감소는 강조하지 않는다 */
const DROP_MARK = 0.9;

export const PATH_HELP = '막대 = 그 단계까지 남은 신뢰도 (끝 = 1.00) · 빗금 = 앞 단계에서 줄어든 만큼 · 눈금 0.5 · 0.8 = 신뢰도 등급 경계. 10% 넘게 줄어든 단계 중 가장 큰 것에 「가장 큰 감소」 표시';

const pct = (c: number) => Math.max(0, Math.min(1, c)) * 100;

const coupledStep = (relation: string, i: number) => isCouplingRelation(relation) || (relation === 'CHANGED' && i > 0);

/**
 * 변경 지점부터 대상 노드까지의 근거. 모든 영향 판정은 이 경로로 설명되어야 한다.
 *  - 단계마다 2줄 (이름 / 관계 · 파일:줄) + 그 단계까지 남은 신뢰도 막대 (색 = 종류, 길이 = 신뢰도 · E-5 · 3)
 *  - 가장 크게 깎인 단계는 색이 아니라 글자(×0.60)로 표시
 *  - compact : 단계가 많으면 처음 · 가장 큰 감소 · 끝만 두고 가운데를 접는다 (그래프 상세와 같은 규칙)
 *  - onStep : 단계를 누르면 그 노드를 고른다 (영향 목록에 있는 노드만)
 */
export function EvidencePath({ target, nodes, compact, onStep, canSelect, footer }: {
  target: Impacted; nodes: Map<string, GraphNode>;
  compact?: boolean;
  onStep?: (nodeKey: string) => void;
  canSelect?: (nodeKey: string) => boolean;
  footer?: React.ReactNode;
}) {
  const steps = target.evidencePath;
  const last = steps.length - 1;
  // 가장 큰 감소 : 앞 단계 대비 비율이 가장 작은 단계. 눈에 띄게 꺾일 때(DROP_MARK 미만)만 글자로 표시
  let drop = -1, ratio = 1;
  steps.forEach((s, i) => {
    if (i === 0 || steps[i - 1].confidence <= 0) return;
    const r = s.confidence / steps[i - 1].confidence;
    if (r < ratio - 1e-6) { ratio = r; drop = i; }
  });
  if (ratio >= DROP_MARK) drop = -1;
  const [open, setOpen] = useState(false);
  const keep = new Set([0, last, drop, drop - 1].filter((i) => i >= 0));
  const folding = compact && !open && steps.length > 5;

  const rows: React.ReactNode[] = [];
  let hidden: number[] = [];
  const flush = () => {
    if (!hidden.length) return;
    const a = hidden[0], b = hidden[hidden.length - 1];
    rows.push(
      <li key={`f${a}`} className="step fold">
        <LinkButton inline iconEnd="expand_more" onClick={() => setOpen(true)}>
          {a + 1}–{b + 1}번 · {hidden.length}단계 펼치기 ({steps[a].confidence.toFixed(2)} → {steps[b].confidence.toFixed(2)})
        </LinkButton>
      </li>,
    );
    hidden = [];
  };
  steps.forEach((s, i) => {
    if (folding && !keep.has(i)) { hidden.push(i); return; }
    flush();
    const coupled = coupledStep(s.relation, i);
    const pick = onStep && (canSelect?.(s.nodeKey) ?? true) && s.nodeKey !== target.nodeKey;
    const loc = location(s.nodeKey, nodes);
    rows.push(
      <li key={i} className={`step${coupled ? ' coupling' : ''}${pick ? ' pick' : ''}`}
          onClick={pick ? () => onStep!(s.nodeKey) : undefined} tabIndex={pick ? 0 : undefined}
          onKeyDown={pick ? (e) => { if (e.key === 'Enter') onStep!(s.nodeKey); } : undefined}>
        <span className="step-name" title={s.nodeType}>
          {displayName(s.nodeKey, s.nodeName, nodes)}
          <span className="step-conf">{s.confidence.toFixed(2)}</span>
        </span>
        <span className="step-meta">
          <span className="step-rel">{relationLabel(s.relation, i)}</span>
          {loc && <> · {loc}</>}
          {i === drop && <span className="step-drop">×{ratio.toFixed(2)} 가장 큰 감소</span>}
        </span>
        <span className="step-bar" aria-hidden="true" title={`신뢰도 ${s.confidence.toFixed(2)} (0 ~ 1.00)`}>
          <i style={{ width: `${pct(s.confidence)}%` }} />
          {/* 빗금 = 앞 단계에서 이 단계로 오며 줄어든 만큼 (가장 큰 감소는 진하게) */}
          {i > 0 && steps[i - 1].confidence - s.confidence > 0.005 && (
            <b className={`lost${i === drop ? ' drop' : ''}`}
               style={{ left: `${pct(s.confidence)}%`, width: `${pct(steps[i - 1].confidence) - pct(s.confidence)}%` }} />
          )}
        </span>
      </li>,
    );
  });
  flush();

  return (
    <div className="evidence">
      <div className="evidence-head">
        <KindTag kind={target.kind} />
        <strong>{displayName(target.nodeKey, target.name, nodes)}</strong>
        <ConfDot value={target.confidence} />
        <InfoTip text={CONF_HELP} />
      </div>
      <p className="muted evidence-sub">변경에서 {steps.length - 1}단계{onStep ? ' · 단계를 누르면 그 대상으로' : ''}<InfoTip text={PATH_HELP} className="tip-l" /></p>
      <ol className="steps">{rows}</ol>
      {footer}
    </div>
  );
}
