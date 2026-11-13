package com.gradproject.impact.engine.risk;

import com.gradproject.impact.engine.graph.GraphModel;
import com.gradproject.impact.engine.graph.NodeType;
import com.gradproject.impact.engine.graph.RelationType;
import com.gradproject.impact.engine.impact.GraphIndex;
import com.gradproject.impact.engine.impact.ImpactResult;
import com.gradproject.impact.engine.vcs.ChangeSet;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * 변경 위험도를 5개 하위 점수로 나눠 산출한다. 문서 07-risk-score.md 구현.
 *
 * <p>모든 하위 점수는 포화 로그 스케일로 0~100 에 사상한다.
 * 선형 정규화를 쓰지 않는 이유는 10줄에서 50줄로 느는 것과
 * 500줄에서 540줄로 느는 것의 의미가 다르기 때문이다.
 */
public final class RiskScorer {

    private static final Map<String, Double> DEFAULT_WEIGHTS = Map.of(
            "change", 0.20, "dependency", 0.25, "data", 0.20, "api", 0.20, "test", 0.15);

    private final GraphIndex index;
    private final Map<String, Double> weights;

    public RiskScorer(GraphIndex index) {
        this(index, DEFAULT_WEIGHTS);
    }

    public RiskScorer(GraphIndex index, Map<String, Double> weights) {
        this.index = index;
        this.weights = weights;
    }

    public RiskScore score(ChangeSet.Result changes, ImpactResult impact) {
        List<RiskScore.SubScore> subScores = new ArrayList<>();
        List<RiskScore.Contributor> contributors = new ArrayList<>();

        subScores.add(changeRisk(changes, contributors));
        subScores.add(dependencyRisk(impact, contributors));
        subScores.add(dataRisk(changes, impact, contributors));
        subScores.add(apiRisk(impact, contributors));
        subScores.add(testCoverageRisk(impact, contributors));

        double total = combine(subScores, weights);

        contributors.sort(Comparator.comparingDouble(RiskScore.Contributor::impact).reversed());
        return new RiskScore(round(total), RiskScore.levelOf(total), subScores,
                contributors.stream().limit(3).toList(), weights);
    }

    /**
     * 하위 점수의 가중합. 가중치만 바꿔 재계산할 때(API 9.7)도 같은 식을 쓴다.
     *
     * <p>측정 불가 항목은 가중합에서 빼고 나머지를 재정규화한다.
     * 테스트가 아예 없는 프로젝트에서 Test Risk 를 100 으로 두면
     * 모든 변경에 같은 상수가 더해져 정보량이 0 이 된다.
     */
    public static double combine(List<RiskScore.SubScore> subScores, Map<String, Double> weights) {
        double weightSum = 0;
        double weighted = 0;
        for (RiskScore.SubScore sub : subScores) {
            if (!sub.measurable()) continue;
            double w = weights.getOrDefault(sub.name(), 0.0);
            weightSum += w;
            weighted += w * sub.value();
        }
        return weightSum == 0 ? 0 : weighted / weightSum;
    }

    // ── 하위 점수 ─────────────────────────────────────────────────────

    private RiskScore.SubScore changeRisk(ChangeSet.Result changes, List<RiskScore.Contributor> out) {
        if (changes == null) return new RiskScore.SubScore("change", 0, false, "변경 정보 없음");
        int churn = changes.totalChurn();
        int symbols = changes.symbols().size();
        int files = (int) changes.files().stream().filter(ChangeSet.ChangedFile::isSource).count();

        double value = 0.5 * norm(churn, 500) + 0.3 * norm(symbols, 30) + 0.2 * norm(files, 20);
        add(out, "변경 라인 수", churn, weights.getOrDefault("change", 0.0) * 0.5 * norm(churn, 500));
        return new RiskScore.SubScore("change", round(value), true, null);
    }

    private RiskScore.SubScore dependencyRisk(ImpactResult impact, List<RiskScore.Contributor> out) {
        if (impact == null) return new RiskScore.SubScore("dependency", 0, false, "영향 분석 없음");

        double weightedImpact = impact.nodes().stream()
                .filter(n -> n.kind() == ImpactResult.Kind.CODE_IMPACT)
                .mapToDouble(ImpactResult.Impacted::confidence).sum();
        int maxFanIn = impact.nodes().stream()
                .filter(n -> n.kind() == ImpactResult.Kind.CHANGED)
                .mapToInt(n -> index.fanIn(n.nodeKey())).max().orElse(0);
        int maxDepth = impact.stats().maxDepth;

        double value = 0.5 * norm(weightedImpact, 200) + 0.3 * norm(maxFanIn, 100) + 0.2 * norm(maxDepth, 8);
        add(out, "신뢰도 가중 영향 노드", (int) weightedImpact,
                weights.getOrDefault("dependency", 0.0) * 0.5 * norm(weightedImpact, 200));
        add(out, "변경 노드 최대 fan-in", maxFanIn,
                weights.getOrDefault("dependency", 0.0) * 0.3 * norm(maxFanIn, 100));
        return new RiskScore.SubScore("dependency", round(value), true, null);
    }

