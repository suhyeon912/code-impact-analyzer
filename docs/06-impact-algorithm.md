# 06. 영향 전파 알고리즘

## 6.1 문제 정의

변경된 심볼 집합 `S` 가 주어졌을 때, 각 노드 `v` 에 대해
"`v` 의 동작이 이 변경으로 달라질 가능성" 을 `[0, 1]` 값으로 산출한다.

정적 분석은 런타임 조건을 알 수 없으므로 확정 판단이 불가능하다.
따라서 **가능성(confidence)** 을 명시적으로 모델링하고, 임계값으로 절단한다.
이것이 "Depth 3까지" 같은 임의 절단보다 원리적인 이유는,
절단 기준이 거리가 아니라 **증거의 강도** 이기 때문이다.

## 6.2 세 단계 전파

```text
              ┌──────────────── Phase A ────────────────┐
              │  역방향 (caller 방향)                     │
              │  변경 코드를 호출하는 모든 것              │
              │  → 재테스트 대상                          │
              └──────────────────────────────────────────┘

              ┌──────────────── Phase B ────────────────┐
              │  정방향 (callee 방향)                     │
              │  변경 코드가 실행하는 SQL 과 건드리는 테이블 │
              │  → 테스트 시나리오 재료, Phase C 의 입력    │
              └──────────────────────────────────────────┘

              ┌──────────────── Phase C ────────────────┐
              │  Phase B 에서 쓰기(WRITES)한 테이블 →      │
              │  그 테이블을 쓰는 다른 SQL → 역방향 재전파  │
              │  → 코드로는 연결 안 되지만 깨질 수 있는 기능 │
              └──────────────────────────────────────────┘
```

### Phase C 가 이 프로젝트의 핵심 기여

```text
[변경] MemberService.updateMember
   │
   │ Phase B (정방향)
   ▼
Member_SQL.xml::updateMember ──WRITES──► PT_MEMBER
                                            │
                                            │ Phase C: 같은 테이블의 다른 접근자
                                ┌───────────┴────────────┐
                                ▼                        ▼
                  MemberList_SQL::selectList     Auth_SQL::findByLoginId
                                │                        │
                                │ 역방향 재전파            │
                                ▼                        ▼
                       회원목록 화면                 로그인 기능
```

`MemberService.updateMember` 와 로그인 기능 사이에는 **호출 관계가 전혀 없다.**
IDE 의 Find Usages 로도, 기존 CIA 도구로도 나오지 않는다.
그러나 `PT_MEMBER` 의 컬럼 의미가 바뀌면 로그인이 깨질 수 있다.

## 6.3 엣지 가중치

역방향 전파에서 각 엣지가 전달하는 신뢰도 배수.

| relationType | weight | 근거 |
|---|---|---|
| `HANDLES` | 1.00 | 어노테이션으로 결정적 |
| `EXECUTES` | 1.00 | namespace + id 일치로 결정적 |
| `CALLS` (타입 해석 성공) | 0.95 | 호출은 확실하나 조건 분기 존재 가능 |
| `CALLS` (휴리스틱 해석) | 0.80 | 타입 추정에 불확실성 |
| `IMPLEMENTS` | 0.90 | 인터페이스 변경은 구현체에 강하게 전파 |
| `EXTENDS` | 0.85 | 상속 |
| `REQUESTS` | 엣지별 저장값 | 4.7 의 URL 해석 × 매칭 배수 |
| `RENDERS` | 1.00 | 라우터 정의로 결정적 |
| `READS` | 0.60 | Phase C 전용 (데이터 결합) |
| `WRITES` | 0.60 | Phase C 전용 |
| `CONTAINS` | 전파 안 함 | 구조 표현용. 전파하면 클래스 단위로 폭증 |
| `IMPORTS` | 전파 안 함 | 파일 단위라 너무 거침. CALLS 로 이미 표현됨 |
| `TESTS` | 전파 안 함 | 선택 단계에서 별도 사용 |

`CONTAINS` 를 전파에서 제외하는 것이 중요하다. 포함시키면
`메서드 변경 → 클래스 → 클래스의 다른 모든 메서드 → 그 호출자들` 로 번져
같은 클래스에 있다는 이유만으로 무관한 코드가 전부 영향 대상이 된다.
클래스 수준 변경(필드·어노테이션 수정)은 파이프라인 3단계에서
이미 모든 메서드를 seed 로 승격시키므로 누락되지 않는다.

