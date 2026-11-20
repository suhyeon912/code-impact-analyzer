import { Handle, Position, useStore, type Node, type NodeProps } from '@xyflow/react';
import { LAYER_LABEL, type Layer } from '../model';
import { Icon } from './Icon';
import type { Kind } from '../types';

/**
 * 앱 공통 그래프 노드 (시안 9 · Charts · Graph). React Flow 노드로 그린다.
 *  - ImpactNode : 영향 노드 (테두리 = 영향 종류 색, 경로 번호 원, 선택 · 경로 · 흐림 상태는 state 클래스)
 *  - GroupNode  : 접힌 노드 묶음 (점선, 종류 비율 막대, 누르면 펼침)
 *  - LaneOverlay: 왼쪽에 붙은 계층 이름 칸
 */
export type ImpactNodeData = {
  cls: string; name: string; type: string; kind?: Kind; conf?: number; full: string;
  step?: string; coupled?: boolean; state: string;
};
export type GroupNodeData = { count: number; mix: [Kind, number][]; maxConf: number; links: number; layer: Layer; state: string };

export function ImpactNode({ data }: NodeProps<Node<ImpactNodeData>>) {
  return (
    <div className={`gnode ${data.kind ? `fk-${data.kind}` : 'fk-PATH'} ${data.state}`} title={data.full}>
      <Handle type="target" position={Position.Top} />
      {data.step && <em className={`gx-no${data.coupled ? ' co' : ''}${data.step.length > 2 ? ' wide' : ''}`}>{data.step}</em>}
      <span className="gnode-cls">{data.cls}</span>
      <b className="gnode-name">{data.kind === 'CHANGED' && <Icon name="star" className="star-icon" />}{data.name}</b>
      <span className="gnode-meta"><span>{data.type}</span>{data.conf !== undefined && <span>{data.conf.toFixed(2)}</span>}</span>
      <Handle type="source" position={Position.Bottom} />
      {/* 같은 계층끼리 이어지는 선은 옆면으로 (위·아래로 그리면 고리 모양이 된다) */}
      <Handle type="source" id="sr" position={Position.Right} className="side-handle" />
      <Handle type="source" id="sl" position={Position.Left} className="side-handle" />
      <Handle type="target" id="tl" position={Position.Left} className="side-handle" />
      <Handle type="target" id="tr" position={Position.Right} className="side-handle" />
      {/* 영향은 아래 계층에서 위 계층(부르는 쪽)으로도 번진다 : 그 선은 위면에서 나가 위 노드의 아래면으로 */}
      <Handle type="source" id="st" position={Position.Top} className="side-handle" />
      <Handle type="target" id="tb" position={Position.Bottom} className="side-handle" />
    </div>
  );
}

export function GroupNode({ data }: NodeProps<Node<GroupNodeData>>) {
  const total = data.mix.reduce((a, [, n]) => a + n, 0) || 1;
  return (
    <div className={`gnode ggroup ${data.state}`} title={`${LAYER_LABEL[data.layer]} 계층에서 접힌 노드 ${data.count}개 · 누르면 펼침`}>
      <Handle type="target" position={Position.Top} />
      {data.links > 0 && <span className="ggroup-links">선 {data.links}</span>}
      <b>외 {data.count}개</b>
      <span className="ggroup-mix">{data.mix.map(([k, n]) => <i key={k} className={`mix-${k}`} style={{ flex: n / total }} />)}</span>
      <small>최고 {data.maxConf.toFixed(2)} · 펼치기</small>
      <Handle type="source" position={Position.Bottom} />
      <Handle type="source" id="st" position={Position.Top} className="side-handle" />
      <Handle type="target" id="tb" position={Position.Bottom} className="side-handle" />
    </div>
  );
}

export const nodeTypes = { impact: ImpactNode, group: GroupNode };

/** 계층 이름은 그래프를 옆으로 옮겨도 왼쪽에 붙어 있다 (세로 위치 · 배율만 따라감) */
export function LaneOverlay({ rows, nodeH, lodZoom }: { rows: { layer: Layer; y: number; count: number; total: number }[]; nodeH: number; lodZoom: number }) {
  const [, ty, zoom] = useStore((s) => s.transform);
  return (
    <div className={`gx-lanes${zoom < lodZoom ? ' compact' : ''}`} aria-hidden="true">
      {rows.map((r) => (
        <div key={r.layer} className="gx-lane" style={{ top: ty + r.y * zoom, height: nodeH * zoom }}>
          {LAYER_LABEL[r.layer]}<small>{r.count === r.total ? `${r.count}개` : `${r.count} / ${r.total}`}</small>
        </div>
      ))}
    </div>
  );
}

