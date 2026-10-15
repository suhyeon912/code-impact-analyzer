import { useMemo, useState } from 'react';
import type { AnalysisOutput, GraphNode, Impacted, Kind } from '../types';
import { KIND_HINT, KIND_LABEL, byKind, displayName, location } from '../model';
import { EvidencePath } from './EvidencePath';

const SUB_LABEL: Record<string, string> = {
  change: '변경 규모', dependency: '의존 범위', data: '데이터 영향', api: 'API 계약', test: '테스트 부재',
};

function Card({ label, value, sub, tone }: { label: string; value: string | number; sub?: string; tone?: string }) {
  return (
    <div className={`card ${tone ?? ''}`}>
      <div className="card-label">{label}</div>
      <div className="card-value">{value}</div>
      {sub && <div className="card-sub">{sub}</div>}
    </div>
  );
}

function ImpactTable({ kind, rows, nodes, selected, onSelect }: {
  kind: Kind; rows: Impacted[]; nodes: Map<string, GraphNode>;
  selected?: Impacted; onSelect: (n: Impacted) => void;
}) {
  return (
    <section className="panel">
      <h3>
        <span className={`kind-tag kind-${kind}`}>{KIND_LABEL[kind]}</span> {rows.length}건
        <span className="muted hint">{KIND_HINT[kind]}</span>
      </h3>
      {rows.length === 0 ? <p className="muted empty">해당 없음</p> : (
        <table className="list">
          <thead><tr><th style={{ width: 120 }}>신뢰도</th><th style={{ width: 84 }}>유형</th><th>대상</th><th style={{ width: '28%' }}>위치</th></tr></thead>
          <tbody>
            {rows.map((n) => (
              <tr key={n.nodeKey} className={selected?.nodeKey === n.nodeKey ? 'selected' : ''} onClick={() => onSelect(n)}>
                <td>
                  <div className="conf-bar"><span style={{ width: `${n.confidence * 100}%` }} /></div>
                  <span className="conf">{n.confidence.toFixed(2)}</span>
                </td>
                <td><span className="type-tag">{n.nodeType}</span></td>
                <td className="name">{displayName(n.nodeKey, n.name, nodes)}</td>
                <td className="muted">{location(n.nodeKey, nodes)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

export function ImpactReport({ out, nodes }: { out: AnalysisOutput; nodes: Map<string, GraphNode> }) {
  const code = useMemo(() => byKind(out, 'CODE_IMPACT'), [out]);
  const coupled = useMemo(() => byKind(out, 'DATA_COUPLED'), [out]);
  const footprint = useMemo(() => byKind(out, 'DATA_FOOTPRINT'), [out]);
  const [selected, setSelected] = useState<Impacted | undefined>(coupled[0] ?? code[0]);
  const risk = out.risk;
  const s = out.impact?.stats;

  if (!out.impact) return <p className="muted">영향 분석 결과가 없습니다. --base 옵션으로 변경 분석을 실행하십시오.</p>;

  return (
    <div className="report">
      <div className="cards">
        <Card label="변경 파일" value={out.changes?.files.length ?? 0} sub={`변경 심볼 ${out.changes?.symbols.length ?? 0}`} />
        <Card label="영향 코드" value={s?.codeImpact ?? 0} sub="재테스트 대상" />
        <Card label="데이터 결합" value={s?.dataCoupled ?? 0} sub={`쓰기 테이블 ${s?.writtenTables ?? 0}`} tone={s?.dataCoupled ? 'warn' : ''} />
        <Card label="RISK" value={risk ? `${risk.level} ${risk.total.toFixed(1)}` : '-'} sub="/ 100 · 우선순위 지표" tone={`risk risk-${risk?.level}`} />
      </div>

      {!!s?.dataCoupled && (
        <div className="banner warn">⚠ 코드 호출로 연결되지 않았지만 같은 테이블을 쓰는 대상 {s.dataCoupled}건이 추가로 영향받을 수 있습니다.</div>
      )}
      {s?.truncated && <div className="banner">⚠ 탐색 상한에 도달하여 결과 일부가 잘렸습니다.</div>}
      {out.warnings.length > 0 && <div className="banner muted">분석 경고 {out.warnings.length}건 — 해석하지 못한 구간은 결과에서 제외되었습니다.</div>}

      <div className="report-body">
        <div className="report-main">
          <ImpactTable kind="CODE_IMPACT" rows={code} nodes={nodes} selected={selected} onSelect={setSelected} />
          <ImpactTable kind="DATA_COUPLED" rows={coupled} nodes={nodes} selected={selected} onSelect={setSelected} />
          <ImpactTable kind="DATA_FOOTPRINT" rows={footprint} nodes={nodes} selected={selected} onSelect={setSelected} />
        </div>
        <aside className="report-side">
          <section className="panel">
            <h3>증거 경로 <span className="muted hint">왜 영향받는가</span></h3>
            {selected ? <EvidencePath target={selected} nodes={nodes} /> : <p className="muted empty">목록에서 대상을 선택하십시오.</p>}
          </section>
          {risk && (
            <section className="panel">
              <h3>위험도 상세</h3>
              {risk.subScores.map((sub) => (
                <div key={sub.name} className="sub-score">
                  <span className="sub-label">{SUB_LABEL[sub.name] ?? sub.name}</span>
                  <div className="bar"><span style={{ width: `${sub.measurable ? sub.value : 0}%` }} /></div>
                  <span className="sub-value">{sub.measurable ? sub.value.toFixed(1) : '측정 불가'}</span>
                  <span className="muted sub-weight">×{risk.weights[sub.name]?.toFixed(2)}</span>
                  {sub.note && <div className="muted sub-note">{sub.note}</div>}
                </div>
              ))}
              <h4>주요 요인</h4>
              <ul className="contributors">
                {risk.contributors.map((c) => (
                  <li key={c.factor}><span>{c.factor}</span><span className="muted">{c.value}</span><span>기여 {c.impact.toFixed(1)}</span></li>
                ))}
              </ul>
            </section>
          )}
        </aside>
      </div>
    </div>
  );
}
