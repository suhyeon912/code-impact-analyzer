package com.gradproject.impact.engine.parser.ts;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.gradproject.impact.engine.AnalysisStats;
import com.gradproject.impact.engine.graph.GraphModel;
import com.gradproject.impact.engine.graph.NodeType;
import com.gradproject.impact.engine.graph.RelationType;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.TimeUnit;

/**
 * Node 사이드카(ts-analyzer)를 실행해 프런트엔드 그래프를 받아 온다.
 * 문서 02-architecture.md 2.3 참조.
 *
 * <p>사이드카 실패가 전체 분석을 중단시키지 않는다. Frontend 연결이 빠진 채로도
 * Backend 영향 분석은 유효하기 때문이다.
 */
public final class TsAnalyzerBridge {

    private static final long TIMEOUT_SECONDS = 300;

    private final Path projectRoot;
    private final Path analyzerScript;
    private final GraphModel graph;
    private final AnalysisStats stats;
    private final List<String> warnings = new ArrayList<>();
    private final List<FrontendApiCall> apiCalls = new ArrayList<>();

    public TsAnalyzerBridge(Path projectRoot, Path analyzerScript, GraphModel graph, AnalysisStats stats) {
        this.projectRoot = projectRoot;
        this.analyzerScript = analyzerScript;
        this.graph = graph;
        this.stats = stats;
    }

    /** 사이드카가 찾아낸 HTTP 호출 하나. FE-BE 매칭의 입력이 된다. */
    public record FrontendApiCall(String fromKey, String httpMethod, String path,
                                  double urlConfidence, String resolution, String kind,
                                  String filePath, int line) {
    }

    public List<FrontendApiCall> apiCalls() {
        return apiCalls;
    }

    public List<String> warnings() {
        return warnings;
    }

    public boolean run() {
        if (analyzerScript == null || !Files.isRegularFile(analyzerScript)) {
            warnings.add("ts-analyzer 스크립트를 찾을 수 없어 프런트엔드 분석을 건너뜁니다: " + analyzerScript);
            return false;
        }
        String node = NodeLocator.find();
        if (node == null) {
            warnings.add("node 실행 파일을 찾을 수 없어 프런트엔드 분석을 건너뜁니다. "
                    + "IMPACT_NODE 환경변수로 경로를 지정하세요.");
            return false;
        }

        try {
            String json = execute(node);
            if (json == null) return false;
            merge(new ObjectMapper().readTree(json));
            return true;
        } catch (Exception e) {
            warnings.add("프런트엔드 분석 실패: " + e.getClass().getSimpleName() + " " + e.getMessage());
            return false;
        }
    }

    private String execute(String node) throws IOException, InterruptedException {
        ProcessBuilder builder = new ProcessBuilder(
                node, analyzerScript.toAbsolutePath().toString(),
                "--project", projectRoot.toAbsolutePath().toString());
        builder.directory(analyzerScript.getParent().toFile());
        Process process = builder.start();

        // stdout 과 stderr 를 동시에 읽어야 한다. 한쪽만 읽으면 버퍼가 차서 교착된다.
        StringBuilder stdout = new StringBuilder();
        Thread reader = new Thread(() -> {
            try (var in = process.getInputStream()) {
                stdout.append(new String(in.readAllBytes(), StandardCharsets.UTF_8));
            } catch (IOException ignored) {
            }
        });
        reader.start();

        String stderr;
        try (var err = process.getErrorStream()) {
            stderr = new String(err.readAllBytes(), StandardCharsets.UTF_8);
        }
        boolean finished = process.waitFor(TIMEOUT_SECONDS, TimeUnit.SECONDS);
        reader.join(5000);

        if (!finished) {
            process.destroyForcibly();
            warnings.add("프런트엔드 분석 시간 초과 (" + TIMEOUT_SECONDS + "초)");
            return null;
        }
        if (process.exitValue() != 0) {
            warnings.add("ts-analyzer 종료 코드 " + process.exitValue() + " : " + firstLines(stderr, 3));
            return null;
        }
        if (!stderr.isBlank()) {
            warnings.add("ts-analyzer 경고 " + stderr.lines().count() + "건");
        }
        return stdout.toString();
    }

