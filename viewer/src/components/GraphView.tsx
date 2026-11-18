import { useMemo, useState } from 'react';
import { Background, Controls, MarkerType, ReactFlow, type Edge, type Node, type NodeProps, Handle, Position } from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import type { AnalysisOutput, GraphNode, Impacted, Kind } from '../types';
import { KIND_LABEL, LAYERS, LAYER_LABEL, displayName, isCouplingRelation, layerOf, limitCoupled, location, type Layer } from '../model';
import { EvidencePath } from './EvidencePath';
import { Icon } from './Icon';
import { Dropdown } from './Dropdown';

/** 데이터 결합 선 · 라벨 색 : styles.css 의 --coupled (색 역할 2) */
const COUPLED = '#c4501c';
const KIND_ORDER: Kind[] = ['CHANGED', 'CODE_IMPACT', 'DATA_COUPLED', 'DATA_FOOTPRINT'];
const COL_W = 236, ROW_H = 110, LANE_X = -176, SIDE_GAP = 84;
/** 이보다 많으면 읽을 수 없으므로 필터를 권한다 (docs/10 10.3 maxNodes=150). */
const MAX_READABLE = 150;
/** 노드 글자를 읽을 수 있는 최소 배율. */
const READABLE_ZOOM = 0.7;

type ImpactNodeData = { label: string; type: string; kind?: Kind; conf?: number; layer: Layer; focused?: boolean };

function ImpactNode({ data }: NodeProps<Node<ImpactNodeData>>) {
  return (
    <div className={`fnode ${data.kind ? `fk-${data.kind}` : 'fk-PATH'} ${data.focused ? 'focused' : ''}`}>
      <Handle type="target" position={Position.Top} />
      <div className="fnode-name">{data.kind === 'CHANGED' && <Icon name="star" className="star-icon" />}{breakable(data.label)}</div>
      <div className="fnode-meta">
        <span>{data.type}</span>
        {data.conf !== undefined && <span>{data.conf.toFixed(2)}</span>}
      </div>
      <Handle type="source" position={Position.Bottom} />
      {/* 같은 계층끼리 이어지는 선은 옆면으로 (위·아래로 그리면 고리 모양이 된다) */}
      <Handle type="source" id="sr" position={Position.Right} className="side-handle" />
      <Handle type="source" id="sl" position={Position.Left} className="side-handle" />
      <Handle type="target" id="tl" position={Position.Left} className="side-handle" />
      <Handle type="target" id="tr" position={Position.Right} className="side-handle" />
    </div>
  );
}

