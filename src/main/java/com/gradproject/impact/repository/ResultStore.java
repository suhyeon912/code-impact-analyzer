package com.gradproject.impact.repository;

import com.gradproject.impact.engine.impact.ImpactResult;
import com.gradproject.impact.engine.risk.RiskScore;
import com.gradproject.impact.engine.test.TestSupport;
import com.gradproject.impact.engine.vcs.ChangeSet;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.TreeSet;

/**
 * 분석 한 건의 결과 : 변경사항, 영향 노드, 위험도, 테스트 지원.
 * 노드는 스냅샷의 graph_node.id 로 연결하고, 화면에서 바로 쓰도록 node_key 도 함께 남긴다.
 */
@Repository
public class ResultStore {

    private final JdbcTemplate jdbc;
    private final Json json;

    public ResultStore(JdbcTemplate jdbc, Json json) {
        this.jdbc = jdbc;
        this.json = json;
    }

    // ── 변경사항 ──────────────────────────────────────────────────────

    public void saveChanges(long analysisId, ChangeSet.Result changes, Map<String, Long> nodeIds) {
        Map<String, Long> fileIds = new LinkedHashMap<>();
        for (ChangeSet.ChangedFile f : changes.files()) {
            Map<String, Object> lines = new LinkedHashMap<>();
            lines.put("added", new TreeSet<>(f.addedLines()));
            lines.put("deleted", new TreeSet<>(f.deletedLines()));
            long id = jdbc.queryForObject("""
                    INSERT INTO changed_file(analysis_id, repository, path, old_path, change_type,
                                             added_lines, deleted_lines, hunks)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?::jsonb) RETURNING id""", Long.class,
                    analysisId, f.repository(), f.path(), f.oldPath(), f.changeType().name(),
                    f.addedLines().size(), f.deletedLines().size(), json.write(lines));
            fileIds.put(f.path(), id);
        }
        List<Object[]> rows = new ArrayList<>();
        for (ChangeSet.ChangedSymbol s : changes.symbols()) {
            rows.add(new Object[]{analysisId, fileIds.get(s.filePath()), s.nodeKey(),
                    s.nodeKey() == null ? null : nodeIds.get(s.nodeKey()),
                    s.filePath(), s.name(), s.nodeType(), s.reason(), s.changedLines()});
        }
        jdbc.batchUpdate("""
                INSERT INTO changed_symbol(analysis_id, changed_file_id, node_key, node_id,
                                           file_path, name, node_type, reason, added_lines)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)""", rows);
    }

    // ── 영향 노드 ─────────────────────────────────────────────────────

    public void saveImpact(long analysisId, ImpactResult impact, Map<String, Long> nodeIds) {
        List<Object[]> rows = new ArrayList<>();
        for (ImpactResult.Impacted n : impact.nodes()) {
            Long nodeId = nodeIds.get(n.nodeKey());
            if (nodeId == null) {
                throw new IllegalStateException("영향 노드가 스냅샷에 없음: " + n.nodeKey());
            }
            rows.add(new Object[]{analysisId, nodeId, n.nodeKey(), n.kind().name(), n.confidence(),
                    n.depth(), json.write(n.evidencePath())});
        }
        jdbc.batchUpdate("""
                INSERT INTO impact_node(analysis_id, node_id, node_key, kind, confidence, depth, evidence_path)
                VALUES (?, ?, ?, ?, ?, ?, ?::jsonb)""", rows);
    }

    // ── 위험도 ────────────────────────────────────────────────────────

    public void saveRisk(long analysisId, RiskScore risk) {
        Map<String, Double> sub = new LinkedHashMap<>();
        for (RiskScore.SubScore s : risk.subScores()) {
            sub.put(s.name(), s.measurable() ? s.value() : 0.0);   // 측정 불가 여부는 sub_scores 에 남는다
        }
        jdbc.update("""
                INSERT INTO risk_score(analysis_id, total, level, change_risk, dependency_risk, data_risk,
                                       api_risk, test_risk, weights, contributors, sub_scores)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?::jsonb, ?::jsonb, ?::jsonb)""",
                analysisId, risk.total(), risk.level(),
                sub.getOrDefault("change", 0.0), sub.getOrDefault("dependency", 0.0),
                sub.getOrDefault("data", 0.0), sub.getOrDefault("api", 0.0), sub.getOrDefault("test", 0.0),
                json.write(risk.weights()), json.write(risk.contributors()), json.write(risk.subScores()));
    }

    // ── 테스트 지원 ───────────────────────────────────────────────────

    public void saveTestSupport(long analysisId, TestSupport.Result support, Map<String, Long> nodeIds) {
        List<Object[]> rows = new ArrayList<>();
        for (TestSupport.ExistingTest t : support.existingTests()) {
            rows.add(new Object[]{analysisId, "EXISTING_TEST", nodeIds.get(t.nodeKey()), t.nodeKey(), t.name(),
                    t.priority(), t.grade(),
                    json.write(Map.of("filePath", nullToEmpty(t.filePath()), "coveredNodes", t.coveredNodes()))});
        }
        for (TestSupport.CoverageGap g : support.gaps()) {
            rows.add(new Object[]{analysisId, "COVERAGE_GAP", null, g.nodeKey(), g.name(),
                    g.confidence(), g.feature(),
                    json.write(Map.of("nodeType", g.nodeType(), "filePath", nullToEmpty(g.filePath())))});
        }
        // 체크리스트는 엔진이 중요한 순서로 돌려주므로 앞쪽일수록 우선순위를 높게 매긴다.
        List<TestSupport.Scenario> scenarios = support.scenarios();
        for (int i = 0; i < scenarios.size(); i++) {
            TestSupport.Scenario s = scenarios.get(i);
            Map<String, Object> detail = new LinkedHashMap<>();
            detail.put("evidence", s.evidence());
            detail.put("origin", s.source());
            rows.add(new Object[]{analysisId, "SCENARIO", null, null, s.title(),
                    (double) (scenarios.size() - i), s.rationale(), json.write(detail)});
        }
        jdbc.batchUpdate("""
                INSERT INTO test_recommendation(analysis_id, category, test_node_id, node_key, title,
                                                priority, rationale, detail)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?::jsonb)""", rows);
    }

    private static String nullToEmpty(String s) {
        return s == null ? "" : s;
    }
}
