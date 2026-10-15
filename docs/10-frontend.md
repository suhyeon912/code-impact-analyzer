# 10. 화면 설계

원본 기획서 16장의 7개 화면을 모두 구현한다.

| # | 화면 | 경로 | 우선순위 |
|---|---|---|---|
| 1 | Dashboard | `/` | S06 |
| 2 | Repository / Compare | `/analyze` | M01, M02 |
| 3 | 변경사항 | `/analyses/:id/changes` | M03, M04 |
| 4 | Impact Report | `/analyses/:id` | M15 · 핵심 |
| 5 | Dependency Graph | `/analyses/:id/graph` | M13, S01 |
| 6 | Test Support | `/analyses/:id/tests` | M18 |
| 7 | 분석 이력 | `/history` | S03 |

3~6 은 분석 상세의 탭으로 구성하여 컨텍스트 전환 없이 이동한다.

---

## 10.1 설계 원칙

**개발자는 5초 안에 판단하고 싶어 한다.** Impact Report 첫 화면에서
"위험한가 / 무엇을 확인해야 하는가" 두 가지가 스크롤 없이 보여야 한다.

**모든 수치는 근거로 이동 가능해야 한다.** 영향 노드 17건이라는 숫자를 누르면
17건 목록이 나오고, 항목을 누르면 증거 경로가 나오고, 경로 항목을 누르면
파일과 라인이 나온다. 설명되지 않는 숫자는 신뢰받지 못한다.

**불확실성을 숨기지 않는다.** confidence 는 색이 아니라 숫자로 함께 표시하고,
UNKNOWN 과 truncated 는 경고 배너로 명시한다.

---

## 10.2 Impact Report (핵심 화면)

```text
┌──────────────────────────────────────────────────────────────────────┐
│ sample-project     feature/member → develop     a73de42    3분 전     │
├──────────────────────────────────────────────────────────────────────┤
│                                                                       │
│   ┌──────────┐  ┌──────────┐  ┌──────────┐  ┌────────────────────┐  │
│   │ 변경 파일 │  │ 영향 코드 │  │ 영향 기능 │  │      RISK          │  │
│   │    4     │  │    17    │  │    5     │  │   HIGH   78 / 100   │  │
│   └──────────┘  └──────────┘  └──────────┘  └────────────────────┘  │
│                                                                       │
│   ⚠ 데이터 결합으로 2개 기능이 추가로 영향받을 수 있습니다              │
│   ⚠ 해석하지 못한 동적 호출 3건 — 분석에서 제외됨          [자세히]    │
│                                                                       │
├─ 영향받는 기능 ──────────────────────────────────────────────────────┤
│                                                                       │
│  회원관리  /member                        conf 0.81   테스트 없음 ●   │
│    POST /api/member/update   ·   MemberServiceImpl.updateMember  외 6 │
│                                                                       │
│  권한관리  /member/role                   conf 0.62   테스트 2건      │
│                                                                       │
│  로그인  /login              [데이터 결합]  conf 0.54   테스트 없음 ●  │
│    PT_MEMBER 를 공유합니다 → AuthMapper.findByLoginId                 │
│                                                     [경로 보기]       │
├─ Risk 상세 ──────────────────────────────────────────────────────────┤
│   변경 규모        ████░░░░░░  42                                     │
│   의존 범위        █████████░  89                                     │
│   데이터 영향      █████████░  91                                     │
│   API 계약         ██████░░░░  65                                     │
│   테스트 부재      ███████░░░  72          [가중치 조정]              │
│                                                                       │
│   주요 요인   데이터 결합 기능 수 8건 (기여 26.4)                      │
├──────────────────────────────────────────────────────────────────────┤
│ AI 요약                                                    [규칙 기반]│
│ MemberService 의 회원 수정 로직이 변경되었습니다. 회원관리 화면과      │
│ 회원 수정 API 가 직접 영향을 받으며, PT_MEMBER 테이블을 공유하는       │
│ 로그인 기능도 함께 확인이 필요합니다.                                  │
└──────────────────────────────────────────────────────────────────────┘
```

### 왜 기능 단위로 묶는가

파일 17개를 나열하면 개발자가 다시 해석해야 한다.
SCREEN 노드로 묶으면 "회원관리 화면을 확인하라" 는 실행 가능한 지시가 된다.
원본 기획서 21장 4번 차별점("코드 파일 단위가 아닌 기능 및 테스트 관점")의 구현이다.

SCREEN 에 도달하지 못한 영향 노드(배치, 내부 유틸)는
"화면에 연결되지 않은 영향" 섹션에 별도로 묶는다.

---

## 10.3 Dependency Graph

React Flow. 계층형 레이아웃을 서버가 준 `layer` 값으로 고정한다.

```text
┌──────────────────────────────────────────────────────────────────────┐
│ [필터] 최소 신뢰도 ──●──── 0.30    ☑코드영향 ☑데이터결합 ☐발자국      │
│        계층: ☑화면 ☑API ☑서비스 ☑매퍼 ☑SQL ☑테이블      노드 47/150  │
├──────────────────────────────────────────────────────────────────────┤
│                                                                       │
│  SCREEN     [/member]              [/login]  ◇데이터결합               │
│                 │                      │                              │
│  COMPONENT  [MemberMng]            [LoginForm]                        │
│                 │                      │                              │
│  API        [POST /api/member/update]  [POST /api/auth/login]         │
│                 │                      │                              │
│  CONTROLLER [MemberController]     [AuthController]                   │
│                 │                      │                              │
│  SERVICE    [MemberServiceImpl]★   [AuthService]                      │
│                 │                      │                              │
│  MAPPER     [MemberMapper]         [AuthMapper]                       │
│                 │                      │                              │
│  SQL        [updateMember]         [findByLoginId]                    │
│                 └──────┐      ┌────────┘                              │
│  TABLE                 [PT_MEMBER]                                    │
│                                                                       │
│  ★ 변경됨   ─── 코드 경로   ┄┄┄ 데이터 결합   굵기 = 신뢰도            │
└──────────────────────────────────────────────────────────────────────┘
```

