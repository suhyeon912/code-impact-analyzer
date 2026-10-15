package com.gradproject.impact.engine.impact;

import com.gradproject.impact.engine.graph.GraphModel;
import com.gradproject.impact.engine.graph.NodeType;
import com.gradproject.impact.engine.graph.RelationType;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * 탐색용 인접 리스트. 문서 05-graph-model.md 5.6 참조.
 *
 * <p>DB 의 재귀 CTE 로 탐색하면 confidence 곱셈과 noisy-OR 병합을 SQL 로 표현해야 해서
 * 알고리즘을 바꾸기가 사실상 불가능해진다. 스냅샷을 통째로 메모리에 올려 자바 코드로 푼다.
 */
public final class GraphIndex {

    private final GraphModel graph;
    private final Map<String, List<GraphModel.Edge>> outgoing = new LinkedHashMap<>();
    private final Map<String, List<GraphModel.Edge>> incoming = new LinkedHashMap<>();
    /** TABLE 키 → 그 테이블을 건드리는 SQL 엣지 (READS + WRITES) */
    private final Map<String, List<GraphModel.Edge>> tableAccess = new LinkedHashMap<>();
    private final Map<String, Integer> fanIn = new LinkedHashMap<>();

    public GraphIndex(GraphModel graph) {
        this.graph = graph;
        for (GraphModel.Edge edge : graph.edges()) {
            outgoing.computeIfAbsent(edge.source(), k -> new ArrayList<>()).add(edge);
            incoming.computeIfAbsent(edge.target(), k -> new ArrayList<>()).add(edge);

            if (edge.relation() == RelationType.READS || edge.relation() == RelationType.WRITES) {
                tableAccess.computeIfAbsent(edge.target(), k -> new ArrayList<>()).add(edge);
            }
            if (edge.relation().propagates() && edge.confidence() > 0) {
                fanIn.merge(edge.target(), 1, Integer::sum);
            }
        }
    }

    public GraphModel graph() {
        return graph;
    }

    public GraphModel.Node node(String key) {
        return graph.node(key);
    }

    public NodeType typeOf(String key) {
        GraphModel.Node node = graph.node(key);
        return node == null ? null : node.type();
    }

    /** 이 노드가 의존하는 대상들. 정방향 탐색에 쓴다. */
    public List<GraphModel.Edge> outgoing(String key) {
        return outgoing.getOrDefault(key, List.of());
    }

    /** 이 노드에 의존하는 것들. 영향은 이 방향으로 전파된다. */
    public List<GraphModel.Edge> incoming(String key) {
        return incoming.getOrDefault(key, List.of());
    }

    public List<GraphModel.Edge> tableAccess(String tableKey) {
        return tableAccess.getOrDefault(tableKey, List.of());
    }

    public int fanIn(String key) {
        return fanIn.getOrDefault(key, 0);
    }

    /**
     * 전파에 쓰는 엣지 가중치.
     * 추출 단계에서 매긴 confidence 를 그대로 쓴다. 해석 방식(SymbolSolver 0.95 /
     * 휴리스틱 0.80 / 구현체 분배 1/N)이 이미 그 값에 반영돼 있다.
     */
    public static double weight(GraphModel.Edge edge) {
        return edge.relation().propagates() ? edge.confidence() : 0.0;
    }

    /** 독립 원인들을 합친다. 1 - Π(1 - cᵢ). 문서 6.5. */
    public static double noisyOr(List<Double> contributions) {
        double complement = 1.0;
        for (double c : contributions) {
            complement *= (1.0 - Math.max(0.0, Math.min(1.0, c)));
        }
        return 1.0 - complement;
    }
}
