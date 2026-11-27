package com.gradproject.impact.engine.impact;

import java.util.List;
import java.util.Map;

/** 영향 분석 결과. */
public record ImpactResult(List<Impacted> nodes, Stats stats) {

    public List<Impacted> ofKind(Kind kind) {
        return nodes.stream().filter(n -> n.kind() == kind).toList();
    }

    /**
     * 영향 종류. 문서 01-scope.md 1.3 의 방향 구분에 대응한다.
     *
     * <ul>
     *   <li>{@code CHANGED} — 직접 변경된 심볼</li>
     *   <li>{@code CODE_IMPACT} — 역방향. 이 변경으로 동작이 달라질 수 있는 코드. 재테스트 대상</li>
     *   <li>{@code DATA_FOOTPRINT} — 정방향. 이 코드가 읽고 쓰는 SQL·테이블</li>
     *   <li>{@code DATA_COUPLED} — 같은 테이블을 쓰기 때문에 깨질 수 있는 다른 기능</li>
     * </ul>
     */
    public enum Kind { CHANGED, CODE_IMPACT, DATA_FOOTPRINT, DATA_COUPLED }

    /** 증거 경로의 한 걸음. */
    public record Step(String nodeKey, String nodeName, String nodeType,
                       String relation, double confidence) {
    }

    public record Impacted(String nodeKey, String name, String nodeType, String filePath,
                           Kind kind, double confidence, int depth, List<Step> evidencePath) {
    }

    /** 결과 요약. 실험 표에 그대로 쓴다. */
    public static final class Stats {
        public int seeds;
        public int codeImpact;
        public int dataFootprint;
        public int dataCoupled;
        public int writtenTables;
        public int coupledSqlStatements;
        /** 같은 테이블을 쓰지만 변경된 컬럼을 읽지 않아 결합에서 뺀 SQL 수 (컬럼 수준 결합). */
        public int columnFiltered;
        public int maxDepth;
        public boolean truncated;
        public long elapsedMs;
        /** 종류별 신뢰도 가중 합. Risk Score 의 입력이 된다. */
        public Map<Kind, Double> weightedCount = new java.util.EnumMap<>(Kind.class);

        public int total() {
            return seeds + codeImpact + dataFootprint + dataCoupled;
        }
    }
}
