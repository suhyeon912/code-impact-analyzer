import { RefCard, BackPill, FileLocation, PanelNote, MetricGrid, UnfoldButton, PathStep as PathStepRow } from '../components/GraphPanel';
import { useState } from 'react';
import { LAYER_LABEL, displayName, type Layer } from '../model';
import { Icon } from '../components/Icon';
import { KindTag, TypeTag } from '../components/Tags';
import { Button, IconButton, LinkButton } from '../components/Button';
import { Disclosure, InfoTip } from '../components/Feedback';
import { biggestDrop, foldSteps, foldSummary, type PathStep } from './path';
import type { GraphEdge, GraphNode, Impacted } from '../types';

const DIR_ICON = { down: 'south', up: 'north', cpl: 'sync_alt' } as const;
const DIR_TIP = { down: '호출을 따라 (앞 노드가 부름)', up: '부르는 쪽으로 (앞 노드를 부름)', cpl: '데이터 결합 (호출 없이 같은 테이블)' } as const;
/** 참조 목록 = 부르기 · 실행 · 읽기 · 쓰기 관계만 (구조 CONTAINS · IMPORTS, 상속 IMPLEMENTS · EXTENDS 는 「부른다」 가 아니므로 뺀다) */
const REF_RELATIONS = new Set(['CALLS', 'HANDLES', 'EXECUTES', 'READS', 'WRITES', 'REQUESTS', 'RENDERS', 'TESTS']);
const REF_LIMIT = 5;
/** 긴 이름은 . 뒤에서만 줄을 바꾼다 (낱말 가운데에서 끊기지 않게) */
const dots = (s: string) => s.split(/(?<=[.#])/).map((p, i) => <span key={i}>{i > 0 && <wbr />}{p}</span>);

/**
 * 노드 상세 (캔버스 검토 C-2). 위 묶음(종류 · 이름 · 위치 · 숫자)은 늘 보이고,
 * 아래는 왜 영향을 받나(경로) → 참조 → 동작 순서.
 */
export function Inspector({
  nodeKey, target, steps, layer, nodes, edges, onward, inGraph, hidden, canBack,
  onClose, onBack, onJump, onFocusPath, onReport, onPin, onStepHover,
}: {
  nodeKey: string;
  target?: Impacted;
  steps: PathStep[];
  layer: Layer;
  nodes: Map<string, GraphNode>;
  edges: GraphEdge[];
  onward: number;
  inGraph: (key: string) => boolean;
  hidden: boolean;
  canBack: string | null;
  onClose: () => void;
  onBack: () => void;
  onJump: (key: string) => void;
  onFocusPath: () => void;
  onReport: () => void;
  onPin: () => void;
  onStepHover: (key: string | null) => void;
}) {
  const [unfold, setUnfold] = useState(false);
  const node = nodes.get(nodeKey);
  const name = displayName(nodeKey, target?.name ?? node?.name ?? nodeKey, nodes);
  const type = target?.nodeType ?? node?.type ?? '';
  const lines = node?.startLine ? ` : ${node.startLine}${node.endLine && node.endLine !== node.startLine ? `–${node.endLine}` : ''}` : '';
  const drop = biggestDrop(steps);
  // 신뢰도 설명은 문단 대신 ⓘ 말풍선 하나로
  const confWhy = '변경(1.00)에서 단계마다 연결 가중치를 곱한 값'
    + (drop?.ratio !== undefined ? `. 가장 크게 준 곳 : ${drop.no} ${drop.dir === 'cpl' ? '데이터 결합' : drop.text} ×${drop.ratio.toFixed(2)}` : '')
    + (steps.length > 0 && target && target.confidence > steps[steps.length - 1].conf + 0.005 ? '. 다른 경로와 합쳐 더 높아짐' : '')
    + ` · 이어지는 영향 ${onward}`;
  const shown = unfold ? steps.map((step) => ({ step })) : foldSteps(steps);

  const refs = (dirIn: boolean) => edges
    .filter((e) => REF_RELATIONS.has(e.relation) && (dirIn ? e.target === nodeKey : e.source === nodeKey))
    .map((e) => (dirIn ? e.source : e.target))
    .filter((k, i, a) => a.indexOf(k) === i);
  const callers = refs(true), callees = refs(false);

  const refList = (keys: string[]) => (
    <ul className="gx-refs">
      {keys.slice(0, REF_LIMIT).map((k) => {
        const n = nodes.get(k);
        const ok = inGraph(k);
        return (
          <li key={k}>
            <RefCard disabled={!ok} onClick={() => onJump(k)} name={displayName(k, n?.name ?? k, nodes)}
                     sub={n?.filePath ? `${n.filePath.substring(n.filePath.lastIndexOf('/') + 1)}${n.startLine ? ` : ${n.startLine}` : ''}` : n?.type} />
          </li>
        );
      })}
      {keys.length > REF_LIMIT && <li className="muted gx-more">외 {keys.length - REF_LIMIT}개</li>}
    </ul>
  );

  const stepRow = (s: PathStep) => (
    <PathStepRow key={s.key + s.no} no={s.no} conf={s.conf} coupled={s.dir === 'cpl'} me={s.key === nodeKey}
              drop={s === drop ? s.ratio : undefined}
              onEnter={() => onStepHover(s.key)} onLeave={() => onStepHover(null)}
              rel={<>{s.dir && <span className="gx-dir" title={DIR_TIP[s.dir]}><Icon name={DIR_ICON[s.dir]} /></span>}{s.text}</>}
              name={<>{s.changed && <Icon name="star" className="star-icon" />}{dots(s.name)}</>} />
  );

  return (
    <aside className="gx-ins" aria-label="노드 상세">
      <div className="gx-ihead">
        {canBack && (
          <BackPill onClick={onBack}>{canBack}</BackPill>
        )}
        <div className="gx-ih">
          {target ? <KindTag kind={target.kind} /> : <TypeTag>경로 위 노드</TypeTag>}
          <span className="muted">{type} · {LAYER_LABEL[layer]} 계층</span>
          <IconButton icon="close" label="상세 닫기" tip="닫기 (Esc)" tipSide="right" className="gx-x" onClick={onClose} />
        </div>
        <h3 className="gx-name">{dots(name)}</h3>
        {node?.filePath && <FileLocation path={node.filePath} lines={lines} />}
        {hidden && (
          <PanelNote icon="filter_alt_off">지금 필터에서 숨겨진 노드입니다. <LinkButton onClick={onPin}>그래프에 잠시 표시</LinkButton></PanelNote>
        )}
        {target && (
          <>
            <MetricGrid items={[
              [<>신뢰도 <InfoTip className="tip-l" text={confWhy} /></>, target.confidence.toFixed(2)],
              ['변경에서', `${Math.max(0, steps.length - 1)}단계`],
            ]} />
          </>
        )}
      </div>

      <div className="gx-ibody">
        {target && steps.length > 0 && (
          <section>
            <h4>왜 영향을 받나<small>변경 → 이 노드 · 번호 = 그래프</small></h4>
            <ol className="gx-steps">
              {shown.map((x) => ('step' in x ? stepRow(x.step) : (
                // 동그라미 하나에는 숫자 하나만 : 접힌 구간은 점 세 개로 두고 번호 범위는 펼치기 단추에 적는다
                <PathStepRow key={`f${x.fold[0].no}`} fold conf={x.fold[x.fold.length - 1].conf}
                          rel={<>{x.fold[0].dir && x.fold[0].dir !== 'cpl' && <span className="gx-dir"><Icon name={DIR_ICON[x.fold[0].dir]} /></span>}{foldSummary(x.fold)}</>}
                          name={<UnfoldButton onClick={() => setUnfold(true)}>{x.fold[0].no}–{x.fold[x.fold.length - 1].no}번 · {x.fold.length}단계 펼치기</UnfoldButton>} />
              )))}
            </ol>
            <p className="gx-legend"><span><Icon name="south" />호출을 따라 (앞 노드가 부름)</span><span><Icon name="north" />부르는 쪽으로 (앞 노드를 부름)</span><span>그래프 화살표 = 영향이 번지는 쪽</span></p>
          </section>
        )}
        {(callers.length > 0 || callees.length > 0) && (
          <section>
            <Disclosure tone="fold" className="gx-refs" summary={<>참조 {callers.length + callees.length}<small>누르면 그 노드로 이동</small></>}>
              {callers.length > 0 && <><div className="gx-rh"><Icon name="north" />이 노드를 부르는 곳 {callers.length}</div>{refList(callers)}</>}
              {callees.length > 0 && <><div className="gx-rh"><Icon name="south" />이 노드가 부르는 곳 {callees.length}</div>{refList(callees)}</>}
            </Disclosure>
          </section>
        )}
      </div>

      <div className="gx-acts">
        <Button variant="ghost" icon="center_focus_strong" onClick={onFocusPath}>이 노드를 지나는 경로만</Button>
        {target && <LinkButton icon="summarize" onClick={onReport}>영향 보고에서 보기</LinkButton>}
      </div>
    </aside>
  );
}
