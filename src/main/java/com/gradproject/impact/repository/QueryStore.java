package com.gradproject.impact.repository;

import com.fasterxml.jackson.annotation.JsonInclude;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Repository;

import java.time.OffsetDateTime;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Deque;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;

/**
 * 화면용 조회. 응답 모양은 문서 09-api.md 를 따른다.
 * 저장(ResultStore)과 나눈 이유 : 조회는 필터·정렬·집계가 많고, 저장은 엔진 결과 구조를 그대로 따른다.
 */
@Repository
public class QueryStore {

    // ── 응답 모델 ─────────────────────────────────────────────────────

    @JsonInclude(JsonInclude.Include.NON_NULL)
    public record AnalysisView(long id, String projectName, String projectRoot, String status, int progress,
                               String errorMessage, OffsetDateTime createdAt, OffsetDateTime startedAt,
                               OffsetDateTime finishedAt, Object config, List<RepositoryRef> repositories,
                               Summary summary, Object impactStats) {
    }

    public record RepositoryRef(long id, String name, String path, String baseRef, String baseSha,
                                String compareRef, String compareSha) {
    }

    public record Summary(long changedFiles, long changedSymbols, long impactedNodes, long impactedScreens,
                          long impactedApis, long dataCoupled, Double riskTotal, String riskLevel,
                          long recommendedTests, long coverageGaps, long scenarios, int unknownCount,
                          boolean truncated, List<String> warnings) {
    }

    /** 분석 이력·대시보드 한 줄 (docs/10-frontend.md 10.8 : 저장소, 비교, Risk, 변경/영향, 일시). */
    @JsonInclude(JsonInclude.Include.NON_NULL)
    public record AnalysisListItem(long id, long projectId, String projectName, String status, int progress,
                                   OffsetDateTime createdAt, OffsetDateTime finishedAt,
                                   Double riskTotal, String riskLevel, String baseRef, String compareRef,
                                   int repositories, long changedFiles, long impactedNodes, boolean dataCoupling) {
    }

    /** 분석 이력 필터. 모두 선택 항목. */
    public record HistoryFilter(Long projectId, String projectName, String level, Integer days) {
    }

    @JsonInclude(JsonInclude.Include.NON_NULL)
    public record DashboardView(int days, List<ProjectStore.ProjectRow> projects, Period period,
                                List<AnalysisListItem> trend, List<AnalysisListItem> recent) {
    }

    /**
     * @param avgRisk 기간 안에 완료된 분석의 평균 위험도. 데이터 결합을 끈 대조군 실행은 평균에서 뺀다
     *                (같은 변경을 두 번 세지 않도록)
     */
    public record Period(long analyses, long completed, long failed, Double avgRisk, Map<String, Long> byLevel) {
    }

    public record PageResult<T>(List<T> content, PageInfo page) {
    }

    public record PageInfo(int number, int size, long totalElements) {
    }

    public record ChangedFileView(long id, String repository, String path, String oldPath, String changeType,
                                  int addedLines, int deletedLines, Object lines, List<ChangedSymbolView> symbols) {
    }

    public record ChangedSymbolView(Long nodeId, String nodeKey, String name, String nodeType,
                                    String filePath, String reason, int changedLines) {
    }

    public record ChangesView(List<ChangedFileView> files, List<ChangedSymbolView> unmatchedSymbols) {
    }

    @JsonInclude(JsonInclude.Include.NON_NULL)
    public record ImpactItem(long nodeId, String nodeKey, String type, String name, String filePath,
                             Integer startLine, String kind, double confidence, int depth, boolean hasTest,
                             Object evidencePath) {
    }

    public record ImpactPage(List<ImpactItem> content, PageInfo page, Map<String, Map<String, Long>> facets) {
    }

    public record ImpactFilter(List<String> kinds, List<String> types, Double minConfidence,
                               String sort, boolean ascending, int page, int size, boolean includePath) {
    }

    @JsonInclude(JsonInclude.Include.NON_NULL)
    public record PathStep(Long nodeId, String nodeKey, String name, String nodeType, String relation,
                           double confidence, String filePath, Integer line) {
    }

    public record PathView(long nodeId, String nodeKey, String kind, double confidence, List<PathStep> steps) {
    }

