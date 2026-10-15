# 02. 시스템 아키텍처

## 2.1 전체 구조

```text
                        ┌─────────────────┐
                        │  GitHub         │
                        │  REST API + Git │
                        └────────┬────────┘
                                 │ clone (JGit) / branch·commit 목록 조회
                                 ▼
┌──────────────────────────────────────────────────────────────────┐
│  Spring Boot Application                                          │
│                                                                   │
│  ┌────────────────────────────────────────────────────────────┐  │
│  │  web        AnalysisController, RepositoryController, ...   │  │
│  ├────────────────────────────────────────────────────────────┤  │
│  │  service    AnalysisOrchestrator  (@Async, 상태 머신)        │  │
│  ├────────────────────────────────────────────────────────────┤  │
│  │  engine                                                     │  │
│  │   ├ vcs        GitFetcher, DiffCollector, SymbolLocator     │  │
│  │   ├ parser     JavaAnalyzer      (JavaParser + SymbolSolver)│  │
│  │   │            MyBatisAnalyzer   (DOM + JSqlParser)         │  │
│  │   │            TsAnalyzerBridge  ──► Node 사이드카 프로세스   │  │
│  │   ├ graph      GraphBuilder, EndpointMatcher, GraphStore    │  │
│  │   ├ impact     ImpactPropagator, ConfidenceModel            │  │
│  │   ├ risk       RiskScorer (5 sub-score)                     │  │
│  │   └ test       TestMapper, TestSelector                     │  │
│  ├────────────────────────────────────────────────────────────┤  │
│  │  llm        NarrationService (grounded prompt, 최종 단계만)  │  │
│  ├────────────────────────────────────────────────────────────┤  │
│  │  repository JPA / JdbcTemplate                              │  │
│  └────────────────────────────────────────────────────────────┘  │
└───────────────────────┬──────────────────────────┬───────────────┘
                        │                          │
                        ▼                          ▼
              ┌──────────────────┐        ┌────────────────┐
              │  PostgreSQL 16   │        │  Claude API    │
              │  node/edge/result│        │  (선택, 최종단) │
              └──────────────────┘        └────────────────┘
                        │
                        ▼
              ┌──────────────────────────────────────────┐
              │  React + Vite + TanStack Query           │
              │  Dashboard / Compare / Changes /         │
              │  Impact Report / Graph / Test / History  │
              └──────────────────────────────────────────┘

   별도 프로세스:
              ┌──────────────────────────────────────────┐
              │  ts-analyzer (Node 20 + ts-morph)        │
              │  stdin: {projectRoot, tsconfigPath}      │
              │  stdout: {nodes[], edges[], unknowns[]}  │
              └──────────────────────────────────────────┘
```

## 2.2 왜 분석 엔진을 Spring 내부 모듈로 두는가

| 대안 | 장점 | 단점 | 채택 |
|---|---|---|---|
| Spring 내부 모듈 | 배포 단위 1개, 트랜잭션 공유, 디버깅 단순 | 분석 중 앱 리소스 점유 | ✅ |
| 독립 마이크로서비스 | 수평 확장, 장애 격리 | 배포·통신·상태 동기화 비용. 12주에서 회수 불가 | ❌ |
| Node 단독 엔진 | 런타임 1개 | JavaParser 급 Java 타입 해석기가 JS 생태계에 없음 | ❌ |

분석 대상 저장소는 단일 사용자 기준 동시 1~2건이므로 확장성이 병목이 아니다.
`@Async` + `ThreadPoolTaskExecutor(core=2)` 로 백그라운드 실행하고,
클라이언트는 `GET /api/analyses/{id}` 를 2초 간격으로 폴링한다. 별도 Job Queue는 두지 않는다.

## 2.3 왜 TypeScript만 사이드카로 분리하는가

Java 호출 그래프의 정확도는 `memberService.updateMember()` 에서 `memberService`의
선언 타입을 해석할 수 있느냐에 전적으로 달려 있다. JavaParser의 `JavaSymbolSolver`는
컴파일 없이 소스만으로 이를 해결한다. 이 기능을 포기하면 프로젝트의 핵심 정확도가 무너진다.

TypeScript 쪽도 `API.MEMBER.UPDATE` 같은 상수 참조를 풀려면 심볼 해석이 필요하고,
이는 TypeScript Compiler API(ts-morph)가 가장 정확하다.

두 요구를 동시에 만족시키는 방법은 런타임을 나누는 것뿐이다. 다만 사이드카가 하는 일은
"프로젝트 루트를 받아 endpoint 목록 JSON을 내보내는 CLI" 하나뿐이라 인터페이스가 얇다.

```java
ProcessBuilder pb = new ProcessBuilder("node", tsAnalyzerPath, "--project", root);
// stdout 을 Jackson 으로 역직렬화. 종료 코드 != 0 이면 UNKNOWN 처리 후 분석 계속.
```

사이드카 실패가 전체 분석을 중단시키지 않도록 한다. Frontend 연결이 빠진 채로도
Backend 영향 분석은 유효하기 때문이다.

