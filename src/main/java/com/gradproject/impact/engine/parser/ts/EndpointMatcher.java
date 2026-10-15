package com.gradproject.impact.engine.parser.ts;

import com.gradproject.impact.engine.AnalysisStats;
import com.gradproject.impact.engine.graph.GraphModel;
import com.gradproject.impact.engine.graph.NodeType;
import com.gradproject.impact.engine.graph.RelationType;
import com.gradproject.impact.engine.parser.java.EndpointPath;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

/**
 * 프런트엔드 HTTP 호출을 백엔드 API 노드에 잇는다.
 * 문서 04-extraction-rules.md 4.7 참조.
 *
 * <p>정규화는 {@link EndpointPath} 한 곳에서만 한다. 양쪽이 서로 다른 규칙을 쓰면
 * 문자열이 미묘하게 어긋나 매칭이 조용히 실패한다.
 */
public final class EndpointMatcher {

    private final GraphModel graph;
    private final AnalysisStats stats;

    /** "POST /api/member/update" → API 노드 키 목록 */
    private final Map<String, List<String>> exact = new LinkedHashMap<>();
    /** 경로만 (메서드 무시) */
    private final Map<String, List<String>> byPath = new LinkedHashMap<>();
    /** 와일드카드가 들어 있는 경로 패턴 */
    private final List<Pattern> patterns = new ArrayList<>();
    /** "POST /cmn/cde/X/selectList" 처럼 뒤쪽 일부만으로 찾기 위한 접미 색인 */
    private final Map<String, List<String>> bySuffix = new LinkedHashMap<>();

    /** 접미 매칭에 필요한 최소 세그먼트 수. 짧은 접미는 오탐이 많아 제외한다. */
    private static final int MIN_SUFFIX_SEGMENTS = 3;

    private record Pattern(String httpMethod, String[] segments, String nodeKey) {
    }

    public EndpointMatcher(GraphModel graph, AnalysisStats stats) {
        this.graph = graph;
        this.stats = stats;
        index();
    }

    private void index() {
        for (GraphModel.Node api : graph.nodesOfType(NodeType.API)) {
            String httpMethod = String.valueOf(api.metadata().get("httpMethod")).toUpperCase(Locale.ROOT);
            String path = EndpointPath.normalizePath(String.valueOf(api.metadata().get("path")));

            exact.computeIfAbsent(httpMethod + " " + path, k -> new ArrayList<>()).add(api.key());
            byPath.computeIfAbsent(path, k -> new ArrayList<>()).add(api.key());
            if (path.contains("{}")) {
                patterns.add(new Pattern(httpMethod, path.split("/", -1), api.key()));
            }
            indexSuffixes(httpMethod, path, api.key());
        }
    }

    private void indexSuffixes(String httpMethod, String path, String nodeKey) {
        String[] segments = path.split("/");
        List<String> parts = new ArrayList<>();
        for (String segment : segments) if (!segment.isEmpty()) parts.add(segment);

        for (int start = 1; start + MIN_SUFFIX_SEGMENTS <= parts.size() + 1; start++) {
            if (parts.size() - start < MIN_SUFFIX_SEGMENTS) break;
            String suffix = "/" + String.join("/", parts.subList(start, parts.size()));
            bySuffix.computeIfAbsent(httpMethod + " " + suffix, k -> new ArrayList<>()).add(nodeKey);
        }
    }

    public void match(List<TsAnalyzerBridge.FrontendApiCall> calls) {
        for (TsAnalyzerBridge.FrontendApiCall call : calls) {
            // 정적 파일 로딩과 외부 도메인 호출은 백엔드 endpoint 가 아니다.
            // 분모에 넣으면 매칭 실패로 집계되어 지표가 실제보다 나쁘게 나온다.
            if (!"API".equals(call.kind())) continue;

            stats.feEndpointsConsidered++;
            String path = EndpointPath.normalizePath(call.path());
            String httpMethod = call.httpMethod().toUpperCase(Locale.ROOT);

            Match match = resolve(httpMethod, path);
            if (match == null) {
                stats.feEndpointsUnmatched++;
                continue;
            }
            stats.feEndpointsMatched++;
            if (match.targets().size() > 1) stats.feEndpointsAmbiguous++;

            double base = call.urlConfidence() * match.factor() / match.targets().size();
            for (String apiKey : match.targets()) {
                graph.addEdge(GraphModel.Edge.of(call.fromKey(), apiKey, RelationType.REQUESTS, base)
                        .evidence("file", call.filePath())
                        .evidence("line", call.line())
                        .evidence("method", match.how())
                        .evidence("resolution", call.resolution()));
                stats.feRequestEdges++;
            }
        }
    }

    private record Match(List<String> targets, double factor, String how) {
    }

    /** 문서 4.7 의 매칭 순서. 완전 일치 → 와일드카드 → 메서드 무시. */
    private Match resolve(String httpMethod, String path) {
        List<String> hit = exact.get(httpMethod + " " + path);
        if (hit != null) return new Match(hit, 1.0, "exact");

        // Spring 이 method 를 지정하지 않은 @RequestMapping 은 모든 메서드를 처리한다.
        hit = exact.get("ANY " + path);
        if (hit != null) return new Match(hit, 1.0, "any-method");

        List<String> wildcard = matchPatterns(httpMethod, path);
        if (!wildcard.isEmpty()) return new Match(wildcard, 0.9, "wildcard");

        // baseURL 이 변수인 경우. `${apiServerUrl}/${version}/cmn/...` 은 `/{}/{}/cmn/...` 이 되므로
        // 선행 와일드카드를 걷어내고 뒤쪽만으로 찾는다.
        // 실측: 저장소 B 의 FE 호출 881개 경로 중 731개가 이 형태다.
        String stripped = stripLeadingWildcards(path);
        if (!stripped.equals(path)) {
            hit = exact.get(httpMethod + " " + stripped);
            if (hit != null) return new Match(hit, 0.9, "base-url-stripped");

            List<String> suffix = bySuffix.get(httpMethod + " " + stripped);
            if (suffix != null) return new Match(suffix, 0.8, "suffix");
        }

        List<String> suffix = bySuffix.get(httpMethod + " " + path);
        if (suffix != null) return new Match(suffix, 0.8, "suffix");

        hit = byPath.get(path);
        if (hit != null) return new Match(hit, 0.5, "path-only");

        return null;
    }

    /** 앞쪽 와일드카드 세그먼트를 전부 제거한다. {@code /{}/{}/cmn/x} → {@code /cmn/x} */
    private static String stripLeadingWildcards(String path) {
        String[] segments = path.split("/");
        int start = 0;
        while (start < segments.length && (segments[start].isEmpty() || segments[start].equals("{}"))) start++;
        if (start == 0) return path;
        List<String> rest = new ArrayList<>();
        for (int i = start; i < segments.length; i++) rest.add(segments[i]);
        return rest.isEmpty() ? path : "/" + String.join("/", rest);
    }

    private List<String> matchPatterns(String httpMethod, String path) {
        String[] segments = path.split("/", -1);
        List<String> hits = new ArrayList<>();
        for (Pattern pattern : patterns) {
            if (!pattern.httpMethod().equals(httpMethod) && !pattern.httpMethod().equals("ANY")) continue;
            if (pattern.segments().length != segments.length) continue;
            boolean ok = true;
            for (int i = 0; i < segments.length; i++) {
                String expected = pattern.segments()[i];
                if (expected.equals("{}") || expected.equals(segments[i])) continue;
                ok = false;
                break;
            }
            if (ok) hits.add(pattern.nodeKey());
        }
        return hits;
    }
}
