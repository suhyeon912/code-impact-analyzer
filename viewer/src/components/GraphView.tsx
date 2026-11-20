import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Background, Controls, MarkerType, MiniMap, ReactFlow, useStore,
  type Edge, type Node, type NodeProps, type ReactFlowInstance, Handle, Position,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import type { AnalysisOutput, GraphNode, Impacted, Kind } from '../types';
import { KIND_LABEL, LAYERS, LAYER_LABEL, displayName, isCouplingRelation, layerOf, limitCoupled, type Layer } from '../model';
import { Icon } from './Icon';
import { Dropdown } from './Dropdown';
import { Inspector } from '../graph/Inspector';
import { couplingOf, edgeIndex, explainPath, pathEdges as edgesFromPaths } from '../graph/path';

/** 데이터 결합 선 · 라벨 색 : styles.css 의 --coupled (색 역할 2) */
const COUPLED = '#c4501c';
const KIND_ORDER: Kind[] = ['CHANGED', 'CODE_IMPACT', 'DATA_COUPLED', 'DATA_FOOTPRINT'];
const NODE_W = 200, NODE_H = 62, COL_W = 222, ROW_H = 110, SIDE_GAP = 72;
/** 계층 이름 칸 폭 (그래프 왼쪽에 고정) */
const LANE_W = 104;
/** 이보다 많으면 읽을 수 없으므로 필터를 권한다 (docs/10 10.3 maxNodes=150). */
const MAX_READABLE = 150;
/** 노드 글자를 읽을 수 있는 최소 배율. 맞춤도 이 아래로 내려가지 않는다 */
const READABLE_ZOOM = 0.7;
/** 이 배율 아래에서는 글자 없는 막대로 그린다 */
const LOD_ZOOM = 0.5;
/** 한 계층에 이보다 많으면 접는다 (상위 FOLD_KEEP 개 + 묶음 노드) */
const FOLD_OVER = 8, FOLD_KEEP = 6;
/** 그래프 판 최소 폭. 상세를 열면 이보다 좁아질 때는 상세를 겹쳐 연다 */
const GRAPH_MIN = 560;
const INS_W = { min: 280, max: 480, def: 320 };
const DEFAULTS = { minConf: 0.15, topN: 0 };
const ALL_KINDS: Record<Kind, boolean> = { CHANGED: true, CODE_IMPACT: true, DATA_COUPLED: true, DATA_FOOTPRINT: true };

type ImpactNodeData = {
  cls: string; name: string; type: string; kind?: Kind; conf?: number; full: string;
  step?: string; coupled?: boolean; state: string;
};
type GroupNodeData = { count: number; mix: [Kind, number][]; maxConf: number; links: number; layer: Layer; state: string };

