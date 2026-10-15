# 08. 테스트 지원 설계

> **W7 실측 — 실험 대상 두 저장소 모두 테스트 코드가 0개다.**
>
> | 저장소 | `src/test` 파일 | `@Test` 메서드 |
> |---|---|---|
> | 저장소 A | 0 | 0 |
> | 저장소 B | 0 | 0 |
>
> 이 사실이 이 문서의 두 기능에 정반대로 작용한다.
>
> - **13.1 기존 테스트 영향 분석은 실증할 수 없다.** 구현은 픽스처로 검증했지만
>   실험 저장소에서 보여줄 수치가 없다. 논문에서 정량 결과를 주장하지 않는다.
> - **13.2 기능 테스트 추천이 유일한 테스트 지원 수단이 된다.** 자동화된 테스트가
>   없는 프로젝트일수록 "무엇을 수동으로 확인해야 하는가" 가 실질적 가치를 갖는다.
>   실무 프로젝트에 테스트가 없는 것은 흔한 일이므로, 이 상황을 예외가 아니라
>   기본 시나리오로 다룬다.

원본 기획서 27장 6번 원칙: "테스트 지원은 영향도 분석 결과에서 파생되어야 한다."
따라서 이 문서의 모든 산출물은 [06-impact-algorithm.md](06-impact-algorithm.md) 의
`impact` 맵을 유일한 입력으로 삼는다. LLM 은 마지막 표현 계층에만 관여한다.

```text
impact map ──┬──► 기존 테스트 선택      (규칙, 결정적)
             ├──► 커버리지 공백 도출     (규칙, 결정적)
             ├──► 시나리오 템플릿 생성   (규칙, 결정적)
             └──► 자연어 다듬기·보강     (LLM, 선택적 · 제거 가능)
```

---

## 8.1 기존 테스트 선택 (Regression Test Selection)

### 선택 규칙

```text
selected = { t : t.type = TEST
                 and ∃ TESTS 엣지 (t → v)
                 and v ∈ impact
                 and conf(v) ≥ τ }
```

### 우선순위 산정

테스트 하나가 여러 영향 노드를 커버할 수 있으므로, 커버 기여도를 합산한다.

```text
priority(t) = Σ_{v ∈ covers(t) ∩ impact}  conf(v) × typeWeight(v.type) × kindWeight(v.kind)
```

| v.type | typeWeight | 근거 |
|---|---|---|
| `API` | 1.5 | 외부 계약. 깨지면 즉시 드러남 |
| `METHOD` (Service) | 1.2 | 비즈니스 로직 |
| `SQL` | 1.2 | 데이터 정합성 |
| `METHOD` (기타) | 1.0 | — |
| 그 외 | 0.8 | — |

| v.kind | kindWeight |
|---|---|
| `CHANGED` | 1.5 |
| `CODE_IMPACT` | 1.0 |
| `DATA_COUPLED` | 0.8 |

정렬 후 상위 구간을 등급으로 나눈다.

| 등급 | 조건 |
|---|---|
| 필수 | 변경 심볼(`CHANGED`)을 직접 커버하는 테스트 |
| 권장 | priority 상위 50% |
| 참고 | 나머지 |

### 통합 테스트 처리

`@SpringBootTest` 는 실제로 여러 계층을 관통하지만, AST 로는
테스트 코드에 명시적으로 등장한 호출만 보인다. 실제 커버 범위가 과소 추정된다.

보정: 통합 테스트가 `mockMvc.perform(...)` 으로 API 노드를 커버하면,
**그 API 에서 정방향으로 도달 가능한 모든 노드**를 커버 대상으로 확장한다.
확장으로 얻은 커버는 `coverageSource = "transitive"` 로 표시하고
typeWeight 에 0.7 을 곱해 직접 커버와 구분한다.

이 보정은 Test Coverage Risk 계산([07-risk-score.md](07-risk-score.md))에도 동일하게 적용한다.

---

## 8.2 커버리지 공백

테스트가 선택되지 않은 영향 노드가 진짜 위험 지점이다.