## 6.4 Fan-in 페널티

`fan_in(v)` 가 큰 노드(공통 유틸리티)는 그 호출자 각각이 실제로 영향을 받을 확률이 낮다.

```text
penalty(v) = min(1, θ / fan_in(v))          θ = 30 (설정값)
```

`StringUtils.isEmpty` 의 fan_in 이 300 이면 penalty = 0.1 이 되어
호출자들의 confidence 가 1/10 로 줄고, 대부분 임계값에서 절단된다.
원본 기획서 23.6 의 Graph 폭증 문제에 대한 대응이다.

페널티는 역방향 전파에서 `v` 의 incoming 엣지를 따라 나갈 때 적용한다.

## 6.5 신뢰도 결합

**경로 신뢰도** = 경로상 모든 엣지 가중치와 페널티의 곱

```text
conf(path) = Π (weight(e_i) × penalty(node_i))
```

**다중 경로 결합** = noisy-OR

```text
conf(v) = 1 - Π (1 - conf_i)      conf_i = 부모 i 를 경유한 신뢰도
```

두 개의 독립적인 변경 경로가 같은 노드에 도달하면 영향 가능성이 높아진다는
직관을 반영한다. 최대값만 취하는 방식보다 실제 위험을 잘 반영한다.

### 계산 방식

최대곱 경로 문제는 `-log` 변환하면 최단 경로 문제가 되므로 Dijkstra 로 정확히 풀 수 있다.
여기에 noisy-OR 를 얹기 위해, **pop 시점에 이미 확정된 부모들에 대해서만** 결합을 적용한다.

Dijkstra 의 pop 순서는 신뢰도 내림차순이므로, pop 시점에는
해당 노드보다 신뢰도가 높은 모든 조상이 이미 확정되어 있다.
따라서 주요 기여자는 모두 포함된다.

이는 근사다. 값이 증가하는 방향으로만 작동하므로 Recall 을 해치지 않으며,
Precision 에 미치는 영향은 실험으로 측정한다.

## 6.6 Pseudocode

