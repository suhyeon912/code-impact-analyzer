package com.gradproject.impact.engine;

import com.gradproject.impact.engine.impact.ImpactResult;
import com.gradproject.impact.engine.impact.ImpactResult.Kind;
import com.gradproject.impact.engine.impact.PropagationConfig;
import com.gradproject.impact.engine.vcs.ChangeSet;
import org.eclipse.jgit.api.Git;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;
import org.junit.jupiter.api.io.TempDir;

import java.nio.file.Path;
import java.util.List;
import java.util.Map;
import java.util.stream.Collectors;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.within;

/**
 * 검증용 예제(fixtures/sample-project.bundle) 전 구간 회귀 테스트.
 *
 * <p>두 번째 커밋은 메서드 본문 1줄 수정, 필드 추가, import 추가를 한 번에 담고 있다.
 * 기대값은 fixtures/README.md 와 테스트 결과서 TC-01 ~ TC-06 의 실측치이며,
 * 숫자가 달라지면 추출·매핑·전파 규칙 중 하나가 바뀐 것이다.
 */
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class FixtureRegressionTest {

    @TempDir
    static Path workDir;

    static ProjectAnalyzer.Result result;
    static ProjectAnalyzer.Result control;

    @BeforeAll
    static void analyzeFixture() throws Exception {
        Path project = workDir.resolve("sample-project");
        try (Git ignored = Git.cloneRepository()
                .setURI(Path.of("fixtures", "sample-project.bundle").toAbsolutePath().toString())
                .setDirectory(project.toFile())
                .call()) {
            // 번들에서 작업 트리를 복원한다. 원본 fixtures/sample-project 는 건드리지 않는다.
        }
        Path ts = Path.of("ts-analyzer", "index.js").toAbsolutePath();
        result = ProjectAnalyzer.analyze(project, ts, "HEAD~1", null, PropagationConfig.defaults(), null);
        control = ProjectAnalyzer.analyze(project, ts, "HEAD~1", null,
                PropagationConfig.defaults().withoutDataCoupling(), null);
    }

    @Nested
    class 그래프_생성 {
        @Test
        void 파싱_실패_없이_호출_타입을_모두_해석한다() {
            AnalysisStats s = result.stats();
            assertThat(s.filesFailed).isZero();
            assertThat(s.unresolved).isZero();
            assertThat(s.getResolutionRate()).isEqualTo(1.0);
        }

        @Test
        void endpoint_SQL_테이블이_연결된다() {
            AnalysisStats s = result.stats();
            assertThat(s.endpoints).isEqualTo(2);
            assertThat(s.endpointUnresolvedPaths).isZero();
            assertThat(s.getMapperLinkRate()).isEqualTo(1.0);
            assertThat(s.getSqlParseRate()).isEqualTo(1.0);
            assertThat(s.includeUnresolved).isZero();
            assertThat(s.tables).isEqualTo(2);
        }

        @Test
        void 그래프_규모가_기준값과_같다() {
            assertThat(result.graph().nodeCount()).isEqualTo(43);
            assertThat(result.graph().edgeCount()).isEqualTo(57);
        }
    }

    @Nested
    class 변경_심볼_식별 {
        @Test
        void 변경_파일_3개_변경_심볼_7개() {
            assertThat(result.changes().files()).hasSize(3);
            assertThat(result.changes().symbols()).hasSize(7);
        }

        @Test
        void 세_갈래_규칙대로_귀속된다() {
            Map<String, Long> byReason = result.changes().symbols().stream()
                    .collect(Collectors.groupingBy(ChangeSet.ChangedSymbol::reason, Collectors.counting()));
            assertThat(byReason).containsEntry("line-overlap", 1L).containsEntry("class-structure", 6L);

            assertThat(result.changes().symbols())
                    .filteredOn(sym -> sym.reason().equals("line-overlap"))
                    .extracting(ChangeSet.ChangedSymbol::name).containsExactly("updateMember");
        }

        @Test
        void import_변경은_심볼을_만들지_않는다() {
            assertThat(result.changes().symbols())
                    .extracting(ChangeSet.ChangedSymbol::filePath)
                    .noneMatch(path -> path.endsWith("service/MemberService.java"));
        }
    }

    @Nested
    class 영향_전파 {
        @Test
        void 세_방향의_결과_건수가_기준값과_같다() {
            ImpactResult impact = result.impact();
            assertThat(impact.ofKind(Kind.CHANGED)).hasSize(7);
            assertThat(impact.ofKind(Kind.CODE_IMPACT)).hasSize(4);
            assertThat(impact.ofKind(Kind.DATA_FOOTPRINT)).hasSize(2);
            assertThat(impact.ofKind(Kind.DATA_COUPLED)).hasSize(10);
        }

        @Test
        void 코드로_연결되지_않은_로그인_기능에_도달한다() {
            assertThat(result.impact().ofKind(Kind.DATA_COUPLED))
                    .extracting(ImpactResult.Impacted::name)
                    .contains("login", "findByLoginId");
            assertThat(result.impact().ofKind(Kind.CODE_IMPACT))
                    .extracting(ImpactResult.Impacted::name)
                    .doesNotContain("login");
        }

        @Test
        void 데이터_결합_대상은_공유_테이블을_거치는_전_구간_경로를_가진다() {
            ImpactResult.Impacted sql = result.impact().ofKind(Kind.DATA_COUPLED).stream()
                    .filter(n -> n.nodeType().equals("SQL") && n.name().equals("findByLoginId"))
                    .findFirst().orElseThrow();
            List<String> relations = sql.evidencePath().stream().map(ImpactResult.Step::relation).toList();
            assertThat(relations.get(0)).isEqualTo("CHANGED");
            assertThat(relations).contains("EXECUTES", "WRITES");
            assertThat(sql.evidencePath()).extracting(ImpactResult.Step::nodeName).contains("PT_MEMBER");
        }

        @Test
        void 데이터_발자국도_변경_지점에서_시작하는_경로를_가진다() {
            ImpactResult.Impacted table = result.impact().ofKind(Kind.DATA_FOOTPRINT).stream()
                    .filter(n -> n.name().equals("PT_MEMBER")).findFirst().orElseThrow();
            List<String> relations = table.evidencePath().stream().map(ImpactResult.Step::relation).toList();
            assertThat(relations).containsExactly("CHANGED", "CALLS", "EXECUTES", "WRITES");
            assertThat(table.evidencePath().get(0).nodeName()).isEqualTo("updateMember");
        }

        @Test
        void 모든_결과에_증거_경로가_있다() {
            assertThat(result.impact().nodes()).allSatisfy(n -> assertThat(n.evidencePath()).isNotEmpty());
            assertThat(control.impact().nodes()).allSatisfy(n -> assertThat(n.evidencePath()).isNotEmpty());
        }

        @Test
        void 모든_영향_노드의_신뢰도는_임계값_이상이다() {
            assertThat(result.impact().nodes())
                    .allSatisfy(n -> assertThat(n.confidence()).isGreaterThanOrEqualTo(0.15));
        }
    }

    @Nested
    class 대조군 {
        @Test
        void 데이터_결합을_끄면_해당_결과만_0건이_된다() {
            assertThat(control.impact().ofKind(Kind.DATA_COUPLED)).isEmpty();
            assertThat(control.impact().ofKind(Kind.CODE_IMPACT)).hasSize(4);
            assertThat(control.impact().ofKind(Kind.DATA_FOOTPRINT)).hasSize(2);
        }
    }

    @Nested
    class 위험도와_테스트_지원 {
        @Test
        void 위험도_총점과_등급() {
            assertThat(result.risk().level()).isEqualTo("MEDIUM");
            assertThat(result.risk().total()).isCloseTo(36.6, within(0.05));
            assertThat(result.risk().subScores()).hasSize(5);
            assertThat(control.risk().total()).isCloseTo(30.6, within(0.05));
        }

        @Test
        void 재실행_테스트와_체크리스트() {
            var ts = result.testSupport();
            assertThat(ts.projectHasTests()).isTrue();
            assertThat(ts.existingTests()).singleElement()
                    .satisfies(t -> {
                        assertThat(t.name()).isEqualTo("updateMember_success");
                        assertThat(t.grade()).isEqualTo("필수");
                    });
            assertThat(ts.gaps()).hasSize(18);
            assertThat(ts.scenarios()).hasSize(4);
            assertThat(control.testSupport().scenarios()).hasSize(3);
        }
    }
}
