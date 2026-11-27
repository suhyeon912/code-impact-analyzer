package com.gradproject.impact.engine.cli;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.SerializationFeature;
import com.gradproject.impact.engine.AnalysisStats;
import com.gradproject.impact.engine.graph.GraphModel;
import com.gradproject.impact.engine.graph.NodeType;
import com.gradproject.impact.engine.ProjectAnalyzer;
import com.gradproject.impact.engine.impact.ImpactResult;
import com.gradproject.impact.engine.impact.PropagationConfig;
import com.gradproject.impact.engine.risk.RiskScore;
import com.gradproject.impact.engine.test.TestSupport;

import java.io.PrintStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import java.util.Collection;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

/**
 * 분석 엔진 CLI.
 *
 * <pre>
 *   ./gradlew runEngine -Pargs="--project /path/to/target-project --out out/graph.json"
 * </pre>
 */
public final class EngineCli {

    public static void main(String[] args) throws Exception {
        Map<String, String> opts = parseArgs(args);
        if (opts.containsKey("help") || !opts.containsKey("project")) {
            usage(System.out);
            System.exit(opts.containsKey("help") ? 0 : 2);
            return;
        }

        Path project = Path.of(opts.get("project")).toAbsolutePath().normalize();
        if (!Files.isDirectory(project)) {
            System.err.println("프로젝트 경로가 디렉터리가 아닙니다: " + project);
            System.exit(2);
            return;
        }

        PropagationConfig config;
        try {
            config = propagationConfig(opts);
        } catch (IllegalArgumentException e) {
            System.err.println("설정 오류: " + e.getMessage());
            System.exit(2);
            return;
        }

        long started = System.nanoTime();
        ProjectAnalyzer.Result result = ProjectAnalyzer.analyze(
                project, defaultTsAnalyzer(), opts.get("base"), opts.get("compare"),
                config, opts.get("seed"));
        long elapsedMs = (System.nanoTime() - started) / 1_000_000;

        printSummary(System.out, project, result, elapsedMs);

        if (opts.containsKey("unmatched")) {
            Path out = Path.of(opts.get("unmatched")).toAbsolutePath().normalize();
            Files.createDirectories(out.getParent());
            Files.write(out, result.stats().feUnmatchedCalls);
            System.out.println("매칭 실패 호출 " + result.stats().feUnmatchedCalls.size() + "건 저장: " + out);
        }

        if (opts.containsKey("out")) {
            Path out = Path.of(opts.get("out")).toAbsolutePath().normalize();
            writeJson(out, project, result);
            System.out.println();
            System.out.println("그래프 저장: " + out);
        }
    }

    // ── 출력 ──────────────────────────────────────────────────────────

