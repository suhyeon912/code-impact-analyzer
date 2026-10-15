package com.gradproject.impact.engine.graph;

/**
 * 엣지 종류. 방향은 항상 "의존하는 쪽 → 의존되는 쪽" 이며,
 * 영향은 이 방향의 역방향으로 전파된다. 문서 05-graph-model.md 5.2 참조.
 */
public enum RelationType {

    CONTAINS(0.0),
    IMPORTS(0.0),
    IMPLEMENTS(0.90),
    EXTENDS(0.85),
    CALLS(0.95),
    REQUESTS(0.90),
    HANDLES(1.00),
    EXECUTES(1.00),
    READS(0.60),
    WRITES(0.60),
    RENDERS(1.00),
    TESTS(0.0);

    /** 역방향 전파 시 기본 가중치. 0 이면 전파하지 않는다. */
    private final double propagationWeight;

    RelationType(double propagationWeight) {
        this.propagationWeight = propagationWeight;
    }

    public double propagationWeight() {
        return propagationWeight;
    }

    public boolean propagates() {
        return propagationWeight > 0.0;
    }
}