```text
gaps = { v ∈ impact : v.type ∈ { METHOD, API, SQL }
                      and conf(v) ≥ 0.4
                      and ∄ 선택된 테스트가 v 를 커버 }
```

공백은 기능 단위로 묶어서 제시한다. 묶는 기준은 역방향으로 도달 가능한 SCREEN 또는 API 다.

```text
회원관리 (/member)          커버 없음 3건
  - MemberServiceImpl.updateMember       conf 1.00   [변경됨]
  - POST /api/member/update              conf 0.95
  - MemberMapper.updateMember            conf 0.95

로그인 (/login)             커버 없음 1건  [데이터 결합]
  - AuthMapper.findByLoginId             conf 0.54
```

이 목록이 다음 절 시나리오 생성의 입력이 된다.

---

## 8.3 규칙 기반 시나리오 생성

**LLM 없이도 동작해야 한다.** 영향 분석 결과의 구조적 특징에서 시나리오를 유도한다.

### 트리거 규칙

| 조건 | 생성 시나리오 |
|---|---|
| API 가 영향받고 DML 이 `INSERT` | 신규 등록 정상 동작 / 중복 등록 거부 / 필수값 누락 시 검증 |
| DML 이 `UPDATE` | 정상 수정 / 존재하지 않는 대상 수정 / 수정 후 상세 조회로 반영 확인 |
| DML 이 `DELETE` | 정상 삭제 / 이미 삭제된 대상 / 참조 중인 데이터 삭제 시 처리 |
| 테이블명에 `ROLE`, `AUTH`, `PERM`, `GRANT` 포함 | 권한 변경 후 재로그인 / 접근 가능 메뉴 확인 / 권한 없는 사용자 차단 |
| 계약 변경 endpoint 존재 | 신규 파라미터 유무 양쪽 / 이전 버전 클라이언트 호환 |
| SCREEN 이 영향받음 | 해당 화면 진입 / 목록 조회 / 상세 조회 정상 표시 |
| `DATA_COUPLED` 로 도달한 SCREEN | 변경 기능 실행 후 해당 화면에서 데이터 정합성 확인 |
| 영향 노드에 트랜잭션 경계(`@Transactional`) 포함 | 중간 실패 시 롤백 확인 |

### 출력 예시

```text
□ 회원정보 정상 수정                                    [UPDATE PT_MEMBER]
□ 존재하지 않는 회원 수정 시 오류 처리                    [UPDATE PT_MEMBER]
□ 수정 후 회원 상세정보에 반영 확인                       [UPDATE PT_MEMBER]
□ 권한 변경 후 재로그인 동작 확인                        [PT_MEMBER_ROLE]
□ 변경된 권한으로 접근 가능 메뉴 확인                     [PT_MEMBER_ROLE]
□ 회원 수정 후 로그인 기능 정상 동작 확인                 [데이터 결합: /login]
```

마지막 항목이 규칙 기반만으로는 나올 수 없어 보이지만,
Phase C 가 `PT_MEMBER → AuthMapper.findByLoginId → /login` 경로를 이미 산출했기 때문에
"데이터 결합으로 도달한 SCREEN" 규칙 하나로 생성된다.
**영향도 분석이 제대로 되어 있으면 테스트 추천은 규칙만으로도 유의미하다** 는 증거다.

각 시나리오는 근거 노드 ID 를 함께 저장하여 클릭 시 그래프로 이동할 수 있게 한다.

---

## 8.4 LLM 보강 (S04, S05)

### 원칙

| 항목 | 규칙 |
|---|---|
| 입력 | 분석 결과 요약 JSON 만. 소스 코드 전문은 절대 전달하지 않음 |
| 호출 시점 | 파이프라인 최종 단계 1회 (배치) |
| 실패 시 | 규칙 기반 결과를 그대로 사용. 분석은 `COMPLETED_WITHOUT_NARRATION` |
| 검증 | 응답에 등장한 엔티티가 allowlist 에 있는지 대조 |

### 입력 페이로드