    @JsonInclude(JsonInclude.Include.NON_NULL)
    public record GraphNodeView(long id, String key, String type, String label, String sublabel, String kind,
                                Double confidence, String layer, int fanIn, String owner, String filePath,
                                Integer startLine) {
    }

    public record GraphEdgeView(long id, long source, long target, String relation, double confidence,
                                boolean onImpactPath) {
    }

    public record GraphView(List<GraphNodeView> nodes, List<GraphEdgeView> edges, boolean truncated,
                            List<String> layers) {
    }

    public record RiskView(double total, String level, Object subScores, Object weights, Object contributors) {
    }

    public record TestItem(String category, Long testNodeId, String nodeKey, String title, double priority,
                           String rationale, Object detail) {
    }

    public record TestsView(List<TestItem> existingTests, List<TestItem> coverageGaps, List<TestItem> scenarios,
                            boolean projectHasTests) {
    }

    /** 그래프 화면의 계층 순서. 서버가 정해 주면 클라이언트는 노드 종류별 분기를 갖지 않아도 된다 (문서 9.6). */
    public static final List<String> LAYERS = List.of(
            "SCREEN", "COMPONENT", "API", "CONTROLLER", "SERVICE", "MAPPER", "SQL", "TABLE", "TEST", "OTHER");

    private static final Set<String> SORTS = Set.of("confidence", "depth", "name", "type");

    private final NamedParameterJdbcTemplate jdbc;
    private final Json json;

    public QueryStore(NamedParameterJdbcTemplate jdbc, Json json) {
        this.jdbc = jdbc;
        this.json = json;
    }

    // ── 분석 ──────────────────────────────────────────────────────────

    public Optional<AnalysisView> analysis(long id) {
        var p = new MapSqlParameterSource("id", id);
        List<AnalysisView> rows = jdbc.query("""
                SELECT a.id, p.name AS project_name, a.project_root, a.status::text AS status, a.progress,
                       a.error_message, a.created_at, a.started_at, a.finished_at, a.config::text AS config,
                       a.warnings::text AS warnings, a.impact_stats::text AS impact_stats, s.unknown_count
                  FROM analysis a
                  JOIN project p ON p.id = a.project_id
                  LEFT JOIN graph_snapshot s ON s.id = a.snapshot_id
                 WHERE a.id = :id""", p, (rs, i) -> {
            String status = rs.getString("status");
            Summary summary = status.startsWith("COMPLETED")
                    ? summary(id, rs.getInt("unknown_count"), rs.getString("impact_stats"), rs.getString("warnings"))
                    : null;
            return new AnalysisView(rs.getLong("id"), rs.getString("project_name"), rs.getString("project_root"),
                    status, rs.getInt("progress"), rs.getString("error_message"),
                    rs.getObject("created_at", OffsetDateTime.class), rs.getObject("started_at", OffsetDateTime.class),
                    rs.getObject("finished_at", OffsetDateTime.class), json.readTree(rs.getString("config")),
                    repositories(id), summary, summary == null ? null : json.readTree(rs.getString("impact_stats")));
        });
        return rows.stream().findFirst();
    }

    private List<RepositoryRef> repositories(long analysisId) {
        return jdbc.query("""
                SELECT r.id, r.name, r.workspace_path, ar.base_ref, ar.base_sha, ar.compare_ref, ar.compare_sha
                  FROM analysis_repository ar JOIN repository r ON r.id = ar.repository_id
                 WHERE ar.analysis_id = :id ORDER BY r.name""", new MapSqlParameterSource("id", analysisId),
                (rs, i) -> new RepositoryRef(rs.getLong("id"), rs.getString("name"), rs.getString("workspace_path"),
                        rs.getString("base_ref"), rs.getString("base_sha"),
                        rs.getString("compare_ref"), rs.getString("compare_sha")));
    }

