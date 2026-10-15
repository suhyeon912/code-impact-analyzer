# 01. 확정 범위

## 1.1 지원 범위

| 구분 | 지원 | 비지원 |
|---|---|---|
| Frontend | React 함수형 컴포넌트, TypeScript, axios / fetch | Vue, Angular, 클래스 컴포넌트 |
| Backend | Spring Boot 2.x~3.x, Spring MVC 어노테이션 | WebFlux, JAX-RS, 순수 Servlet |
| Persistence | MyBatis XML Mapper, Mapper Interface | JPA, QueryDSL, JDBC Template |
| SQL | ANSI SQL + Oracle/MySQL 방언 일부 | 저장 프로시저, 트리거 |
| VCS | Git, GitHub (Public / PAT 기반 Private) | GitLab, Bitbucket |

지원하지 않는 패턴을 만나면 추측하지 않고 `UNKNOWN` 노드로 기록하며,
UI에 "분석 제한" 배지로 노출한다. 이는 감추어야 할 결함이 아니라
정적 분석의 이론적 한계이므로 논문의 한계점 절에서 정량적으로 보고한다.

## 1.2 기능 범위 (원본 기획서 19장 전체 유지)

### MUST — 졸업작품 핵심

| # | 기능 | 담당 문서 |
|---|---|---|
| M01 | GitHub Repository 등록 / 선택 | 09, 10 |
| M02 | Branch 또는 Commit 비교 | 03 |
| M03 | 변경 파일 추출 | 03 |
| M04 | 변경 Symbol(Method/Function) 식별 | 03 |
| M05 | Java Class / Method 관계 분석 | 04 |
| M06 | Spring Controller Endpoint 추출 | 04 |
| M07 | Controller → Service 호출 관계 | 04 |
| M08 | Service → Mapper 호출 관계 | 04 |
| M09 | Mapper Interface → MyBatis XML 연결 | 04 |
| M10 | SQL → Table 관계 추출 | 04 |
| M11 | TypeScript / React API Endpoint 추출 | 04 |
| M12 | Frontend → Backend API 연결 | 04 |
| M13 | Dependency Graph 생성 | 05 |
| M14 | 변경 코드 기반 영향 Graph 탐색 | 06 |
| M15 | 영향 결과 화면 | 10 |
| M16 | Risk Score (5개 하위 점수 분해) | 07 |
| M17 | 영향받는 기능 / 대상 표시 | 06, 10 |
| M18 | 기본 테스트 확인 항목 제공 | 08 |
| M19 | 데이터 결합 기반 간접 영향 탐지 | 06 |

M19는 원본 기획서에 명시되지 않았으나 본 프로젝트의 핵심 기여이므로 MUST로 승격한다.

### SHOULD — 전부 구현 대상

| # | 기능 | 담당 문서 |
|---|---|---|
| S01 | Dependency Graph Interactive UI | 10 |
| S02 | 기존 Test 코드 Mapping | 08 |
| S03 | 분석 History | 09, 10 |
| S04 | LLM 기반 변경 요약 | 08 |
| S05 | LLM 기반 기능 테스트 추천 | 08 |
| S06 | Dashboard (통계, 평균 Risk) | 10 |
| S07 | Risk 가중치 조정 UI + 민감도 분석 | 07 |

### COULD — v2 확장 (원본 기획서와 동일하게 v1 제외)

GitHub PR Webhook, PR 자동 분석, PR Comment 작성, Neo4j 적용, CI/CD 연동, 자동 Test 실행.

원본 기획서 15장이 "Webhook 기반 자동화는 MVP 완료 후 진행한다"라고 명시했고,
17장이 "Neo4j는 필수 요구사항으로 두지 않는다"라고 명시했으므로 이 분류는 원안 그대로이다.

### v1 제외 (원본 기획서 20장 그대로)

모든 언어 지원, 다중 Framework 지원, Reflection / Dynamic Proxy 완전 분석,
동적 호출 완전 분석, Microservice 분산 추적, Runtime Trace, Repository 전체를 LLM에 전달,
AI 자동 코드 수정, AI의 임의 영향도 판단, 완전한 테스트 코드 자동 생성, 완전한 Semantic Analysis.

## 1.3 설계상 반드시 지켜야 할 구분 — 영향의 방향

원본 기획서 11장의 그림은 정방향과 역방향을 하나로 묶고 있으나, 두 방향은 성질이 다르다.
이를 분리하지 않으면 False Positive가 폭증하고 심사에서 방어할 수 없다.

`MemberService.updateMember()` 가 수정된 경우:

| 구분 | 방향 | 의미 | 용도 |
|---|---|---|---|
| Impact Set | 역방향 (caller) | 이 변경으로 동작이 달라질 수 있는 코드 | 재테스트 대상 |
| Data Footprint | 정방향 (callee) | 이 코드가 읽고 쓰는 SQL / Table | 테스트 시나리오 재료 |
| Data-Coupled Impact | 정방향 후 역방향 재전파 | 같은 테이블을 쓰는 다른 기능 | 놓치기 쉬운 회귀 |

Mapper와 SQL은 이번 변경으로 바뀌지 않으므로 "영향받는 대상"이 아니다.
다만 Mapper가 건드리는 테이블을 매개로 다른 기능에 영향이 갈 수 있으므로
정방향 탐색 결과는 버리지 않고 3단계 재전파의 입력으로 사용한다.

상세 알고리즘은 [06-impact-algorithm.md](06-impact-algorithm.md) 참조.

## 1.4 주요 리스크와 대응

| 리스크 | 영향 | 대응 |
|---|---|---|
| Java 타입 해석 실패 | 호출 그래프 전체 붕괴 | W1~2 Spike로 선검증. 실패 시 필드 선언 휴리스틱으로 후퇴 |
| Spring Interface / Impl 모호성 | 호출 대상 특정 불가 | implements 인덱스 구축, 구현체 N개면 confidence 1/N |
| MyBatis 동적 SQL 파싱 실패 | 테이블 추출 실패 | 태그 제거 전처리 후 JSqlParser, 실패 시 정규식 + LOW confidence |
| 동적 endpoint (`API[t][a]`) | FE-BE 연결 끊김 | 1단계 상수 폴딩까지 지원, 그 이상은 UNKNOWN 노드 |
| 공통 모듈 변경 시 Graph 폭증 | 결과 무의미 | fan-in 페널티 + confidence threshold 절단 |
| Ground Truth 라벨링 비용 | 실험 불가 | co-change 자동 GT + 수동 GT 교차검증 |
| 12주 일정 초과 | 미완성 | 매 단계 DoD 고정, W2 / W4 / W9 게이트에서 후퇴 계획 발동 |

## 1.5 프로젝트 원칙 (원본 기획서 27장)

1. 졸업 가능한 범위를 최우선으로 한다.
2. 범용 정적 분석기를 만들려고 하지 않는다.
3. React + Spring Boot + MyBatis라는 명확한 지원 범위를 유지한다.
4. AI가 핵심 분석을 대신하지 않는다.
5. Dependency Graph와 Impact Analysis가 프로젝트의 핵심 기술이다.
6. 테스트 지원은 영향도 분석 결과에서 파생되어야 한다.
7. 분석할 수 없는 동적 구조는 억지로 추측하지 않고 한계로 표시한다.
8. 정확도를 주장할 경우 반드시 실험 데이터로 검증한다.
9. 구현 기능 수보다 핵심 분석 Pipeline의 완성도를 우선한다.
10. 최종 결과는 개발자가 "이번 변경 후 어디를 확인해야 하는지" 빠르게 판단할 수 있어야 한다.