    private static void printSummary(PrintStream out, Path project,
                                     ProjectAnalyzer.Result result, long elapsedMs) {
        AnalysisStats s = result.stats();
        GraphModel g = result.graph();

        out.println();
        out.println("대상 프로젝트  " + project);
        out.println("소요 시간      " + elapsedMs + " ms");
        out.println();
        out.println("── 파싱 ──────────────────────────────────────────");
        out.printf ("  파일          %d개 (성공 %d, 실패 %d)%n", s.filesSeen, s.filesParsed, s.filesFailed);
        out.printf ("  클래스        %d개%n", s.classes);
        out.printf ("  메서드        %d개 (Lombok 합성 %d)%n", s.methods, s.syntheticMethods);
        out.println();
        out.println("── 호출 타입 해석 ────────────────────────────────");
        out.printf ("  전체 호출식            %d%n", s.totalCalls);
        out.printf ("  외부 라이브러리 (제외)  %d  (Object 메서드 %d)%n", s.externalCalls, s.objectMethodCalls);
        out.printf ("  SymbolSolver 해석      %d%n", s.resolvedBySolver);
        out.printf ("  휴리스틱 해석          %d  (모호 %d, 상속 %d)%n",
                s.resolvedByHeuristic, s.ambiguousHeuristic, s.resolvedViaSuperclass);
        out.printf ("  노드 없음 (상속 등)     %d%n", s.resolvedButNoNode);
        out.printf ("  미해결                 %d%n", s.unresolved);
        out.println();
        out.printf ("  해석 성공률   %s   %s%n",
                pct(s.getResolutionRate()), gate(s.getResolutionRate()));
        out.printf ("  Solver 비중   %s%n", pct(s.getSolverShare()));
        out.println();
        out.println("── Spring endpoint ───────────────────────────────");
        out.printf ("  Controller     %d개%n", s.controllers);
        out.printf ("  API endpoint   %d개 (중복 선언 %d, 핸들러 모호 %d)%n", s.endpoints, s.duplicateEndpoints, s.ambiguousEndpoints);
        out.printf ("  HANDLES 엣지   %d%n", s.handlesEdges);
        out.printf ("  경로 미확정    %d  (상수 참조 등)%n", s.endpointUnresolvedPaths);
        out.println();
        out.println("── 인터페이스 → 구현체 ───────────────────────────");
        out.printf ("  메서드 IMPLEMENTS  %d%n", s.methodImplementsEdges);
        out.printf ("  CALLS 재분배       %d  (구현체 다중 %d)%n",
                s.interfaceCallsRedistributed, s.ambiguousImplTargets);
        out.println();
        out.println("── MyBatis · SQL ─────────────────────────────────");
        out.printf ("  Mapper XML     %d개%n", s.mapperXmlFiles);
        out.printf ("  SQL 문         %d개 (orphan %d)%n", s.sqlStatements, s.orphanSqlStatements);
        out.printf ("  EXECUTES 엣지  %d   연결률 %s   %s%n",
                s.executesEdges, pct(s.getMapperLinkRate()), gate(s.getMapperLinkRate(), 0.98));
        out.printf ("  SQL 없는 메서드 %d%n", s.mapperMethodsWithoutSql);
        out.printf ("  include        해결 %d / 실패 %d%n", s.includeResolved, s.includeUnresolved);
        out.printf ("  파싱           JSqlParser %d / 정규식 %d / 실패 %d%n",
                s.sqlParsedByJSqlParser, s.sqlParsedByRegex, s.sqlParseFailed);
        out.printf ("  파싱 성공률    %s   %s%n",
                pct(s.getSqlParseRate()), gate(s.getSqlParseRate(), 0.90));
        out.printf ("  테이블         %d개  (READS %d / WRITES %d, 동적 테이블명 %d)%n",
                s.tables, s.readsEdges, s.writesEdges, s.dynamicTableNames);
        out.println();
        out.println();
        out.println("── 프런트엔드 (ts-analyzer) ──────────────────────");
        out.printf ("  파일 %d개 / 컴포넌트 %d / 함수 %d / 화면 %d%n", s.feFiles, s.feComponents, s.feFunctions, s.feScreens);
        out.printf ("  RENDERS %d / CALLS %d%n", s.feRenderEdges, s.feCallEdges);
        out.printf ("  HTTP 호출 %d  (API %d / 정적파일 %d / 외부 %d / URL미확정 %d)%n",
                s.feApiCalls + s.feStaticCalls + s.feExternalCalls,
                s.feApiCalls, s.feStaticCalls, s.feExternalCalls, s.feUrlUnknown);
        out.printf ("  URL 확정률 %s   %s%n", pct(s.getUrlResolutionRate()), gate(s.getUrlResolutionRate(), 0.70));
        out.printf ("  FE→BE 매칭 %d / %d  (모호 %d)   매칭률 %s   %s%n",
                s.feEndpointsMatched, s.feEndpointsConsidered, s.feEndpointsAmbiguous,
                pct(s.getEndpointMatchRate()), gate(s.getEndpointMatchRate(), 0.85));
        out.printf ("  매칭 실패 %d  (백엔드에 컨트롤러 없음 %d / 메서드 없음 %d)   빈 URL 제외 %d%n",
                s.feEndpointsUnmatched, s.feEndpointsNoController, s.feEndpointsNoMethod, s.feEmptyCalls);
        out.printf ("  범위 안 매칭률 %s  (컨트롤러가 없는 호출 제외)%n", pct(s.getInScopeEndpointMatchRate()));
        out.printf ("  REQUESTS 엣지 %d   (%d ms)%n", s.feRequestEdges, s.feElapsedMs);

        if (result.changes() != null) {
            var c = result.changes();
            out.println();
            out.println("── 변경 분석 ─────────────────────────────────────");
            for (var repo : c.repositories()) {
                out.printf("  [%s] %s → %s  (%s..%s)  파일 %d%n",
                        repo.name(), repo.baseRef(), repo.compareRef(),
                        repo.baseSha().substring(0, 7), repo.compareSha().substring(0, 7), repo.changedFiles());
            }
            out.printf ("  변경 파일 %d개 (소스 %d) / 변경 라인 %d%n", s.changedFiles, s.changedSourceFiles, s.churn);
            out.printf ("  변경 심볼 %d개%n", s.changedSymbols);
            c.symbols().stream().limit(8).forEach(sym ->
                    out.printf("     %-9s %-34s %s (%d줄)%n", sym.nodeType(),
                            sym.name().length() > 34 ? sym.name().substring(0, 34) : sym.name(),
                            sym.reason(), sym.changedLines()));
            if (c.symbols().size() > 8) out.printf("     ... 외 %d건%n", c.symbols().size() - 8);
        }

        if (result.impact() != null) printImpact(out, result.impact());
        if (result.risk() != null) printRisk(out, result.risk());
        if (result.testSupport() != null) printTestSupport(out, result.testSupport());

        out.println("── 그래프 ────────────────────────────────────────");
        out.printf ("  노드 %d개 / 엣지 %d개%n", g.nodeCount(), g.edgeCount());
        for (NodeType type : NodeType.values()) {
            int n = g.nodesOfType(type).size();
            if (n > 0) out.printf("    %-10s %d%n", type, n);
        }
        out.printf ("  IMPLEMENTS %d / EXTENDS %d%n", s.implementsEdges, s.extendsEdges);

        if (!result.warnings().isEmpty()) {
            out.println();
            out.println("── 파싱 실패 (상위 10건) ─────────────────────────");
            result.warnings().stream().limit(10).forEach(e -> out.println("  " + e));
        }
    }


