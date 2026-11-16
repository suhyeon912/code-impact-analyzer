package com.gradproject.impact.web;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.gradproject.impact.PostgresTestBase;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;

import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.within;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * REST API 전 구간 : 분석 요청(202) → 상태 폴링 → 결과 조회. 문서 09-api.md.
 * 기대값은 검증용 예제의 기준값(FixtureRegressionTest)과 같다.
 */
@SpringBootTest
@AutoConfigureMockMvc
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class AnalysisApiTest extends PostgresTestBase {

    @TempDir
    static Path workDir;

    @Autowired MockMvc mvc;
    @Autowired ObjectMapper mapper;

    Path project;
    long id;
    int conflictStatus;

    @BeforeAll
    void runAnalysisThroughApi() throws Exception {
        project = cloneFixture(workDir);
        MvcResult accepted = mvc.perform(post("/api/v1/analyses").contentType(MediaType.APPLICATION_JSON)
                        .content(body(Map.of("projectPath", project.toString(), "baseRef", "HEAD~1"))))
                .andExpect(status().isAccepted())
                .andExpect(jsonPath("$.status").value("PENDING"))
                .andReturn();
        id = read(accepted).get("id").asLong();
        assertThat(accepted.getResponse().getHeader("Location")).isEqualTo("/api/v1/analyses/" + id);

        // 진행 중에 같은 프로젝트를 다시 요청하면 409. 분석이 끝나기 전(수 초)에 바로 보낸다.
        conflictStatus = mvc.perform(post("/api/v1/analyses").contentType(MediaType.APPLICATION_JSON)
                        .content(body(Map.of("projectPath", project.toString(), "baseRef", "HEAD~1"))))
                .andReturn().getResponse().getStatus();

        waitUntilFinished(id);
    }

    @Test
    void 진행_중인_같은_프로젝트는_409_로_거부한다() {
        assertThat(conflictStatus).isEqualTo(409);
    }

    @Test
    void 완료되면_요약이_채워진다() throws Exception {
        mvc.perform(get("/api/v1/analyses/{id}", id))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("COMPLETED"))
                .andExpect(jsonPath("$.progress").value(100))
                .andExpect(jsonPath("$.projectName").value("sample-project"))
                .andExpect(jsonPath("$.repositories[0].baseRef").value("HEAD~1"))
                .andExpect(jsonPath("$.summary.changedFiles").value(3))
                .andExpect(jsonPath("$.summary.changedSymbols").value(7))
                .andExpect(jsonPath("$.summary.impactedNodes").value(16))   // 4 + 2 + 10
                .andExpect(jsonPath("$.summary.dataCoupled").value(10))
                .andExpect(jsonPath("$.summary.riskLevel").value("MEDIUM"))
                .andExpect(jsonPath("$.summary.riskTotal").value(36.6))
                .andExpect(jsonPath("$.summary.recommendedTests").value(1))
                .andExpect(jsonPath("$.summary.coverageGaps").value(18));
    }

    @Test
    void 분석_이력에_나온다() throws Exception {
        JsonNode list = read(mvc.perform(get("/api/v1/analyses").param("project", "sample-project"))
                .andExpect(status().isOk()).andReturn());
        List<Long> ids = new ArrayList<>();
        list.get("content").forEach(n -> ids.add(n.get("id").asLong()));
        assertThat(ids).contains(id);
    }

    @Test
    void 분석_이력은_비교_기준과_변경_영향_건수를_주고_등급으로_거른다() throws Exception {
        JsonNode medium = read(mvc.perform(get("/api/v1/analyses").param("level", "medium").param("days", "30"))
                .andExpect(status().isOk()).andReturn());
        JsonNode item = null;
        for (JsonNode n : medium.get("content")) {
            if (n.get("id").asLong() == id) item = n;
        }
        assertThat(item).as("MEDIUM 필터에 분석 %d", id).isNotNull();
        assertThat(item.get("baseRef").asText()).isEqualTo("HEAD~1");
        assertThat(item.get("changedFiles").asLong()).isEqualTo(3);
        assertThat(item.get("impactedNodes").asLong()).isEqualTo(16);
        assertThat(item.get("dataCoupling").asBoolean()).isTrue();

        JsonNode critical = read(mvc.perform(get("/api/v1/analyses").param("level", "CRITICAL")).andReturn());
        critical.get("content").forEach(n -> assertThat(n.get("id").asLong()).isNotEqualTo(id));
    }

    @Test
    void 대시보드_요약을_한_번에_준다() throws Exception {
        JsonNode d = read(mvc.perform(get("/api/v1/dashboard/summary")).andExpect(status().isOk()).andReturn());
        assertThat(d.get("days").asInt()).isEqualTo(30);
        assertThat(d.get("period").get("completed").asLong()).isPositive();
        assertThat(d.get("period").get("byLevel").get("MEDIUM").asLong()).isPositive();
        assertThat(d.get("projects").size()).isPositive();
        List<Long> trend = new ArrayList<>();
        d.get("trend").forEach(n -> trend.add(n.get("id").asLong()));
        assertThat(trend).contains(id).isSorted();   // 오래된 것부터
        assertThat(d.get("recent").size()).isBetween(1, 5);
    }

    @Test
    void 영향_노드를_종류로_거르고_facet_으로_전체_개수를_준다() throws Exception {
        JsonNode page = read(mvc.perform(get("/api/v1/analyses/{id}/impact", id).param("kind", "data_coupled"))
                .andExpect(status().isOk()).andReturn());
        assertThat(page.get("page").get("totalElements").asLong()).isEqualTo(10);
        page.get("content").forEach(n -> assertThat(n.get("kind").asText()).isEqualTo("DATA_COUPLED"));
        JsonNode byKind = page.get("facets").get("byKind");
        assertThat(byKind.get("CHANGED").asLong()).isEqualTo(7);
        assertThat(byKind.get("CODE_IMPACT").asLong()).isEqualTo(4);
        assertThat(byKind.get("DATA_FOOTPRINT").asLong()).isEqualTo(2);
        assertThat(page.get("content").get(0).has("evidencePath")).as("기본은 경로 없이").isFalse();

        JsonNode withPath = read(mvc.perform(get("/api/v1/analyses/{id}/impact", id)
                .param("kind", "DATA_COUPLED").param("includePath", "true")).andReturn());
        withPath.get("content").forEach(n -> assertThat(n.get("evidencePath").size()).isPositive());

        // 신뢰도 내림차순 정렬
        List<Double> conf = new ArrayList<>();
        page.get("content").forEach(n -> conf.add(n.get("confidence").asDouble()));
        assertThat(conf).isSortedAccordingTo((a, b) -> Double.compare(b, a));
    }

    @Test
    void 로그인_기능까지의_증거_경로를_준다() throws Exception {
        JsonNode page = read(mvc.perform(get("/api/v1/analyses/{id}/impact", id)
                .param("kind", "DATA_COUPLED").param("type", "SQL")).andReturn());
        JsonNode sql = null;
        for (JsonNode n : page.get("content")) {
            if (n.get("name").asText().equals("findByLoginId")) sql = n;
        }
        assertThat(sql).as("findByLoginId SQL").isNotNull();

        JsonNode path = read(mvc.perform(get("/api/v1/analyses/{id}/impact/{node}/path", id, sql.get("nodeId").asLong()))
                .andExpect(status().isOk()).andReturn());
        List<String> relations = new ArrayList<>();
        List<String> names = new ArrayList<>();
        path.get("steps").forEach(s -> {
            relations.add(s.get("relation").asText());
            names.add(s.get("name").asText());
            assertThat(s.get("nodeId")).as("단계마다 노드 id").isNotNull();
        });
        assertThat(relations.get(0)).isEqualTo("CHANGED");
        assertThat(relations).contains("WRITES", "EXECUTES");
        assertThat(names).contains("PT_MEMBER");
    }

    @Test
    void 그래프_서브셋은_영향_노드와_증거_경로_위_노드만_준다() throws Exception {
        JsonNode g = read(mvc.perform(get("/api/v1/analyses/{id}/graph", id)).andExpect(status().isOk()).andReturn());
        long impacted = 0;
        for (JsonNode n : g.get("nodes")) {
            if (n.hasNonNull("kind")) impacted++;
            assertThat(n.get("layer").asText()).isNotBlank();
        }
        assertThat(impacted).isEqualTo(23);   // 7 + 4 + 2 + 10
        assertThat(g.get("nodes").size()).isLessThan(43);   // 전체 그래프가 아니라 일부만
        assertThat(g.get("truncated").asBoolean()).isFalse();
        assertThat(g.get("layers").get(0).asText()).isEqualTo("SCREEN");

        JsonNode capped = read(mvc.perform(get("/api/v1/analyses/{id}/graph", id).param("maxNodes", "5")).andReturn());
        assertThat(capped.get("nodes").size()).isEqualTo(5);
        assertThat(capped.get("truncated").asBoolean()).isTrue();

        long focus = g.get("nodes").get(0).get("id").asLong();
        JsonNode around = read(mvc.perform(get("/api/v1/analyses/{id}/graph", id)
                .param("focus", String.valueOf(focus)).param("hops", "1")).andExpect(status().isOk()).andReturn());
        assertThat(around.get("nodes").get(0).get("id").asLong()).isEqualTo(focus);
    }

    @Test
    void 위험도를_가중치만_바꿔_다시_계산한다() throws Exception {
        mvc.perform(get("/api/v1/analyses/{id}/risk", id))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.level").value("MEDIUM"))
                .andExpect(jsonPath("$.subScores.length()").value(5));

        // 기본 가중치로 다시 계산하면 저장된 값과 같아야 한다
        JsonNode same = read(mvc.perform(post("/api/v1/analyses/{id}/risk/recalculate", id)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(body(Map.of("weights", Map.of("change", 0.20, "dependency", 0.25, "data", 0.20,
                                "api", 0.20, "test", 0.15)))))
                .andExpect(status().isOk()).andReturn());
        assertThat(same.get("total").asDouble()).isCloseTo(36.6, within(0.05));

        mvc.perform(post("/api/v1/analyses/{id}/risk/recalculate", id).contentType(MediaType.APPLICATION_JSON)
                        .content(body(Map.of("weights", Map.of("change", 0.5, "data", 0.6)))))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.type").value("https://impact.local/errors/invalid-weights"));
    }

    @Test
    void 변경사항과_테스트_지원을_준다() throws Exception {
        mvc.perform(get("/api/v1/analyses/{id}/changes", id))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.files.length()").value(3));
        mvc.perform(get("/api/v1/analyses/{id}/tests", id))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.projectHasTests").value(true))
                .andExpect(jsonPath("$.existingTests[0].title").value("updateMember_success"))
                .andExpect(jsonPath("$.coverageGaps.length()").value(18))
                .andExpect(jsonPath("$.scenarios.length()").value(4));
    }

    @Test
    void 파일_하나의_diff_를_다시_만들어_준다() throws Exception {
        JsonNode changes = read(mvc.perform(get("/api/v1/analyses/{id}/changes", id)).andReturn());
        JsonNode file = changes.get("files").get(0);
        JsonNode diff = read(mvc.perform(get("/api/v1/analyses/{id}/changes/diff", id)
                        .param("repository", file.get("repository").asText())
                        .param("path", file.get("path").asText()))
                .andExpect(status().isOk()).andReturn());
        assertThat(diff.get("worktree").asBoolean()).isTrue();
        assertThat(diff.get("text").asText()).contains("@@").contains(file.get("path").asText());
        assertThat(diff.get("truncated").asBoolean()).isFalse();

        mvc.perform(get("/api/v1/analyses/{id}/changes/diff", id).param("repository", "없는저장소").param("path", "x"))
                .andExpect(status().isNotFound());
    }

    @Test
    void 오류는_problem_json_으로_준다() throws Exception {
        mvc.perform(get("/api/v1/analyses/{id}", 999_999))
                .andExpect(status().isNotFound())
                .andExpect(header().string("Content-Type", "application/problem+json"))
                .andExpect(jsonPath("$.type").value("https://impact.local/errors/analysis-not-found"));

        // τ ≥ κ 이면 데이터 결합이 통째로 꺼지므로 요청 단계에서 거부한다 (TC-05)
        mvc.perform(post("/api/v1/analyses").contentType(MediaType.APPLICATION_JSON)
                        .content(body(Map.of("projectPath", project.toString(), "baseRef", "HEAD~1",
                                "config", Map.of("confidenceThreshold", 0.6)))))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.type").value("https://impact.local/errors/invalid-config"));

        mvc.perform(post("/api/v1/analyses").contentType(MediaType.APPLICATION_JSON)
                        .content(body(Map.of("projectPath", workDir.resolve("nope").toString()))))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.type").value("https://impact.local/errors/project-not-found"));
    }

    @Test
    void 끝난_분석은_삭제할_수_있다() throws Exception {
        // 대조군 분석을 하나 더 돌려 지운다 (다른 테스트가 쓰는 id 는 남긴다)
        long control = read(mvc.perform(post("/api/v1/analyses").contentType(MediaType.APPLICATION_JSON)
                        .content(body(Map.of("projectPath", project.toString(), "baseRef", "HEAD~1",
                                "config", Map.of("enableDataCoupling", false)))))
                .andExpect(status().isAccepted()).andReturn()).get("id").asLong();
        waitUntilFinished(control);
        mvc.perform(get("/api/v1/analyses/{id}/impact", control).param("kind", "DATA_COUPLED"))
                .andExpect(jsonPath("$.page.totalElements").value(0));

        mvc.perform(delete("/api/v1/analyses/{id}", control)).andExpect(status().isNoContent());
        mvc.perform(get("/api/v1/analyses/{id}", control)).andExpect(status().isNotFound());
    }

    // ── 도구 ──────────────────────────────────────────────────────────

    private void waitUntilFinished(long analysisId) throws Exception {
        long deadline = System.currentTimeMillis() + 120_000;
        while (System.currentTimeMillis() < deadline) {
            String status = read(mvc.perform(get("/api/v1/analyses/{id}", analysisId)).andReturn())
                    .get("status").asText();
            if (status.equals("COMPLETED") || status.equals("FAILED")) {
                assertThat(status).as("분석 %d 상태", analysisId).isEqualTo("COMPLETED");
                return;
            }
            Thread.sleep(300);
        }
        throw new AssertionError("분석 " + analysisId + " 이(가) 제한 시간 안에 끝나지 않음");
    }

    private JsonNode read(MvcResult result) throws Exception {
        return mapper.readTree(result.getResponse().getContentAsString(java.nio.charset.StandardCharsets.UTF_8));
    }

    private String body(Object value) throws Exception {
        return mapper.writeValueAsString(value);
    }
}