```text
INPUT
  G           : GraphIndex (nodes, outgoing, incoming, tableWriters, tableReaders)
  seeds       : Set<NodeId>          변경된 심볼
  τ  = 0.15   : confidence 절단 임계값
  θ  = 30     : fan-in 페널티 기준
  κ  = 0.6    : 데이터 결합 계수
  maxNodes = 2000                    안전 상한

OUTPUT
  impact : Map<NodeId, ImpactResult{ confidence, depth, kind, path }>


── Phase A : 역방향 코드 영향 ──────────────────────────────────────

function reversePropagate(seeds, initialConf):
    conf   ← Map with default 0
    depth  ← Map
    parent ← Map
    final  ← Set                       확정된 노드
    PQ     ← MaxPriorityQueue keyed by confidence

    for s in seeds:
        conf[s] ← initialConf ; depth[s] ← 0 ; PQ.push(s, initialConf)

    while PQ not empty and |final| < maxNodes:
        u ← PQ.popMax()
        if u in final: continue

        # noisy-OR : 이미 확정된 부모들의 기여를 결합
        contributions ← []
        for e in G.outgoing[u]:                    # u 가 의존하는 대상 = 역방향의 부모
            if e.target in final and propagates(e.relationType):
                w ← weight(e) × penalty(u)
                contributions.append(conf[e.target] × w)
        if contributions not empty:
            conf[u] ← max(conf[u], noisyOr(contributions))

        final.add(u)
        if conf[u] < τ: continue                   # 절단. 더 내려가지 않음

        p ← penalty(u)                             # min(1, θ / fanIn(u))
        for e in G.incoming[u]:                    # u 에 의존하는 것들 = 영향 대상
            if not propagates(e.relationType): continue
            v ← e.source
            if v in final: continue
            cand ← conf[u] × weight(e) × p
            if cand > conf[v] + 1e-4:              # 순환은 개선될 때만 재방문
                conf[v]   ← cand
                depth[v]  ← depth[u] + 1
                parent[v] ← e
                PQ.push(v, cand)

    return { conf, depth, parent } filtered by conf ≥ τ


── Phase B : 정방향 데이터 발자국 ──────────────────────────────────

function forwardFootprint(seeds):
    result ← Map
    stack  ← seeds with conf 1.0
    while stack not empty:
        (u, c) ← stack.pop()
        for e in G.outgoing[u]:
            if e.relationType not in { CALLS, EXECUTES, READS, WRITES }: continue
            v  ← e.target
            nc ← c × weight(e)
            if nc > result[v] + 1e-4:
                result[v] ← nc
                stack.push(v, nc)
    return result        # SQL, TABLE 노드 및 경유 METHOD 포함


── Phase C : 데이터 결합 재전파 ────────────────────────────────────

function dataCoupled(footprint, alreadyImpacted):
    # 1. 이번 변경이 "쓰기" 한 테이블만 대상으로 한다.
    #    읽기만 한 테이블은 데이터가 바뀌지 않으므로 다른 기능에 영향이 없다.
    writtenTables ← { t in footprint : t.type = TABLE
                                    and ∃ WRITES edge (sql → t) where sql in footprint }

    # 2. 그 테이블에 접근하는 다른 SQL 을 모은다.
    coupledSql ← {}
    for t in writtenTables:
        for e in G.tableWriters[t] ∪ G.tableReaders[t]:
            sql ← e.source
            if sql not in footprint:                       # 자기 자신 제외
                coupledSql[sql] ← max(coupledSql[sql], κ × conf(t))

    # 3. 각 SQL 에서 역방향 재전파. 시작 신뢰도는 이미 감쇠된 값.
    merged ← Map
    for (sql, c0) in coupledSql:
        r ← reversePropagate({ sql }, c0)
        merged ← noisyOrMerge(merged, r)

    return merged minus alreadyImpacted.keys()   # Phase A 결과와 중복 제거


── 통합 ────────────────────────────────────────────────────────────

function analyzeImpact(seeds):
    A ← reversePropagate(seeds, 1.0)
    B ← forwardFootprint(seeds)
    C ← dataCoupled(B, A)

    impact ← {}
    for s in seeds:              impact[s] ← { kind: CHANGED,         conf: 1.0 }
    for (v,c) in A:              impact[v] ← { kind: CODE_IMPACT,     conf: c }
    for (v,c) in B if v.type in {SQL, TABLE}:
                                 impact[v] ← { kind: DATA_FOOTPRINT,  conf: c }
    for (v,c) in C:              impact[v] ← { kind: DATA_COUPLED,    conf: c }
    return impact
```

## 6.6.1 컬럼 수준 데이터 결합 (15주차)

13주차 실험(12.5.1)에서 테이블 단위 결합은 Recall 을 올렸지만 Precision 이 0.290 → 0.100 으로 떨어졌다.
같은 테이블을 쓰기만 하면 결합했기 때문이다. 변경이 `STATUS` 만 바꿔도 `NAME` 만 읽는 SQL 까지 영향 대상이 됐다.

그래서 Phase C 를 컬럼 단위로 좁혔다.

| 단계 | 규칙 |
|---|---|
| 추출 | SQL 마다 테이블별로 건드리는 컬럼(`columns`)과 값이 바뀌는 컬럼(`writeColumns`)을 뽑아 READS · WRITES 엣지 증거에 둔다 |
| 바뀐 컬럼 | UPDATE 는 SET 컬럼. INSERT · DELETE · MERGE 는 행 전체가 바뀌므로 전체(`*`) |
| 결합 조건 | 변경의 발자국 안 SQL 이 바꾼 컬럼을, 같은 테이블을 쓰는 다른 SQL 이 하나라도 쓰면 결합한다 |
| 모를 때 | `SELECT *`, 정규식 fallback, 별칭을 풀 수 없는 컬럼은 놓치지 않는 쪽으로 본다 (결합) |

별칭 없는 컬럼은 테이블이 하나면 그 테이블, 여럿이면 모든 테이블의 컬럼으로 본다.
WHERE 절의 키 컬럼도 "쓰는 컬럼" 에 들어간다. 키 값이 바뀌면 조회 결과가 달라지기 때문이다.