    private static void printImpact(PrintStream out, ImpactResult impact) {
        var s = impact.stats();
        out.println();
        out.println("── 영향 분석 ─────────────────────────────────────");
        out.printf ("  변경 심볼(seed)   %d%n", s.seeds);
        out.printf ("  코드 영향         %d   (역방향 · 재테스트 대상)%n", s.codeImpact);
        out.printf ("  데이터 발자국     %d   (쓰기 테이블 %d)%n", s.dataFootprint, s.writtenTables);
        out.printf ("  ★ 데이터 결합     %d   (연결된 SQL %d, 컬럼이 달라 제외 %d)%n", s.dataCoupled, s.coupledSqlStatements, s.columnFiltered);
        out.printf ("  최대 깊이 %d / %d ms%s%n", s.maxDepth, s.elapsedMs, s.truncated ? "  [절단됨]" : "");

        printKind(out, impact, ImpactResult.Kind.CODE_IMPACT, "영향받는 코드");
        printKind(out, impact, ImpactResult.Kind.DATA_COUPLED, "★ 데이터 결합으로 영향받는 것 (코드 연결 없음)");

        var coupled = impact.ofKind(ImpactResult.Kind.DATA_COUPLED);
        if (!coupled.isEmpty()) {
            out.println();
            out.println("  증거 경로 예시");
            for (var step : coupled.get(0).evidencePath()) {
                out.printf("     %-10s %-9s %s%n", step.relation(), step.nodeType(), step.nodeName());
            }
        }
    }

    private static void printKind(PrintStream out, ImpactResult impact,
                                  ImpactResult.Kind kind, String title) {
        var nodes = impact.ofKind(kind);
        if (nodes.isEmpty()) return;
        out.println();
        out.printf("  %s  %d건%n", title, nodes.size());
        nodes.stream().limit(8).forEach(n ->
                out.printf("     %.2f  %-9s %-40s %s%n", n.confidence(), n.nodeType(),
                        n.name().length() > 40 ? n.name().substring(0, 40) : n.name(),
                        n.filePath() == null ? "" : shortPath(n.filePath())));
        if (nodes.size() > 8) out.printf("     ... 외 %d건%n", nodes.size() - 8);
    }

    private static String shortPath(String path) {
        int slash = path.lastIndexOf('/');
        return slash >= 0 ? path.substring(slash + 1) : path;
    }

    private static void printRisk(PrintStream out, RiskScore risk) {
        out.println();
        out.println("── Risk Score ────────────────────────────────────");
        out.printf ("  %s  %.1f / 100%n", risk.level(), risk.total());
        for (var sub : risk.subScores()) {
            if (!sub.measurable()) {
                out.printf("    %-12s   —     %s%n", sub.name(), sub.note() == null ? "측정 불가" : sub.note());
                continue;
            }
            int filled = (int) Math.round(sub.value() / 10);
            out.printf("    %-12s %s %5.1f%s%n", sub.name(),
                    "█".repeat(filled) + "░".repeat(10 - filled), sub.value(),
                    sub.note() == null ? "" : "   (" + sub.note() + ")");
        }
        if (!risk.contributors().isEmpty()) {
            out.println("  주요 요인");
            risk.contributors().forEach(c ->
                    out.printf("    %-22s %-8s 기여 %.1f%n", c.factor(), c.value(), c.impact()));
        }
    }

