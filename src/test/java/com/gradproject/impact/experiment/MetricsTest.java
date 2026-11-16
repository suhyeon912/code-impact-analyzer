package com.gradproject.impact.experiment;

import org.junit.jupiter.api.Test;

import java.util.List;
import java.util.Set;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.within;

/** 정확도 실험의 지표 계산 (문서 12.4) 과 Wilcoxon 검정 (12.5). */
class MetricsTest {

    @Test
    void 파일_단위_정밀도_재현율_F1() {
        Metrics.Score s = Metrics.Score.of(Set.of("a", "b", "c", "d"), Set.of("a", "b", "x"));
        assertThat(s.tp()).isEqualTo(2);
        assertThat(s.fp()).isEqualTo(2);
        assertThat(s.fn()).isEqualTo(1);
        assertThat(s.precision()).isEqualTo(0.5);
        assertThat(s.recall()).isCloseTo(2.0 / 3, within(1e-9));
        assertThat(s.f1()).isCloseTo(4.0 / 7, within(1e-9));
    }

    @Test
    void 예측이_없으면_정밀도는_정의되지_않고_F1은_0() {
        Metrics.Score s = Metrics.Score.of(Set.of(), Set.of("a"));
        assertThat(s.precision()).isNaN();
        assertThat(s.f1()).isZero();
    }

    @Test
    void 집계는_micro와_macro를_함께_낸다() {
        Metrics.Summary sum = Metrics.Summary.of(List.of(
                Metrics.Score.of(Set.of("a"), Set.of("a")),            // P 1, R 1
                Metrics.Score.of(Set.of(), Set.of("b", "c"))));        // P 없음, R 0
        assertThat(sum.microP()).isEqualTo(1.0);
        assertThat(sum.microR()).isCloseTo(1.0 / 3, within(1e-9));
        assertThat(sum.macroP()).isEqualTo(1.0);
        assertThat(sum.macroPN()).isEqualTo(1);
        assertThat(sum.macroR()).isEqualTo(0.5);
        assertThat(sum.macroF1()).isEqualTo(0.5);
    }

    @Test
    void Wilcoxon_차이가_없으면_p는_1() {
        Metrics.Wilcoxon w = Metrics.wilcoxon(List.of(0.1, 0.2, 0.3), List.of(0.1, 0.2, 0.3));
        assertThat(w.n()).isZero();
        assertThat(w.p()).isEqualTo(1.0);
    }

    @Test
    void Wilcoxon_순위합과_정규근사() {
        // 차이 +1 +2 +3 +4 −5 → 순위 1 2 3 4 5, W+ = 10, W- = 5
        Metrics.Wilcoxon w = Metrics.wilcoxon(List.of(0.0, 0.0, 0.0, 0.0, 5.0), List.of(1.0, 2.0, 3.0, 4.0, 0.0));
        assertThat(w.wPlus()).isEqualTo(10.0);
        assertThat(w.wMinus()).isEqualTo(5.0);
        // 평균 7.5, 표준편차 sqrt(5·6·11/24) = 3.708 → z = 0.674, p ≈ 0.500
        assertThat(w.z()).isCloseTo(0.674, within(1e-3));
        assertThat(w.p()).isCloseTo(0.500, within(1e-3));
    }

    @Test
    void 동점은_평균_순위() {
        // |차이| 1 1 2 → 순위 1.5 1.5 3, 모두 양수 → W+ = 6
        Metrics.Wilcoxon w = Metrics.wilcoxon(List.of(0.0, 0.0, 0.0), List.of(1.0, 1.0, 2.0));
        assertThat(w.wPlus()).isEqualTo(6.0);
    }

    @Test
    void 커밋_메시지_키워드_제외() {
        assertThat(CommitMiner.excludedMessage("fix: 오타 수정")).isTrue();
        assertThat(CommitMiner.excludedMessage("Revert \"feat\"")).isTrue();
        assertThat(CommitMiner.excludedMessage("feat: 현장 목록 조회 추가")).isFalse();
    }
}