/** 이름은 . # 뒤에서만 줄을 바꾼다 (updateMe/mber 처럼 낱말 중간에서 끊기지 않게). */
function breakable(label: string) {
  return label.split(/(?<=[.#])/).map((part, i) => <span key={i}>{i > 0 && <wbr />}{part}</span>);
}

function LaneNode({ data }: NodeProps<Node<{ label: string }>>) {
  return <div className="lane">{data.label}</div>;
}

const nodeTypes = { impact: ImpactNode, lane: LaneNode };

/**
 * 계층형 의존 그래프. 영향 노드와 그 증거 경로만 그린다 (전체 그래프를 그리면 화면이 멈춘다 — docs/10 10.3).
 * 실선 = 코드 경로, 점선 = 데이터 결합.
 *
 * 2차 UI 개선 : 읽을 수 있는 최소 배율, 계층 필터, 데이터 결합 상위 N, 더블클릭 포커스(그 노드를 지나는 경로만),
 * 노드 수 상한 안내, 위 계층 이웃의 평균 위치로 열 순서를 정해 선 교차를 줄인다.
 */
export function GraphView({ out, nodes, focus, onFocus }: {
  out: AnalysisOutput; nodes: Map<string, GraphNode>;
  /** 주소(?focus=)로 받은 포커스 노드. 포커스를 바꾸면 onFocus 로 주소를 고친다 */
  focus?: string; onFocus: (nodeKey: string | null) => void;
}) {
  const [minConf, setMinConf] = useState(0.15);
  const [topN, setTopN] = useState(0);
  const [kinds, setKinds] = useState<Record<Kind, boolean>>({ CHANGED: true, CODE_IMPACT: true, DATA_COUPLED: true, DATA_FOOTPRINT: true });
  const [hiddenLayers, setHiddenLayers] = useState<Set<Layer>>(new Set());
  const setFocus = onFocus;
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

  const layerKey = (key: string) => layerOf(key, impacted.get(key)?.nodeType ?? nodes.get(key)?.type ?? 'UNKNOWN', nodes);

  const { flowNodes, flowEdges, counts, presentLayers } = useMemo(() => {
    const all = [...impacted.values()];
    const keepCoupled = new Set(limitCoupled(all.filter((n) => n.kind === 'DATA_COUPLED'), topN).map((n) => n.nodeKey));
    let visible = all.filter((n) => kinds[n.kind] && (n.kind === 'CHANGED' || n.confidence >= minConf)
      && (n.kind !== 'DATA_COUPLED' || keepCoupled.has(n.nodeKey)));
    // 포커스 : 그 노드를 경로에 포함하는 대상(과 그 노드 자신의 경로)만 남긴다
    if (focus) visible = visible.filter((n) => n.nodeKey === focus || n.evidencePath.some((s) => s.nodeKey === focus));

    const keys = new Set<string>();
    const edgeMap = new Map<string, Edge>();
    let couplingLabeled = false;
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
        // 데이터 결합 라벨은 한 번만 (선이 여러 개면 같은 글자가 겹친다. 나머지는 범례로 구분)
        const labeled = (coupling && !couplingLabeled) || s.relation === 'WRITES';
        if (coupling) couplingLabeled = true;
        edgeMap.set(id, {
          id, source: from, target: s.nodeKey,
          label: labeled ? (coupling ? '데이터 결합' : '테이블 쓰기') : undefined,
          labelStyle: { fontSize: 12, fill: coupling ? COUPLED : '#3d3d3d', fontWeight: 700 },
          labelBgStyle: { fill: '#fff' },
          style: { stroke: coupling ? COUPLED : '#636363', strokeWidth: 1 + s.confidence * 1.5, strokeDasharray: coupling ? '6 4' : undefined },
          markerEnd: { type: MarkerType.ArrowClosed, color: coupling ? COUPLED : '#636363' },
        });
      });
    }
    const presentLayers = new Set([...keys].map(layerKey));
    // 이어진 선이 없는 변경 노드(예: 필드 추가로 승격된 accessor)는 기본으로 숨긴다.
    const linked = new Set([...edgeMap.values()].flatMap((e) => [e.source, e.target]));
    const shown = [...keys].filter((k) => (showIsolated || linked.has(k)) && !hiddenLayers.has(layerKey(k)));
    const shownSet = new Set(shown);

    // 왼쪽 = 변경 코드의 체인(코드 영향·데이터 발자국), 오른쪽 = 데이터 결합으로 도달한 체인.
    // 두 체인이 공유 테이블에서 만나는 구조가 한눈에 보이도록 열을 나눈다 (docs/10 10.3).
    const left = new Map<Layer, string[]>(), right = new Map<Layer, string[]>();
    for (const key of shown) {
      const side = impacted.get(key)?.kind === 'DATA_COUPLED' ? right : left;
      const layer = layerKey(key);
      side.set(layer, [...(side.get(layer) ?? []), key]);
    }

    // 열 순서 : 이미 배치한 이웃(위 계층)의 평균 열 위치 순. 이름순보다 선이 덜 엇갈린다.
    const neighbors = new Map<string, string[]>();
    for (const e of edgeMap.values()) {
      if (!shownSet.has(e.source) || !shownSet.has(e.target)) continue;
      neighbors.set(e.source, [...(neighbors.get(e.source) ?? []), e.target]);
      neighbors.set(e.target, [...(neighbors.get(e.target) ?? []), e.source]);
    }
    const column = new Map<string, number>();
    const order = (list: string[] | undefined) => {
      if (!list) return [];
      const score = (k: string) => {
        const placed = (neighbors.get(k) ?? []).map((n) => column.get(n)).filter((c): c is number => c !== undefined);
        return placed.length ? placed.reduce((a, b) => a + b, 0) / placed.length : Number.MAX_SAFE_INTEGER;
      };
      return [...list].sort((a, b) => score(a) - score(b) || a.localeCompare(b));
    };

    const leftWidth = Math.max(1, ...[...left.values()].map((l) => l.length));
    const rightX = leftWidth * COL_W + SIDE_GAP;
    const flowNodes: Node[] = [];
    const place = (list: string[], x0: number, y: number, layer: Layer) => {
      list.forEach((key, col) => {
        column.set(key, x0 / COL_W + col);
        const imp = impacted.get(key);
        const g = nodes.get(key);
        flowNodes.push({
          id: key, type: 'impact', position: { x: x0 + col * COL_W, y },
          data: { label: displayName(key, imp?.name ?? g?.name ?? key, nodes), type: imp?.nodeType ?? g?.type ?? '', kind: imp?.kind, conf: imp?.confidence, layer, focused: key === focus },
        });
      });
    };
    let row = 0;
    for (const layer of LAYERS) {
      if (!left.has(layer) && !right.has(layer)) continue;
      const y = row * ROW_H;
      flowNodes.push({ id: `lane-${layer}`, type: 'lane', position: { x: LANE_X, y: y + 8 }, data: { label: LAYER_LABEL[layer] }, draggable: false, selectable: false });
      place(order(left.get(layer)), 0, y, layer);
      place(order(right.get(layer)), rightX, y, layer);
      row++;
    }
    const counts = { nodes: shown.length, hidden: [...keys].filter((k) => !linked.has(k)).length, coupled: visible.filter((n) => n.kind === 'DATA_COUPLED').length };
    const pos = new Map(flowNodes.map((n) => [n.id, n.position]));
    const flowEdges = [...edgeMap.values()].filter((e) => shownSet.has(e.source) && shownSet.has(e.target)).map((e) => {
      const a = pos.get(e.source), b = pos.get(e.target);
      if (!a || !b || a.y !== b.y) return e;
      return a.x < b.x ? { ...e, sourceHandle: 'sr', targetHandle: 'tl' } : { ...e, sourceHandle: 'sl', targetHandle: 'tr' };
    });
    return { flowNodes, flowEdges, counts, presentLayers };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [impacted, nodes, minConf, topN, kinds, hiddenLayers, focus, showIsolated]);

  if (!out.impact) return <p className="muted">영향 분석 결과가 없습니다.</p>;

  const toggleLayer = (l: Layer) => {
    const next = new Set(hiddenLayers);
    if (next.has(l)) next.delete(l); else next.add(l);
    setHiddenLayers(next);
  };
  const focusNode = focus ? impacted.get(focus) ?? undefined : undefined;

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
        <Dropdown label="데이터 결합 범위" value={topN} onChange={setTopN}
                  options={[{ value: 0, label: '데이터 결합 전체' }, ...[1, 3, 5, 10].map((n) => ({ value: n, label: `공유 SQL 상위 ${n}개` }))]} />
        <label className="check">
          <input type="checkbox" checked={showIsolated} onChange={(e) => setShowIsolated(e.target.checked)} />
          연결 없는 노드 {counts.hidden > 0 && !showIsolated ? `(${counts.hidden})` : ''}
        </label>
        <span className="muted">노드 {counts.nodes} · 데이터 결합 {counts.coupled}</span>
        <span className="legend"><Icon name="star" className="star-icon" />변경<i className="solid" /> 코드 경로 <i className="dashed" /> 데이터 결합</span>
        <div className="layer-filter">
          <span className="muted">계층</span>
          {LAYERS.filter((l) => presentLayers.has(l)).map((l) => (
            <label key={l} className="check">
              <input type="checkbox" checked={!hiddenLayers.has(l)} onChange={() => toggleLayer(l)} />{LAYER_LABEL[l]}
            </label>
          ))}
        </div>
      </div>
      {counts.nodes > MAX_READABLE && (
        <div className="banner"><Icon name="visibility" />노드가 {counts.nodes}개로 많아 한 화면에서 읽기 어렵습니다.</div>
      )}
      {focus && (
        <div className="banner focus-banner">
          <Icon name="center_focus_strong" /><span><b>{focusNode ? displayName(focus, focusNode.name, nodes) : focus}</b> 을(를) 지나는 경로</span>
          <button className="btn" onClick={() => setFocus(null)}><Icon name="close" />전체 보기</button>
        </div>
      )}
      {/* 노드를 고르기 전에는 그래프가 전체 폭을 쓴다 (빈 상세 칸 대신 안내 한 줄) */}
      <div className={`graph-body ${selected ? '' : 'solo'}`}>
        <div className="graph-canvas">
          {!selected && <div className="graph-hint muted"><Icon name="touch_app" />노드를 누르면 상세와 증거 경로, 두 번 누르면 그 노드를 지나는 경로만</div>}
          <ReactFlow
            key={`${focus ?? ''}|${counts.nodes}`}
            nodes={flowNodes} edges={flowEdges} nodeTypes={nodeTypes}
            minZoom={0.2}
            onInit={(rf) => setTimeout(() => {
              // 한 화면에 다 넣으면 글자를 읽을 수 없을 때는 읽을 수 있는 배율로 왼쪽 위(계층 이름·변경 지점)부터 보여 준다
              Promise.resolve(rf.fitView({ padding: 0.12, maxZoom: 1.1 })).then(() => {
                if (rf.getZoom() < READABLE_ZOOM) rf.setViewport({ x: -LANE_X * READABLE_ZOOM + 16, y: 24, zoom: READABLE_ZOOM });
              });
            }, 50)}
            nodesConnectable={false} proOptions={{ hideAttribution: true }} zoomOnDoubleClick={false}
            onNodeClick={(_, node) => setSelected(impacted.get(node.id))}
            onNodeDoubleClick={(_, node) => { if (!node.id.startsWith('lane-')) setFocus(node.id); }}
          >
            <Background gap={24} color="#e8e8e8" />
            <Controls showInteractive={false} />
          </ReactFlow>
        </div>
        {selected && (
        <aside className="graph-side panel">
          <h3><Icon name="info" />노드 상세<button className="btn icon-btn side-close" onClick={() => setSelected(undefined)} aria-label="상세 닫기" data-tip="닫기"><Icon name="close" /></button></h3>
            <>
              <p className="muted">{location(selected.nodeKey, nodes)} · 깊이 {selected.depth}</p>
              <EvidencePath target={selected} nodes={nodes} />
              <button className="link" onClick={() => setFocus(selected.nodeKey)}><Icon name="center_focus_strong" />이 노드를 지나는 경로만</button>
            </>
        </aside>
        )}
      </div>
    </div>
  );
}