    private void merge(JsonNode root) {
        JsonNode sidecarStats = root.path("stats");
        stats.feFiles = sidecarStats.path("files").asInt();
        stats.feComponents = sidecarStats.path("components").asInt();
        stats.feFunctions = sidecarStats.path("functions").asInt();
        stats.feScreens = sidecarStats.path("screens").asInt();
        stats.feRenderEdges = sidecarStats.path("renderEdges").asInt();
        stats.feCallEdges = sidecarStats.path("callEdges").asInt();
        stats.feApiCalls = sidecarStats.path("apiCallsFound").asInt();
        stats.feStaticCalls = sidecarStats.path("apiCallsStatic").asInt();
        stats.feExternalCalls = sidecarStats.path("apiCallsExternal").asInt();
        stats.feEmptyCalls = sidecarStats.path("apiCallsEmpty").asInt();
        stats.feUrlUnknown = sidecarStats.path("urlUnknown").asInt();
        stats.feElapsedMs = sidecarStats.path("elapsedMs").asLong();

        for (JsonNode node : root.path("nodes")) {
            NodeType type = parseType(node.path("type").asText());
            if (type == null) continue;
            GraphModel.Node graphNode = GraphModel.Node.of(
                            node.path("key").asText(), type,
                            node.path("name").asText(),
                            node.path("qualifiedName").isNull() ? null : node.path("qualifiedName").asText())
                    .at(node.path("filePath").asText(null),
                            node.hasNonNull("startLine") ? node.get("startLine").asInt() : null,
                            node.hasNonNull("endLine") ? node.get("endLine").asInt() : null);
            node.path("metadata").fields().forEachRemaining(
                    e -> graphNode.metadata().put(e.getKey(), asPlain(e.getValue())));
            graph.addNode(graphNode);
        }

        for (JsonNode edge : root.path("edges")) {
            RelationType relation = parseRelation(edge.path("relation").asText());
            if (relation == null) continue;
            GraphModel.Edge graphEdge = GraphModel.Edge.of(
                    edge.path("source").asText(), edge.path("target").asText(),
                    relation, edge.path("confidence").asDouble(1.0));
            edge.path("evidence").fields().forEachRemaining(
                    e -> graphEdge.evidence().put(e.getKey(), asPlain(e.getValue())));
            graph.addEdge(graphEdge);
        }

        for (JsonNode call : root.path("apiCalls")) {
            apiCalls.add(new FrontendApiCall(
                    call.path("fromKey").asText(),
                    call.path("httpMethod").asText(),
                    call.path("path").asText(),
                    call.path("urlConfidence").asDouble(0.5),
                    call.path("resolution").asText(),
                    call.path("kind").asText("API"),
                    call.path("filePath").asText(),
                    call.path("line").asInt()));
        }
    }

    private static Object asPlain(JsonNode value) {
        if (value.isBoolean()) return value.asBoolean();
        if (value.isInt()) return value.asInt();
        if (value.isNumber()) return value.asDouble();
        if (value.isNull()) return null;
        return value.asText();
    }

    private static NodeType parseType(String name) {
        try {
            return NodeType.valueOf(name);
        } catch (IllegalArgumentException e) {
            return null;
        }
    }

    private static RelationType parseRelation(String name) {
        try {
            return RelationType.valueOf(name);
        } catch (IllegalArgumentException e) {
            return null;
        }
    }

    private static String firstLines(String text, int count) {
        return text.lines().limit(count).reduce("", (a, b) -> a.isEmpty() ? b : a + " / " + b);
    }

    /** node 실행 파일 위치를 찾는다. 환경변수 → PATH → Eclipse 번들 순서. */
    static final class NodeLocator {
        private static final Map<String, Boolean> CACHE = new LinkedHashMap<>();

        static String find() {
            String configured = System.getenv("IMPACT_NODE");
            if (configured != null && works(configured)) return configured;

            String property = System.getProperty("impact.node");
            if (property != null && works(property)) return property;

            if (works("node")) return "node";

            // Eclipse 는 JustJ JDK 와 함께 Node 를 번들로 제공한다.
            for (String base : new String[]{"C:/eclipse/.node", System.getenv("LOCALAPPDATA") + "/eclipse/.node"}) {
                Path dir = Path.of(base);
                if (!Files.isDirectory(dir)) continue;
                try (var children = Files.list(dir)) {
                    for (Path child : children.toList()) {
                        Path candidate = child.resolve("node.exe");
                        if (Files.isRegularFile(candidate) && works(candidate.toString())) {
                            return candidate.toString();
                        }
                    }
                } catch (IOException ignored) {
                }
            }
            return null;
        }

        private static boolean works(String command) {
            return CACHE.computeIfAbsent(command, c -> {
                try {
                    Process p = new ProcessBuilder(c, "-v").redirectErrorStream(true).start();
                    boolean ok = p.waitFor(10, TimeUnit.SECONDS) && p.exitValue() == 0;
                    p.destroy();
                    return ok;
                } catch (Exception e) {
                    return false;
                }
            });
        }
    }
}
