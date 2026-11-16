import { useState } from 'react';
import type { AnalysisOutput, GraphNode } from '../types';
import { displayName } from '../model';
import { Icon } from './Icon';

export function TestSupportView({ out, nodes }: { out: AnalysisOutput; nodes: Map<string, GraphNode> }) {
  const t = out.testSupport;
  const [checked, setChecked] = useState<Record<number, boolean>>({});
  const [copied, setCopied] = useState(false);
  const [gapLimit, setGapLimit] = useState(50);   // 공백이 수백 건일 수 있으므로 50건씩
  if (!t) return <p className="muted">테스트 지원 결과가 없습니다.</p>;

  // 리뷰 요청에 그대로 붙여 넣을 수 있는 형태 (docs/05 운영 시나리오: 리뷰 요청 직전 사용)
  const copy = async () => {
    const text = ['[영향 범위 확인 항목]', ...t.scenarios.map((s, i) => `- [${checked[i] ? 'x' : ' '}] ${s.title}`)].join('\n');
    await navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  return (
    <div className="tests">
      <section className="panel">
        <h3><Icon name="replay" />재실행 권장 테스트 {t.existingTests.length}건</h3>
        {!t.projectHasTests ? <p className="muted">대상 프로젝트에 테스트 코드가 없어 측정할 수 없습니다.</p> : (
          <table className="list">
            <thead><tr><th>등급</th><th>테스트</th><th>커버 노드</th><th>우선순위</th></tr></thead>
            <tbody>
              {t.existingTests.map((e) => (
                <tr key={e.nodeKey}><td><span className={`grade grade-${e.grade}`}>{e.grade}</span></td><td className="name">{displayName(e.nodeKey, e.name, nodes)}</td><td>{e.coveredNodes}</td><td>{e.priority.toFixed(2)}</td></tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <section className="panel">
        <h3><Icon name="checklist" />기능 테스트 체크리스트 {t.scenarios.length}건 <button className="btn" onClick={copy}><Icon name={copied ? 'check' : 'content_copy'} />{copied ? '복사됨' : '리뷰 요청용 복사'}</button></h3>
        <ul className="checklist">
          {t.scenarios.map((s, i) => (
            <li key={i}>
              <label>
                <input type="checkbox" checked={!!checked[i]} onChange={(e) => setChecked({ ...checked, [i]: e.target.checked })} />
                <span>{s.title}</span>
                {s.source !== 'RULE' && <span className="type-tag">{s.source}</span>}
              </label>
              <div className="muted rationale">{s.rationale}</div>
            </li>
          ))}
        </ul>
      </section>

      <section className="panel">
        <h3><Icon name="report" />커버리지 공백 {t.gaps.length}건 <span className="muted hint">테스트가 커버하지 않는 영향 노드</span></h3>
        <table className="list">
          <thead><tr><th>신뢰도</th><th>유형</th><th>대상</th><th>기능 · 파일</th></tr></thead>
          <tbody>
            {t.gaps.slice(0, gapLimit).map((g) => (
              <tr key={g.nodeKey}><td className="conf">{g.confidence.toFixed(2)}</td><td><span className="type-tag flush">{g.nodeType}</span></td><td className="name">{displayName(g.nodeKey, g.name, nodes)}</td><td className="muted">{g.feature}</td></tr>
            ))}
          </tbody>
        </table>
        {t.gaps.length > gapLimit && (
          <div className="more"><button className="btn" onClick={() => setGapLimit(gapLimit + 50)}><Icon name="expand_more" />더 보기 ({gapLimit} / {t.gaps.length})</button></div>
        )}
      </section>
    </div>
  );
}