    @SuppressWarnings("unchecked")
    private Summary summary(long id, int unknownCount, String impactStats, String warnings) {
        var p = new MapSqlParameterSource("id", id);
        Map<String, Object> c = jdbc.queryForMap("""
                SELECT (SELECT count(*) FROM changed_file   WHERE analysis_id = :id) AS changed_files,
                       (SELECT count(*) FROM changed_symbol WHERE analysis_id = :id) AS changed_symbols,
                       (SELECT count(*) FROM impact_node    WHERE analysis_id = :id AND kind <> 'CHANGED') AS impacted,
                       (SELECT count(*) FROM impact_node i JOIN graph_node n ON n.id = i.node_id
                         WHERE i.analysis_id = :id AND i.kind <> 'CHANGED' AND n.type = 'SCREEN') AS screens,
                       (SELECT count(*) FROM impact_node i JOIN graph_node n ON n.id = i.node_id
                         WHERE i.analysis_id = :id AND i.kind <> 'CHANGED' AND n.type = 'API') AS apis,
                       (SELECT count(*) FROM impact_node WHERE analysis_id = :id AND kind = 'DATA_COUPLED') AS coupled,
                       (SELECT count(*) FROM test_recommendation WHERE analysis_id = :id AND category = 'EXISTING_TEST') AS tests,
                       (SELECT count(*) FROM test_recommendation WHERE analysis_id = :id AND category = 'COVERAGE_GAP') AS gaps,
                       (SELECT count(*) FROM test_recommendation WHERE analysis_id = :id AND category = 'SCENARIO') AS scenarios
                """, p);
        List<Map<String, Object>> risk = jdbc.queryForList("SELECT total, level FROM risk_score WHERE analysis_id = :id", p);
        Map<String, Object> stats = json.readMap(impactStats);
        List<String> warningList = warnings == null ? List.of() : (List<String>) json.readTree(warnings);
        return new Summary(n(c, "changed_files"), n(c, "changed_symbols"), n(c, "impacted"), n(c, "screens"),
                n(c, "apis"), n(c, "coupled"),
                risk.isEmpty() ? null : round1(((Number) risk.get(0).get("total")).doubleValue()),
                risk.isEmpty() ? null : (String) risk.get(0).get("level"),
                n(c, "tests"), n(c, "gaps"), n(c, "scenarios"), unknownCount,
                Boolean.TRUE.equals(stats.get("truncated")), warningList);
    }

    private static final String LIST_SELECT = """
            SELECT a.id, a.project_id, p.name AS project_name, a.status::text AS status, a.progress,
                   a.created_at, a.finished_at, r.total, r.level,
                   (a.config->>'enableDataCoupling')::boolean AS coupling,
                   ar.base_ref, ar.compare_ref,
                   (SELECT count(*) FROM analysis_repository x WHERE x.analysis_id = a.id) AS repos,
                   (SELECT count(*) FROM changed_file f WHERE f.analysis_id = a.id) AS files,
                   (SELECT count(*) FROM impact_node i WHERE i.analysis_id = a.id AND i.kind <> 'CHANGED') AS impacted
              FROM analysis a JOIN project p ON p.id = a.project_id
              LEFT JOIN risk_score r ON r.analysis_id = a.id
              LEFT JOIN LATERAL (SELECT base_ref, compare_ref FROM analysis_repository
                                  WHERE analysis_id = a.id ORDER BY id LIMIT 1) ar ON true
            """;

    public PageResult<AnalysisListItem> analyses(HistoryFilter f, int page, int size) {
        var p = new MapSqlParameterSource().addValue("limit", size).addValue("offset", (long) page * size);
        String where = historyWhere(f, p);
        long total = jdbc.queryForObject("SELECT count(*) FROM analysis a JOIN project p ON p.id = a.project_id"
                + " LEFT JOIN risk_score r ON r.analysis_id = a.id" + where, p, Long.class);
        List<AnalysisListItem> rows = jdbc.query(LIST_SELECT + where + " ORDER BY a.id DESC LIMIT :limit OFFSET :offset",
                p, (rs, i) -> listItem(rs));
        return new PageResult<>(rows, new PageInfo(page, size, total));
    }

    private static String historyWhere(HistoryFilter f, MapSqlParameterSource p) {
        List<String> cond = new ArrayList<>();
        if (f.projectId() != null) {
            cond.add("a.project_id = :projectId");
            p.addValue("projectId", f.projectId());
        }
        if (f.projectName() != null) {
            cond.add("p.name = :project");
            p.addValue("project", f.projectName());
        }
        if (f.level() != null) {
            cond.add("r.level = :level");
            p.addValue("level", f.level());
        }
        if (f.days() != null) {
            cond.add("a.created_at >= now() - make_interval(days => :days)");
            p.addValue("days", f.days());
        }
        return cond.isEmpty() ? "" : " WHERE " + String.join(" AND ", cond);
    }