```json
{
  "changedSymbols": [
    { "name": "MemberServiceImpl.updateMember", "type": "METHOD",
      "addedLines": 12, "deletedLines": 4 }
  ],
  "impactedApis":    ["POST /api/member/update"],
  "impactedScreens": [{ "path": "/member", "via": "CODE_IMPACT" },
                      { "path": "/login",  "via": "DATA_COUPLED" }],
  "tables":          [{ "name": "PT_MEMBER", "access": "WRITE" },
                      { "name": "PT_MEMBER_ROLE", "access": "WRITE" }],
  "existingTests":   ["MemberServiceTest", "MemberControllerTest"],
  "coverageGaps":    ["MemberMapper.updateMember", "AuthMapper.findByLoginId"],
  "ruleScenarios":   ["회원정보 정상 수정", "..."],
  "risk": { "total": 78, "level": "HIGH", "topFactor": "데이터 결합 기능 수" }
}
```

### 4종 프롬프트

| kind | 요청 | 출력 형식 |
|---|---|---|
| `CHANGE_SUMMARY` | 변경 내용을 2~3문장으로 요약 | 평문 |
| `IMPACT_EXPLANATION` | 왜 이 범위가 영향받는지 설명 | 평문 |
| `FEATURE_EXPLANATION` | 영향받는 기능을 업무 용어로 설명 | 평문 |
| `SCENARIO_AUGMENT` | 규칙이 놓친 시나리오만 추가 제안 | JSON 배열 |

`SCENARIO_AUGMENT` 는 `ruleScenarios` 를 함께 넘기고
"이미 있는 항목은 반복하지 말 것" 을 명시한다. LLM 은 보강만 담당한다.

### 응답 검증

```text
allowlist = 페이로드에 등장한 모든 고유명사
            (클래스명, 메서드명, endpoint, 테이블명, 화면 경로)

1. 응답에서 코드 식별자 패턴(대문자 시작 CamelCase, /로 시작하는 경로,
   대문자+언더스코어 테이블명)을 추출한다.
2. allowlist 에 없는 식별자가 하나라도 있으면 해당 출력을 폐기한다.
3. 폐기 시 llm_output.validated = false 로 기록하고 UI 에는 노출하지 않는다.
4. 폐기율을 통계로 집계하여 논문에 보고한다.
```

없는 클래스명을 지어내는 것이 LLM 보조 기능의 가장 큰 위험이며,
이 검증만으로 대부분 차단된다. UI 에는 LLM 생성분에 배지를 붙여 규칙 기반과 구분한다.

---

## 8.5 화면에 나가는 최종 형태

```text
┌─ Test Support ─────────────────────────────────────────────────┐
│                                                                 │
│  재실행 권장 테스트                                    6건       │
│  ● 필수                                                         │
│    MemberServiceTest.update_success          커버 3   conf 1.00 │
│    MemberControllerTest.updateMember         커버 2   conf 0.95 │
│  ● 권장                                                         │
│    MemberIntegrationTest.updateFlow          커버 5   conf 0.86 │
│                                                                 │
│  커버리지 공백                                        4건       │
│    MemberMapper.updateMember                          conf 0.95 │
│    AuthMapper.findByLoginId          [데이터 결합]     conf 0.54 │
│                                                                 │
│  기능 테스트 체크리스트                               9건       │
│  □ 회원정보 정상 수정                                 [규칙]     │
│  □ 존재하지 않는 회원 수정 시 오류 처리                [규칙]     │
│  □ 회원 수정 후 로그인 정상 동작 확인                  [규칙]     │
│  □ 권한 변경 직후 기존 세션의 메뉴 접근 확인            [AI]      │
│                                                                 │
│  [체크리스트 Markdown 복사]  [테스트 실행 명령 복사]             │
└─────────────────────────────────────────────────────────────────┘
```

`테스트 실행 명령 복사` 는 선택된 테스트를 Gradle 명령으로 조립한다.

```bash
./gradlew test --tests "com.x.MemberServiceTest" --tests "com.x.MemberControllerTest"
```

실제 실행은 v1 범위가 아니다(원본 기획서 19장 Could).
명령만 제공해도 개발자의 수동 작업이 사라지므로 실용적 가치는 충분하다.
