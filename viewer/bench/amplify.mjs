// 실제 분석 결과 JSON 을 영향 노드 N 개까지 늘린다 (E-5 · 4 실제 데이터 검증).
// 이름 · 경로 · 신뢰도 · 증거 경로는 실제 값 그대로 두고 노드 키에만 #c1, #c2 … 를 붙여 복제한다.
//
//   node bench/amplify.mjs <결과.json> <목표 노드 수> <출력.json>
//
// 회사 저장소 결과는 저장소 밖 경로에서만 다루고, 출력 파일도 저장소에 올리지 않는다 (.gitignore : bench/data/).
import fs from 'node:fs';

const [src, target, dst] = process.argv.slice(2);
if (!src || !target || !dst) {
  console.error('사용법 : node bench/amplify.mjs <결과.json> <목표 노드 수> <출력.json>');
  process.exit(1);
}
const out = JSON.parse(fs.readFileSync(src, 'utf8'));
const impact = out.impact?.nodes ?? [];
const table = impact.filter((n) => n.kind !== 'CHANGED');
if (!table.length) throw new Error('영향 노드가 없는 결과입니다.');

const want = Number(target);
const byKey = new Map(out.nodes.map((n) => [n.key, n]));
const extraImpact = [];
const extraNodes = [];
for (let c = 1; table.length + extraImpact.length < want; c++) {
  for (const n of table) {
    if (table.length + extraImpact.length >= want) break;
    const key = `${n.nodeKey}#c${c}`;
    // 마지막 단계(대상 자신)만 새 키로 바꿔 경로가 그 복제 노드에서 끝나게 한다
    const path = n.evidencePath.map((s, i) => (i === n.evidencePath.length - 1 ? { ...s, nodeKey: key } : s));
    extraImpact.push({ ...n, nodeKey: key, evidencePath: path });
    const g = byKey.get(n.nodeKey);
    if (g) extraNodes.push({ ...g, key });
  }
}
out.impact.nodes = [...impact, ...extraImpact];
out.nodes = [...out.nodes, ...extraNodes];
fs.writeFileSync(dst, JSON.stringify(out));
const kinds = out.impact.nodes.reduce((m, n) => ((m[n.kind] = (m[n.kind] ?? 0) + 1), m), {});
console.log(`${dst} : 영향 노드 ${out.impact.nodes.length} (${JSON.stringify(kinds)}) · 그래프 노드 ${out.nodes.length} · ${(fs.statSync(dst).size / 1e6).toFixed(1)}MB`);