## 2.4 왜 Tree-sitter를 쓰지 않는가

Tree-sitter는 CST만 생성하며 심볼 테이블과 타입 정보가 없다.
`memberService.updateMember()` 에서 `memberService`가 어떤 타입인지 알아내려면
같은 파일의 필드 선언을 직접 찾고, 상속 계층을 직접 따라가고, import를 직접 해석해야 한다.
즉 심볼 해석기를 처음부터 구현해야 하며, 이는 프로젝트 전체 공수의 절반에 해당한다.

Tree-sitter의 장점(다언어 단일 인터페이스)은 지원 범위를 Java/TS로 고정한 본 프로젝트에서
아무 가치가 없다. 언어별 전문 파서를 쓴다.

## 2.5 왜 PostgreSQL이고, 왜 탐색은 메모리에서 하는가

그래프 규모 추정: 중형 프로젝트(Java 파일 800개, 메서드 6,000개, XML 문 1,200개,
React 컴포넌트 200개) 기준 노드 약 9,000개, 엣지 약 25,000개.

- 이 규모는 Neo4j를 도입할 근거가 되지 못한다. 인프라 1개와 학습 비용만 늘어난다.
- 재귀 CTE로 탐색하면 confidence 곱셈, noisy-OR 병합, fan-in 페널티를 SQL로 표현해야 하며
  알고리즘 반복 수정이 사실상 불가능해진다.

따라서 **PostgreSQL은 저장·조회 전용**으로 쓰고, 분석 시점에 해당 스냅샷의 노드·엣지를
`Map<Long, List<Edge>>` 인접 리스트로 메모리에 적재한 뒤 Java 코드로 탐색한다.
9,000노드 적재는 100ms 미만이며, 알고리즘을 자유롭게 바꿀 수 있다.

## 2.6 왜 Clone인가 (GitHub API Fetch 대비)

| 항목 | Clone | GitHub Contents API |
|---|---|---|
| 전체 소스 확보 | `--filter=blob:none` 후 필요 브랜치만 checkout, 1회 | 파일 1개당 1 요청 |
| Rate limit | 없음 | 인증 시 5,000 req/h — 파일 800개면 즉시 위험 |
| Diff 계산 | JGit 로컬, rename detection 포함 | Compare API, 파일 300개 제한 |
| 결론 | ✅ 채택 | repo·branch 목록 조회에만 사용 |

Clone 결과는 `${workspace}/{repoId}` 에 캐시하고 재분석 시 `git fetch` 만 수행한다.

## 2.6.1 하나의 애플리케이션이 여러 저장소로 쪼개져 있는 경우

실측 결과 저장소 B 는 **1개 애플리케이션 = 6개 저장소** 구조였다
(apigateway, 서비스 X, 서비스 Y, config, engine, frontend).
원래 설계는 "저장소 1개 = 분석 단위 1개" 를 가정했으므로 수정이 필요하다.

이것은 예외 상황이 아니다. Frontend 와 Backend 를 분리하는 것은 흔한 구성이고,
**저장소 경계를 넘는 영향이야말로 개발자가 가장 놓치기 쉬운 부분**이므로
본 시스템이 다루어야 할 대상에 가깝다.

### 최소 변경안

| 개념 | 정의 |
|---|---|
| `Project` | 함께 분석할 저장소들의 묶음. 사용자가 등록한다 |
| `Repository` | 개별 git 저장소 (기존 개념 유지) |
| `Analysis` | Project 단위 1회 실행. 저장소마다 base/compare ref 를 가진다 |

- **파싱**: 이미 대응되어 있다. 분석기는 루트 아래의 모든 `src/main/java` 를 훑으므로
  6개 모듈이 하나의 심볼 공간으로 합쳐진다.
- **Diff 수집**: 저장소마다 따로 수행하고 변경 심볼을 하나로 합친다.
- **DB**: `analysis` 의 `repository_id` / `base_ref` / `compare_ref` 를
  `analysis_repository` 조인 테이블로 옮긴다([05-graph-model.md](05-graph-model.md) 5.4).

### 논리적 변경 단위 묶기

저장소가 나뉘면 하나의 기능 변경이 여러 커밋으로 흩어진다.
저장소 B 에서는 **커밋 제목이 저장소 간에 일치**했다
(`변경 단위 4 (기능 개선)` 이 서비스 X · 서비스 Y · frontend 에 각각 존재).

따라서 `(같은 날짜 ± 1일) AND (제목 일치)` 로 커밋을 묶어 하나의 변경 단위로 제시한다.
사용자가 UI 에서 묶음을 확인하고 수정할 수 있게 한다. 완전 자동화는 하지 않는다.

이 그룹핑은 실험의 Ground Truth 구성에도 그대로 쓰인다
([12-evaluation.md](12-evaluation.md) 12.1.1).

### 실측: 모듈 간 코드 호출은 0건이었다

저장소 B 를 통째로 분석했을 때 **모듈을 가로지르는 `CALLS` 엣지가 하나도 없었다.**
처음에는 분석기 결함을 의심했으나 원인은 아키텍처였다.

