package com.gradproject.impact.repository;

import com.gradproject.impact.engine.graph.GraphModel;
import com.gradproject.impact.engine.impact.GraphIndex;
import com.gradproject.impact.engine.impact.ImpactPropagator;
import com.gradproject.impact.engine.impact.ImpactResult;
import com.gradproject.impact.engine.impact.PropagationConfig;
import com.gradproject.impact.engine.vcs.ChangedSymbolLocator;
import com.gradproject.impact.engine.vcs.ChangeSet;
import com.gradproject.impact.repository.AnalysisStore.Status;
import com.gradproject.impact.service.AnalysisOrchestrator;
import com.gradproject.impact.service.AnalysisOrchestrator.Request;
import org.eclipse.jgit.api.Git;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.testcontainers.service.connection.ServiceConnection;
import org.springframework.jdbc.core.JdbcTemplate;
import org.testcontainers.containers.PostgreSQLContainer;

import java.nio.file.Path;
import java.util.Map;
import java.util.stream.Collectors;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.within;

/**
 * 검증용 예제를 분석해 DB 에 저장하고, 저장된 값이 엔진 결과(FixtureRegressionTest 의 기준값)와 같은지 확인한다.
 * 실제 PostgreSQL 16 컨테이너에서 Flyway 마이그레이션부터 돌린다.
 */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.NONE)
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class PersistenceIntegrationTest {

    // PER_CLASS 에서는 Spring 컨텍스트가 @Container 시작보다 먼저 만들어지므로 클래스 로딩 시점에 띄운다.
    // 정리는 Testcontainers 의 Ryuk 컨테이너가 테스트 JVM 종료 후 맡는다.
    @ServiceConnection
    static PostgreSQLContainer<?> postgres = new PostgreSQLContainer<>("postgres:16-alpine");

    static {
        postgres.start();
    }

    @TempDir
    static Path workDir;

    @Autowired AnalysisOrchestrator orchestrator;
    @Autowired AnalysisStore analyses;
    @Autowired GraphStore graphs;
    @Autowired JdbcTemplate jdbc;

    Path project;
    long analysisId;
    long controlId;

    @BeforeAll
    void analyzeAndPersist() throws Exception {
        project = workDir.resolve("sample-project");
        try (Git ignored = Git.cloneRepository()
                .setURI(Path.of("fixtures", "sample-project.bundle").toAbsolutePath().toString())
                .setDirectory(project.toFile())
                .call()) {
            // 번들에서 작업 트리를 복원한다.
        }
        analysisId = orchestrator.run(Request.of(project, "HEAD~1"));
        controlId = orchestrator.run(Request.of(project, "HEAD~1")
                .withConfig(PropagationConfig.defaults().withoutDataCoupling()));
    }

    @Test
    void 분석이_완료_상태로_기록된다() {
        var row = analyses.find(analysisId).orElseThrow();
        assertThat(row.status()).isEqualTo(Status.COMPLETED);
        assertThat(row.progress()).isEqualTo(100);
        assertThat(row.errorMessage()).isNull();
        assertThat(row.snapshotId()).isNotNull();
        assertThat(row.finishedAt()).isAfterOrEqualTo(row.startedAt());
    }

    @Test
    void 그래프_스냅샷이_기준_규모대로_저장된다() {
        long snapshot = analyses.find(analysisId).orElseThrow().snapshotId();
        assertThat(count("graph_node WHERE snapshot_id = ?", snapshot)).isEqualTo(43);
        assertThat(count("graph_edge WHERE snapshot_id = ?", snapshot)).isEqualTo(57);
    }

    @Test
    void 깨끗한_작업_트리는_같은_커밋의_스냅샷을_재사용한다() {
        long first = analyses.find(analysisId).orElseThrow().snapshotId();
        long second = analyses.find(controlId).orElseThrow().snapshotId();
        assertThat(second).isEqualTo(first);
        // 변경 분석이 없는 실행(다른 테스트)은 커밋을 특정할 수 없어 source_key 없이 따로 저장되므로 제외하고 센다.
        assertThat(count("graph_snapshot WHERE source_key IS NOT NULL"
                + " AND project_id = (SELECT project_id FROM analysis WHERE id = ?)", analysisId)).isEqualTo(1);
    }

    @Test
    void 변경_파일과_변경_심볼이_저장된다() {
        assertThat(count("changed_file WHERE analysis_id = ?", analysisId)).isEqualTo(3);
        assertThat(count("changed_symbol WHERE analysis_id = ?", analysisId)).isEqualTo(7);
        assertThat(count("analysis_repository WHERE analysis_id = ?", analysisId)).isEqualTo(1);
    }

    @Test
    void 영향_노드가_종류별_기준값대로_저장된다() {
        assertThat(kinds(analysisId)).containsExactlyInAnyOrderEntriesOf(Map.of(
                "CHANGED", 7L, "CODE_IMPACT", 4L, "DATA_FOOTPRINT", 2L, "DATA_COUPLED", 10L));
        assertThat(kinds(controlId)).doesNotContainKey("DATA_COUPLED");
        assertThat(count("impact_node WHERE analysis_id = ? AND jsonb_array_length(evidence_path) = 0", analysisId))
                .isZero();
    }

    @Test
    void 위험도와_테스트_지원이_저장된다() {
        Map<String, Object> risk = jdbc.queryForMap("SELECT total, level FROM risk_score WHERE analysis_id = ?", analysisId);
        assertThat(risk.get("level")).isEqualTo("MEDIUM");
        assertThat(((Number) risk.get("total")).doubleValue()).isCloseTo(36.6, within(0.05));
        double control = jdbc.queryForObject("SELECT total FROM risk_score WHERE analysis_id = ?", Double.class, controlId);
        assertThat(control).isCloseTo(30.6, within(0.05));

        assertThat(count("test_recommendation WHERE analysis_id = ? AND category = 'EXISTING_TEST'", analysisId)).isEqualTo(1);
        assertThat(count("test_recommendation WHERE analysis_id = ? AND category = 'COVERAGE_GAP'", analysisId)).isEqualTo(18);
        assertThat(count("test_recommendation WHERE analysis_id = ? AND category = 'SCENARIO'", analysisId)).isEqualTo(4);
    }

    @Test
    void 저장한_그래프로_다시_전파해도_결과가_같다() {
        long snapshot = analyses.find(analysisId).orElseThrow().snapshotId();
        GraphModel loaded = graphs.load(snapshot);
        assertThat(loaded.nodeCount()).isEqualTo(43);
        assertThat(loaded.edgeCount()).isEqualTo(57);

        var seeds = jdbc.queryForList("SELECT node_key FROM changed_symbol WHERE analysis_id = ? AND node_key IS NOT NULL",
                String.class, analysisId).stream()
                .map(k -> new ChangeSet.ChangedSymbol(k, null, null, null, null, 0)).toList();
        ImpactResult again = new ImpactPropagator(new GraphIndex(loaded), PropagationConfig.defaults())
                .analyze(ChangedSymbolLocator.seedKeys(seeds));
        Map<String, Long> byKind = again.nodes().stream()
                .collect(Collectors.groupingBy(n -> n.kind().name(), Collectors.counting()));
        assertThat(byKind).containsExactlyInAnyOrderEntriesOf(kinds(analysisId));
    }

    @Test
    void 기준_브랜치가_없으면_변경_없이_완료하고_경고를_남긴다() {
        // 저장소 여러 개 중 하나가 기준 브랜치를 못 찾아도 나머지는 분석해야 하므로 엔진은 경고로 처리한다.
        long id = orchestrator.run(Request.of(project, "no-such-branch"));
        assertThat(analyses.find(id).orElseThrow().status()).isEqualTo(Status.COMPLETED);
        assertThat(jdbc.queryForObject("SELECT warnings::text FROM analysis WHERE id = ?", String.class, id))
                .contains("no-such-branch");
        assertThat(count("impact_node WHERE analysis_id = ?", id)).isZero();
    }

    @Test
    void 실패한_분석은_원인과_함께_FAILED_로_남는다() {
        long failed = orchestrator.run(Request.of(workDir.resolve("no-such-folder"), "HEAD~1"));
        var row = analyses.find(failed).orElseThrow();
        assertThat(row.status()).isEqualTo(Status.FAILED);
        assertThat(row.errorMessage()).isNotBlank();
        assertThat(row.snapshotId()).isNull();
        assertThat(count("changed_file WHERE analysis_id = ?", failed)).isZero();
    }

    private Map<String, Long> kinds(long id) {
        return jdbc.queryForList("SELECT kind, count(*) AS n FROM impact_node WHERE analysis_id = ? GROUP BY kind", id)
                .stream().collect(Collectors.toMap(r -> (String) r.get("kind"), r -> ((Number) r.get("n")).longValue()));
    }

    private long count(String fromWhere, Object... args) {
        return jdbc.queryForObject("SELECT count(*) FROM " + fromWhere, Long.class, args);
    }
}
