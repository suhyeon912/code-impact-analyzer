import { useMemo, useState } from 'react';
import { Background, Controls, MarkerType, ReactFlow, type Edge, type Node, type NodeProps, Handle, Position } from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import type { AnalysisOutput, GraphNode, Impacted, Kind } from '../types';
import { KIND_LABEL, LAYERS, LAYER_LABEL, displayName, isCouplingRelation, layerOf, location, type Layer } from '../model';
import { EvidencePath } from './EvidencePath';

const KIND_ORDER: Kind[] = ['CHANGED', 'CODE_IMPACT', 'DATA_COUPLED', 'DATA_FOOTPRINT'];
const COL_W = 250, ROW_H = 110, LANE_X = -190;

type ImpactNodeData = { label: string; type: string; kind?: Kind; conf?: number; layer: Layer };

function ImpactNode({ data }: NodeProps<Node<ImpactNodeData>>) {
  return (
    <div className={`fnode ${data.kind ? `fk-${data.kind}` : 'fk-PATH'}`}>
      <Handle type="target" position={Position.Top} />
      <div className="fnode-name">{data.kind === 'CHANGED' && '★ '}{data.label}</div>
      <div className="fnode-meta">
        <span>{data.type}</span>
        {data.conf !== undefined && <span>{data.conf.toFixed(2)}</span>}
      </div>
      <Handle type="source" position={Position.Bottom} />
    </div>
  );
}

function LaneNode({ data }: NodeProps<Node<{ label: string }>>) {
  return <div className="lane">{data.label}</div>;
}

const nodeTypes = { impact: ImpactNode, lane: LaneNode };

/**
 * 계층형 의존 그래프. 영향 노드와 그 증거 경로만 그린다 (전체 그래프를 그리면 화면이 멈춘다 — docs/10 10.3).
 * 실선 = 코드 경로, 점선 = 데이터 결합.
 */