    private static void printTestSupport(PrintStream out, TestSupport.Result support) {
        out.println();
        out.println("── 테스트 지원 ───────────────────────────────────");
        if (!support.projectHasTests()) {
            out.println("  ⚠ 프로젝트에 테스트 코드가 없습니다. 기존 테스트 추천은 불가합니다.");
        } else {
            out.printf("  재실행 권장 테스트 %d건%n", support.existingTests().size());
            support.existingTests().stream().limit(6).forEach(t ->
                    out.printf("     [%s] %-34s 커버 %d  우선순위 %.2f%n",
                            t.grade(), t.name(), t.coveredNodes(), t.priority()));
        }
        out.printf("  커버리지 공백 %d건%n", support.gaps().size());
        support.gaps().stream().limit(6).forEach(g ->
                out.printf("     %.2f  %-8s %-34s %s%n", g.confidence(), g.nodeType(), g.name(), g.feature()));
        out.printf("  기능 테스트 체크리스트 %d건%n", support.scenarios().size());
        support.scenarios().stream().limit(10).forEach(s ->
                out.printf("     □ %-52s [%s]%n",
                        s.title().length() > 52 ? s.title().substring(0, 52) : s.title(), s.source()));
        if (support.scenarios().size() > 10) {
            out.printf("     ... 외 %d건%n", support.scenarios().size() - 10);
        }
    }
    private static String pct(double v) {
        return String.format(Locale.ROOT, "%.1f%%", v * 100);
    }

    /** W1 게이트: 타입 해석 성공률 95% 이상. 문서 11-schedule.md 11.3 */
    private static String gate(double rate) {
        if (rate >= 0.95) return "[G1 통과]";
        if (rate >= 0.80) return "[기준 미달 — 규칙 보강 필요]";
        return "[후퇴 계획 검토]";
    }

    /** 문서 04-extraction-rules.md 4.9 의 커버리지 목표 대비 판정. */
    private static String gate(double rate, double target) {
        if (rate >= target) return "[목표 " + Math.round(target * 100) + "% 달성]";
        return "[목표 " + Math.round(target * 100) + "% 미달]";
    }

    private static void writeJson(Path out, Path project, ProjectAnalyzer.Result result) throws Exception {
        if (out.getParent() != null) Files.createDirectories(out.getParent());

        Map<String, Object> meta = new LinkedHashMap<>();
        meta.put("projectRoot", project.toString().replace('\\', '/'));
        meta.put("generatedAt", Instant.now().toString());
        meta.put("engineVersion", "0.1.0-w1");

        ObjectMapper mapper = new ObjectMapper().enable(SerializationFeature.INDENT_OUTPUT);
        mapper.writeValue(out.toFile(),
                new Output(meta, result.stats(), result.graph().nodes(),
                        result.graph().edges(), result.warnings(),
                        result.changes(), result.impact(), result.risk(), result.testSupport()));
    }

    public record Output(Map<String, Object> meta,
                         AnalysisStats stats,
                         Collection<GraphModel.Node> nodes,
                         Collection<GraphModel.Edge> edges,
                         List<String> warnings,
                         com.gradproject.impact.engine.vcs.ChangeSet.Result changes,
                         ImpactResult impact,
                         RiskScore risk,
                         TestSupport.Result testSupport) {
    }

    // ── 인자 파싱 ──────────────────────────────────────────────────────

    private static Map<String, String> parseArgs(String[] args) {
        Map<String, String> opts = new LinkedHashMap<>();
        for (int i = 0; i < args.length; i++) {
            String a = args[i];
            if (!a.startsWith("--")) continue;
            String name = a.substring(2);
            if (name.equals("help")) {
                opts.put("help", "true");
            } else if (i + 1 < args.length && !args[i + 1].startsWith("--")) {
                opts.put(name, args[++i]);
            } else {
                opts.put(name, "true");
            }
        }
        return opts;
    }

    private static PropagationConfig propagationConfig(Map<String, String> opts) {
        PropagationConfig config = PropagationConfig.defaults();
        // 대조군 전환을 먼저 해야 한다. τ ≥ κ 검증은 데이터 결합이 켜져 있을 때만 적용된다.
        if ("false".equalsIgnoreCase(opts.get("data-coupling"))) {
            config = config.withoutDataCoupling();
        }
        if (opts.containsKey("threshold")) {
            config = config.withThreshold(Double.parseDouble(opts.get("threshold")));
        }
        return config;
    }

    private static Path defaultTsAnalyzer() {
        String configured = System.getProperty("impact.tsAnalyzer");
        return configured != null ? Path.of(configured) : Path.of("ts-analyzer", "index.js").toAbsolutePath();
    }

    private static void usage(PrintStream out) {
        out.println("""
                사용법
                  runEngine --project <대상 프로젝트 경로> [--out <출력 JSON 경로>]

                옵션
                  --project   분석할 Java 프로젝트 루트 (필수)
                  --out       그래프를 JSON 으로 저장할 경로
                  --base      비교 기준 브랜치 (지정하면 변경 분석 수행)
                  --compare   비교 대상 ref (생략하면 작업 트리)
                  --threshold confidence 절단 임계값 (기본 0.15)
                  --data-coupling false 로 주면 Phase C 를 끈다 (대조군)
                  --unmatched FE→BE 매칭에 실패한 호출 목록을 저장할 경로
                  --seed      노드 키에 이 문자열이 들어간 선언을 변경으로 간주
                  --help      이 도움말
                """);
    }
}
