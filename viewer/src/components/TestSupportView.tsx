import { Table, Row } from './Table';
import { useState } from 'react';
import { displayName } from '../model';
import { Icon } from './Icon';
import { LoadMore } from './Nav';
import { Panel } from './Surface';
import { GradeTag, TypeTag } from './Tags';
import { ConfDot } from './Charts';
import { Checkbox } from './Choice';
import { Button } from './Button';
import type { AnalysisOutput, GraphNode } from '../types';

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
      <Panel>
        <h3><Icon name="replay" />재실행 권장 테스트 {t.existingTests.length}건</h3>
        {!t.projectHasTests ? <p className="muted">대상 프로젝트에 테스트 코드가 없어 측정할 수 없습니다.</p> : (
          <Table cols={['s', 'grow', 's', 's']} head={<><th>등급</th><th>테스트</th><th className="num">커버 노드</th><th className="num">우선순위</th></>}>
              {t.existingTests.map((e) => (
                <Row key={e.nodeKey}><td><GradeTag grade={e.grade} /></td><td className="name">{displayName(e.nodeKey, e.name, nodes)}</td><td className="num">{e.coveredNodes}</td><td className="num">{e.priority.toFixed(2)}</td></Row>
              ))}
            </Table>
        )}
      </Panel>

      <Panel>
        <h3><Icon name="checklist" />기능 테스트 체크리스트 {t.scenarios.length}건 <Button icon={copied ? 'check' : 'content_copy'} onClick={copy}>{copied ? '복사됨' : '리뷰 요청용 복사'}</Button></h3>
        <ul className="checklist">
          {t.scenarios.map((s, i) => (
            <li key={i}>
              <Checkbox checked={!!checked[i]} onChange={(v) => setChecked({ ...checked, [i]: v })}>
                <span>{s.title}</span>
                {s.source !== 'RULE' && <TypeTag>{s.source}</TypeTag>}
              </Checkbox>
              <div className="muted rationale">{s.rationale}</div>
            </li>
          ))}
        </ul>
      </Panel>

      <Panel>
        <h3><Icon name="report" />커버리지 공백 {t.gaps.length}건 <span className="muted hint">테스트가 커버하지 않는 영향 노드</span></h3>
        <Table cols={['s', 's', 'grow', 'l']} head={<><th>신뢰도</th><th>유형</th><th>대상</th><th>기능 · 파일</th></>}>
            {t.gaps.slice(0, gapLimit).map((g) => (
              <Row key={g.nodeKey}><td className="conf"><ConfDot value={g.confidence} /></td><td><TypeTag flush>{g.nodeType}</TypeTag></td><td className="name">{displayName(g.nodeKey, g.name, nodes)}</td><td className="muted">{g.feature}</td></Row>
            ))}
          </Table>
        <LoadMore shown={gapLimit} total={t.gaps.length} onMore={() => setGapLimit(gapLimit + 50)} />
      </Panel>
    </div>
  );
}