이 그림이 프로젝트의 핵심 주장을 한 장으로 보여준다.
왼쪽 체인과 오른쪽 체인은 코드로 연결되어 있지 않지만
`PT_MEMBER` 에서 만난다. 졸업 발표의 대표 슬라이드가 이 화면이다.

### 성능

- 서버가 `maxNodes=150` 으로 잘라서 내려준다
- 노드 150개 초과 시 배너로 알리고 필터 조정을 유도
- 노드 클릭 → 사이드 패널에 상세 + 증거 경로
- 노드 더블클릭 → 그 노드 중심으로 `focus` 재조회 (드릴다운)

---

## 10.4 Repository / Compare

```text
저장소   [ sample-project            ▾ ]   [ + 새 저장소 ]

Base     ○ 브랜치 [ develop      ▾ ]   ○ 커밋 [            ]
Compare  ○ 브랜치 [ feature/member ▾ ] ○ 커밋 [            ]

▸ 고급 설정
    신뢰도 임계값        ──●────  0.15
    Fan-in 페널티 기준   ────●──  30
    데이터 결합 분석     [ ON  ]
    AI 설명 생성         [ ON  ]

                                              [ 분석 시작 ]
```

고급 설정을 접어두되 접근 가능하게 둔다. 실험 시 파라미터를 바꿔가며 실행해야 하고,
심사에서 "이 임계값은 어떻게 정했나" 라는 질문에 화면에서 바로 시연할 수 있다.

분석 시작 후에는 진행 상태를 단계별로 표시한다.

```text
✓ 저장소 가져오기      ✓ 변경사항 수집      ● 소스 분석 중 (68%)
  그래프 구축            영향 전파            위험도 산정
```

---

## 10.5 변경사항

```text
변경 파일 4건 · +187 −43

▾ MemberServiceImpl.java                              +52 −18   [Java]
    ● updateMember(Member)          +34 −12   시그니처 변경 없음
    ● validateMember(Member)        +18 −6    신규
▾ Member_SQL.xml                                      +9 −4     [MyBatis]
    ● updateMember                  +9 −4
▾ MemberMng.tsx                                       +96 −21   [React]
    ● MemberMng                     +96 −21

  [ Diff 보기 ]                    변경 심볼 → 영향 분석으로 이동 →
```

Diff 는 라이브러리 없이 unified diff 를 단색 하이라이트로 렌더링한다.
GitHub 수준의 diff 뷰어를 만드는 것은 이 프로젝트의 기여가 아니다.

---

## 10.6 Test Support

[08-test-support.md](08-test-support.md) 8.5 참조.

---

## 10.7 Dashboard

```text
┌─ 저장소 3개 ─────────────┬─ 최근 30일 분석 24건 ────────────────────┐
│ sample-project    12건   │  평균 Risk 54.2                          │
│ legacy-erp         8건   │  HIGH 5건 · CRITICAL 2건                 │
│ admin-console      4건   │                                          │
└──────────────────────────┴──────────────────────────────────────────┘

Risk 추이 (최근 20건)
  100 ┤                    ●
   75 ┤        ●     ●        ●
   50 ┤  ●  ●     ●     ●  ●     ●
   25 ┤
    0 └────────────────────────────────

최근 분석
  feature/member → develop     HIGH 78     3분 전    [보기]
  fix/login-error → develop    LOW  22     2시간 전  [보기]
```

차트는 Recharts 또는 순수 SVG. 통계는 `GET /dashboard/summary` 한 번으로 받는다.

---

## 10.8 분석 이력

```text
[저장소 전체 ▾] [Risk 전체 ▾] [최근 30일 ▾]                    24건

저장소            비교                  Risk        변경/영향   일시
sample-project    feature/member→develop  HIGH 78     4 / 17    3분 전   [보기][삭제]
sample-project    fix/login→develop       LOW  22     1 / 3     2시간 전 [보기][삭제]
```

행 클릭 시 해당 분석의 Impact Report 로 이동한다. 결과는 DB 에 보존되어 있으므로
재분석 없이 즉시 열린다.

---

## 10.9 프런트엔드 기술 구성

```text
src/
├── api/            생성된 타입 + fetch 래퍼 (endpoint 별 모듈)
├── hooks/          useAnalysis, useImpact, useGraph (TanStack Query)
├── pages/          Dashboard, Analyze, AnalysisDetail(4 tabs), History
├── components/
│   ├── impact/     RiskGauge, SubScoreBar, FeatureCard, EvidencePath
│   ├── graph/      ImpactFlow, LayeredLayout, NodeCard, GraphFilter
│   └── common/     StatusBadge, ConfidenceBadge, EmptyState
└── router/         routes.tsx
```

| 결정 | 이유 |
|---|---|
| TanStack Query | 폴링, 캐시, 무효화를 직접 짜지 않기 위해 |
| 상태 관리 라이브러리 없음 | 서버 상태가 대부분. 로컬 상태는 URL 쿼리스트링으로 |
| React Flow | 계층 레이아웃 + 팬/줌 + 커스텀 노드를 직접 만들 필요 없음 |
| CSS Modules | 디자인 시스템을 만들 시간이 없으므로 최소 구성 |

필터 상태를 URL 에 두면 "이 화면 그대로 다시 보기" 가 링크 공유로 가능해진다.
심사 시연에서 특정 상태를 바로 열 수 있어 실용적이다.
