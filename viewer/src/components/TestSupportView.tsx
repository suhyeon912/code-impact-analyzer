import { Table, Row } from './Table';
import { useState } from 'react';
import { displayName } from '../model';
import { Icon } from './Icon';
import { LoadMore } from './Nav';
import { Panel } from './Surface';
import { GradeTag, TypeTag } from './Tags';
import { ConfDot } from './Charts';
import { Checkbox } from './Choice';
import { Button, LinkButton } from './Button';
import type { AnalysisOutput, GraphNode } from '../types';

export function TestSupportView({ out, nodes }: { out: AnalysisOutput; nodes: Map<string, GraphNode> }) {
  const t = out.testSupport;
  const [checked, setChecked] = useState<Record<number, boolean>>({});
  const [copied, setCopied] = useState(false);
  const [gapLimit, setGapLimit] = useState(50);   // 공백이 수백 건일 수 있으므로 50건씩
  const [showLow, setShowLow] = useState(false);
  if (!t) return <p className="muted">테스트 지원 결과가 없습니다.</p>;

  // 신뢰도 0.8 미만(영향 보고의 「중간 · 낮음」 등급)은 한 줄로 접는다. 높은 것이 하나도 없으면 접지 않는다 (E-8 · 1)
  const high = t.gaps.filter((g) => g.confidence >= HIGH_CONF);
  const folded = !showLow && high.length > 0 && high.length < t.gaps.length;
  const gaps = (folded ? high : t.gaps).slice(0, gapLimit);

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
          <Table stack cols={['s', 'grow', 's', 's']} head={<><th>등급</th><th>테스트</th><th className="num">커버 노드</th><th className="num">우선순위</th></>}>
              {t.existingTests.map((e) => (
                <Row key={e.nodeKey}><td><GradeTag grade={e.grade} /></td><td className="name">{displayName(e.nodeKey, e.name, nodes)}</td><td className="num" data-label="커버 노드">{e.coveredNodes}</td><td className="num" data-label="우선순위">{e.priority.toFixed(2)}</td></Row>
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
        {/* 「기능 · 파일」 열은 대상 이름을 되풀이할 때가 많아 따로 두지 않고, 이름에서 알 수 없을 때만 이름 아래 회색으로 (E-8 · 1) */}
        <Table stack cols={['s', 's', 'grow']} head={<><th>신뢰도</th><th>유형</th><th>대상</th></>}>
            {gaps.map((g) => {
              const name = displayName(g.nodeKey, g.name, nodes);
              return (
                <Row key={g.nodeKey}><td className="conf"><ConfDot value={g.confidence} /></td><td><TypeTag flush>{g.nodeType}</TypeTag></td>
                  <td className="name">{name}{!sameAsName(g.feature, name) && <span className="gap-where">{g.feature}</span>}</td></Row>
              );
            })}
            {folded && (
              <tr className="fold-row"><td colSpan={3}>
                <LinkButton inline iconEnd="expand_more" onClick={() => setShowLow(true)}>신뢰도 {HIGH_CONF} 미만 {t.gaps.length - high.length}건 펼치기</LinkButton>
              </td></tr>
            )}
          </Table>
        <LoadMore shown={gapLimit} total={folded ? high.length : t.gaps.length} onMore={() => setGapLimit(gapLimit + 50)} />
      </Panel>
    </div>
  );
}

/** 영향 보고의 신뢰도 등급 경계 (높음) */
const HIGH_CONF = 0.8;

/** 기능 · 파일 이 대상 이름에서 이미 보이는지 (Member.java ↔ Member.getMemberId · 같은 API 이름) */
function sameAsName(feature: string | null | undefined, name: string) {
  if (!feature) return true;
  if (feature === name) return true;
  const base = feature.replace(/.(java|kt|ts|tsx|js|jsx)$/, '');
  const owner = name.includes('.') ? name.slice(0, name.lastIndexOf('.')) : name;
  return base === owner || owner.endsWith('.' + base);
}