function ImpactNode({ data }: NodeProps<Node<ImpactNodeData>>) {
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

function GroupNode({ data }: NodeProps<Node<GroupNodeData>>) {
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

const nodeTypes = { impact: ImpactNode, group: GroupNode };

/** 이름 두 줄 : 1줄 클래스(또는 HTTP 메서드) · 2줄 메서드(또는 경로) */
function splitName(label: string, type: string): [string, string] {
  if (type === 'API') { const i = label.indexOf(' '); return i > 0 ? [label.slice(0, i), label.slice(i + 1)] : ['', label]; }
  const i = label.lastIndexOf('.');
  return i > 0 && type !== 'TABLE' && type !== 'SQL' ? [label.slice(0, i), label.slice(i + 1)] : ['', label];
}

/** 계층 이름은 그래프를 옆으로 옮겨도 왼쪽에 붙어 있다 (세로 위치 · 배율만 따라감) */
function LaneOverlay({ rows }: { rows: { layer: Layer; y: number; count: number; total: number }[] }) {
  const [, ty, zoom] = useStore((s) => s.transform);
  return (
    <div className={`gx-lanes${zoom < LOD_ZOOM ? ' compact' : ''}`} aria-hidden="true">
      {rows.map((r) => (
        <div key={r.layer} className="gx-lane" style={{ top: ty + r.y * zoom, height: NODE_H * zoom }}>
          {LAYER_LABEL[r.layer]}<small>{r.count === r.total ? `${r.count}개` : `${r.count} / ${r.total}`}</small>
        </div>
      ))}
    </div>
  );
}

/** 배율이 LOD_ZOOM 아래로 내려가면 알린다 (글자 없는 막대로 그리기) */
function LodWatch({ onChange }: { onChange: (lod: boolean) => void }) {
  const lod = useStore((s) => s.transform[2] < LOD_ZOOM);
  useEffect(() => onChange(lod), [lod, onChange]);
  return null;
}

/**
 * 계층형 의존 그래프 (캔버스 검토 C-1 ~ C-7). 영향 노드와 그 증거 경로만 그린다 (전체 그래프를 그리면 화면이 멈춘다 — docs/10 10.3).
 * 왼쪽 필터 칸 · 가운데 그래프 · 오른쪽 상세. 노드를 고르면 변경 지점까지의 경로를 번호와 함께 강조하고 나머지는 흐리게.
 * 배치는 필터가 바뀔 때만 다시 계산하고, 고르기 · 강조 · 올리기는 모양만 바꾼다. 위치 · 배율은 [맞춤] 을 누를 때만 바뀐다.
 */
export function GraphView({ out, nodes, focus, onFocus, selected, onSelect, onNavigate }: {
  out: AnalysisOutput; nodes: Map<string, GraphNode>;
  /** 주소(?focus=)로 받은 「경로만 보기」 노드 */
  focus?: string; onFocus: (nodeKey: string | null) => void;
  /** 주소(?node=)로 받은 고른 노드. push = 참조 · 검색으로 옮김 (뒤로 가기로 돌아올 수 있게 기록) */
  selected?: string; onSelect: (nodeKey: string | null, push: boolean) => void;
  onNavigate: (tab: 'report' | 'changes') => void;
}) {
  const [minConf, setMinConf] = useState(DEFAULTS.minConf);
  const [topN, setTopN] = useState(DEFAULTS.topN);
  const [kinds, setKinds] = useState<Record<Kind, boolean>>(ALL_KINDS);
  const [hiddenLayers, setHiddenLayers] = useState<Set<Layer>>(new Set());
  const [showIsolated, setShowIsolated] = useState(false);
  const [expanded, setExpanded] = useState<Set<Layer>>(new Set());
  const [pinned, setPinned] = useState<string | null>(null);
  const [highlight, setHighlight] = useState(true);
  const [hover, setHover] = useState<string | null>(null);
  const [stepHover, setStepHover] = useState<string | null>(null);
  const [kfocus, setKfocus] = useState<string | null>(null);
  const [railOpen, setRailOpen] = useState(() => window.innerWidth >= 1280);
  const [insW, setInsW] = useState(() => {
    try { const v = Number(localStorage.getItem('cia.inspectorWidth')); return v >= INS_W.min && v <= INS_W.max ? v : INS_W.def; } catch { return INS_W.def; }
  });
  const [wrapW, setWrapW] = useState(1400);
  const [lod, setLod] = useState(false);
  const [big, setBig] = useState(false);
  const [trail, setTrail] = useState<string[]>([]);
  const [query, setQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchActive, setSearchActive] = useState(0);
  const rf = useRef<ReactFlowInstance | null>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const searchBox = useRef<HTMLInputElement>(null);
  const canvas = useRef<HTMLDivElement>(null);

  // 영향 대상 : 같은 노드가 여러 종류로 나오면 우선순위가 높은 종류 하나
  const impacted = useMemo(() => {
    const best = new Map<string, Impacted>();
    for (const n of out.impact?.nodes ?? []) {
      const prev = best.get(n.nodeKey);
      if (!prev || KIND_ORDER.indexOf(n.kind) < KIND_ORDER.indexOf(prev.kind)) best.set(n.nodeKey, n);
    }
    return best;
  }, [out]);
  const eidx = useMemo(() => edgeIndex(out.edges), [out]);
  const layerKey = useCallback((key: string) => layerOf(key, impacted.get(key)?.nodeType ?? nodes.get(key)?.type ?? 'UNKNOWN', nodes), [impacted, nodes]);
  const nameOf = useCallback((key: string) => {
    const imp = impacted.get(key);
    return displayName(key, imp?.name ?? nodes.get(key)?.name ?? key, nodes);
  }, [impacted, nodes]);

  // 검색 대상 : 모든 영향 노드와 그 경로 위 노드 (필터와 무관)
  const universe = useMemo(() => {
    const m = new Map<string, { type: string; conf: number }>();
    for (const n of impacted.values()) n.evidencePath.forEach((s) => {
      const prev = m.get(s.nodeKey);
      const conf = impacted.get(s.nodeKey)?.confidence ?? s.confidence;
      if (!prev || conf > prev.conf) m.set(s.nodeKey, { type: s.nodeType, conf });
    });
    return m;
  }, [impacted]);
  const totals = useMemo(() => {
    const kind: Record<string, number> = {}, layer: Record<string, number> = {};
    for (const n of impacted.values()) kind[n.kind] = (kind[n.kind] ?? 0) + 1;
    for (const k of universe.keys()) { const l = layerKey(k); layer[l] = (layer[l] ?? 0) + 1; }
    return { kind, layer };
  }, [impacted, universe, layerKey]);

  /* ── 1. 걸러서 배치 (필터 · 접기 · 경로만 보기가 바뀔 때만) ── */
  const layout = useMemo(() => {
    const all = [...impacted.values()];
    const keepCoupled = new Set(limitCoupled(all.filter((n) => n.kind === 'DATA_COUPLED'), topN).map((n) => n.nodeKey));
    let visible = all.filter((n) => kinds[n.kind] && (n.kind === 'CHANGED' || n.confidence >= minConf)
      && (n.kind !== 'DATA_COUPLED' || keepCoupled.has(n.nodeKey)));
    if (focus) visible = visible.filter((n) => n.nodeKey === focus || n.evidencePath.some((s) => s.nodeKey === focus));
    const visibleKind: Record<string, number> = {};
    for (const n of visible) visibleKind[n.kind] = (visibleKind[n.kind] ?? 0) + 1;

    const baseKeys = new Set(visible.flatMap((n) => n.evidencePath.map((s) => s.nodeKey)));
    // 검색으로 고른 필터 밖 노드 : 필터는 그대로 두고 그 노드와 경로만 더 그린다
    const forced = new Set<string>();
    if (pinned) {
      const t = impacted.get(pinned);
      if (t && !visible.includes(t)) visible = [...visible, t];
      (t?.evidencePath.map((s) => s.nodeKey) ?? [pinned]).forEach((k) => forced.add(k));
    }

    const keys = new Set<string>();
    const edgeMap = new Map<string, Edge & { data: { coupling: boolean } }>();
    const tablesLabeled = new Set<string>();
    for (const n of visible) {
      n.evidencePath.forEach((s, i) => {
        keys.add(s.nodeKey);
        if (i === 0) return;
        const from = n.evidencePath[i - 1].nodeKey;
        // 쓰기 테이블 → 같은 테이블(데이터 결합) 단계는 노드가 같으므로 선을 긋지 않는다.
        if (from === s.nodeKey) return;
        const id = `${from}->${s.nodeKey}`;
        if (edgeMap.has(id)) return;
        const cpl = s.relation === 'CHANGED' ? couplingOf(n.evidencePath, i) : undefined;
        const coupling = !!cpl || isCouplingRelation(s.relation);
        // 선 이름 : 데이터 결합은 테이블마다 한 번 「데이터 결합 · 테이블 쓰기 → 읽기」, 테이블 쓰기는 그 자리에
        let label: string | undefined;
        if (cpl && !tablesLabeled.has(cpl.table)) { label = cpl.label; tablesLabeled.add(cpl.table); }
        else if (s.relation === 'WRITES') label = '테이블 쓰기';
        edgeMap.set(id, {
          id, source: from, target: s.nodeKey, label, data: { coupling },
          labelStyle: { fontSize: 12, fill: coupling ? COUPLED : '#3d3d3d', fontWeight: 700 },
          labelBgStyle: { fill: '#fff' },
          style: { stroke: coupling ? COUPLED : '#636363', strokeWidth: 1.6, strokeDasharray: coupling ? '6 4' : undefined },
          markerEnd: { type: MarkerType.ArrowClosed, color: coupling ? COUPLED : '#636363' },
        });
      });
    }
    // 이어진 선이 없는 변경 노드(예: 필드 추가로 승격된 accessor)는 기본으로 숨긴다.
    const linked = new Set([...edgeMap.values()].flatMap((e) => [e.source, e.target]));
    let shown = [...keys].filter((k) => forced.has(k) || ((showIsolated || linked.has(k)) && !hiddenLayers.has(layerKey(k))));
    const isolatedHidden = [...keys].filter((k) => !linked.has(k)).length;
    // 파란 점선은 필터 때문에 원래 안 보였을 노드에만
    const pinOnly = new Set([...forced].filter((k) => !baseKeys.has(k) || !((showIsolated || linked.has(k)) && !hiddenLayers.has(layerKey(k)))));

    // 계층 접기 : 한 계층에 FOLD_OVER 개를 넘으면 신뢰도 상위만 두고 나머지는 묶음 노드 하나로.
    // 변경 노드 · 고른 노드의 경로 · 검색으로 고른 노드는 접지 않는다.
    const selTarget = selected ? impacted.get(selected) : undefined;
    const never = new Set<string>([...forced, ...(selTarget?.evidencePath.map((s) => s.nodeKey) ?? []), ...(selected ? [selected] : [])]);
    const confOf = (k: string) => impacted.get(k)?.confidence ?? universe.get(k)?.conf ?? 0;
    const fold = new Map<string, Layer>();
    const groups = new Map<Layer, GroupNodeData>();
    const byLayer = new Map<Layer, string[]>();
    for (const k of shown) { const l = layerKey(k); byLayer.set(l, [...(byLayer.get(l) ?? []), k]); }
    for (const [layer, list] of byLayer) {
      if (list.length <= FOLD_OVER || expanded.has(layer)) continue;
      const must = list.filter((k) => never.has(k) || impacted.get(k)?.kind === 'CHANGED');
      const rest = list.filter((k) => !must.includes(k)).sort((a, b) => confOf(b) - confOf(a));
      const room = Math.max(0, FOLD_KEEP - must.length);
      const folded = rest.slice(room);
      if (folded.length < 2) continue;
      const mix = new Map<Kind, number>();
      for (const k of folded) {
        fold.set(k, layer);
        const kind = impacted.get(k)?.kind;
        if (kind) mix.set(kind, (mix.get(kind) ?? 0) + 1);
      }
      groups.set(layer, { count: folded.length, mix: KIND_ORDER.filter((k) => mix.has(k)).map((k) => [k, mix.get(k)!]), maxConf: Math.max(...folded.map(confOf)), links: 0, layer, state: '' });
    }
    shown = shown.filter((k) => !fold.has(k));
    const groupId = (l: Layer) => `group:${l}`;
    const mapId = (k: string) => (fold.has(k) ? groupId(fold.get(k)!) : k);

    // 접힌 노드로 가는 선은 묶음 노드로 모은다 (선이 조용히 사라지지 않게)
    const shownSet = new Set(shown);
    const edges = new Map<string, Edge & { data: { coupling: boolean; group?: boolean } }>();
    for (const e of edgeMap.values()) {
      const s = mapId(e.source), t = mapId(e.target);
      if (s === t) continue;
      if (!(shownSet.has(s) || s.startsWith('group:')) || !(shownSet.has(t) || t.startsWith('group:'))) continue;
      const g = s.startsWith('group:') || t.startsWith('group:');
      if (g) { const l = (s.startsWith('group:') ? fold.get(e.source) : fold.get(e.target))!; groups.get(l)!.links++; }
      const id = `${s}->${t}`;
      if (edges.has(id)) continue;
      edges.set(id, g ? { ...e, id, source: s, target: t, label: undefined, data: { ...e.data, group: true } } : e);
    }

    // 왼쪽 = 변경 코드의 체인(코드 영향 · 데이터 발자국), 오른쪽 = 데이터 결합으로 도달한 체인 (docs/10 10.3)
    const left = new Map<Layer, string[]>(), right = new Map<Layer, string[]>();
    for (const key of shown) {
      const side = impacted.get(key)?.kind === 'DATA_COUPLED' ? right : left;
      const layer = layerKey(key);
      side.set(layer, [...(side.get(layer) ?? []), key]);
    }
    for (const l of groups.keys()) left.set(l, [...(left.get(l) ?? []), groupId(l)]);

    // 열 순서 : 이미 배치한 이웃(위 계층)의 평균 열 위치 순. 이름순보다 선이 덜 엇갈린다.
    const neighbors = new Map<string, string[]>();
    for (const e of edges.values()) {
      neighbors.set(e.source, [...(neighbors.get(e.source) ?? []), e.target]);
      neighbors.set(e.target, [...(neighbors.get(e.target) ?? []), e.source]);
    }
    const column = new Map<string, number>();
    const order = (list: string[] | undefined) => {
      if (!list) return [];
      const score = (k: string) => {
        if (k.startsWith('group:')) return Number.MAX_SAFE_INTEGER;
        const placed = (neighbors.get(k) ?? []).map((n) => column.get(n)).filter((c): c is number => c !== undefined);
        return placed.length ? placed.reduce((a, b) => a + b, 0) / placed.length : Number.MAX_SAFE_INTEGER - 1;
      };
      return [...list].sort((a, b) => score(a) - score(b) || a.localeCompare(b));
    };

    const leftWidth = Math.max(1, ...[...left.values()].map((l) => l.length));
    const rightX = leftWidth * COL_W + SIDE_GAP;
    const placed: { id: string; x: number; y: number; layer: Layer }[] = [];
    const rows: { layer: Layer; y: number; count: number; total: number }[] = [];
    let row = 0;
    for (const layer of LAYERS) {
      if (!left.has(layer) && !right.has(layer)) continue;
      const y = row * ROW_H;
      const put = (list: string[], x0: number) => list.forEach((key, col) => { column.set(key, x0 / COL_W + col); placed.push({ id: key, x: x0 + col * COL_W, y, layer }); });
      put(order(left.get(layer)), 0);
      put(order(right.get(layer)), rightX);
      const count = (byLayer.get(layer) ?? []).length;
      rows.push({ layer, y, count, total: totals.layer[layer] ?? count });
      row++;
    }
    const pos = new Map(placed.map((p) => [p.id, p]));
    // 데이터 결합 이름표는 테이블에서 가장 가까운(짧은) 결합 선 하나에만 단다.
    // 긴 선 가운데에 달면 같은 테이블에서 나간 다른 결합 선들이 이름표 위를 지나가 글자가 겹친다.
    const cplLabel = new Map<string, { id: string; label: Edge['label']; d: number }>();
    for (const e of edges.values()) {
      const a = pos.get(e.source), b = pos.get(e.target);
      if (!e.data.coupling || e.data.group || !a || !b) continue;
      const d = Math.hypot(b.x - a.x, b.y - a.y);
      const cur = cplLabel.get(e.source);
      if (!cur || d < cur.d) cplLabel.set(e.source, { id: e.id, label: e.label ?? cur?.label, d });
      else if (!cur.label && e.label) cur.label = e.label;
    }
    const flowEdges = [...edges.values()].map((e0) => {
      const c = e0.data.coupling && !e0.data.group ? cplLabel.get(e0.source) : undefined;
      const e = c ? { ...e0, label: c.id === e0.id ? c.label : undefined } : e0;
      const a = pos.get(e.source), b = pos.get(e.target);
      if (!a || !b) return e;
      // 테이블 → 위 계층 SQL 결합 선 : 테이블 옆구리에서 나가 SQL 아래로 들어간다 (윗면 한 점에서 모여 나가 「테이블 쓰기」 이름표를 가로지르지 않게)
      if (c && a.y > b.y && a.x !== b.x) return { ...e, sourceHandle: a.x < b.x ? 'sr' : 'sl', targetHandle: 'tb' };
      if (a.y > b.y) return { ...e, sourceHandle: 'st', targetHandle: 'tb' };
      if (a.y !== b.y) return e;
      return a.x < b.x ? { ...e, sourceHandle: 'sr', targetHandle: 'tl' } : { ...e, sourceHandle: 'sl', targetHandle: 'tr' };
    });
    return { placed, pos, rows, groups, flowEdges, shownSet, forced, pinOnly, visibleKind, isolatedHidden, count: shown.length, fold };
  }, [impacted, universe, totals, minConf, topN, kinds, hiddenLayers, focus, showIsolated, expanded, pinned, selected, layerKey]);

  /* ── 2. 고른 노드의 경로 (모양만 바꿈) ── */
  const selTarget = selected ? impacted.get(selected) : undefined;
  const layerIdx = useCallback((k: string) => LAYERS.indexOf(layerKey(k)), [layerKey]);
  const steps = useMemo(() => (selTarget ? explainPath(selTarget, nodes, eidx, layerIdx) : []), [selTarget, nodes, eidx, layerIdx]);
  // 참조 : 엔진 JSON 은 전체 엣지, 서버 결과는 증거 경로에서 만든 엣지
  const refEdges = useMemo(() => (out.edges.length ? out.edges : edgesFromPaths([...impacted.values()], eidx, layerIdx)), [out, impacted, eidx, layerIdx]);
  const stepNo = useMemo(() => {
    const m = new Map<string, { no: number; coupled: boolean }>();
    steps.forEach((s) => { if (!m.has(s.key)) m.set(s.key, { no: s.no, coupled: s.dir === 'cpl' }); });
    return m;
  }, [steps]);
  const pathEdges = useMemo(() => {
    const ids = new Set<string>();
    const p = selTarget?.evidencePath ?? [];
    for (let i = 1; i < p.length; i++) if (p[i - 1].nodeKey !== p[i].nodeKey) ids.add(`${p[i - 1].nodeKey}->${p[i].nodeKey}`);
    return ids;
  }, [selTarget]);
  const active = !!selected && highlight;
  const onPath = (k: string) => k === selected || stepNo.has(k);

  const flowNodes: Node[] = useMemo(() => layout.placed.map((p) => {
    if (p.id.startsWith('group:')) {
      const g = layout.groups.get(p.layer)!;
      return { id: p.id, type: 'group', position: { x: p.x, y: p.y }, data: { ...g, state: active ? 'dim' : '' }, width: NODE_W, height: NODE_H };
    }
    const imp = impacted.get(p.id);
    const type = imp?.nodeType ?? nodes.get(p.id)?.type ?? '';
    const full = nameOf(p.id);
    const [cls, name] = splitName(full, type);
    const st = stepNo.get(p.id);
    const state = [
      active && !onPath(p.id) && hover !== p.id ? 'dim' : '',
      p.id === selected ? 'sel' : '',
      stepHover === p.id ? 'lk' : '',
      kfocus === p.id ? 'kfocus' : '',
      pinned && layout.pinOnly.has(p.id) ? 'pin' : '',
    ].filter(Boolean).join(' ');
    return {
      id: p.id, type: 'impact', position: { x: p.x, y: p.y }, width: NODE_W, height: NODE_H,
      data: { cls, name, type, kind: imp?.kind, conf: imp?.confidence, full, state, step: active && st ? String(st.no) : undefined, coupled: st?.coupled },
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [layout, impacted, nodes, nameOf, stepNo, active, selected, hover, stepHover, kfocus, pinned]);

  const flowEdges: Edge[] = useMemo(() => layout.flowEdges.map((e) => {
    const inPath = active && pathEdges.has(e.id);
    const touch = hover && (e.source === hover || e.target === hover);
    const cls = inPath ? 'e-path' : touch ? 'e-touch' : active ? 'e-dim' : '';
    const w = inPath ? 3 : touch ? 2.4 : 1.6;
    // 이름표 있는 선은 다른 선 위에 그려 글자 위로 점선이 지나가지 않게
    return { ...e, className: cls, zIndex: inPath || touch ? 2 : e.label ? 1 : 0, style: { ...e.style, strokeWidth: w } };
  }), [layout, pathEdges, active, hover]);

  /* ── 3. 위치 · 배율 ── */
  const fit = useCallback(() => {
    const inst = rf.current, el = canvas.current;
    if (!inst || !el) return;
    const b = inst.getNodesBounds(inst.getNodes());
    if (!b.width || !b.height) return;
    // 왼쪽 계층 이름 칸(LANE_W)을 뺀 자리에 맞춘다. 글자를 읽을 수 없을 만큼 작아지면 읽을 수 있는 배율로 왼쪽 위부터
    const W = el.clientWidth - LANE_W - 32, H = el.clientHeight - 56;
    const z = Math.min(1.1, W / b.width, H / b.height);
    const tooSmall = z < READABLE_ZOOM;
    setBig(tooSmall);
    if (tooSmall) inst.setViewport({ x: LANE_W + 16 - b.x * READABLE_ZOOM, y: 40 - b.y * READABLE_ZOOM, zoom: READABLE_ZOOM });
    else inst.setViewport({ x: LANE_W + 16 + (W - b.width * z) / 2 - b.x * z, y: 40 + (H - b.height * z) / 2 - b.y * z, zoom: z });
  }, []);

  /** 노드가 판 밖(또는 계층 이름 칸 아래)에 있으면 배율은 그대로 두고 옆으로만 옮긴다 */
  const reveal = useCallback((key: string | null | undefined) => {
    const inst = rf.current, el = canvas.current;
    if (!inst || !el || !key) return;
    const p = layout.pos.get(key);
    if (!p) return;
    const { x, y, zoom } = inst.getViewport();
    const sx = p.x * zoom + x, sy = p.y * zoom + y, w = NODE_W * zoom, h = NODE_H * zoom;
    const W = el.clientWidth, H = el.clientHeight;
    if (sx >= LANE_W && sx + w <= W - 8 && sy >= 8 && sy + h <= H - 8) return;
    inst.setCenter(p.x + NODE_W / 2, p.y + NODE_H / 2, { zoom, duration: 200 });
  }, [layout]);

  // 패널을 열고 닫아 판 폭이 바뀌어도 위치 · 배율은 그대로. 고른 노드가 가려질 때만 옮긴다
  useEffect(() => { const t = setTimeout(() => reveal(selected), 60); return () => clearTimeout(t); }, [selected, railOpen, insW, reveal]);
  useEffect(() => { reveal(kfocus); }, [kfocus, reveal]);
  // 주소에서 다른 노드로 바뀌면 (뒤로 가기 포함) 다시 강조
  useEffect(() => { setHighlight(true); }, [selected]);

  // 판 폭 → 상세를 밀어 열지, 겹쳐 열지
  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWrapW(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const railW = railOpen ? 220 : 48;
  const overlay = !!selected && wrapW - railW - insW - 24 < GRAPH_MIN;

  /* ── 4. 고르기 · 뒤로 ── */
  const select = useCallback((key: string | null, push = false) => {
    if (push && selected && key && key !== selected) setTrail((t) => [...t, selected]);
    if (!key) setTrail([]);
    onSelect(key, push);
  }, [onSelect, selected]);
  // 브라우저 뒤로 가기로 앞 노드에 왔으면 기록에서 뺀다
  useEffect(() => { setTrail((t) => (t.length && t[t.length - 1] === selected ? t.slice(0, -1) : t)); }, [selected]);
  const jump = (key: string) => {
    const l = layout.fold.get(key);
    if (l) setExpanded((s) => new Set(s).add(l));
    select(key, true);
  };

  /* ── 5. 검색 ── */
  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    return [...universe.entries()]
      .map(([k, v]) => ({ key: k, name: nameOf(k), ...v, layer: layerKey(k), kind: impacted.get(k)?.kind }))
      .filter((r) => r.name.toLowerCase().includes(q))
      .sort((a, b) => LAYERS.indexOf(a.layer) - LAYERS.indexOf(b.layer) || b.conf - a.conf)
      .slice(0, 30);
  }, [query, universe, nameOf, layerKey, impacted]);
  const isHidden = (k: string) => !layout.shownSet.has(k) && !layout.fold.has(k);
  const pickResult = (k: string) => {
    if (isHidden(k)) setPinned(k);
    jump(k);
    setSearchOpen(false);
    setQuery('');
  };

  // / = 검색, 그 밖의 키는 그래프에 초점이 있을 때
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (e.key === '/' && !/INPUT|TEXTAREA|SELECT/.test(t.tagName) && !t.isContentEditable) {
        e.preventDefault();
        setRailOpen(true);
        setTimeout(() => searchBox.current?.focus(), 0);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  /* ── 6. 키보드로 노드 옮기기 ── */
  const ordered = useMemo(() => layout.placed.filter((p) => !p.id.startsWith('group:')), [layout]);
  const onCanvasKey = (e: React.KeyboardEvent) => {
    const cur = layout.pos.get(kfocus ?? '');
    const near = (list: typeof ordered, x: number) => list.sort((a, b) => Math.abs(a.x - x) - Math.abs(b.x - x))[0];
    let next: string | undefined;
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      if (!cur) next = ordered[0]?.id;
      else {
        const row = ordered.filter((p) => p.y === cur.y).sort((a, b) => a.x - b.x);
        const i = row.findIndex((p) => p.id === kfocus);
        next = row[i + (e.key === 'ArrowRight' ? 1 : -1)]?.id;
      }
    } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      if (!cur) next = ordered[0]?.id;
      else {
        const up = e.key === 'ArrowUp';
        const linked = layout.flowEdges.flatMap((ed) => (ed.source === kfocus ? [ed.target] : ed.target === kfocus ? [ed.source] : []))
          .map((k) => layout.pos.get(k)).filter((p): p is NonNullable<typeof p> => !!p && !p.id.startsWith('group:') && (up ? p.y < cur.y : p.y > cur.y));
        const rowsY = [...new Set(ordered.map((p) => p.y))].sort((a, b) => a - b);
        const ny = rowsY[rowsY.indexOf(cur.y) + (up ? -1 : 1)];
        next = (linked.length ? near(linked, cur.x) : ny !== undefined ? near(ordered.filter((p) => p.y === ny), cur.x) : undefined)?.id;
      }
    } else if (e.key === 'Enter' && kfocus) { select(kfocus); setHighlight(true); }
    else if ((e.key === 'f' || e.key === 'F') && (kfocus || selected)) onFocus(kfocus ?? selected!);
    else if (e.key === '0') fit();
    else if (e.key === 'Escape') {
      if (selected && highlight) setHighlight(false);
      else if (selected) select(null);
      else if (pinned) setPinned(null);
    } else return;
    e.preventDefault();
    if (next) setKfocus(next);
  };
  const onCanvasFocus = () => { if (!kfocus) setKfocus(selected && layout.pos.has(selected) ? selected : ordered.find((p) => impacted.get(p.id)?.kind === 'CHANGED')?.id ?? ordered[0]?.id ?? null); };
  const liveText = kfocus && !kfocus.startsWith('group:') ? (() => {
    const imp = impacted.get(kfocus);
    return [nameOf(kfocus), imp ? KIND_LABEL[imp.kind] : '경로 위 노드', imp ? `신뢰도 ${imp.confidence.toFixed(2)}` : '', `${LAYER_LABEL[layerKey(kfocus)]} 계층`].filter(Boolean).join(', ');
  })() : '';

  /* ── 7. 상세 폭 손잡이 ── */
  const startResize = (e: React.PointerEvent) => {
    e.preventDefault();
    const x0 = e.clientX, w0 = insW;
    let w = w0;
    const move = (ev: PointerEvent) => { w = Math.max(INS_W.min, Math.min(INS_W.max, w0 + (x0 - ev.clientX))); setInsW(w); };
    const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); try { localStorage.setItem('cia.inspectorWidth', String(w)); } catch { /* 저장 못 해도 이번 화면에서는 유지 */ } };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  if (!out.impact) return <p className="muted">영향 분석 결과가 없습니다.</p>;

  const applied = (minConf !== DEFAULTS.minConf ? 1 : 0) + (topN !== DEFAULTS.topN ? 1 : 0)
    + (Object.values(kinds).some((v) => !v) ? 1 : 0) + (hiddenLayers.size ? 1 : 0) + (showIsolated ? 1 : 0);
  const reset = () => { setMinConf(DEFAULTS.minConf); setTopN(DEFAULTS.topN); setKinds(ALL_KINDS); setHiddenLayers(new Set()); setShowIsolated(false); };
  const toggleLayer = (l: Layer) => setHiddenLayers((s) => { const n = new Set(s); if (n.has(l)) n.delete(l); else n.add(l); return n; });
  const focusNode = focus ? nameOf(focus) : '';
  const noImpact = impacted.size === 0;
  const allFiltered = !noImpact && layout.placed.length === 0;
  const selHidden = !!selected && !layout.pos.has(selected) && !layout.fold.has(selected);
  const onward = selected ? [...impacted.values()].filter((n) => n.nodeKey !== selected && n.evidencePath.some((s) => s.nodeKey === selected)).length : 0;
  const count = (k: Kind) => {
    const v = layout.visibleKind[k] ?? 0, t = totals.kind[k] ?? 0;
    return v === t ? <span className="c">{t}</span> : <span className="c"><b>{v}</b> / {t}</span>;
  };

  return (
    <div className={`gx${railOpen ? '' : ' rail-closed'}${selected ? ' has-ins' : ''}${overlay ? ' ins-over' : ''}`} ref={wrap}
         style={{ '--ins-w': `${insW}px` } as React.CSSProperties}>
      {/* ── 필터 칸 ── */}
      {railOpen ? (
        <aside className="gx-rail" aria-label="그래프 필터">
          <div className="gx-search">
            <div className="gx-srch">
              <Icon name="search" />
              <input ref={searchBox} value={query} placeholder="노드 검색" aria-label="노드 검색"
                     onChange={(e) => { setQuery(e.target.value); setSearchOpen(true); setSearchActive(0); }}
                     onFocus={() => setSearchOpen(true)} onBlur={() => setTimeout(() => setSearchOpen(false), 120)}
                     onKeyDown={(e) => {
                       if (e.key === 'ArrowDown') { e.preventDefault(); setSearchActive((i) => Math.min(results.length - 1, i + 1)); }
                       else if (e.key === 'ArrowUp') { e.preventDefault(); setSearchActive((i) => Math.max(0, i - 1)); }
                       else if (e.key === 'Enter' && results[searchActive]) pickResult(results[searchActive].key);
                       else if (e.key === 'Escape') { setQuery(''); (e.target as HTMLInputElement).blur(); }
                     }} />
              <kbd>/</kbd>
            </div>
            {searchOpen && query.trim() && (
              <div className="gx-results" role="listbox" aria-label="검색 결과">
                {results.length === 0 ? <p className="muted">「{query}」 와 맞는 노드 없음</p> : results.map((r, i) => (
                  <div key={r.key}>
                    {(i === 0 || results[i - 1].layer !== r.layer) && <h6>{LAYER_LABEL[r.layer]}</h6>}
                    <button role="option" aria-selected={i === searchActive} className={`gx-hit${i === searchActive ? ' on' : ''}${isHidden(r.key) ? ' off' : ''}`}
                            onMouseDown={(e) => { e.preventDefault(); pickResult(r.key); }} onMouseEnter={() => setSearchActive(i)}>
                      <span className="gx-hn">{r.name}</span>
                      {isHidden(r.key) && <span className="gx-out">필터 밖</span>}
                      {r.kind && <span className={`kind-tag kind-${r.kind}`}>{KIND_LABEL[r.kind]}</span>}
                      <span className="gx-hc">{r.conf.toFixed(2)}</span>
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
          <div className="gx-stat">노드 <b>{layout.count}</b> 보임{layout.isolatedHidden > 0 && !showIsolated && <> · {layout.isolatedHidden} 숨김 <span>(연결 없는 노드)</span></>}</div>

          <div className="gx-rh">
            <span><Icon name="filter_list" />필터{applied > 0 && <span className="gx-applied">{applied} 적용</span>}</span>
            <span>{applied > 0 && <button className="link" onClick={reset}>초기화</button>}
              <button className="btn icon-btn tip-r" aria-label="필터 칸 접기" data-tip="필터 칸 접기" onClick={() => setRailOpen(false)}><Icon name="left_panel_close" /></button></span>
          </div>
          <div className={`gx-fg${Object.values(kinds).some((v) => !v) ? ' changed' : ''}`}>
            <h5>영향 종류</h5>
            <label className="gx-fo"><input type="checkbox" checked disabled /><Icon name="star" className="star-icon" />변경{count('CHANGED')}</label>
            {(['CODE_IMPACT', 'DATA_COUPLED', 'DATA_FOOTPRINT'] as Kind[]).map((k) => (
              <label key={k} className="gx-fo">
                <input type="checkbox" checked={kinds[k]} onChange={(e) => setKinds({ ...kinds, [k]: e.target.checked })} />
                <span className={`kind-tag kind-${k}`}>{KIND_LABEL[k]}</span>{count(k)}
              </label>
            ))}
          </div>
          <div className={`gx-fg${hiddenLayers.size ? ' changed' : ''}`}>
            <h5>계층</h5>
            {LAYERS.filter((l) => totals.layer[l]).map((l) => (
              <label key={l} className="gx-fo">
                <input type="checkbox" checked={!hiddenLayers.has(l)} onChange={() => toggleLayer(l)} />{LAYER_LABEL[l]}
                <span className="c">{totals.layer[l]}</span>
              </label>
            ))}
          </div>
          <div className={`gx-fg${minConf !== DEFAULTS.minConf ? ' changed' : ''}`}>
            <h5>최소 신뢰도</h5>
            <label className="gx-rng"><input type="range" min={0.15} max={1} step={0.05} value={minConf} aria-label="최소 신뢰도" onChange={(e) => setMinConf(Number(e.target.value))} /><b>{minConf.toFixed(2)}</b></label>
          </div>
          <div className={`gx-fg${topN !== DEFAULTS.topN ? ' changed' : ''}`}>
            <h5>데이터 결합 범위</h5>
            <Dropdown label="데이터 결합 범위" value={topN} onChange={setTopN} className="grow"
                      options={[{ value: 0, label: '데이터 결합 전체' }, ...[1, 3, 5, 10].map((n) => ({ value: n, label: `공유 SQL 상위 ${n}개` }))]} />
          </div>
          <label className={`gx-fo${showIsolated ? ' changed' : ''}`}>
            <input type="checkbox" checked={showIsolated} onChange={(e) => setShowIsolated(e.target.checked)} />연결 없는 노드<span className="c">{layout.isolatedHidden}</span>
          </label>
          <div className="gx-legend-box">
            <span><Icon name="star" className="star-icon" />변경 (굵은 검정 테두리)</span>
            <span><i className="solid" />코드 관계</span>
            <span><Icon name="arrow_upward" />화살표 = 영향이 번지는 쪽</span>
            <span><i className="dashed" />데이터 결합 (호출 없이 같은 테이블)</span>
            <span><em className="gx-no">1</em>고른 노드까지의 경로 순서</span>
          </div>
        </aside>
      ) : (
        <aside className="gx-strip" aria-label="그래프 필터 (접힘)">
          <button className="btn icon-btn" aria-label="필터 칸 펼치기" data-tip="필터" onClick={() => setRailOpen(true)}>
            <Icon name="filter_list" />{applied > 0 && <em>{applied}</em>}
          </button>
          <button className="btn icon-btn" aria-label="노드 검색" data-tip="검색 (/)" onClick={() => { setRailOpen(true); setTimeout(() => searchBox.current?.focus(), 0); }}><Icon name="search" /></button>
        </aside>
      )}

      {/* ── 그래프 판 ── */}
      <section className={`gx-canvas${lod ? ' lod' : ''}`} aria-label={`의존 그래프 · 노드 ${layout.count}개`} ref={canvas}
               tabIndex={0} onKeyDown={onCanvasKey} onFocus={onCanvasFocus}>
        <div className="sr-only" aria-live="polite">{liveText}</div>
        {(noImpact || allFiltered) ? (
          <div className="gx-empty">
            <Icon name="filter_alt_off" />
            {noImpact ? (
              <><b>이 변경이 닿은 다른 코드가 없습니다</b><button className="btn btn-ghost" onClick={() => onNavigate('changes')}>변경사항 보기</button></>
            ) : (
              <><b>지금 필터로 보이는 노드가 없습니다</b><span>영향 노드 {impacted.size}개가 모두 걸러졌습니다</span><button className="btn btn-ghost" onClick={reset}>필터 초기화</button></>
            )}
          </div>
        ) : (
          <ReactFlow
            key={focus ?? ''}
            nodes={flowNodes} edges={flowEdges} nodeTypes={nodeTypes}
            minZoom={0.2} onlyRenderVisibleElements
            onInit={(inst) => { rf.current = inst; setTimeout(fit, 50); }}
            nodesConnectable={false} nodesDraggable={false} proOptions={{ hideAttribution: true }} zoomOnDoubleClick={false}
            onNodeClick={(_, node) => {
              if (node.id.startsWith('group:')) { setExpanded((s) => new Set(s).add(node.id.slice(6) as Layer)); return; }
              select(node.id); setHighlight(true); setKfocus(node.id);
            }}
            onNodeDoubleClick={(_, node) => { if (!node.id.startsWith('group:')) onFocus(node.id); }}
            onNodeMouseEnter={(_, node) => setHover(node.id)} onNodeMouseLeave={() => setHover(null)}
            onPaneClick={() => { if (selected) select(null); }} /* 빈 곳 = 선택 해제 (강조 · 번호 · 상세 패널을 함께 닫는다) */
          >
            <Background gap={24} color="#e8e8e8" />
            <LaneOverlay rows={layout.rows} />
            <LodWatch onChange={setLod} />
            <Controls showInteractive={false} onFitView={fit} fitViewOptions={{ padding: 0.1 }} />
            {big && <MiniMap pannable zoomable className="gx-minimap" nodeStrokeWidth={2}
                             nodeColor={(n) => (n.id === selected ? '#024ad8' : (n.data as ImpactNodeData)?.kind === 'DATA_COUPLED' ? '#f3c9b3' : '#c2c2c2')} />}
          </ReactFlow>
        )}

        <div className="gx-chips">
          {focus && (
            <span className="gx-chip"><Icon name="center_focus_strong" /><b>{focusNode}</b> 을(를) 지나는 경로만
              <button aria-label="전체 보기" data-tip="전체 보기" onClick={() => onFocus(null)}><Icon name="close" /></button></span>
          )}
          {active && selTarget && (
            <span className="gx-chip"><Icon name="route" />{nameOf(selected!).split('.').pop()} 까지의 경로 강조
              <button aria-label="강조 끄기" data-tip="강조 끄기 (Esc)" onClick={() => setHighlight(false)}><Icon name="close" /></button></span>
          )}
          {pinned && (
            <span className="gx-chip pin"><Icon name="visibility" />필터 밖 1개 잠시 표시
              <button aria-label="필터 밖 노드 숨기기" data-tip="숨기기" onClick={() => setPinned(null)}><Icon name="close" /></button></span>
          )}
        </div>
        {layout.count > MAX_READABLE && (
          <div className="gx-many"><Icon name="visibility" />노드 {layout.count}개 — 한 화면에서 읽기 어렵습니다
            <button className="btn btn-ghost" onClick={() => setMinConf(0.5)}>신뢰도 0.5 이상만</button>
            <button className="btn btn-ghost" onClick={() => setTopN(5)}>데이터 결합 상위 5</button>
          </div>
        )}
        {!(noImpact || allFiltered) && <span className="gx-hint"><Icon name="touch_app" />{selected ? '다른 노드를 누르면 상세가 바뀜 · 빈 곳 = 선택 해제' : '노드를 누르면 경로 강조 + 상세 · 두 번 = 경로만'}</span>}
      </section>

      {/* ── 상세 ── */}
      {selected && (
        <div className="gx-side">
          <span className="gx-grip" role="separator" aria-orientation="vertical" aria-label="상세 폭 조절" onPointerDown={startResize} title="끌어서 상세 폭 조절 (280–480)" />
          <Inspector
            nodeKey={selected} target={selTarget} steps={steps} layer={layerKey(selected)} nodes={nodes} edges={refEdges}
            onward={onward} inGraph={(k) => universe.has(k)} hidden={selHidden}
            canBack={trail.length ? nameOf(trail[trail.length - 1]) : null}
            onClose={() => select(null)} onBack={() => window.history.back()} onJump={jump}
            onFocusPath={() => onFocus(selected)} onReport={() => onNavigate('report')} onPin={() => setPinned(selected)}
            onStepHover={setStepHover}
          />
        </div>
      )}
    </div>
  );
}