    private static AnalysisListItem listItem(java.sql.ResultSet rs) throws java.sql.SQLException {
        return new AnalysisListItem(rs.getLong("id"), rs.getLong("project_id"), rs.getString("project_name"),
                rs.getString("status"), rs.getInt("progress"), rs.getObject("created_at", OffsetDateTime.class),
                rs.getObject("finished_at", OffsetDateTime.class),
                rs.getObject("total") == null ? null : round1(rs.getDouble("total")), rs.getString("level"),
                rs.getString("base_ref"), rs.getString("compare_ref"), rs.getInt("repos"),
                rs.getLong("files"), rs.getLong("impacted"), !Boolean.FALSE.equals(rs.getObject("coupling")));
    }

    // ── 대시보드 (docs/10-frontend.md 10.7) ──────────────────────────

    public DashboardView dashboard(int days, List<ProjectStore.ProjectRow> projects) {
        var p = new MapSqlParameterSource("days", days);
        String inPeriod = " WHERE a.created_at >= now() - make_interval(days => :days)";
        Map<String, Object> c = jdbc.queryForMap("""
                SELECT count(*) AS total,
                       count(*) FILTER (WHERE a.status::text LIKE 'COMPLETED%') AS completed,
                       count(*) FILTER (WHERE a.status = 'FAILED') AS failed,
                       avg(r.total) FILTER (WHERE coalesce((a.config->>'enableDataCoupling')::boolean, true)) AS avg_risk
                  FROM analysis a LEFT JOIN risk_score r ON r.analysis_id = a.id""" + inPeriod, p);
        Map<String, Long> byLevel = new LinkedHashMap<>();
        for (String level : List.of("LOW", "MEDIUM", "HIGH", "CRITICAL")) byLevel.put(level, 0L);
        jdbc.query("""
                SELECT r.level AS k, count(*) AS c FROM analysis a JOIN risk_score r ON r.analysis_id = a.id"""
                + inPeriod + " AND coalesce((a.config->>'enableDataCoupling')::boolean, true) GROUP BY r.level", p,
                rs -> {
                    byLevel.put(rs.getString("k"), rs.getLong("c"));
                });
        Period period = new Period(n(c, "total"), n(c, "completed"), n(c, "failed"),
                c.get("avg_risk") == null ? null : round1(((Number) c.get("avg_risk")).doubleValue()), byLevel);

        // 위험도 추이 : 완료된 분석 최근 20건, 오래된 것부터
        List<AnalysisListItem> trend = new ArrayList<>(jdbc.query(LIST_SELECT
                + " WHERE r.total IS NOT NULL ORDER BY a.id DESC LIMIT 20", p, (rs, i) -> listItem(rs)));
        java.util.Collections.reverse(trend);
        List<AnalysisListItem> recent = jdbc.query(LIST_SELECT + " ORDER BY a.id DESC LIMIT 5", p, (rs, i) -> listItem(rs));
        return new DashboardView(days, projects, period, trend, recent);
    }

    // ── 변경사항 ──────────────────────────────────────────────────────

    public ChangesView changes(long analysisId) {
        var p = new MapSqlParameterSource("id", analysisId);
        Map<Long, List<ChangedSymbolView>> byFile = new HashMap<>();
        List<ChangedSymbolView> unmatched = new ArrayList<>();
        jdbc.query("""
                SELECT changed_file_id, node_id, node_key, name, node_type, file_path, reason, added_lines
                  FROM changed_symbol WHERE analysis_id = :id ORDER BY id""", p, rs -> {
            var s = new ChangedSymbolView((Long) rs.getObject("node_id"), rs.getString("node_key"), rs.getString("name"),
                    rs.getString("node_type"), rs.getString("file_path"), rs.getString("reason"), rs.getInt("added_lines"));
            Long fileId = (Long) rs.getObject("changed_file_id");
            if (fileId == null) unmatched.add(s);
            else byFile.computeIfAbsent(fileId, k -> new ArrayList<>()).add(s);
        });
        List<ChangedFileView> files = jdbc.query("""
                SELECT id, repository, path, old_path, change_type, added_lines, deleted_lines, hunks::text AS hunks
                  FROM changed_file WHERE analysis_id = :id ORDER BY repository, path""", p,
                (rs, i) -> new ChangedFileView(rs.getLong("id"), rs.getString("repository"), rs.getString("path"),
                        rs.getString("old_path"), rs.getString("change_type"), rs.getInt("added_lines"),
                        rs.getInt("deleted_lines"), json.readTree(rs.getString("hunks")),
                        byFile.getOrDefault(rs.getLong("id"), List.of())));
        return new ChangesView(files, unmatched);
    }

