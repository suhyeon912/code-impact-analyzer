package com.gradproject.impact.experiment;

import com.gradproject.impact.engine.risk.RiskScore;
import org.junit.jupiter.api.Test;

import java.util.List;
import java.util.Set;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.within;

/** E3 순위 강건성 계산 (문서 07-risk-score.md 7.6). */
class RiskRobustnessTest {

    @Test
    void 순위는_동점에_평균을_준다() {
        assertThat(RiskRobustness.ranks(new double[]{10, 30, 20, 20})).containsExactly(1, 4, 2.5, 2.5);
    }

    @Test
    void Spearman_같은_순서면_1_반대면_마이너스1() {
        double[] a = {1, 2, 3, 4};
        assertThat(RiskRobustness.spearman(a, new double[]{10, 20, 30, 40})).isCloseTo(1.0, within(1e-9));
        assertThat(RiskRobustness.spearman(a, new double[]{4, 3, 2, 1})).isCloseTo(-1.0, within(1e-9));
    }

    @Test
    void 상위_집합과_Jaccard() {
        assertThat(RiskRobustness.top(new double[]{5, 1, 9, 7}, 2)).containsExactlyInAnyOrder(2, 3);
        assertThat(RiskRobustness.jaccard(Set.of(1, 2), Set.of(2, 3))).isCloseTo(1.0 / 3, within(1e-9));
    }

    @Test
    void 하위_점수가_한_종류만_다르면_가중치를_흔들어도_순위가_그대로다() {
        List<List<RiskScore.SubScore>> commits = List.of(
                subs(10), subs(40), subs(70), subs(20), subs(90), subs(55));
        RiskRobustness.Result r = RiskRobustness.run(commits, 200, 0.30, 1L);
        assertThat(r.rhoMedian()).isEqualTo(1.0);
        assertThat(r.rhoMin()).isEqualTo(1.0);
        assertThat(r.jaccardMedian()).isEqualTo(1.0);
    }

    /** dependency 만 커밋마다 다르고 나머지는 같은 값. */
    private static List<RiskScore.SubScore> subs(double dependency) {
        return List.of(
                new RiskScore.SubScore("change", 50, true, ""),
                new RiskScore.SubScore("dependency", dependency, true, ""),
                new RiskScore.SubScore("data", 30, true, ""),
                new RiskScore.SubScore("api", 20, true, ""),
                new RiskScore.SubScore("test", 0, false, ""));
    }
}
