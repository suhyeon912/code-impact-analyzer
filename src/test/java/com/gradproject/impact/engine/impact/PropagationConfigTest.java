package com.gradproject.impact.engine.impact;

import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/** 설정 검증. 테스트 결과서 TC-05 의 회귀 기준. */
class PropagationConfigTest {

    @Test
    void 기본값은_τ가_κ보다_작다() {
        PropagationConfig config = PropagationConfig.defaults();
        assertThat(config.confidenceThreshold()).isLessThan(config.dataCouplingFactor());
    }

    @Test
    void 데이터_결합이_켜진_상태에서_τ가_κ_이상이면_거부한다() {
        assertThatThrownBy(() -> PropagationConfig.defaults().withThreshold(0.60))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("데이터 결합 계수");
        assertThatThrownBy(() -> PropagationConfig.defaults().withThreshold(0.75))
                .isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    void τ가_κ보다_작으면_허용한다() {
        assertThatCode(() -> PropagationConfig.defaults().withThreshold(0.55)).doesNotThrowAnyException();
    }

    @Test
    void 대조군은_임계값_제약을_받지_않는다() {
        PropagationConfig control = PropagationConfig.defaults().withoutDataCoupling().withThreshold(0.60);
        assertThat(control.enableDataCoupling()).isFalse();
        assertThat(control.confidenceThreshold()).isEqualTo(0.60);
    }

    @Test
    void fan_in_페널티는_기준을_넘을_때만_적용된다() {
        PropagationConfig config = PropagationConfig.defaults();
        assertThat(config.fanInPenalty(30)).isEqualTo(1.0);
        assertThat(config.fanInPenalty(60)).isEqualTo(0.5);
    }
}
