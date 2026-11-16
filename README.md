# Code Impact Analyzer

> Git 변경사항과 소스코드 의존관계를 정적으로 분석하여 코드 변경의 영향 범위를 시각화하고,
> 변경 위험도 및 필요한 테스트 범위를 제공하는 React + Spring Boot + MyBatis 기반 개발 지원 시스템

대학교 4학년 졸업과제. 개발 기간 12주, 1인 개발.

## 핵심 질문

> 이번 코드 변경으로 인해 어디까지 영향을 받을 수 있으며, 무엇을 다시 테스트해야 하는가?

## 차별점

기존 도구(IDE Find Usages, SonarQube, CodeQL)는 언어 경계 안에서만 참조를 추적한다.
본 시스템은 **Frontend → API → Controller → Service → Mapper → SQL → Table** 을 하나의
그래프로 연결하고, 나아가 **테이블을 공유하는 다른 기능까지 역추적**한다.

코드 호출로는 전혀 연결되어 있지 않지만 같은 테이블을 쓰기 때문에 깨질 수 있는 기능을
찾아내는 것이 본 프로젝트의 핵심 기여이다.

## 문서

| 문서 | 내용 |
|---|---|
| [01-scope.md](docs/01-scope.md) | 확정 범위, 리스크, 프로젝트 원칙 |
| [02-architecture.md](docs/02-architecture.md) | 시스템 아키텍처, 기술 결정 근거 |
| [03-pipeline.md](docs/03-pipeline.md) | 분석 엔진 11단계 파이프라인 |
| [04-extraction-rules.md](docs/04-extraction-rules.md) | 언어별 AST 추출 규칙 |
| [05-graph-model.md](docs/05-graph-model.md) | Node/Edge 모델, DB 스키마 |
| [06-impact-algorithm.md](docs/06-impact-algorithm.md) | 영향 전파 알고리즘 |
| [07-risk-score.md](docs/07-risk-score.md) | Risk Score 모델 |
| [08-test-support.md](docs/08-test-support.md) | 테스트 지원 설계 |
| [09-api.md](docs/09-api.md) | REST API 설계 |
| [10-frontend.md](docs/10-frontend.md) | 화면 설계 |
| [11-schedule.md](docs/11-schedule.md) | 12주 개발 일정 |
| [12-evaluation.md](docs/12-evaluation.md) | 실험 및 검증 계획 |

## 기술 스택

| 계층 | 기술 |
|---|---|
| Frontend | React, TypeScript, Vite, TanStack Query, React Flow |
| Backend | Spring Boot 3.3, Java 21 |
| Java 분석 | JavaParser 3.26 + JavaSymbolSolver |
| SQL 분석 | JSqlParser |
| TS 분석 | Node.js + ts-morph (사이드카 CLI) |
| Git | JGit |
| DB | PostgreSQL 16 |
| LLM | Claude API (보조 역할) |
| 배포 | Docker Compose |

## Docker 로 한 번에 실행

Docker Desktop 만 있으면 된다. 서버·화면·TS 분석기·DB 가 함께 뜬다.

```bash
docker compose up --build
```

1. 브라우저에서 http://localhost:8080 을 연다.
2. 분석할 프로젝트 폴더를 `workspace/` 아래에 복사(또는 clone)한다.
   다른 위치를 쓰려면 `IMPACT_WORKSPACE=D:/projects docker compose up` 처럼 지정한다.
3. 저장소·비교 화면에서 `/workspace/<폴더 이름>` 으로 등록하고 Base·Compare 를 골라 분석한다.

개발 중에는 DB 만 띄우고 서버는 IDE 나 gradlew 로 돌린다: `docker compose up -d postgres`.

## 개발 환경

이 PC 에서는 별도 설치 없이 Eclipse 번들 도구를 그대로 쓴다.

| 필요 | 이 PC 의 위치 |
|---|---|
| JDK 21 | Eclipse 번들 JustJ — Temurin 21.0.11, javac 포함 |
| Node 22 | Eclipse 번들 `.node/node-v22.11.0-win-x64` — W4 의 TS 분석기용 |
| Gradle | wrapper 사용. 배포판은 `~/.gradle/wrapper/dists` 에 캐시됨 |
| Docker | Docker Desktop 29 (WSL2). DB 와 배포용 |

JDK 경로는 Eclipse 버전에 따라 달라지므로 아래로 확인한다.

```cmd
dir /b "C:\eclipse\plugins\org.eclipse.justj.openjdk.hotspot.jre.full.win32.x86_64_*"
```

### 빌드 · 실행

