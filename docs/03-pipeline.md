# 03. 분석 엔진 파이프라인

각 단계는 입력 / 처리 / 출력 / 라이브러리 / 한계 / 난이도로 정의한다.
난이도는 상·중·하 3단계이며, 상은 W1~2 Spike 검증 대상이다.

```text
[1] Repository Acquisition
[2] Diff Collection
[3] Changed Symbol Detection
[4] Source Parsing
[5] Dependency Extraction
[6] Graph Construction
[7] Changed Symbol → Graph Mapping
[8] Impact Propagation
[9] Risk Scoring
[10] Test Selection
[11] LLM Narration          (선택)
```

---

## [1] Repository Acquisition

| 항목 | 내용 |
|---|---|
| 입력 | `repositoryUrl`, `pat?`, `baseRef`, `compareRef` |
| 처리 | 최초: `git clone --filter=blob:none`. 이후: `git fetch origin`. 두 ref 를 모두 로컬에 확보 |
| 출력 | 로컬 작업 경로, 두 ref 의 commit SHA |
| 라이브러리 | JGit (`CloneCommand`, `FetchCommand`) |
| 한계 | Submodule 미지원. LFS 미지원 (소스 분석에 불필요) |
| 난이도 | 하 |

PAT 는 AES-GCM 으로 암호화해 저장하고, JGit `UsernamePasswordCredentialsProvider` 에 주입한다.
로그와 예외 메시지에서 토큰을 마스킹하는 필터를 반드시 적용한다.

---

## [2] Diff Collection

| 항목 | 내용 |
|---|---|
| 입력 | baseSha, compareSha |
| 처리 | merge-base 계산 → `DiffFormatter` 로 파일 단위 diff. rename/copy detection 활성화 |
| 출력 | `ChangedFile[] { path, oldPath, changeType, addedLines[], deletedLines[], hunks[] }` |
| 라이브러리 | JGit `DiffFormatter`, `RenameDetector` |
| 한계 | 공백/포맷 변경도 변경으로 잡힘 → `WHITESPACE_IGNORE_ALL` 옵션 적용 |
| 난이도 | 하 |

두 ref 의 공통 조상(merge-base)을 기준으로 비교한다. base 브랜치가 앞서 나간 경우
단순 two-dot diff 를 쓰면 "내가 바꾸지 않은 변경"까지 포함되기 때문이다.

```java
ObjectId mergeBase = new RevWalk(repo).parseCommit(/* ... */);  // three-dot semantics
```

---

## [3] Changed Symbol Detection

| 항목 | 내용 |
|---|---|
| 입력 | `ChangedFile[]`, compare 버전 소스 |
| 처리 | 변경 라인 번호 → 해당 라인을 포함하는 최소 선언 단위(Method / Function / SQL statement) 탐색 |
| 출력 | `ChangedSymbol[] { nodeKey, changeType, addedLines, deletedLines }` |
| 라이브러리 | 단계 4의 파서 재사용 (compare 버전 AST 의 라인 범위 인덱스) |
| 한계 | 라인 이동만 있는 리팩터링을 변경으로 오인. 시그니처만 보고 body 동일 여부는 판단하지 않음 |
| 난이도 | 중 |

처리 규칙 (W5 구현 결과):

1. 모든 선언의 `[startLine, endLine]` 을 파일별로 색인
2. 변경 라인이 선언 안이면 **가장 좁은** 선언에 귀속 → `line-overlap`
3. 선언 밖이지만 **클래스 본문 안**이면 필드·어노테이션 변경이므로
   그 클래스의 선언 전체를 승격 → `class-structure`
4. **클래스 밖(import, package, 공백)이면 무시**
5. 줄 정보가 없는 노드(XML statement)만 있는 파일은 파일 단위 → `file-level`

초안은 3번과 4번을 합쳐 "선언 밖의 변경 = 파일 전체 변경" 으로 두었으나,
실측에서 import 한 줄 변경이 파일 전체를 승격시켜 저장소 A 변경 심볼이
**전부 file-level 로 1,046건**이 됐다. 클래스 경계를 기준으로 나누자 정상화됐다.

### 회귀 테스트

`fixtures/sample-project` 에 세 경우를 한 커밋에 담아 두었다.

