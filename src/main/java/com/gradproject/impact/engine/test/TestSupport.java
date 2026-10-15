package com.gradproject.impact.engine.test;

import com.gradproject.impact.engine.graph.GraphModel;
import com.gradproject.impact.engine.graph.NodeType;
import com.gradproject.impact.engine.graph.RelationType;
import com.gradproject.impact.engine.impact.GraphIndex;
import com.gradproject.impact.engine.impact.ImpactResult;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

/**
 * 영향 분석 결과에서 테스트 지원 정보를 파생시킨다. 문서 08-test-support.md 구현.
 *
 * <p>원칙 6번: 테스트 지원은 영향도 분석 결과에서 파생되어야 한다.
 * 입력은 {@link ImpactResult} 하나뿐이며, LLM 없이도 완결된다.
 */
public final class TestSupport {

    private final GraphIndex index;

    public TestSupport(GraphIndex index) {
        this.index = index;
    }

    public record ExistingTest(String nodeKey, String name, String filePath,
                               double priority, int coveredNodes, String grade) {
    }

    public record CoverageGap(String nodeKey, String name, String nodeType,
                              String filePath, double confidence, String feature) {
    }

    public record Scenario(String title, String rationale, List<String> evidence, String source) {
    }

    public record Result(List<ExistingTest> existingTests,
                         List<CoverageGap> gaps,
                         List<Scenario> scenarios,
                         boolean projectHasTests) {
    }

    public Result derive(ImpactResult impact) {
        boolean hasTests = index.graph().edges().stream()
                .anyMatch(e -> e.relation() == RelationType.TESTS);
        Map<String, ImpactResult.Impacted> impacted = new LinkedHashMap<>();
        for (ImpactResult.Impacted node : impact.nodes()) impacted.put(node.nodeKey(), node);

        return new Result(selectTests(impacted), findGaps(impact, impacted),
                buildScenarios(impact), hasTests);
    }

    // ── 기존 테스트 선택 ──────────────────────────────────────────────

    private static final Map<String, Double> TYPE_WEIGHT = Map.of(
            "API", 1.5, "SQL", 1.2, "METHOD", 1.0);
    private static final Map<ImpactResult.Kind, Double> KIND_WEIGHT = Map.of(
            ImpactResult.Kind.CHANGED, 1.5,
            ImpactResult.Kind.CODE_IMPACT, 1.0,
            ImpactResult.Kind.DATA_COUPLED, 0.8,
            ImpactResult.Kind.DATA_FOOTPRINT, 0.5);

    private List<ExistingTest> selectTests(Map<String, ImpactResult.Impacted> impacted) {
        Map<String, Double> priority = new LinkedHashMap<>();
        Map<String, Integer> coverage = new LinkedHashMap<>();
        Map<String, Boolean> coversChanged = new LinkedHashMap<>();

        for (GraphModel.Edge edge : index.graph().edges()) {
            if (edge.relation() != RelationType.TESTS) continue;
            ImpactResult.Impacted target = impacted.get(edge.target());
            if (target == null) continue;

            double score = target.confidence()
                    * TYPE_WEIGHT.getOrDefault(target.nodeType(), 0.8)
                    * KIND_WEIGHT.getOrDefault(target.kind(), 0.8);
            priority.merge(edge.source(), score, Double::sum);
            coverage.merge(edge.source(), 1, Integer::sum);
            if (target.kind() == ImpactResult.Kind.CHANGED) coversChanged.put(edge.source(), true);
        }

        List<ExistingTest> tests = new ArrayList<>();
        for (Map.Entry<String, Double> entry : priority.entrySet()) {
            GraphModel.Node node = index.node(entry.getKey());
            if (node == null) continue;
            String grade = Boolean.TRUE.equals(coversChanged.get(entry.getKey())) ? "필수" : "권장";
            tests.add(new ExistingTest(entry.getKey(), node.name(), node.filePath(),
                    Math.round(entry.getValue() * 100) / 100.0,
                    coverage.getOrDefault(entry.getKey(), 0), grade));
        }
        tests.sort(Comparator.comparingDouble(ExistingTest::priority).reversed());
        return tests;
    }

    // ── 커버리지 공백 ─────────────────────────────────────────────────

    private List<CoverageGap> findGaps(ImpactResult impact, Map<String, ImpactResult.Impacted> impacted) {
        Set<String> covered = new LinkedHashSet<>();
        for (GraphModel.Edge edge : index.graph().edges()) {
            if (edge.relation() == RelationType.TESTS) covered.add(edge.target());
        }

        List<CoverageGap> gaps = new ArrayList<>();
        for (ImpactResult.Impacted node : impact.nodes()) {
            if (node.confidence() < 0.4) continue;
            if (!Set.of("METHOD", "API", "SQL").contains(node.nodeType())) continue;
            if (covered.contains(node.nodeKey())) continue;
            // accessor 에 테스트를 쓰라고 권할 수는 없다. 공백 목록에서 뺀다.
            GraphModel.Node graphNode = index.node(node.nodeKey());
            if (graphNode != null && Boolean.TRUE.equals(graphNode.metadata().get("accessor"))) continue;
            gaps.add(new CoverageGap(node.nodeKey(), node.name(), node.nodeType(),
                    node.filePath(), node.confidence(), featureOf(node)));
        }
        gaps.sort(Comparator.comparingDouble(CoverageGap::confidence).reversed());
        return gaps;
    }

