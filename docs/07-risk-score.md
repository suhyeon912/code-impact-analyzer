# 07. Risk Score 모델

## 7.1 이 점수가 주장하는 것과 주장하지 않는 것

**주장하는 것**: 여러 변경건을 놓고 "어느 것부터 확인해야 하는가" 를 정렬하는 지표.

**주장하지 않는 것**: 78점이라는 절대값이 실제 결함 발생 확률과 대응한다는 것.
이를 검증하려면 "이 변경이 실제로 버그를 냈는가" 라는 정답 데이터가 필요한데,
졸업과제 규모에서는 확보할 수 없다.

따라서 논문에서는 Risk Score 의 **순위 안정성**만 보고하고,
정확도 주장은 영향도 분석(Precision / Recall / F1)에 집중한다.
이 구분을 명시하는 것이 오히려 연구로서 방어에 유리하다.

## 7.2 정규화 함수

모든 하위 점수는 포화 로그 스케일로 0~100 에 사상한다.

```text
norm(x, K) = 100 × min(1, ln(1 + x) / ln(1 + K))
```

`K` 는 "이 값이면 사실상 최대 위험" 인 포화점이다.
선형 정규화를 쓰지 않는 이유는, 변경 라인이 10줄에서 50줄로 느는 것과
500줄에서 540줄로 느는 것의 의미가 다르기 때문이다.

## 7.3 하위 점수 5종

### Change Risk — 변경 자체의 규모

| 요소 | 기호 | K | 가중 |
|---|---|---|---|
| 변경 라인 수 (added + deleted) | churn | 500 | 0.5 |
| 변경 심볼 수 | symbols | 30 | 0.3 |
| 변경 파일 수 | files | 20 | 0.2 |

```text
CR = 0.5·norm(churn,500) + 0.3·norm(symbols,30) + 0.2·norm(files,20)
```

### Dependency Risk — 영향 범위의 크기

| 요소 | 기호 | K | 가중 |
|---|---|---|---|
| 신뢰도 가중 영향 노드 수 `Σ conf(v)` | wImpact | 200 | 0.5 |
| 변경 노드의 최대 fan-in | maxFanIn | 100 | 0.3 |
| 최대 전파 깊이 | maxDepth | 8 | 0.2 |

```text
DR = 0.5·norm(wImpact,200) + 0.3·norm(maxFanIn,100) + 0.2·norm(maxDepth,8)
```

단순 노드 개수가 아니라 **신뢰도 가중 합**을 쓴다.
확신도 0.16 짜리 노드 100개와 확신도 0.95 짜리 노드 20개는 위험이 다르다.

### Data Risk — 데이터 계층 영향

| 요소 | 기호 | K | 가중 |
|---|---|---|---|
| 쓰기 발생 테이블 수 | wTables | 5 | 0.35 |
| Phase C 로 도달한 다른 기능 수 (SCREEN + API) | coupled | 10 | 0.45 |
| SQL / XML 파일 직접 변경 여부 | sqlChanged | — | 0.20 (0 또는 100) |

```text
DataR = 0.35·norm(wTables,5) + 0.45·norm(coupled,10) + 0.20·(sqlChanged ? 100 : 0)
```

`coupled` 의 가중이 가장 높다. 데이터 결합으로 연결된 기능은
개발자가 스스로 떠올리기 가장 어려운 위험이기 때문이다.

### API Risk — 계약 변경

| 요소 | 기호 | K | 가중 |
|---|---|---|---|
| 계약 변경 endpoint 수 (추가·삭제·시그니처 변경) | contract | 3 | 0.5 |
| 영향받는 endpoint 수 | affected | 10 | 0.3 |
| 변경된 DTO / Request·Response 클래스 수 | dto | 5 | 0.2 |

```text
AR = 0.5·norm(contract,3) + 0.3·norm(affected,10) + 0.2·norm(dto,5)
```

계약 변경 판정: base 스냅샷과 compare 스냅샷의 API 노드 집합을 비교하여
추가·삭제를 검출하고, 핸들러 메서드의 파라미터·반환 타입 변경을 시그니처 변경으로 본다.

### Test Coverage Risk — 안전망의 부재

```text
testable  = { v ∈ impact : v.type ∈ { METHOD, API } }
covered   = { v ∈ testable : ∃ TESTS 엣지가 v 를 가리킴 }

coverage  = Σ_{v ∈ covered} conf(v)  /  Σ_{v ∈ testable} conf(v)
TR        = 100 × (1 − coverage)
```

`testable` 이 비어 있으면 `TR = 50` (판단 불가 시 중립값).
여기서도 신뢰도 가중을 적용한다. 확실히 영향받는 코드에 테스트가 없는 것이
불확실한 코드에 테스트가 없는 것보다 위험하다.

## 7.4 총점과 등급

```text
Total = w_c·CR + w_d·DR + w_data·DataR + w_api·AR + w_test·TR
```

| 하위 점수 | 기본 가중치 | 원본 기획서 12장 대응 |
|---|---|---|
| Change Risk | 0.20 | 변경 범위 20% |
| Dependency Risk | 0.25 | 직접 의존성 수 25% + 전파 Depth 15% 일부 |
| Data Risk | 0.20 | DB/SQL 영향 |
| API Risk | 0.20 | API 영향 |
| Test Coverage Risk | 0.15 | 기존 Test 존재 여부 |

원본의 "공통 코드 여부 20%" 는 별도 항목이 아니라
Dependency Risk 의 `maxFanIn` 요소로 흡수했다. 공통 코드란
결국 fan-in 이 높은 코드이며, 이를 별도 이진 판정으로 두면 임계값이 또 하나 늘어난다.