    // ── 영향 노드 ─────────────────────────────────────────────────────

    public ImpactPage impact(long analysisId, ImpactFilter f) {
        var p = new MapSqlParameterSource("id", analysisId);
        StringBuilder where = new StringBuilder(" WHERE i.analysis_id = :id");
        if (f.kinds() != null && !f.kinds().isEmpty()) {
            where.append(" AND i.kind IN (:kinds)");
            p.addValue("kinds", f.kinds());
        }
        if (f.types() != null && !f.types().isEmpty()) {
            where.append(" AND n.type IN (:types)");
            p.addValue("types", f.types());
        }
        if (f.minConfidence() != null) {
            where.append(" AND i.confidence >= :min");
            p.addValue("min", f.minConfidence());
        }
        String from = " FROM impact_node i JOIN graph_node n ON n.id = i.node_id";
        long total = jdbc.queryForObject("SELECT count(*)" + from + where, p, Long.class);

        String sortColumn = switch (SORTS.contains(f.sort()) ? f.sort() : "confidence") {
            case "depth" -> "i.depth";
            case "name" -> "n.name";
            case "type" -> "n.type";
            default -> "i.confidence";
        };
        p.addValue("limit", f.size()).addValue("offset", (long) f.page() * f.size());
        List<ImpactItem> rows = jdbc.query("""
                SELECT i.node_id, n.node_key, n.type, n.name, n.file_path, n.start_line, i.kind, i.confidence, i.depth,
                       i.evidence_path::text AS evidence_path,
                       EXISTS (SELECT 1 FROM graph_edge e WHERE e.snapshot_id = n.snapshot_id
                                  AND e.target_node_id = n.id AND e.relation_type = 'TESTS') AS has_test
                """ + from + where + " ORDER BY " + sortColumn + (f.ascending() ? " ASC" : " DESC")
                        + ", i.id LIMIT :limit OFFSET :offset", p,
                (rs, i) -> new ImpactItem(rs.getLong("node_id"), rs.getString("node_key"), rs.getString("type"),
                        rs.getString("name"), rs.getString("file_path"), (Integer) rs.getObject("start_line"),
                        rs.getString("kind"), rs.getDouble("confidence"), rs.getInt("depth"), rs.getBoolean("has_test"),
                        f.includePath() ? json.readTree(rs.getString("evidence_path")) : null));

        // 필터 UI 가 별도 요청 없이 개수를 보여 주도록, 필터와 상관없이 분석 전체 기준으로 센다.
        var all = new MapSqlParameterSource("id", analysisId);
        Map<String, Map<String, Long>> facets = new LinkedHashMap<>();
        facets.put("byKind", counts("SELECT i.kind AS k, count(*) AS c" + from
                + " WHERE i.analysis_id = :id GROUP BY i.kind ORDER BY i.kind", all));
        facets.put("byType", counts("SELECT n.type AS k, count(*) AS c" + from
                + " WHERE i.analysis_id = :id GROUP BY n.type ORDER BY n.type", all));
        return new ImpactPage(rows, new PageInfo(f.page(), f.size(), total), facets);
    }