```cmd
gradlew.bat runEngine -Pargs="--project fixtures/sample-project --base HEAD~1"
```

| 변경 | 기대 |
|---|---|
| `MemberServiceImpl.updateMember` 본문 1줄 | `line-overlap` — 그 메서드만 |
| `Member` 에 필드 추가 | `class-structure` — accessor 6개 승격 |
| `MemberService` 에 import 추가 | 무시 |

기대 출력: 변경 파일 3개 / 변경 심볼 7개.

### 제약 — 그래프와 compare ref 는 같은 스냅샷이어야 한다

그래프는 **작업 트리**에서 만들어진다. 따라서 `--compare` 로 다른 커밋을 지정하면
diff 의 라인 번호와 그래프 노드의 라인 번호가 서로 다른 스냅샷을 가리켜
변경 심볼 매핑이 **조용히 틀린다**.

현재는 이 경우를 감지해 거부한다(추측하지 않는다는 원칙 7번).
지원되는 사용법은 `--base <브랜치>` 로 **작업 트리와 비교**하는 것이다.

> **W10 을 위해 반드시 필요한 후속 작업**: 실험은 과거 커밋 175개를 분석해야 하는데,
> 그러려면 임의의 커밋 트리를 임시 디렉터리에 풀어 놓고 그 위에서 분석해야 한다.
> JGit 으로 tree 를 materialize 하는 기능이 W10 착수 전에 들어가야 한다.

---

## [4] Source Parsing

| 항목 | 내용 |
|---|---|
| 입력 | compare 버전 소스 트리 전체 |
| 처리 | 확장자별 라우팅 → Java / MyBatis XML / TS·TSX 파싱 |
| 출력 | 언어별 중간 표현 (`ParsedUnit[]`) |
| 라이브러리 | JavaParser 3.25, JSqlParser 4.9, ts-morph 22 |
| 한계 | 컴파일 오류가 있는 소스는 부분 파싱. Lombok 생성 코드는 어노테이션으로 추론 |
| 난이도 | 상 (Java 타입 해석) |

전체 트리를 파싱하는 이유: 변경 파일만 파싱하면 "누가 이 메서드를 호출하는가"를 알 수 없다.
역방향 탐색이 핵심이므로 전체 호출 관계가 필요하다.

파싱 캐시: 파일 SHA-1 → `ParsedUnit` 직렬화. 재분석 시 변경되지 않은 파일은 건너뛴다.

세부 규칙은 [04-extraction-rules.md](04-extraction-rules.md).

---

## [5] Dependency Extraction

| 항목 | 내용 |
|---|---|
| 입력 | `ParsedUnit[]` |
| 처리 | AST 순회하며 관계 후보 추출. 미해결 참조는 `PendingRef` 로 보류 |
| 출력 | `RawNode[]`, `RawEdge[]`, `UnresolvedRef[]` |
| 라이브러리 | 상동 |
| 한계 | Reflection, `@Qualifier` 다중 빈, 동적 프록시는 해결 불가 |
| 난이도 | 상 |

이 단계는 파일 단위로 독립 실행되며 병렬화한다(`parallelStream`).
파일 간 결합(endpoint 매칭, mapper-xml 연결)은 단계 6에서 처리한다.

---

## [6] Graph Construction

| 항목 | 내용 |
|---|---|
| 입력 | `RawNode[]`, `RawEdge[]`, `UnresolvedRef[]` |
| 처리 | ① 노드 dedup 및 ID 부여 ② interface→impl 인덱스 구축 ③ FE endpoint ↔ Spring endpoint 매칭 ④ Mapper Interface ↔ XML namespace 연결 ⑤ fan-in/fan-out 집계 |
| 출력 | `GraphSnapshot { nodes, edges }` → PostgreSQL 저장 |
| 라이브러리 | 자체 구현 |
| 한계 | 매칭 실패분은 UNKNOWN 노드로 남김 |
| 난이도 | 중 |

결합 순서가 중요하다. interface→impl 인덱스가 먼저 완성되어야
`memberService.updateMember()` 의 대상이 `MemberServiceImpl.updateMember` 로 확정된다.

---

## [7] Changed Symbol → Graph Mapping