`columnCoupling` 을 끄면 이전의 테이블 단위 결합(실험 조건 T)과 같다. 결과 통계의 `columnFiltered` 는 같은 테이블을 쓰지만 컬럼이 달라 뺀 SQL 수다.

## 6.7 순환 의존성과 중복 경로

| 문제 | 처리 |
|---|---|
| 순환 (A→B→A) | 신뢰도가 개선될 때만 재방문. 가중치 ≤ 1 이므로 곱은 단조 감소 → 유한 회 내 종료 |
| 중복 경로 | `parent` 포인터로 최선 경로 1개만 증거로 저장. 나머지는 noisy-OR 로 신뢰도에만 반영 |
| 자기 참조 | seed 자신은 `CHANGED` 로 고정, 재전파 대상에서 제외 |
| 폭증 | `maxNodes = 2000` 도달 시 중단하고 `truncated = true` 를 결과에 표시 |

## 6.8 증거 경로

각 영향 노드는 왜 영향받는지를 경로로 설명할 수 있어야 한다.
`parent` 포인터를 역추적하여 저장한다.

```json
{
  "nodeKey": "screen:/member",
  "kind": "CODE_IMPACT",
  "confidence": 0.81,
  "depth": 5,
  "evidencePath": [
    { "node": "method:...MemberServiceImpl#updateMember(...)", "relation": "CHANGED",  "confidence": 1.00 },
    { "node": "method:...MemberController#updateMember(...)",  "relation": "CALLS",    "confidence": 0.95 },
    { "node": "api:POST /api/member/update",                   "relation": "HANDLES",  "confidence": 0.95 },
    { "node": "function:src/api/member.ts::updateMember",      "relation": "REQUESTS", "confidence": 0.90 },
    { "node": "component:src/pages/MemberMng.tsx::MemberMng",  "relation": "CALLS",    "confidence": 0.86 },
    { "node": "screen:/member",                                "relation": "RENDERS",  "confidence": 0.81 }
  ]
}
```

UI 는 이 경로를 그대로 렌더링한다. 개발자가 "왜 이게 영향 대상인가" 를
한눈에 검증할 수 있어야 도구를 신뢰한다. 설명 불가능한 결과는 사용되지 않는다.

## 6.9 설정 파라미터

| 파라미터 | 기본값 | 설명 |
|---|---|---|
| `confidenceThreshold` (τ) | 0.15 | 절단 임계값 |
| `fanInThreshold` (θ) | 30 | 페널티 시작 fan-in |
| `dataCouplingFactor` (κ) | 0.60 | Phase C 시작 감쇠 |
| `maxImpactNodes` | 2000 | 안전 상한 |
| `enableDataCoupling` | true | Phase C 활성화 (비교 실험용 스위치) |
| `maxCoupledSql` | 300 | Phase C 재전파 대상 SQL 상한 (안전 밸브) |
| `columnCoupling` | true | 컬럼 수준 데이터 결합 (6.6.1). 끄면 테이블 단위 |

`enableDataCoupling` 은 논문의 비교 실험에서 대조군을 만들기 위해 반드시 필요하다.
끄면 순수 코드 기반 CIA 가 되고, 켜면 본 시스템의 제안 방식이 된다.
같은 코드로 두 조건을 실행할 수 있어야 실험의 내적 타당성이 확보된다.

## 6.9.1 W6 실측 결과

### 픽스처 — 설계대로 동작한다

`MemberServiceImpl.updateMember` 변경을 입력으로 주었을 때.

| 종류 | 건수 | 내용 |
|---|---|---|
| CHANGED | 7 | 변경 메서드 + 필드 추가로 승격된 accessor |
| CODE_IMPACT | 4 | Test, `validate`, Controller, API endpoint |
| DATA_FOOTPRINT | 2 | `Member_SQL.updateMember`, `PT_MEMBER` |
| **DATA_COUPLED** | **10** | `AuthMapper.findByLoginId` → **`AuthService.login`** |

회원 수정 변경이 **로그인 기능**에 닿는다. 코드 호출로는 전혀 연결되어 있지 않다.

증거 경로:

