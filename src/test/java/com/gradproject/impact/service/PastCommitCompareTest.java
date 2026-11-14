package com.gradproject.impact.service;

import com.gradproject.impact.PostgresTestBase;
import com.gradproject.impact.engine.impact.PropagationConfig;
import com.gradproject.impact.repository.AnalysisStore;
import com.gradproject.impact.service.AnalysisOrchestrator.Request;
import org.eclipse.jgit.api.Git;
import org.eclipse.jgit.lib.PersonIdent;
import org.eclipse.jgit.revwalk.RevCommit;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Map;
import java.util.stream.Collectors;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 과거 커밋끼리 비교 (12주차). 검증용 예제에 커밋을 하나 더 쌓은 뒤
 * "초기 커밋 → 두 번째 커밋" 을 비교하면, 두 번째 커밋을 체크아웃해 분석한 기준값과 같아야 한다.
 * 사용자의 작업 폴더(HEAD = 세 번째 커밋)는 바뀌지 않아야 한다.
 */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.NONE)
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class PastCommitCompareTest extends PostgresTestBase {

    @TempDir
    static Path workDir;

    @Autowired AnalysisOrchestrator orchestrator;
    @Autowired AnalysisStore analyses;
    @Autowired JdbcTemplate jdbc;

    Path project;
    String first, second, third;
    long id;

    @BeforeAll
    void stackCommitAndAnalyzePast() throws Exception {
        project = cloneFixture(workDir);
        try (Git git = Git.open(project.toFile())) {
            second = git.getRepository().resolve("HEAD").getName();
            first = git.getRepository().resolve("HEAD~1").getName();
            Files.writeString(project.resolve("NOTE.md"), "세 번째 커밋 : 분석과 관계없는 문서\n");
            git.add().addFilepattern("NOTE.md").call();
            PersonIdent who = new PersonIdent("test", "test@example.com");
            RevCommit c = git.commit().setMessage("문서 추가").setAuthor(who).setCommitter(who).call();
            third = c.getName();
        }
        assertThat(CommitCheckout.needed(project, second)).isTrue();
        id = orchestrator.run(new Request(project, null, first, second, PropagationConfig.defaults(), null));
    }

    @Test
    void 과거_두_커밋을_비교해도_기준값과_같다() {
        assertThat(analyses.find(id).orElseThrow().status()).isEqualTo(AnalysisStore.Status.COMPLETED);
        assertThat(count("changed_file WHERE analysis_id = ?", id)).isEqualTo(3);
        assertThat(count("changed_symbol WHERE analysis_id = ?", id)).isEqualTo(7);
        Map<String, Long> kinds = jdbc.queryForList(
                        "SELECT kind, count(*) AS n FROM impact_node WHERE analysis_id = ? GROUP BY kind", id).stream()
                .collect(Collectors.toMap(r -> (String) r.get("kind"), r -> ((Number) r.get("n")).longValue()));
        assertThat(kinds).containsExactlyInAnyOrderEntriesOf(Map.of(
                "CHANGED", 7L, "CODE_IMPACT", 4L, "DATA_FOOTPRINT", 2L, "DATA_COUPLED", 10L));
    }

    @Test
    void 저장소_정보는_원래_폴더와_비교한_커밋을_가리킨다() {
        Map<String, Object> repo = jdbc.queryForMap("""
                SELECT r.workspace_path, ar.base_sha, ar.compare_sha, ar.compare_ref
                  FROM analysis_repository ar JOIN repository r ON r.id = ar.repository_id
                 WHERE ar.analysis_id = ?""", id);
        assertThat((String) repo.get("workspace_path")).isEqualTo(project.toString().replace('\\', '/'));
        assertThat(repo.get("compare_sha")).isEqualTo(second);
        assertThat(repo.get("base_sha")).isEqualTo(first);
        assertThat(repo.get("compare_ref")).isEqualTo(second);
    }

    @Test
    void 사용자의_작업_폴더는_그대로다() throws Exception {
        try (Git git = Git.open(project.toFile())) {
            assertThat(git.getRepository().resolve("HEAD").getName()).isEqualTo(third);
            assertThat(git.status().call().isClean()).isTrue();
        }
        assertThat(Files.exists(project.resolve("NOTE.md"))).isTrue();
    }

    private long count(String fromWhere, Object... args) {
        return jdbc.queryForObject("SELECT count(*) FROM " + fromWhere, Long.class, args);
    }
}