```cmd
cd /d <프로젝트 폴더>
set JAVA_HOME=C:\eclipse\plugins\org.eclipse.justj.openjdk.hotspot.jre.full.win32.x86_64_21.0.11.v20260515-1531\jre
gradlew.bat build
gradlew.bat runEngine -Pargs="--project fixtures/sample-project --out out/graph.json"
```

`JAVA_HOME` 을 매번 지정하지 않으려면 `setx JAVA_HOME "<위 경로>"` 를 한 번 실행하고
cmd 를 새로 연다.

`fixtures/sample-project` 는 검증용 최소 프로젝트다.
Controller → Service(interface) → Impl → Mapper → XML → `PT_MEMBER` 체인과,
같은 테이블을 공유하는 `AuthService` 경로를 의도적으로 포함한다.
자체 커밋 이력이 필요하므로 저장소에는 `fixtures/sample-project.bundle` 로 보관하며,
작업 사본은 `git clone fixtures/sample-project.bundle fixtures/sample-project` 로 복원한다.

### 테스트

```cmd
gradlew.bat test
```

번들에서 검증용 예제를 임시 폴더로 복원해 전 구간(그래프 → 변경 심볼 → 3단계 전파 → 대조군 →
위험도 → 테스트 지원)의 기준값을 확인한다. 숫자가 달라지면 규칙이 바뀐 것이다.

### 결과 뷰어

엔진이 내보낸 JSON 을 영향 보고·의존 그래프·변경사항·테스트 지원 화면으로 본다. [viewer/README.md](viewer/README.md) 참조.

```cmd
cd viewer && npm install && npm run dev
```

## 진행 상황

| 주 | 상태 |
|---|---|
| W1 스캐폴딩 + Java 분석기 | **완료.** 저장소 B(1,874파일) 해석률 96.4% — G1 통과 |
| 저장소 조사 (저장소 B) | **완료.** 마이크로서비스 구조 · 공유 테이블 52개 확인 · 핵심 가설 실사례 발견 |
| 저장소 확정 | **완료.** 저장소 A=정량실험(95.4%) · 저장소 B=사례연구(96.4%) |
| W2 Spring endpoint + interface/impl | **완료.** endpoint 추출 · HANDLES · 메서드 IMPLEMENTS · 구현체 재분배 |
| W3 MyBatis + SQL → Table | **완료.** 연결률 98.2%/98.0% · 파싱 92.6%/94.7% · 모듈 공유 테이블 47개 확인 |
| W4 TS/JS 분석기 (FE endpoint) | **완료.** jsx+tsx 지원 · URL확정 97~99% · FE-BE매칭 93.3%/81.8% |
| **G1 게이트** | **통과** (저장소 A 화면→테이블 완주) |
| W5a Git diff + 변경 심볼 | **완료.** 멀티 저장소 diff · 심볼 매핑 3규칙 · 스냅샷 가드 |
| W5b DB 영속화 | **W8 로 연기** (Docker 미설치, W6 에 불필요) |
| W6 영향 전파 알고리즘 | **완료.** 3단계 전파 · 증거 경로 · 대조군 스위치 · **핵심 가설 검증 성공** |
| W7 Risk Score + 테스트 매핑 | **완료.** 하위점수 5종 · 측정불가 재정규화 · 규칙 시나리오 |
| 중간발표 보강 | **완료.** τ<κ 설정 검증 · JUnit 회귀 테스트 24건 · 데이터 발자국 증거 경로 · 결과 뷰어(화면 4종, JSON 기반) |
| 9주차 DB 영속화 | **완료.** PostgreSQL 16 · Flyway · 그래프 스냅샷 재사용 |
| 10주차 REST API | **완료.** 비동기 분석 · 진행률 폴링 · RFC 7807 오류 |
| 11주차 화면 7종 | **완료.** 대시보드 · 저장소/비교 · 분석 이력 · 영향 보고 · 그래프 · 변경사항 · 테스트 지원 |
| 12주차 과거 커밋 비교 · 저장소 B 매칭 | **완료.** 임시 체크아웃 비교 · 매칭 실패 유형 분류 (범위 안 매칭률 96.2%) · 화면→테이블 연결 보완 |
| 13주차 정확도 실험 E1 | **완료.** 저장소 A 136커밋, Recall ↑ · Precision ↓ (docs/12-evaluation.md 12.5.1) |
| 14주차 민감도 분석 · 배포 | **완료.** τ · κ · maxCoupledSql · θ 민감도, E3 순위 강건성, `docker compose up` 한 번에 실행 |

실험 재실행: `gradlew.bat runExperiment -Pargs="--repo <대상 저장소> --out <결과 폴더>"`
(결과 CSV 에는 대상 저장소의 파일 경로가 들어가므로 저장소 밖에 둔다).

주차별 지표는 [metrics/weekly.csv](metrics/weekly.csv) 에 누적한다.
