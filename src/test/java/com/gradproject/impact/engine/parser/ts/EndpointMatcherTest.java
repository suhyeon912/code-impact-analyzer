package com.gradproject.impact.engine.parser.ts;

import com.gradproject.impact.engine.AnalysisStats;
import com.gradproject.impact.engine.graph.GraphModel;
import com.gradproject.impact.engine.graph.NodeType;
import com.gradproject.impact.engine.graph.RelationType;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 화면 → API 매칭 보완 (12주차, TC-07). 저장소 B 의 실패 유형을 회사 정보 없이 재현한다.
 * <ul>
 *   <li>세그먼트 안에 변수가 들어간 호출 ({@code selectChart${no}}) 은 이어져야 한다</li>
 *   <li>백엔드가 저장소에 없는 호출과, 컨트롤러는 있는데 메서드가 없는 호출은 구분해서 센다</li>
 * </ul>
 */
class EndpointMatcherTest {

    GraphModel graph;
    AnalysisStats stats;

    @BeforeEach
    void setUp() {
        graph = new GraphModel();
        stats = new AnalysisStats();
        api("POST", "/v1/report/Dashboard/selectChart1");
        api("POST", "/v1/report/Dashboard/selectChart2");
        api("POST", "/v1/report/Dashboard/selectSummary");
        api("GET", "/v1/member/{id}");
    }

    @Test
    void 세그먼트_안의_변수는_구체_이름의_API_모두에_잇는다() {
        match(call("POST", "{}/{}/report/Dashboard/selectChart{}"));

        assertThat(stats.feEndpointsMatched).isEqualTo(1);
        assertThat(stats.feEndpointsAmbiguous).isEqualTo(1);
        assertThat(targets()).containsExactlyInAnyOrder(
                "api:POST /v1/report/Dashboard/selectChart1", "api:POST /v1/report/Dashboard/selectChart2");
    }

    @Test
    void 기존_규칙은_그대로다() {
        match(call("POST", "{}/{}/report/Dashboard/selectSummary"), call("GET", "/v1/member/{}"));

        assertThat(stats.feEndpointsMatched).isEqualTo(2);
        assertThat(stats.feEndpointsAmbiguous).isZero();
    }

    @Test
    void 매칭_실패는_컨트롤러_없음과_메서드_없음으로_나눈다() {
        match(call("POST", "{}/{}/report/Dashboard/selectOld"),      // 컨트롤러는 있고 메서드가 없다
              call("POST", "{}/{}/admin/Menu/selectList"),          // 이 계열의 백엔드가 저장소에 없다
              call("GET", "/standard/word"));                       // 다른 제품의 API

        assertThat(stats.feEndpointsUnmatched).isEqualTo(3);
        assertThat(stats.feEndpointsNoMethod).isEqualTo(1);
        assertThat(stats.feEndpointsNoController).isEqualTo(2);
        assertThat(stats.feUnmatchedCalls).hasSize(3);
        assertThat(stats.feUnmatchedCalls.get(0)).startsWith("NO_METHOD\t");
    }

    @Test
    void 범위_안_매칭률은_컨트롤러가_없는_호출을_분모에서_뺀다() {
        match(call("POST", "{}/{}/report/Dashboard/selectSummary"),
              call("POST", "{}/{}/report/Dashboard/selectOld"),
              call("POST", "{}/{}/admin/Menu/selectList"));

        assertThat(stats.getEndpointMatchRate()).isEqualTo(1.0 / 3);
        assertThat(stats.getInScopeEndpointMatchRate()).isEqualTo(1.0 / 2);
    }

    @Test
    void 세그먼트_전체가_변수면_후보가_너무_넓어_잇지_않는다() {
        match(call("POST", "{}/{}/report/Dashboard/{}"));

        assertThat(stats.feEndpointsMatched).isZero();
    }

    // ── 도우미 ─────────────────────────────────────────────────────────

    private void api(String method, String path) {
        String key = "api:" + method + " " + path;
        graph.addNode(GraphModel.Node.of(key, NodeType.API, key, key)
                .meta("httpMethod", method)
                .meta("path", path));
    }

    private static TsAnalyzerBridge.FrontendApiCall call(String method, String path) {
        return new TsAnalyzerBridge.FrontendApiCall("function:src/page.ts::load", method, path,
                0.9, "TEMPLATE", "API", "src/page.ts", 1);
    }

    private void match(TsAnalyzerBridge.FrontendApiCall... calls) {
        new EndpointMatcher(graph, stats).match(List.of(calls));
    }

    private List<String> targets() {
        return graph.edges().stream()
                .filter(e -> e.relation() == RelationType.REQUESTS)
                .map(GraphModel.Edge::target)
                .toList();
    }
}