    private RiskScore.SubScore dataRisk(ChangeSet.Result changes, ImpactResult impact,
                                        List<RiskScore.Contributor> out) {
        if (impact == null) return new RiskScore.SubScore("data", 0, false, "영향 분석 없음");

        int writtenTables = impact.stats().writtenTables;
        // 데이터 결합으로 도달한 "다른 기능" = SCREEN + API
        long coupledFeatures = impact.nodes().stream()
                .filter(n -> n.kind() == ImpactResult.Kind.DATA_COUPLED)
                .filter(n -> "SCREEN".equals(n.nodeType()) || "API".equals(n.nodeType()))
                .count();
        boolean sqlChanged = changes != null && changes.files().stream()
                .anyMatch(f -> f.path().endsWith(".xml"));

        double value = 0.35 * norm(writtenTables, 5)
                     + 0.45 * norm(coupledFeatures, 10)
                     + 0.20 * (sqlChanged ? 100 : 0);
        add(out, "데이터 결합 기능 수", (int) coupledFeatures,
                weights.getOrDefault("data", 0.0) * 0.45 * norm(coupledFeatures, 10));
        return new RiskScore.SubScore("data", round(value), true, null);
    }

    private RiskScore.SubScore apiRisk(ImpactResult impact, List<RiskScore.Contributor> out) {
        if (impact == null) return new RiskScore.SubScore("api", 0, false, "영향 분석 없음");

        long affected = impact.nodes().stream()
                .filter(n -> "API".equals(n.nodeType()))
                .filter(n -> n.kind() != ImpactResult.Kind.DATA_FOOTPRINT)
                .count();
        // 계약 변경(추가·삭제·시그니처)은 base 스냅샷 비교가 필요하다. W8 이후 지원.
        double value = 0.3 * norm(affected, 10);
        add(out, "영향받는 endpoint", (int) affected,
                weights.getOrDefault("api", 0.0) * 0.3 * norm(affected, 10));
        return new RiskScore.SubScore("api", round(value), true, "계약 변경 판정은 미지원");
    }

    /**
     * 안전망의 부재. 영향받는 코드 중 테스트가 없는 비율.
     *
     * <p>프로젝트에 테스트가 하나도 없으면 <b>측정 불가</b>로 둔다.
     * 100 으로 두면 모든 변경에 같은 상수가 더해져 변별력이 사라진다.
     */
    private RiskScore.SubScore testCoverageRisk(ImpactResult impact, List<RiskScore.Contributor> out) {
        if (impact == null) return new RiskScore.SubScore("test", 0, false, "영향 분석 없음");

        // "TEST 노드가 있다" 가 아니라 "TESTS 엣지가 있다" 로 판정한다.
        // 이름이 Test 로 끝나는 클래스가 있어도 실제로 프로덕션 코드를 부르지 않으면
        // 커버리지를 측정할 근거가 없다 (실측: 저장소 B 가 이 경우였다).
        boolean projectHasTests = !coveredNodes().isEmpty();
        if (!projectHasTests) {
            return new RiskScore.SubScore("test", 0, false, "프로젝트에 테스트 코드가 없어 측정 불가");
        }

        Set<String> covered = coveredNodes();
        double testable = 0;
        double coveredWeight = 0;
        for (ImpactResult.Impacted node : impact.nodes()) {
            if (!"METHOD".equals(node.nodeType()) && !"API".equals(node.nodeType())) continue;
            testable += node.confidence();
            if (covered.contains(node.nodeKey())) coveredWeight += node.confidence();
        }
        if (testable == 0) return new RiskScore.SubScore("test", 50, true, "영향받는 테스트 대상 없음");

        double value = 100.0 * (1.0 - coveredWeight / testable);
        add(out, "테스트 미커버 영향 코드", (int) Math.round(value) + "%",
                weights.getOrDefault("test", 0.0) * value);
        return new RiskScore.SubScore("test", round(value), true, null);
    }

    private Set<String> coveredNodes() {
        Set<String> covered = new LinkedHashSet<>();
        for (GraphModel.Edge edge : index.graph().edges()) {
            if (edge.relation() == RelationType.TESTS) covered.add(edge.target());
        }
        return covered;
    }

    // ── 보조 ──────────────────────────────────────────────────────────

    /** 포화 로그 정규화. 문서 07 7.2. */
    static double norm(double x, double saturation) {
        if (x <= 0) return 0;
        return 100.0 * Math.min(1.0, Math.log1p(x) / Math.log1p(saturation));
    }

    private static void add(List<RiskScore.Contributor> out, String factor, Object value, double impact) {
        if (impact <= 0) return;
        out.add(new RiskScore.Contributor(factor, String.valueOf(value), round(impact)));
    }

    private static double round(double v) {
        return Math.round(v * 10) / 10.0;
    }

    public static Map<String, Double> defaultWeights() {
        return new LinkedHashMap<>(DEFAULT_WEIGHTS);
    }
}