```text
CHANGED              METHOD  MemberServiceImpl.updateMember
CALLS                METHOD  MemberMapper.updateMember
EXECUTES             SQL     Member_SQL.updateMember
WRITES               TABLE   PT_MEMBER
DATA_COUPLING(READS) TABLE   PT_MEMBER
                     SQL     Auth_SQL.findByLoginId
CALLS                METHOD  AuthMapper.findByLoginId
CALLS                METHOD  AuthService.login
```

`--data-coupling false` 로 돌리면 DATA_COUPLED 가 0 이 되고 CODE_IMPACT 4 는 그대로다.
**대조군(B2) 설계가 성립한다**([12-evaluation.md](12-evaluation.md) 12.5 E1).

### 저장소 B 사례 — 가설은 맞았지만 Precision 이 문제다

`서비스 1/S1DeptService` 를 seed 로 주었을 때 (문서 12.1.2 의 사례).

| 종류 | W6 (09-15) | 15주차 재실행 (11-16) |
|---|---|---|
| CODE_IMPACT | 34 | 106 |
| **DATA_COUPLED** | **781** (서비스 1 525 · 서비스 2 92 · frontend 164) | **1,995** (서비스 2 92 는 동일) |

15주차 수치가 늘어난 것은 12주차에 화면 연결 규칙(지연 로딩 라우트, 스토어 인스턴스 등)을 보완해 프런트엔드 노드가 경로에 들어왔기 때문이다. 서비스 2 결과와 정답 파일 도달(4/4)은 같다 ([12-evaluation.md](12-evaluation.md) 12.1.2 검증 결과).

케이스 스터디가 지목한 대상을 **정확히 찾아냈다**.

| 대상 | 결과 |
|---|---|
| `S2DeptCodeMapper` | ✓ 4건 (confidence 0.57) |
| `S2MessageMapper` | ✓ 5건 (0.57~0.43) |

코드 의존이 0 인 다른 마이크로서비스에서 92건을 찾았다. 가설 검증 성공이다.

**그러나 781건(현재 1,995건)은 지나치게 많다.** 코드 영향의 약 19~23배다.
`TABLE_D` 를 읽는 모든 SQL 이 후보가 되기 때문이며,
테이블 단위 결합이 너무 거칠다는 뜻이다.
[12-evaluation.md](12-evaluation.md) 12.8 의 "컬럼 수준 데이터 결합" 이
추측이 아니라 **실측으로 정당화된 후속 과제**가 됐다.

### 임계값 민감도 (E2 예비 측정, W6 시점 수치)

| τ | CODE_IMPACT | DATA_COUPLED | 사례 대상 유지 |
|---|---|---|---|
| 0.15 | 34 | 781 | 9 / 9 |
| 0.30 | 34 | 666 | 9 / 9 |
| 0.45 | 34 | 442 | 7 / 9 |
| 0.55 | 34 | **261** | 6 / 9 |
| 0.60 | 28 | **0** | 0 / 9 |

τ = 0.55 에서 데이터 결합이 1/3 로 줄지만 사례 대상 6개는 남는다.
Precision–Recall 절충점 후보다.

### τ 는 반드시 κ 보다 작아야 한다

τ = 0.60 에서 DATA_COUPLED 가 **0** 이 되는 것은 우연이 아니다.
Phase C 의 시작 신뢰도 상한이 `κ × 1.0 × 1.0 = 0.60` 이므로
**τ ≥ κ 이면 Phase C 가 통째로 꺼진다.**

τ 를 올려 Precision 을 개선하려다 이 프로젝트의 핵심 기여를 조용히 끄게 되는 함정이다.
설정 검증에서 `τ < κ` 를 강제하고, UI 에도 경고를 띄운다.

---

## 6.10 계산 복잡도

`V` = 노드 수, `E` = 엣지 수, `T` = Phase C 대상 SQL 수.

| Phase | 복잡도 |
|---|---|
| A | O(E log V) |
| B | O(E) |
| C | O(T × E log V) |

`T` 는 실측상 5~40 수준이므로 전체가 1초 미만이다.
`T` 가 100 을 넘으면(대형 공통 테이블) 상위 confidence 40개로 제한하고 절단을 보고한다.