| 항목 | 내용 |
|---|---|
| 입력 | `ChangedSymbol[]`, `GraphSnapshot` |
| 처리 | `nodeKey`(qualifiedName + signature)로 그래프 노드 조회 |
| 출력 | `seedNodes[]` (Depth 0), 매칭 실패 목록 |
| 라이브러리 | 자체 구현 |
| 한계 | 변경으로 시그니처가 바뀐 경우 base 심볼과 compare 심볼이 다른 노드가 됨 |
| 난이도 | 하 |

시그니처 변경 시에는 **base 노드와 compare 노드를 모두 seed 에 넣는다.**
호출부는 base 시그니처를 참조하고 있으므로 base 쪽 caller 도 영향 대상이기 때문이다.

---

## [8] Impact Propagation

| 항목 | 내용 |
|---|---|
| 입력 | `seedNodes[]`, `GraphSnapshot`, `PropagationConfig` |
| 처리 | 3단계 탐색 (역방향 / 정방향 / 데이터 결합 재전파). 최대 신뢰도 경로 탐색 |
| 출력 | `ImpactNode[] { nodeId, confidence, depth, kind, evidencePath }` |
| 라이브러리 | 자체 구현 (우선순위 큐) |
| 한계 | 조건 분기·런타임 상태를 알 수 없어 "가능성"만 산출 |
| 난이도 | 상 |

상세는 [06-impact-algorithm.md](06-impact-algorithm.md).

---

## [9] Risk Scoring

| 항목 | 내용 |
|---|---|
| 입력 | `ChangedFile[]`, `ChangedSymbol[]`, `ImpactNode[]`, 테스트 매핑 결과 |
| 처리 | 5개 하위 점수 산출 → 가중합 → 등급 판정 |
| 출력 | `RiskReport { total, subScores[], level, contributors[] }` |
| 라이브러리 | 자체 구현 |
| 한계 | 가중치의 절대적 타당성은 검증 불가 → 순위 지표로 사용 |
| 난이도 | 중 |

상세는 [07-risk-score.md](07-risk-score.md).

---

## [10] Test Selection

| 항목 | 내용 |
|---|---|
| 입력 | `ImpactNode[]`, TEST 노드와 `TESTS` 엣지 |
| 처리 | 영향 노드를 커버하는 테스트 수집 → 우선순위 정렬 → 커버리지 공백 도출 |
| 출력 | `TestRecommendation[]`, `CoverageGap[]` |
| 라이브러리 | 자체 구현 |
| 한계 | 통합 테스트의 실제 커버 범위는 정적으로 과소 추정됨 |
| 난이도 | 중 |

상세는 [08-test-support.md](08-test-support.md).

---

## [11] LLM Narration (선택)

| 항목 | 내용 |
|---|---|
| 입력 | 분석 결과 요약 JSON (전체 소스 아님) |
| 처리 | 4종 프롬프트 실행 → 응답 검증(엔티티 allowlist 대조) |
| 출력 | 변경 요약, 결과 설명, 영향 기능 설명, 기능 테스트 시나리오 |
| 라이브러리 | Claude API |
| 한계 | 환각 가능. 검증 실패 항목은 폐기하고 규칙 기반 fallback 사용 |
| 난이도 | 중 |

**이 단계를 제거해도 시스템은 완전히 동작한다.** 이것이 원칙 4번의 구조적 보장이다.

---

## 파이프라인 상태 머신

```text
PENDING → FETCHING → DIFFING → PARSING → BUILDING_GRAPH
        → PROPAGATING → SCORING → SELECTING_TESTS → NARRATING → COMPLETED
                                                              ↘ FAILED
```

각 상태 전이 시 `analysis.progress` 를 갱신하여 UI 진행률로 노출한다.
`NARRATING` 실패는 `COMPLETED_WITHOUT_NARRATION` 으로 처리하고 분석 결과는 보존한다.

## 예상 처리 시간 (중형 프로젝트 기준)

| 단계 | 시간 |
|---|---|
| Clone (최초) | 20~60초 |
| Diff | 1초 미만 |
| Java 파싱 800파일 | 15~30초 |
| TS 파싱 400파일 | 10~20초 |
| MyBatis XML 120파일 | 3초 |
| Graph 구축 | 3~5초 |
| Impact 전파 | 1초 미만 |
| Risk + Test | 1초 미만 |
| LLM | 5~15초 |
| **합계 (캐시 없음)** | **40~90초** |
