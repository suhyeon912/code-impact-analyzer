package com.gradproject.impact.engine.impact;

import com.gradproject.impact.engine.graph.GraphModel;
import com.gradproject.impact.engine.graph.NodeType;
import com.gradproject.impact.engine.graph.RelationType;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import java.util.List;
import java.util.Set;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 컬럼 수준 데이터 결합. 변경이 바꾼 컬럼을 읽는 SQL 만 결합하고,
 * 같은 테이블이라도 다른 컬럼만 쓰는 SQL 은 뺀다. 문서 06-impact-algorithm.md 6.6.1.
 */
class ColumnCouplingTest {

    private GraphModel graph;

    @BeforeEach
    void setUp() {
        graph = new GraphModel();
        node("method:Service.update", NodeType.METHOD);
        node("sql:update", NodeType.SQL);
        node("table:PT_MEMBER", NodeType.TABLE);
        node("sql:selectName", NodeType.SQL);
        node("sql:selectUse", NodeType.SQL);
        node("sql:selectAll", NodeType.SQL);
        node("sql:unknown", NodeType.SQL);
        node("method:Mapper.selectName", NodeType.METHOD);
        node("method:Mapper.selectUse", NodeType.METHOD);

        graph.addEdge(GraphModel.Edge.of("method:Service.update", "sql:update", RelationType.EXECUTES, 1.0));
        graph.addEdge(GraphModel.Edge.of("sql:update", "table:PT_MEMBER", RelationType.WRITES, 1.0)
                .evidence("columns", List.of("MEMBER_NM", "MEMBER_ID"))
                .evidence("writeColumns", List.of("MEMBER_NM")));
        read("sql:selectName", List.of("MEMBER_ID", "MEMBER_NM"));
        read("sql:selectUse", List.of("MEMBER_ID", "USE_YN"));
        read("sql:selectAll", List.of("*"));
        read("sql:unknown", null);
        graph.addEdge(GraphModel.Edge.of("method:Mapper.selectName", "sql:selectName", RelationType.EXECUTES, 1.0));
        graph.addEdge(GraphModel.Edge.of("method:Mapper.selectUse", "sql:selectUse", RelationType.EXECUTES, 1.0));
    }

    @Test
    void 바뀐_컬럼을_읽는_SQL_만_결합한다() {
        ImpactResult r = run(PropagationConfig.defaults());
        assertThat(coupled(r)).contains("sql:selectName", "sql:selectAll", "sql:unknown", "method:Mapper.selectName")
                .doesNotContain("sql:selectUse", "method:Mapper.selectUse");
        assertThat(r.stats().columnFiltered).isEqualTo(1);
    }

    @Test
    void 끄면_테이블_단위로_모두_결합한다() {
        ImpactResult r = run(PropagationConfig.defaults().withColumnCoupling(false));
        assertThat(coupled(r)).contains("sql:selectName", "sql:selectUse", "method:Mapper.selectUse");
        assertThat(r.stats().columnFiltered).isZero();
    }

    @Test
    void 쓰기_컬럼을_모르면_테이블_단위로_결합한다() {
        graph = new GraphModel();
        node("method:Service.update", NodeType.METHOD);
        node("sql:update", NodeType.SQL);
        node("table:PT_MEMBER", NodeType.TABLE);
        node("sql:selectUse", NodeType.SQL);
        graph.addEdge(GraphModel.Edge.of("method:Service.update", "sql:update", RelationType.EXECUTES, 1.0));
        graph.addEdge(GraphModel.Edge.of("sql:update", "table:PT_MEMBER", RelationType.WRITES, 0.6));
        read("sql:selectUse", List.of("USE_YN"));
        assertThat(coupled(run(PropagationConfig.defaults()))).contains("sql:selectUse");
    }

    private ImpactResult run(PropagationConfig config) {
        return new ImpactPropagator(new GraphIndex(graph), config).analyze(Set.of("method:Service.update"));
    }

    private static List<String> coupled(ImpactResult r) {
        return r.nodes().stream().filter(n -> n.kind() == ImpactResult.Kind.DATA_COUPLED)
                .map(ImpactResult.Impacted::nodeKey).toList();
    }

    private void node(String key, NodeType type) {
        graph.addNode(GraphModel.Node.of(key, type, key, key));
    }

    private void read(String sql, List<String> columns) {
        GraphModel.Edge e = GraphModel.Edge.of(sql, "table:PT_MEMBER", RelationType.READS, 1.0);
        if (columns != null) e.evidence("columns", columns);
        graph.addEdge(e);
    }
}
