package com.gradproject.impact.repository;

import com.gradproject.impact.engine.graph.GraphModel;
import com.gradproject.impact.engine.graph.NodeType;
import com.gradproject.impact.engine.graph.RelationType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;

/**
 * 의존 그래프 스냅샷. 문서 05-graph-model.md 5.6 — 그래프는 커밋의 함수이므로
 * 같은 커밋 묶음(source_key)이면 다시 저장하지 않고 기존 스냅샷을 쓴다.
 */
@Repository
public class GraphStore {

    /** 대량 삽입 묶음 크기. reWriteBatchedInserts 와 함께 왕복 횟수를 줄인다. */
    private static final int BATCH = 1000;

    /**
     * @param nodeIds      node_key → graph_node.id. 결과 저장에서 FK 로 쓴다
     * @param skippedEdges 양 끝 노드 중 하나가 그래프에 없어 저장하지 못한 엣지 수
     * @param reused       기존 스냅샷을 재사용했는지
     */
    public record Snapshot(long id, Map<String, Long> nodeIds, int skippedEdges, boolean reused) {
    }

    private final JdbcTemplate jdbc;
    private final Json json;

    public GraphStore(JdbcTemplate jdbc, Json json) {
        this.jdbc = jdbc;
        this.json = json;
    }

    public Optional<Long> findSnapshot(long projectId, String sourceKey) {
        if (sourceKey == null) return Optional.empty();
        return jdbc.query("SELECT id FROM graph_snapshot WHERE project_id = ? AND source_key = ?",
                (rs, i) -> rs.getLong(1), projectId, sourceKey).stream().findFirst();
    }

    /** source_key 가 같은 스냅샷이 있으면 재사용하고, 없으면 노드·엣지를 새로 저장한다. */
    public Snapshot saveOrReuse(long projectId, String sourceKey, GraphModel graph) {
        Optional<Long> existing = findSnapshot(projectId, sourceKey);
        if (existing.isPresent()) {
            return new Snapshot(existing.get(), nodeIds(existing.get()), 0, true);
        }
        return save(projectId, sourceKey, graph);
    }

    public Snapshot save(long projectId, String sourceKey, GraphModel graph) {
        int unknown = graph.nodesOfType(NodeType.UNKNOWN).size();
        long snapshotId = jdbc.queryForObject("""
                INSERT INTO graph_snapshot(project_id, source_key, node_count, edge_count, unknown_count)
                VALUES (?, ?, ?, ?, ?) RETURNING id""", Long.class,
                projectId, sourceKey, graph.nodeCount(), graph.edgeCount(), unknown);

        List<Object[]> nodeRows = new ArrayList<>(graph.nodeCount());
        for (GraphModel.Node n : graph.nodes()) {
            nodeRows.add(new Object[]{
                    snapshotId, n.key(), n.type().name(), n.name(), n.qualifiedName(), n.filePath(),
                    n.startLine(), n.endLine(), intMeta(n, "fanIn"), intMeta(n, "fanOut"), json.write(n.metadata())});
        }
        batch("""
                INSERT INTO graph_node(snapshot_id, node_key, type, name, qualified_name, file_path,
                                       start_line, end_line, fan_in, fan_out, metadata)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?::jsonb)""", nodeRows);

        Map<String, Long> ids = nodeIds(snapshotId);
        List<Object[]> edgeRows = new ArrayList<>(graph.edgeCount());
        int skipped = 0;
        for (GraphModel.Edge e : graph.edges()) {
            Long source = ids.get(e.source()), target = ids.get(e.target());
            if (source == null || target == null) {
                skipped++;
                continue;
            }
            edgeRows.add(new Object[]{snapshotId, source, target, e.relation().name(), e.confidence(),
                    json.write(e.evidence())});
        }
        batch("""
                INSERT INTO graph_edge(snapshot_id, source_node_id, target_node_id, relation_type, confidence, evidence)
                VALUES (?, ?, ?, ?, ?, ?::jsonb)""", edgeRows);
        if (skipped > 0) {
            jdbc.update("UPDATE graph_snapshot SET edge_count = ? WHERE id = ?", edgeRows.size(), snapshotId);
        }
        return new Snapshot(snapshotId, ids, skipped, false);
    }

    public Map<String, Long> nodeIds(long snapshotId) {
        Map<String, Long> ids = new HashMap<>();
        jdbc.query("SELECT id, node_key FROM graph_node WHERE snapshot_id = ?",
                rs -> {
                    ids.put(rs.getString("node_key"), rs.getLong("id"));
                }, snapshotId);
        return ids;
    }

    /** 저장한 스냅샷을 엔진 그래프로 되돌린다. 파싱 없이 전파만 다시 돌릴 때 쓴다. */
    public GraphModel load(long snapshotId) {
        GraphModel graph = new GraphModel();
        jdbc.query("""
                SELECT node_key, type, name, qualified_name, file_path, start_line, end_line, metadata::text AS metadata
                  FROM graph_node WHERE snapshot_id = ? ORDER BY id""",
                rs -> {
                    graph.addNode(new GraphModel.Node(
                            rs.getString("node_key"), NodeType.valueOf(rs.getString("type")),
                            rs.getString("name"), rs.getString("qualified_name"), rs.getString("file_path"),
                            (Integer) rs.getObject("start_line"), (Integer) rs.getObject("end_line"),
                            json.readMap(rs.getString("metadata"))));
                }, snapshotId);
        jdbc.query("""
                SELECT s.node_key AS source, t.node_key AS target, e.relation_type, e.confidence, e.evidence::text AS evidence
                  FROM graph_edge e
                  JOIN graph_node s ON s.id = e.source_node_id
                  JOIN graph_node t ON t.id = e.target_node_id
                 WHERE e.snapshot_id = ? ORDER BY e.id""",
                rs -> {
                    graph.addEdge(new GraphModel.Edge(
                            rs.getString("source"), rs.getString("target"),
                            RelationType.valueOf(rs.getString("relation_type")), rs.getDouble("confidence"),
                            json.readMap(rs.getString("evidence"))));
                }, snapshotId);
        return graph;
    }

    private void batch(String sql, List<Object[]> rows) {
        for (int from = 0; from < rows.size(); from += BATCH) {
            jdbc.batchUpdate(sql, rows.subList(from, Math.min(rows.size(), from + BATCH)));
        }
    }

    private static int intMeta(GraphModel.Node n, String key) {
        Object v = n.metadata().get(key);
        return v instanceof Number num ? num.intValue() : 0;
    }
}
