import { useState } from 'react';
import type { GraphEdge, GraphNode, Impacted } from '../types';
import { KIND_LABEL, LAYER_LABEL, displayName, type Layer } from '../model';
import { Icon } from '../components/Icon';
import { biggestDrop, foldSteps, foldSummary, type PathStep } from './path';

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
  const loc = node?.filePath ? `${node.filePath}${lines}` : undefined;
  // 보이는 위치 : 끝 폴더 하나 + 파일 · 줄. 칸이 좁으면 폴더 쪽만 줄여 파일 이름 · 줄 번호는 늘 보인다 (전체 경로는 말풍선 · 복사 단추)
  const parts = node?.filePath?.split('/') ?? [];
  const locDir = parts.length > 1 ? `${parts.length > 2 ? '…/' : ''}${parts[parts.length - 2]}/` : '';
  const locFile = `${parts[parts.length - 1] ?? ''}${lines}`;
  const drop = biggestDrop(steps);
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
            <button className="gx-ref" disabled={!ok} onClick={() => onJump(k)} title={ok ? '그 노드로 이동' : '지금 그래프에 없는 노드 (영향 대상 아님)'}>
              <b>{displayName(k, n?.name ?? k, nodes)}</b>
              <small>{n?.filePath ? `${n.filePath.substring(n.filePath.lastIndexOf('/') + 1)}${n.startLine ? ` : ${n.startLine}` : ''}` : n?.type}</small>
              {ok && <Icon name="chevron_right" />}
            </button>
          </li>
        );
      })}
      {keys.length > REF_LIMIT && <li className="muted gx-more">외 {keys.length - REF_LIMIT}개</li>}
    </ul>
  );

  const stepRow = (s: PathStep) => (
    <li key={s.key + s.no} className={`gx-step${s.dir === 'cpl' ? ' cpl' : ''}${s.key === nodeKey ? ' me' : ''}`}
        onMouseEnter={() => onStepHover(s.key)} onMouseLeave={() => onStepHover(null)}>
      <em className={`gx-no${s.dir === 'cpl' ? ' co' : ''}`}>{s.no}</em>
      <div>
        <div className={`gx-rel${s.dir === 'cpl' ? ' co' : ''}`}>
          {s.dir && <span className="gx-dir" title={DIR_TIP[s.dir]}><Icon name={DIR_ICON[s.dir]} /></span>}{s.text}
        </div>
        <div className="gx-sn">{s.changed && <Icon name="star" className="star-icon" />}{dots(s.name)}</div>
      </div>
      <span className={`gx-cf${s === drop ? ' drop' : ''}`}>{s === drop && s.ratio !== undefined && <i>×{s.ratio.toFixed(2)}</i>}{s.conf.toFixed(2)}</span>
    </li>
  );

  return (
    <aside className="gx-ins" aria-label="노드 상세">
      <div className="gx-ihead">
        {canBack && (
          <button className="gx-back" onClick={onBack} title="앞 노드로 (브라우저 뒤로 가기와 같음)">
            <Icon name="chevron_left" />{canBack}
          </button>
        )}
        <div className="gx-ih">
          {target ? <span className={`kind-tag kind-${target.kind}`}>{KIND_LABEL[target.kind]}</span> : <span className="type-tag">경로 위 노드</span>}
          <span className="muted">{type} · {LAYER_LABEL[layer]} 계층</span>
          <button className="btn icon-btn gx-x tip-r" onClick={onClose} aria-label="상세 닫기" data-tip="닫기 (Esc)"><Icon name="close" /></button>
        </div>
        <h3 className="gx-name">{dots(name)}</h3>
        {loc && (
          <div className="gx-loc">
            <Icon name="description" /><span className="gx-locp" title={loc}><span className="d">{locDir}</span><span className="f">{locFile}</span></span>
            <button className="btn icon-btn" aria-label="경로 복사" data-tip="경로 복사" onClick={() => navigator.clipboard?.writeText(loc)}><Icon name="content_copy" /></button>
          </div>
        )}
        {hidden && (
          <div className="gx-note"><Icon name="filter_alt_off" /><span>지금 필터에서 숨겨진 노드입니다. <button className="link" onClick={onPin}>그래프에 잠시 표시</button></span></div>
        )}
        {target && (
          <>
            <div className="gx-met">
              <div>신뢰도<b>{target.confidence.toFixed(2)}</b></div>
              <div>변경에서<b>{Math.max(0, steps.length - 1)}단계</b></div>
              <div>이어지는 영향<b>{onward}</b></div>
            </div>
            <p className="gx-why"><Icon name="info" />
              <span>변경(1.00)에서 단계마다 연결 가중치를 곱한 값{drop?.ratio !== undefined && <>. 가장 크게 준 곳 : <b>{drop.no} {drop.dir === 'cpl' ? '데이터 결합' : drop.text} ×{drop.ratio.toFixed(2)}</b></>}
                {steps.length > 0 && target.confidence > steps[steps.length - 1].conf + 0.005 && <>. 다른 경로와 합쳐 더 높아짐</>}</span>
            </p>
          </>
        )}
      </div>

      <div className="gx-ibody">
        {target && steps.length > 0 && (
          <section>
            <h4>왜 영향을 받나<small>변경 → 이 노드 · 번호 = 그래프</small></h4>
            <ol className="gx-steps">
              {shown.map((x) => ('step' in x ? stepRow(x.step) : (
                <li key={`f${x.fold[0].no}`} className="gx-step fold">
                  {/* 동그라미 하나에는 숫자 하나만 : 접힌 구간은 점 세 개로 두고 번호 범위는 펼치기 단추에 적는다 */}
                  <em className="gx-no" aria-hidden="true"><Icon name="more_vert" /></em>
                  <div>
                    <div className="gx-rel">{x.fold[0].dir && x.fold[0].dir !== 'cpl' && <span className="gx-dir"><Icon name={DIR_ICON[x.fold[0].dir]} /></span>}{foldSummary(x.fold)}</div>
                    <button className="gx-unfold" onClick={() => setUnfold(true)}>{x.fold[0].no}–{x.fold[x.fold.length - 1].no}번 · {x.fold.length}단계 펼치기<Icon name="expand_more" /></button>
                  </div>
                  <span className="gx-cf">{x.fold[x.fold.length - 1].conf.toFixed(2)}</span>
                </li>
              )))}
            </ol>
            <p className="gx-legend"><Icon name="south" /> 호출을 따라 (앞 노드가 부름) · <Icon name="north" /> 부르는 쪽으로 (앞 노드를 부름) · 그래프 화살표 = 영향이 번지는 쪽</p>
          </section>
        )}
        {(callers.length > 0 || callees.length > 0) && (
          <section>
            <h4>참조<small>누르면 그 노드로 이동</small></h4>
            {callers.length > 0 && <><div className="gx-rh"><Icon name="north" />이 노드를 부르는 곳 {callers.length}</div>{refList(callers)}</>}
            {callees.length > 0 && <><div className="gx-rh"><Icon name="south" />이 노드가 부르는 곳 {callees.length}</div>{refList(callees)}</>}
          </section>
        )}
      </div>

      <div className="gx-acts">
        <button className="btn btn-ghost" onClick={onFocusPath}><Icon name="center_focus_strong" />이 노드를 지나는 경로만</button>
        {target && <button className="link" onClick={onReport}><Icon name="summarize" />영향 보고에서 보기</button>}
      </div>
    </aside>
  );
}