    /** 한 노드가 여러 종류로 잡혔으면(예: 코드 영향이면서 데이터 결합) 신뢰도가 가장 높은 경로를 돌려준다. */
    public Optional<PathView> path(long analysisId, long nodeId, String kind) {
        var p = new MapSqlParameterSource("id", analysisId).addValue("node", nodeId).addValue("kind", kind);
        List<Map<String, Object>> rows = jdbc.queryForList("""
                SELECT i.node_key, i.kind, i.confidence, i.evidence_path::text AS path, n.snapshot_id
                  FROM impact_node i JOIN graph_node n ON n.id = i.node_id
                 WHERE i.analysis_id = :id AND i.node_id = :node AND (CAST(:kind AS TEXT) IS NULL OR i.kind = :kind)
                 ORDER BY i.confidence DESC LIMIT 1""", p);
        if (rows.isEmpty()) return Optional.empty();
        Map<String, Object> r = rows.get(0);
        List<Map<String, Object>> steps = json.read((String) r.get("path"),
                new com.fasterxml.jackson.core.type.TypeReference<>() {
                });
        Set<String> keys = new LinkedHashSet<>();
        steps.forEach(s -> keys.add((String) s.get("nodeKey")));
        Map<String, Map<String, Object>> nodes = nodesByKey(((Number) r.get("snapshot_id")).longValue(), keys);
        List<PathStep> out = new ArrayList<>();
        for (Map<String, Object> s : steps) {
            Map<String, Object> n = nodes.get((String) s.get("nodeKey"));
            out.add(new PathStep(n == null ? null : ((Number) n.get("id")).longValue(), (String) s.get("nodeKey"),
                    (String) s.get("nodeName"), (String) s.get("nodeType"), (String) s.get("relation"),
                    ((Number) s.get("confidence")).doubleValue(),
                    n == null ? null : (String) n.get("file_path"),
                    n == null || n.get("start_line") == null ? null : ((Number) n.get("start_line")).intValue()));
        }
        return Optional.of(new PathView(nodeId, (String) r.get("node_key"), (String) r.get("kind"),
                ((Number) r.get("confidence")).doubleValue(), out));
    }

    private Map<String, Map<String, Object>> nodesByKey(long snapshotId, Collection<String> keys) {
        Map<String, Map<String, Object>> out = new HashMap<>();
        if (keys.isEmpty()) return out;
        jdbc.queryForList("SELECT id, node_key, file_path, start_line FROM graph_node"
                        + " WHERE snapshot_id = :s AND node_key IN (:keys)",
                new MapSqlParameterSource("s", snapshotId).addValue("keys", keys))
                .forEach(m -> out.put((String) m.get("node_key"), m));
        return out;
    }

    // ── 그래프 서브셋 ─────────────────────────────────────────────────

    /**
     * 전체 그래프(수천 노드)를 내리면 React Flow 가 멈추므로 서브셋만 내린다 (문서 9.6).
     * focus 가 없으면 영향 노드 전체, 있으면 그 노드에서 hops 거리 안의 이웃.
     */
    public GraphView graph(long analysisId, long snapshotId, Long focus, int hops, double minConfidence, int maxNodes) {
        var p = new MapSqlParameterSource("id", analysisId).addValue("s", snapshotId);

        // 영향 노드별 대표 종류·신뢰도 (같은 노드가 여러 종류면 신뢰도가 높은 쪽)
        Map<Long, Object[]> impact = new LinkedHashMap<>();   // 신뢰도 높은 순서 유지
        jdbc.query("SELECT node_id, kind, confidence FROM impact_node WHERE analysis_id = :id ORDER BY confidence DESC",
                p, rs -> {
                    impact.putIfAbsent(rs.getLong("node_id"),
                            new Object[]{rs.getString("kind"), rs.getDouble("confidence")});
                });

        // 스냅샷의 엣지 (전파 관계만. CONTAINS·IMPORTS·TESTS 는 화면 흐름을 어지럽힌다)
        List<GraphEdgeView> edges = new ArrayList<>();
        Map<Long, List<GraphEdgeView>> adjacent = new HashMap<>();
        jdbc.query("""
                SELECT id, source_node_id, target_node_id, relation_type, confidence FROM graph_edge
                 WHERE snapshot_id = :s AND relation_type NOT IN ('CONTAINS','IMPORTS','TESTS')""", p, rs -> {
            long s = rs.getLong("source_node_id"), t = rs.getLong("target_node_id");
            var e = new GraphEdgeView(rs.getLong("id"), s, t, rs.getString("relation_type"),
                    rs.getDouble("confidence"), impact.containsKey(s) && impact.containsKey(t));
            edges.add(e);
            adjacent.computeIfAbsent(s, k -> new ArrayList<>()).add(e);
            adjacent.computeIfAbsent(t, k -> new ArrayList<>()).add(e);
        });

        Set<Long> picked = new LinkedHashSet<>();
        boolean truncated = false;
        if (focus == null) {
            for (var en : impact.entrySet()) {
                if ((double) en.getValue()[1] < minConfidence) continue;
                if (picked.size() >= maxNodes) {
                    truncated = true;
                    break;
                }
                picked.add(en.getKey());
            }
            if (!truncated) {
                Set<Long> onPath = pathNodeIds(analysisId, snapshotId, picked);
                for (Long n : onPath) {
                    if (picked.contains(n)) continue;
                    if (picked.size() >= maxNodes) {
                        truncated = true;
                        break;
                    }
                    picked.add(n);
                }
            }
        } else {
            Deque<long[]> queue = new ArrayDeque<>();
            queue.add(new long[]{focus, 0});
            picked.add(focus);
            while (!queue.isEmpty()) {
                long[] cur = queue.poll();
                if (cur[1] >= hops) continue;
                for (GraphEdgeView e : adjacent.getOrDefault(cur[0], List.of())) {
                    long next = e.source() == cur[0] ? e.target() : e.source();
                    Object[] im = impact.get(next);
                    if (im != null && (double) im[1] < minConfidence) continue;
                    if (picked.contains(next)) continue;
                    if (picked.size() >= maxNodes) {
                        truncated = true;
                        break;
                    }
                    picked.add(next);
                    queue.add(new long[]{next, cur[1] + 1});
                }
            }
        }

        List<GraphNodeView> nodes = nodeViews(snapshotId, picked, impact);
        Set<Long> ids = new HashSet<>(picked);
        List<GraphEdgeView> subEdges = edges.stream()
                .filter(e -> ids.contains(e.source()) && ids.contains(e.target())).toList();
        return new GraphView(nodes, subEdges, truncated, LAYERS);
    }

