package com.gradproject.impact.engine.impact;

/**
 * 영향 전파 파라미터. 문서 06-impact-algorithm.md 6.9 참조.
 *
 * @param confidenceThreshold 이 값 미만이면 더 전파하지 않는다 (τ)
 * @param fanInThreshold      이 값을 넘는 fan-in 부터 페널티를 준다 (θ)
 * @param dataCouplingFactor  Phase C 시작 감쇠 (κ)
 * @param maxImpactNodes      안전 상한
 * @param enableDataCoupling  Phase C 활성화. 비교 실험의 대조군 스위치
 * @param maxCoupledSql       Phase C 재전파 대상 SQL 상한. 안전 밸브일 뿐이며,
 *                            실제 걸러내기는 confidence 임계값과 fan-in 페널티가 한다.
 *                            낮게 잡으면 신뢰도가 동률일 때 임의로 잘려 나가는데,
 *                            하필 가장 가치 있는 교차 서비스 대상이 사라진다 (실측 확인).
 * @param columnCoupling      컬럼 수준 데이터 결합. 켜면 변경이 쓴 컬럼을 실제로 읽는 SQL 만 결합한다.
 *                            컬럼을 모르는 SQL(정규식 fallback 등)과 INSERT · DELETE 는 테이블 단위로 결합한다
 */
public record PropagationConfig(double confidenceThreshold,
                                int fanInThreshold,
                                double dataCouplingFactor,
                                int maxImpactNodes,
                                boolean enableDataCoupling,
                                int maxCoupledSql,
                                boolean columnCoupling) {

    /**
     * Phase C 의 시작 신뢰도 상한이 κ × 1.0 이므로 τ ≥ κ 이면 데이터 결합 결과가 통째로 0 이 된다.
     * 정밀도를 올리려고 τ 를 높이다 핵심 기능을 조용히 끄는 일을 막는다. 문서 6.9.1.
     * 대조군(데이터 결합 끔)은 이 제약과 무관하다.
     */
    public PropagationConfig {
        if (enableDataCoupling && confidenceThreshold >= dataCouplingFactor) {
            throw new IllegalArgumentException(String.format(java.util.Locale.ROOT,
                    "신뢰도 임계값 τ(%.2f)가 데이터 결합 계수 κ(%.2f) 이상이면 데이터 결합 단계가 꺼집니다. "
                            + "τ 를 κ 보다 낮추거나, 데이터 결합을 끈 대조군 실행임을 명시하십시오.",
                    confidenceThreshold, dataCouplingFactor));
        }
    }

    /** 컬럼 수준 결합을 켠 기본 설정으로 만든다. */
    public PropagationConfig(double confidenceThreshold, int fanInThreshold, double dataCouplingFactor,
                             int maxImpactNodes, boolean enableDataCoupling, int maxCoupledSql) {
        this(confidenceThreshold, fanInThreshold, dataCouplingFactor, maxImpactNodes,
                enableDataCoupling, maxCoupledSql, true);
    }

    public static PropagationConfig defaults() {
        return new PropagationConfig(0.15, 30, 0.60, 2000, true, 300, true);
    }

    /** 코드 호출만 사용하는 대조군(B2). 문서 12-evaluation.md 12.5 E1. */
    public PropagationConfig withoutDataCoupling() {
        return new PropagationConfig(confidenceThreshold, fanInThreshold, dataCouplingFactor,
                maxImpactNodes, false, maxCoupledSql, columnCoupling);
    }

    public PropagationConfig withThreshold(double threshold) {
        return new PropagationConfig(threshold, fanInThreshold, dataCouplingFactor,
                maxImpactNodes, enableDataCoupling, maxCoupledSql, columnCoupling);
    }

    /** 테이블 단위 결합(이전 방식, 조건 T)과 컬럼 단위 결합(조건 TC)을 비교할 때 쓴다. */
    public PropagationConfig withColumnCoupling(boolean on) {
        return new PropagationConfig(confidenceThreshold, fanInThreshold, dataCouplingFactor,
                maxImpactNodes, enableDataCoupling, maxCoupledSql, on);
    }

    /**
     * fan-in 페널티. 공통 유틸리티처럼 많은 곳에서 쓰이는 노드는
     * 호출자 각각이 실제로 영향받을 확률이 낮다. 문서 6.4.
     */
    public double fanInPenalty(int fanIn) {
        if (fanIn <= fanInThreshold) return 1.0;
        return (double) fanInThreshold / fanIn;
    }
}
