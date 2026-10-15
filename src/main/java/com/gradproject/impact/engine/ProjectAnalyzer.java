package com.gradproject.impact.engine;

import com.gradproject.impact.engine.graph.GraphModel;
import com.gradproject.impact.engine.parser.java.JavaAnalyzer;
import com.gradproject.impact.engine.parser.mybatis.MyBatisAnalyzer;
import com.gradproject.impact.engine.parser.ts.EndpointMatcher;
import com.gradproject.impact.engine.parser.ts.TsAnalyzerBridge;
import com.gradproject.impact.engine.vcs.ChangeAnalyzer;
import com.gradproject.impact.engine.vcs.ChangeSet;
import com.gradproject.impact.engine.vcs.ChangedSymbolLocator;
import com.gradproject.impact.engine.impact.GraphIndex;
import com.gradproject.impact.engine.impact.ImpactPropagator;
import com.gradproject.impact.engine.impact.ImpactResult;
import com.gradproject.impact.engine.impact.PropagationConfig;
import com.gradproject.impact.engine.risk.RiskScore;
import com.gradproject.impact.engine.risk.RiskScorer;
import com.gradproject.impact.engine.test.TestSupport;

import java.io.IOException;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;

/**
 * 언어별 분석기를 순서대로 돌려 하나의 그래프를 만든다.
 * 문서 03-pipeline.md 의 4~6 단계에 해당한다.
 *
 * <p>순서가 중요하다. MyBatis 분석은 Mapper 인터페이스의 METHOD 노드가 이미 있어야
 * {@code namespace == FQCN} 규칙으로 EXECUTES 엣지를 걸 수 있다.
 */
public final class ProjectAnalyzer {

    private ProjectAnalyzer() {
    }

    public record Result(GraphModel graph, AnalysisStats stats, List<String> warnings,
                         ChangeSet.Result changes, ImpactResult impact,
                         RiskScore risk, TestSupport.Result testSupport) {
    }

    public static Result analyze(Path projectRoot) throws IOException {
        return analyze(projectRoot, defaultTsAnalyzerScript(), null, null, PropagationConfig.defaults(), null);
    }

    /**
     * @param baseRef    비교 기준 브랜치. null 이면 변경 분석을 건너뛴다
     * @param compareRef null 이면 작업 트리와 비교한다
     */
    public static Result analyze(Path projectRoot, Path tsAnalyzerScript,
                                 String baseRef, String compareRef,
                                 PropagationConfig propagation, String seedPattern) throws IOException {
        JavaAnalyzer.Result java = JavaAnalyzer.analyze(projectRoot);
        GraphModel graph = java.graph();
        AnalysisStats stats = java.stats();
        List<String> warnings = new ArrayList<>(java.parseErrors());

        MyBatisAnalyzer mybatis = new MyBatisAnalyzer(projectRoot, graph, stats);
        mybatis.run();
        warnings.addAll(mybatis.warnings());

        // 프런트엔드는 Node 사이드카가 담당한다. 실패해도 백엔드 분석은 유효하므로 중단하지 않는다.
        TsAnalyzerBridge frontend = new TsAnalyzerBridge(projectRoot, tsAnalyzerScript, graph, stats);
        if (frontend.run()) {
            // 매칭은 백엔드 API 노드가 모두 만들어진 뒤에 해야 한다.
            new EndpointMatcher(graph, stats).match(frontend.apiCalls());
        }
        warnings.addAll(frontend.warnings());

        // 뒤 단계가 엣지를 더했으므로 fan-in/out 을 다시 센다.
        graph.computeFanCounts();

        // 변경 분석은 그래프가 완성된 뒤에 한다. 변경 라인을 선언 노드에 매핑해야 하기 때문이다.
        ChangeSet.Result changes = null;
        if (baseRef != null) {
            changes = new ChangeAnalyzer(projectRoot, graph).analyze(baseRef, compareRef);
            warnings.addAll(changes.warnings());
            stats.changedRepositories = changes.repositories().size();
            stats.changedFiles = changes.files().size();
            stats.changedSourceFiles = (int) changes.files().stream()
                    .filter(ChangeSet.ChangedFile::isSource).count();
            stats.changedSymbols = changes.symbols().size();
            stats.churn = changes.totalChurn();
        }

        // 영향 전파. seed 는 git 변경 심볼 또는 직접 지정한 패턴에서 온다.
        java.util.Set<String> seeds = new java.util.LinkedHashSet<>();
        if (changes != null) seeds.addAll(ChangedSymbolLocator.seedKeys(changes.symbols()));
        if (seedPattern != null) seeds.addAll(matchSeeds(graph, seedPattern));

        ImpactResult impact = null;
        if (!seeds.isEmpty()) {
            impact = new ImpactPropagator(new GraphIndex(graph), propagation)
                    .analyze(seeds);
        }

        RiskScore risk = null;
        TestSupport.Result testSupport = null;
        if (impact != null) {
            GraphIndex scoringIndex = new GraphIndex(graph);
            risk = new RiskScorer(scoringIndex).score(changes, impact);
            testSupport = new TestSupport(scoringIndex).derive(impact);
        }

        return new Result(graph, stats, warnings, changes, impact, risk, testSupport);
    }

    /**
     * 노드 키에 패턴이 들어 있는 선언을 seed 로 삼는다.
     * git 이력 없이 특정 지점의 영향만 보고 싶을 때 쓴다 (사례 연구 · 실험용).
     */
    private static java.util.Set<String> matchSeeds(GraphModel graph, String pattern) {
        java.util.Set<String> seeds = new java.util.LinkedHashSet<>();
        for (GraphModel.Node node : graph.nodes()) {
            if (node.type() != com.gradproject.impact.engine.graph.NodeType.METHOD
                    && node.type() != com.gradproject.impact.engine.graph.NodeType.SQL) continue;
            if (node.metadata().get("synthetic") != null) continue;
            if (node.key().contains(pattern)) seeds.add(node.key());
        }
        return seeds;
    }

    /** 기본 위치: 이 프로젝트의 ts-analyzer/index.js. 배포 형태가 바뀌면 인자로 넘긴다. */
    private static Path defaultTsAnalyzerScript() {
        String configured = System.getProperty("impact.tsAnalyzer");
        if (configured != null) return Path.of(configured);
        return Path.of("ts-analyzer", "index.js").toAbsolutePath();
    }
}