    /** 고른 영향 노드들의 증거 경로에 나오는 노드 id. */
    private Set<Long> pathNodeIds(long analysisId, long snapshotId, Set<Long> impactNodes) {
        if (impactNodes.isEmpty()) return Set.of();
        List<String> keys = jdbc.queryForList("""
                SELECT DISTINCT step->>'nodeKey'
                  FROM impact_node i, jsonb_array_elements(i.evidence_path) AS step
                 WHERE i.analysis_id = :id AND i.node_id IN (:ids)""",
                new MapSqlParameterSource("id", analysisId).addValue("ids", impactNodes), String.class);
        Set<Long> out = new LinkedHashSet<>();
        nodesByKey(snapshotId, keys).values().forEach(m -> out.add(((Number) m.get("id")).longValue()));
        return out;
    }

    private List<GraphNodeView> nodeViews(long snapshotId, Set<Long> ids, Map<Long, Object[]> impact) {
        if (ids.isEmpty()) return List.of();
        List<Map<String, Object>> rows = jdbc.queryForList("""
                SELECT id, node_key, type, name, qualified_name, fan_in, file_path, start_line,
                       metadata->>'stereotype' AS stereotype, metadata->>'owner' AS owner
                  FROM graph_node WHERE snapshot_id = :s AND id IN (:ids)""",
                new MapSqlParameterSource("s", snapshotId).addValue("ids", ids));

        // 메서드의 계층은 소속 클래스의 Spring 스테레오타입으로 정한다.
        Set<String> owners = new HashSet<>();
        rows.forEach(r -> {
            if (r.get("owner") != null) owners.add("class:" + r.get("owner"));
        });
        Map<String, String> ownerStereotype = new HashMap<>();
        if (!owners.isEmpty()) {
            jdbc.queryForList("SELECT node_key, metadata->>'stereotype' AS stereotype FROM graph_node"
                            + " WHERE snapshot_id = :s AND node_key IN (:keys)",
                    new MapSqlParameterSource("s", snapshotId).addValue("keys", owners))
                    .forEach(m -> ownerStereotype.put(((String) m.get("node_key")).substring(6), (String) m.get("stereotype")));
        }

        Map<Long, GraphNodeView> byId = new LinkedHashMap<>();
        for (Map<String, Object> r : rows) {
            long id = ((Number) r.get("id")).longValue();
            String type = (String) r.get("type");
            String owner = (String) r.get("owner");
            String stereotype = r.get("stereotype") != null ? (String) r.get("stereotype")
                    : owner != null ? ownerStereotype.get(owner) : null;
            Object[] im = impact.get(id);
            byId.put(id, new GraphNodeView(id, (String) r.get("node_key"), type, (String) r.get("name"),
                    owner != null ? owner.substring(owner.lastIndexOf('.') + 1) : null,
                    im == null ? null : (String) im[0], im == null ? null : (Double) im[1],
                    layerOf(type, stereotype), ((Number) r.get("fan_in")).intValue(), owner,
                    (String) r.get("file_path"),
                    r.get("start_line") == null ? null : ((Number) r.get("start_line")).intValue()));
        }
        // 요청한 순서(영향 신뢰도 순 또는 focus 에서 가까운 순)를 지킨다.
        List<GraphNodeView> out = new ArrayList<>();
        for (Long id : ids) {
            if (byId.containsKey(id)) out.add(byId.get(id));
        }
        return out;
    }