export function GraphView({ out, nodes }: { out: AnalysisOutput; nodes: Map<string, GraphNode> }) {
  const [minConf, setMinConf] = useState(0.15);
  const [kinds, setKinds] = useState<Record<Kind, boolean>>({ CHANGED: true, CODE_IMPACT: true, DATA_COUPLED: true, DATA_FOOTPRINT: true });
  const [selected, setSelected] = useState<Impacted | undefined>();
  const [showIsolated, setShowIsolated] = useState(false);

  const impacted = useMemo(() => {
    const best = new Map<string, Impacted>();
    for (const n of out.impact?.nodes ?? []) {
      const prev = best.get(n.nodeKey);
      if (!prev || KIND_ORDER.indexOf(n.kind) < KIND_ORDER.indexOf(prev.kind)) best.set(n.nodeKey, n);
    }
    return best;
  }, [out]);

  const { flowNodes, flowEdges, counts } = useMemo(() => {
    const visible = [...impacted.values()].filter((n) => kinds[n.kind] && (n.kind === 'CHANGED' || n.confidence >= minConf));
    const keys = new Set<string>();
    const edgeMap = new Map<string, Edge>();
    for (const n of visible) {
      n.evidencePath.forEach((s, i) => {
        keys.add(s.nodeKey);
        if (i === 0) return;
        const from = n.evidencePath[i - 1].nodeKey;
        // 쓰기 테이블 → 같은 테이블(데이터 결합) 단계는 노드가 같으므로 선을 긋지 않는다.
        if (from === s.nodeKey) return;
        const id = `${from}->${s.nodeKey}`;
        if (edgeMap.has(id)) return;
        const coupling = isCouplingRelation(s.relation) || s.relation === 'CHANGED';
        // 라벨은 데이터 계층으로 넘어가는 지점에만 단다. 나머지 관계는 노드를 누르면 경로에서 보인다.
        const labeled = coupling || s.relation === 'WRITES';
        edgeMap.set(id, {
          id, source: from, target: s.nodeKey,
          label: labeled ? (coupling ? '데이터 결합' : '테이블 쓰기') : undefined,
          labelStyle: { fontSize: 11, fill: coupling ? '#b3262b' : '#3d3d3d', fontWeight: 700 },
          labelBgStyle: { fill: '#fff' },
          style: { stroke: coupling ? '#b3262b' : '#636363', strokeWidth: 1 + s.confidence * 1.5, strokeDasharray: coupling ? '6 4' : undefined },
          markerEnd: { type: MarkerType.ArrowClosed, color: coupling ? '#b3262b' : '#636363' },
        });
      });
    }
    // 이어진 선이 없는 변경 노드(예: 필드 추가로 승격된 accessor)는 기본으로 숨긴다.
    const linked = new Set([...edgeMap.values()].flatMap((e) => [e.source, e.target]));
    const shown = [...keys].filter((k) => showIsolated || linked.has(k));

    // 왼쪽 = 변경 코드의 체인(코드 영향·데이터 발자국), 오른쪽 = 데이터 결합으로 도달한 체인.
    // 두 체인이 공유 테이블에서 만나는 구조가 한눈에 보이도록 열을 나눈다 (docs/10 10.3).
    const left = new Map<Layer, string[]>(), right = new Map<Layer, string[]>();
    for (const key of shown) {
      const type = impacted.get(key)?.nodeType ?? nodes.get(key)?.type ?? 'UNKNOWN';
      const layer = layerOf(key, type, nodes);
      const side = impacted.get(key)?.kind === 'DATA_COUPLED' ? right : left;
      side.set(layer, [...(side.get(layer) ?? []), key]);
    }
    const leftWidth = Math.max(1, ...[...left.values()].map((l) => l.length));
    const rightX = leftWidth * COL_W + 140;
    const place = (list: string[] | undefined, x0: number, y: number, layer: Layer, out: Node[]) => {
      [...(list ?? [])].sort().forEach((key, col) => {
        const imp = impacted.get(key);
        const g = nodes.get(key);
        out.push({
          id: key, type: 'impact', position: { x: x0 + col * COL_W, y },
          data: { label: displayName(key, imp?.name ?? g?.name ?? key, nodes), type: imp?.nodeType ?? g?.type ?? '', kind: imp?.kind, conf: imp?.confidence, layer },
        });
      });
    };
    const flowNodes: Node[] = [];
    let row = 0;
    for (const layer of LAYERS) {
      if (!left.has(layer) && !right.has(layer)) continue;
      const y = row * ROW_H;
      flowNodes.push({ id: `lane-${layer}`, type: 'lane', position: { x: LANE_X, y: y + 8 }, data: { label: LAYER_LABEL[layer] }, draggable: false, selectable: false });
      place(left.get(layer), 0, y, layer, flowNodes);
      place(right.get(layer), rightX, y, layer, flowNodes);
      row++;
    }
    const counts = { nodes: shown.length, hidden: keys.size - shown.length, coupled: visible.filter((n) => n.kind === 'DATA_COUPLED').length };
    return { flowNodes, flowEdges: [...edgeMap.values()], counts };
  }, [impacted, nodes, minConf, kinds, showIsolated]);

  if (!out.impact) return <p className="muted">영향 분석 결과가 없습니다.</p>;

  return (
    <div className="graph-wrap">
      <div className="graph-toolbar">
        <label>최소 신뢰도
          <input type="range" min={0.15} max={1} step={0.05} value={minConf} onChange={(e) => setMinConf(Number(e.target.value))} />
          <span className="conf">{minConf.toFixed(2)}</span>
        </label>
        {(['CODE_IMPACT', 'DATA_COUPLED', 'DATA_FOOTPRINT'] as Kind[]).map((k) => (
          <label key={k} className="check">
            <input type="checkbox" checked={kinds[k]} onChange={(e) => setKinds({ ...kinds, [k]: e.target.checked })} />
            <span className={`kind-tag kind-${k}`}>{KIND_LABEL[k]}</span>
          </label>
        ))}
        <label className="check">
          <input type="checkbox" checked={showIsolated} onChange={(e) => setShowIsolated(e.target.checked)} />
          연결 없는 노드 {counts.hidden > 0 && !showIsolated ? `(${counts.hidden})` : ''}
        </label>
        <span className="muted">노드 {counts.nodes} · 데이터 결합 {counts.coupled}</span>
        <span className="legend"><b>★</b> 변경 <i className="solid" /> 코드 경로 <i className="dashed" /> 데이터 결합</span>
      </div>
      <div className="graph-body">
        <div className="graph-canvas">
          <ReactFlow
            nodes={flowNodes} edges={flowEdges} nodeTypes={nodeTypes} fitView minZoom={0.2}
            nodesConnectable={false} proOptions={{ hideAttribution: true }}
            onNodeClick={(_, node) => setSelected(impacted.get(node.id))}
          >
            <Background gap={24} color="#e8e8e8" />
            <Controls showInteractive={false} />
          </ReactFlow>
        </div>
        <aside className="graph-side panel">
          <h3>노드 상세</h3>
          {selected ? (
            <>
              <p className="muted">{location(selected.nodeKey, nodes)} · 깊이 {selected.depth}</p>
              <EvidencePath target={selected} nodes={nodes} />
            </>
          ) : <p className="muted empty">노드를 누르면 영향 경로를 보여줍니다.</p>}
        </aside>
      </div>
    </div>
  );
}