    /** 이 노드가 속한 기능. 역방향으로 도달 가능한 SCREEN 또는 API 를 쓴다. */
    private String featureOf(ImpactResult.Impacted node) {
        for (ImpactResult.Step step : node.evidencePath()) {
            if ("SCREEN".equals(step.nodeType()) || "API".equals(step.nodeType())) {
                return step.nodeName();
            }
        }
        return node.filePath() == null ? "(미상)" : shortPath(node.filePath());
    }

    // ── 규칙 기반 시나리오 ────────────────────────────────────────────

    private static final Map<String, String[]> DML_SCENARIOS = Map.of(
            "INSERT", new String[]{"신규 등록 정상 동작", "중복 등록 거부", "필수값 누락 시 검증"},
            "UPDATE", new String[]{"정상 수정", "존재하지 않는 대상 수정 시 오류 처리", "수정 후 상세 조회로 반영 확인"},
            "DELETE", new String[]{"정상 삭제", "이미 삭제된 대상 처리", "참조 중인 데이터 삭제 시 처리"});

    private static final String[] PERMISSION_KEYWORDS = {"ROLE", "AUTH", "PERM", "GRANT", "MENU"};

    /**
     * LLM 없이 규칙만으로 시나리오를 만든다.
     * 영향도 분석이 제대로 되어 있으면 규칙만으로도 유의미한 항목이 나온다.
     */
    private List<Scenario> buildScenarios(ImpactResult impact) {
        List<Scenario> scenarios = new ArrayList<>();
        Set<String> seen = new LinkedHashSet<>();

        // 1) 변경이 쓰기를 일으킨 테이블 → DML 종류별 시나리오
        for (ImpactResult.Impacted node : impact.nodes()) {
            if (!"SQL".equals(node.nodeType())) continue;
            if (node.kind() == ImpactResult.Kind.DATA_COUPLED) continue;
            GraphModel.Node sql = index.node(node.nodeKey());
            if (sql == null) continue;
            String type = String.valueOf(sql.metadata().get("statementType"));
            String[] titles = DML_SCENARIOS.get(type);
            if (titles == null) continue;

            for (String table : tablesOf(node.nodeKey())) {
                for (String title : titles) {
                    add(scenarios, seen, title, type + " " + table,
                            List.of(node.name(), table), "RULE");
                }
                if (isPermissionTable(table)) {
                    add(scenarios, seen, "권한 변경 후 재로그인 동작 확인", "권한 테이블 변경", List.of(table), "RULE");
                    add(scenarios, seen, "변경된 권한으로 접근 가능 메뉴 확인", "권한 테이블 변경", List.of(table), "RULE");
                }
            }
        }

        // 2) 데이터 결합으로 도달한 화면 → 정합성 확인
        for (ImpactResult.Impacted node : impact.nodes()) {
            if (node.kind() != ImpactResult.Kind.DATA_COUPLED) continue;
            if (!"SCREEN".equals(node.nodeType()) && !"API".equals(node.nodeType())) continue;
            add(scenarios, seen,
                    node.name() + " 에서 데이터 정합성 확인",
                    "코드 연결은 없지만 같은 테이블을 공유한다",
                    List.of(node.name()), "RULE");
        }

        // 3) 영향받은 화면 → 기본 동작
        for (ImpactResult.Impacted node : impact.nodes()) {
            if (node.kind() != ImpactResult.Kind.CODE_IMPACT) continue;
            if (!"SCREEN".equals(node.nodeType())) continue;
            add(scenarios, seen, node.name() + " 진입 및 목록 조회 정상 표시",
                    "영향받는 화면", List.of(node.name()), "RULE");
        }
        return scenarios;
    }

    private List<String> tablesOf(String sqlKey) {
        List<String> tables = new ArrayList<>();
        for (GraphModel.Edge edge : index.outgoing(sqlKey)) {
            if (edge.relation() == RelationType.WRITES) {
                GraphModel.Node table = index.node(edge.target());
                if (table != null) tables.add(table.name());
            }
        }
        return tables;
    }

    private static boolean isPermissionTable(String table) {
        String upper = table.toUpperCase(Locale.ROOT);
        for (String keyword : PERMISSION_KEYWORDS) {
            if (upper.contains(keyword)) return true;
        }
        return false;
    }

    private static void add(List<Scenario> out, Set<String> seen, String title,
                            String rationale, List<String> evidence, String source) {
        if (!seen.add(title)) return;
        out.add(new Scenario(title, rationale, evidence, source));
    }

    private static String shortPath(String path) {
        int slash = path.lastIndexOf('/');
        return slash >= 0 ? path.substring(slash + 1) : path;
    }
}