    static String layerOf(String type, String stereotype) {
        return switch (type) {
            case "SCREEN" -> "SCREEN";
            case "COMPONENT", "FUNCTION" -> "COMPONENT";
            case "API" -> "API";
            case "SQL" -> "SQL";
            case "TABLE" -> "TABLE";
            case "TEST" -> "TEST";
            case "METHOD", "CLASS" -> switch (stereotype == null ? "" : stereotype) {
                case "CONTROLLER" -> "CONTROLLER";
                case "MAPPER" -> "MAPPER";
                case "TEST" -> "TEST";
                default -> "SERVICE";
            };
            default -> "OTHER";
        };
    }

    // ── 위험도 · 테스트 지원 ──────────────────────────────────────────

    public Optional<RiskView> risk(long analysisId) {
        return jdbc.query("""
                SELECT total, level, sub_scores::text AS sub, weights::text AS weights, contributors::text AS contributors
                  FROM risk_score WHERE analysis_id = :id""", new MapSqlParameterSource("id", analysisId),
                (rs, i) -> new RiskView(round1(rs.getDouble("total")), rs.getString("level"),
                        json.readTree(rs.getString("sub")), json.readTree(rs.getString("weights")),
                        json.readTree(rs.getString("contributors")))).stream().findFirst();
    }

    public String riskSubScoresJson(long analysisId) {
        List<String> rows = jdbc.queryForList("SELECT sub_scores::text FROM risk_score WHERE analysis_id = :id",
                new MapSqlParameterSource("id", analysisId), String.class);
        return rows.isEmpty() ? null : rows.get(0);
    }

    public TestsView tests(long analysisId) {
        List<TestItem> all = jdbc.query("""
                SELECT category, test_node_id, node_key, title, priority, rationale, detail::text AS detail
                  FROM test_recommendation WHERE analysis_id = :id ORDER BY category, priority DESC, id""",
                new MapSqlParameterSource("id", analysisId),
                (rs, i) -> new TestItem(rs.getString("category"), (Long) rs.getObject("test_node_id"),
                        rs.getString("node_key"), rs.getString("title"), rs.getDouble("priority"),
                        rs.getString("rationale"), json.readTree(rs.getString("detail"))));
        List<Boolean> hasTests = jdbc.queryForList(
                "SELECT (impact_stats->>'projectHasTests')::boolean FROM analysis WHERE id = :id",
                new MapSqlParameterSource("id", analysisId), Boolean.class);
        return new TestsView(
                all.stream().filter(t -> t.category().equals("EXISTING_TEST")).toList(),
                all.stream().filter(t -> t.category().equals("COVERAGE_GAP")).toList(),
                all.stream().filter(t -> t.category().equals("SCENARIO")).toList(),
                !hasTests.isEmpty() && Boolean.TRUE.equals(hasTests.get(0)));
    }

    // ── 도구 ──────────────────────────────────────────────────────────

    private Map<String, Long> counts(String sql, MapSqlParameterSource p) {
        Map<String, Long> out = new LinkedHashMap<>();
        jdbc.query(sql, p, rs -> {
            out.put(rs.getString("k"), rs.getLong("c"));
        });
        return out;
    }

    private static long n(Map<String, Object> row, String key) {
        return ((Number) row.get(key)).longValue();
    }

    private static double round1(double v) {
        return Math.round(v * 10) / 10.0;
    }
}