| 모듈 | 최상위 패키지 |
|---|---|
| 서비스 X | `com.example.servicex` |
| 서비스 Y | `com.example.servicey` |

- 서비스 X 가 서비스 Y 패키지를 import 하는 횟수 : **0**
- 각 모듈이 독립된 `application.yml` 과 Spring Boot 진입점을 가진다
- 모듈 간 통신은 `WebClient` / `RestTemplate` 을 통한 HTTP 이며 apigateway 가 라우팅한다

즉 저장소 B 는 모놀리식이 아니라 **마이크로서비스**다.
원본 기획서 20장이 "Microservice 전체 분산 추적" 을 v1 제외로 명시했으므로,
서비스 간 HTTP 호출을 따라가는 것은 이번 범위가 아니다.

**그런데 두 서비스는 데이터베이스를 공유하고 있었다.**
서비스 X 의 SQL 이 참조하는 테이블 151개, 서비스 Y 이 58개, 그중 **52개가 겹친다.**

코드 의존이 0인 두 서비스를 잇는 유일한 정적 연결이 테이블 공유라는 뜻이다.
이 상황에서 Phase C(데이터 결합 재전파)는 부가 기능이 아니라
**두 서비스 사이의 영향을 찾아낼 수 있는 유일한 수단**이 된다.
실증 사례는 [12-evaluation.md](12-evaluation.md) 12.1.2 참조.

---

## 2.7 원본 기획서 24장 미확정 항목 결론

| # | 항목 | 결론 | 근거 |
|---|---|---|---|
| 1 | 엔진 언어 | Java 메인 + TS 사이드카 | 2.3 |
| 2 | 파서 선택 | JavaParser+SymbolSolver / ts-morph / JSqlParser | 2.4 |
| 3 | Node/Edge 모델 | 문서 05 확정 | — |
| 4 | Incremental Analysis | v1 전체 재분석. 파일 해시 기반 파싱 캐시만 적용 | 전체 파싱 20~60초로 허용 범위 |
| 5 | Clone vs API | Clone | 2.6 |
| 6 | Graph 저장소 | PostgreSQL, 탐색은 메모리 | 2.5 |
| 7 | 화면 ↔ 기능 매핑 | React Router `path` = 기능 단위 | 자동 추출 가능한 유일한 경계 |
| 8 | Risk 공식·가중치 | 5개 하위 점수 가중합, UI 조정 + 민감도 분석 | 문서 07 |
| 9 | Confidence 계산 | 경로상 edge weight 곱, 다중 경로 noisy-OR | 문서 06 |
| 10 | 최대 Depth | Depth 무제한, confidence threshold 0.15 절단 + fan-in 페널티 | 문서 06 |
| 11 | Test Mapping | 테스트 소스 AST 호출 분석 + naming convention 보강 | 문서 08 |
| 12 | LLM 적용 시점 | 파이프라인 최종 단계 1회. 입력은 분석 결과 JSON만 | 문서 08 |
| 13 | Repo 크기 제한 | 소스 파일 5,000개 / 200MB. 초과 시 경고 후 진행 | — |
| 14 | Private 인증 | GitHub PAT 입력, AES-GCM 암호화 저장 | OAuth App은 과잉 |
| 15 | Job Queue | 불필요. `@Async` + 폴링 | 2.2 |
| 16 | Cache 전략 | 파일 SHA-1 → 파싱 결과 캐시 (같은 파일 재파싱 회피) | — |
| 17 | 재분석 최적화 | 16번 캐시 + clone 재사용 | — |
| 18 | Ground Truth | co-change 자동 GT + 수동 GT 15건 교차검증 | 문서 12 |
| 19 | 개발 일정 | 12주 | 문서 11 |
| 20 | 시연용 Sample | 실험용 오픈소스 1개 + 시연용 소형 샘플 1개 | 문서 12 |

## 2.8 모듈 패키지 구조

```text
com.gradproject.impact
├── web                 REST Controller, DTO, ExceptionHandler
├── service             AnalysisOrchestrator, RepositoryService
├── engine
│   ├── vcs             GitFetcher, DiffCollector, ChangedSymbolLocator
│   ├── parser
│   │   ├── java        JavaAnalyzer, TypeResolver, SpringEndpointExtractor
│   │   ├── mybatis     MapperXmlParser, DynamicSqlPreprocessor, SqlTableExtractor
│   │   └── ts          TsAnalyzerBridge, TsResultMapper
│   ├── graph           GraphBuilder, EndpointMatcher, InterfaceIndex, GraphStore
│   ├── impact          ImpactPropagator, ConfidenceModel, PathRecorder
│   ├── risk            RiskScorer, ChangeRisk, DependencyRisk, DataRisk, ApiRisk, TestRisk
│   └── test            TestMapper, TestSelector, ScenarioBuilder
├── llm                 NarrationService, PromptBuilder, ResponseValidator
└── repository          JPA Entity + Repository
```