### 등급 (원본 기획서와 동일)

```text
 0 ~ 30   LOW
31 ~ 60   MEDIUM
61 ~ 80   HIGH
81 ~ 100  CRITICAL
```

## 7.5 기여 요인 설명

점수만 보여주면 신뢰받지 못한다. 상위 3개 기여 요인을 함께 제시한다.

```text
contribution(요소) = 가중치 × 정규화값
```

전체 총점 대비 비율로 정렬하여 상위 3개를 출력한다.

```json
{
  "total": 78.4,
  "level": "HIGH",
  "subScores": {
    "changeRisk": 42.1, "dependencyRisk": 88.6, "dataRisk": 91.2,
    "apiRisk": 65.0, "testCoverageRisk": 72.3
  },
  "contributors": [
    { "factor": "데이터 결합 기능 수",  "value": 8,   "impact": 26.4 },
    { "factor": "신뢰도 가중 영향 노드", "value": 137, "impact": 22.1 },
    { "factor": "테스트 미커버 영향 코드", "value": "72%", "impact": 10.8 }
  ]
}
```

## 7.6 가중치 조정 UI와 민감도 분석 (S07)

가중치는 `analysis.config` 에 스냅샷으로 저장되어 재현 가능하다.
UI 에서 5개 슬라이더로 조정하면 **재분석 없이** 점수만 다시 계산한다
(하위 점수는 이미 저장되어 있으므로 가중합만 다시 하면 된다).

### 민감도 분석 실험

가중치의 절대적 타당성은 검증할 수 없으므로, 대신 **가중치 변화에 대한 순위 강건성**을 측정한다.

```text
1. 실험 커밋 N개에 대해 하위 점수 5종을 계산해 둔다.
2. 기본 가중치로 순위를 매긴다 → baseline ranking
3. 각 가중치를 ±30% 범위에서 균등 무작위로 흔든 조합 1,000개를 생성한다.
   (합이 1이 되도록 재정규화)
4. 조합마다 순위를 다시 매기고 baseline 과 비교한다.
   - Spearman 순위상관계수 ρ 의 분포
   - 상위 5개 집합의 Jaccard 유사도 분포
5. 보고: ρ 의 중앙값과 5퍼센타일, Jaccard 의 중앙값
```

기대 결과: ρ 중앙값 0.9 이상. 이 경우
"가중치를 상당히 흔들어도 어느 변경이 위험한지의 순서는 거의 바뀌지 않는다" 는
주장이 가능하며, 이는 임의 가중치라는 비판에 대한 실질적 방어가 된다.

만약 ρ 가 낮게 나오면 그 자체가 발견이다.
"본 모델의 Risk Score 는 가중치에 민감하므로 절대 지표로 사용해서는 안 된다" 를
한계점으로 보고하면 된다. 어느 쪽이든 논문에 쓸 결과가 나온다.

## 7.6.1 W7 실측 — 측정 불가 항목 처리

하위 점수 중 근거가 없는 것은 **측정 불가**로 두고 가중합에서 빼며,
남은 가중치를 재정규화한다. 0 이나 100 으로 채우면 안 된다.

| 상황 | 잘못된 처리 | 올바른 처리 |
|---|---|---|
| 프로젝트에 테스트가 없다 | Test Risk = 100 | 측정 불가 → 가중치 0.15 를 제외하고 재정규화 |
| `--seed` 로 직접 지정해 변경 정보가 없다 | Change Risk = 0 | 측정 불가 |

테스트가 하나도 없는 프로젝트에서 Test Risk 를 100 으로 두면
**모든 변경에 같은 상수가 더해져 변별력이 0 이 된다.** 순위 지표로서 무의미해진다.

### 실측: 판정 기준을 잘못 잡으면 점수가 부풀려진다

`projectHasTests` 를 "TEST 노드가 존재하는가" 로 판정했더니,
저장소 B 에서 이름만 `...Test` 로 끝나는 클래스 하나 때문에 측정 가능으로 잡혀
Test Risk 가 100 이 됐고 총점이 **49.7 → 59.1 로 9.4점 부풀려졌다.**

> **규칙**: "TEST 노드가 있는가" 가 아니라 **"TESTS 엣지가 있는가"** 로 판정한다.
> 테스트가 존재해도 프로덕션 코드를 실제로 호출하지 않으면 커버리지를 측정할 근거가 없다.

### 실측 결과

| 대상 | 총점 | change | dependency | data | api | test |
|---|---|---|---|---|---|---|
| 픽스처 (테스트 있음) | 36.6 MEDIUM | 38.4 | 36.8 | 26.5 | 13.7 | 78.1 |
| 저장소 B (테스트 없음) | 49.7 MEDIUM | — | 58.4 | 58.5 | 30.0 | — |

---

## 7.7 구현 인터페이스

```java
public interface SubScorer {
    String name();
    SubScore score(AnalysisContext ctx);   // value 0..100 + factor 목록
}

// ChangeRiskScorer, DependencyRiskScorer, DataRiskScorer,
// ApiRiskScorer, TestCoverageRiskScorer 5개 구현체를 Spring 이 주입
public class RiskScorer {
    private final List<SubScorer> scorers;
    public RiskReport score(AnalysisContext ctx, Weights w) { ... }
}
```

하위 점수를 인터페이스로 분리하면 실험에서 특정 요소를 빼고 돌리기 쉽고,
새 요소를 추가할 때 총점 계산 코드를 건드리지 않아도 된다.
