package com.gradproject.impact.engine.impact;

import com.gradproject.impact.engine.graph.GraphModel;
import com.gradproject.impact.engine.graph.NodeType;
import com.gradproject.impact.engine.graph.RelationType;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.PriorityQueue;
import java.util.Set;

/**
 * 변경 심볼에서 영향 범위를 산출한다. 문서 06-impact-algorithm.md 구현.
 *
 * <pre>
 *   Phase A  역방향(caller)   변경 코드를 호출하는 것들        → 재테스트 대상
 *   Phase B  정방향(callee)   변경 코드가 건드리는 SQL·테이블   → 시나리오 재료
 *   Phase C  B 의 쓰기 테이블 → 그 테이블을 쓰는 다른 SQL → 역방향 재전파
 * </pre>
 *
 * <p>Phase C 가 이 프로젝트의 핵심 기여다. 코드 호출로는 전혀 연결되어 있지 않지만
 * 같은 테이블을 공유해서 깨질 수 있는 기능을 찾아낸다.
 */
public final class ImpactPropagator {

    private static final double EPSILON = 1e-4;

    private final GraphIndex index;
    private final PropagationConfig config;
    private final ImpactResult.Stats stats = new ImpactResult.Stats();

    public ImpactPropagator(GraphIndex index, PropagationConfig config) {
        this.index = index;
        this.config = config;
    }

    public ImpactResult analyze(Set<String> seeds) {
        long started = System.nanoTime();

        Set<String> validSeeds = new LinkedHashSet<>();
        for (String seed : seeds) {
            if (index.node(seed) != null) validSeeds.add(seed);
        }
        stats.seeds = validSeeds.size();

        Reverse code = reversePropagate(validSeeds, 1.0, validSeeds);
        Forward footprint = forwardFootprint(validSeeds);
        Reverse coupled = config.enableDataCoupling()
                ? dataCoupled(footprint, code.confidence().keySet(), validSeeds)
                : Reverse.empty();

        List<ImpactResult.Impacted> nodes = assemble(validSeeds, code, footprint, coupled);
        stats.elapsedMs = (System.nanoTime() - started) / 1_000_000;
        return new ImpactResult(nodes, stats);
    }

    // ── Phase A : 역방향 코드 영향 ────────────────────────────────────

    private record Reverse(Map<String, Double> confidence,
                           Map<String, Integer> depth,
                           Map<String, GraphModel.Edge> parent) {
        static Reverse empty() {
            return new Reverse(Map.of(), Map.of(), Map.of());
        }
    }

    /**
     * 최대곱 경로를 Dijkstra 로 풀고, pop 시점에 확정된 부모들에 대해 noisy-OR 를 적용한다.
     *
     * <p>pop 순서가 신뢰도 내림차순이므로 그 시점에는 자신보다 신뢰도가 높은 조상이
     * 모두 확정되어 있다. 근사이지만 값이 증가하는 방향으로만 작동해 Recall 을 해치지 않는다
     * (문서 6.5).
     */
    private Reverse reversePropagate(Set<String> starts, double initialConfidence, Set<String> seeds) {
        Map<String, Double> confidence = new LinkedHashMap<>();
        Map<String, Integer> depth = new LinkedHashMap<>();
        Map<String, GraphModel.Edge> parent = new LinkedHashMap<>();
        Set<String> finalized = new LinkedHashSet<>();

        PriorityQueue<String> queue = new PriorityQueue<>(
                Comparator.<String>comparingDouble(k -> -confidence.getOrDefault(k, 0.0)));

        for (String start : starts) {
            confidence.put(start, initialConfidence);
            depth.put(start, 0);
            queue.add(start);
        }

        while (!queue.isEmpty() && finalized.size() < config.maxImpactNodes()) {
            String current = queue.poll();
            if (!finalized.add(current)) continue;

            mergeFinalizedParents(current, confidence, finalized);

            if (confidence.get(current) < config.confidenceThreshold()) continue;

            double penalty = config.fanInPenalty(index.fanIn(current));
            for (GraphModel.Edge edge : index.incoming(current)) {
                double weight = GraphIndex.weight(edge);
                if (weight <= 0) continue;
                String next = edge.source();
                if (finalized.contains(next) || seeds.contains(next)) continue;

                double candidate = confidence.get(current) * weight * penalty;
                if (candidate <= confidence.getOrDefault(next, 0.0) + EPSILON) continue;

                confidence.put(next, candidate);
                depth.put(next, depth.get(current) + 1);
                parent.put(next, edge);
                queue.add(next);   // 순환은 개선될 때만 재방문하므로 유한 회 내 종료한다
            }
        }
        if (finalized.size() >= config.maxImpactNodes()) stats.truncated = true;

        confidence.keySet().retainAll(finalized);
        return new Reverse(confidence, depth, parent);
    }

    /** 이미 확정된 부모들의 기여를 noisy-OR 로 합친다. */
    private void mergeFinalizedParents(String current, Map<String, Double> confidence, Set<String> finalized) {
        List<Double> contributions = new ArrayList<>();
        for (GraphModel.Edge edge : index.outgoing(current)) {
            double weight = GraphIndex.weight(edge);
            if (weight <= 0) continue;
            if (!finalized.contains(edge.target())) continue;
            Double parentConfidence = confidence.get(edge.target());
            if (parentConfidence == null) continue;
            contributions.add(parentConfidence * weight * config.fanInPenalty(index.fanIn(edge.target())));
        }
        if (contributions.isEmpty()) return;
        double merged = GraphIndex.noisyOr(contributions);
        confidence.merge(current, merged, Math::max);
    }

    // ── Phase B : 정방향 데이터 발자국 ────────────────────────────────

    private record Forward(Map<String, Double> confidence, Set<String> writtenTables,
                           Map<String, GraphModel.Edge> parent) {
    }

    /** Phase C 로 넘어간 SQL 이 어느 테이블을 거쳐 왔는지. 증거 경로 조립에 쓴다. */
    private final Map<String, GraphModel.Edge> coupledVia = new LinkedHashMap<>();
    private Forward lastFootprint;

    private static final Set<RelationType> FORWARD_RELATIONS =
            Set.of(RelationType.CALLS, RelationType.EXECUTES, RelationType.READS, RelationType.WRITES);

    private Forward forwardFootprint(Set<String> seeds) {
        Map<String, Double> confidence = new LinkedHashMap<>();
        Set<String> writtenTables = new LinkedHashSet<>();
        Map<String, GraphModel.Edge> forwardParent = new LinkedHashMap<>();
        List<String> stack = new ArrayList<>(seeds);
        for (String seed : seeds) confidence.put(seed, 1.0);

        while (!stack.isEmpty()) {
            String current = stack.remove(stack.size() - 1);
            double base = confidence.get(current);
            if (base < config.confidenceThreshold()) continue;

            for (GraphModel.Edge edge : index.outgoing(current)) {
                if (!FORWARD_RELATIONS.contains(edge.relation())) continue;
                double candidate = base * edge.confidence();
                String next = edge.target();
                if (candidate <= confidence.getOrDefault(next, 0.0) + EPSILON) continue;
                confidence.put(next, candidate);
                stack.add(next);

                forwardParent.put(next, edge);
                if (edge.relation() == RelationType.WRITES) writtenTables.add(next);
            }
        }
        stats.writtenTables = writtenTables.size();
        lastFootprint = new Forward(confidence, writtenTables, forwardParent);
        return lastFootprint;
    }

    // ── Phase C : 데이터 결합 재전파 ──────────────────────────────────

    /**
     * 이번 변경이 <b>쓰기</b> 한 테이블만 대상으로 한다.
     * 읽기만 한 테이블은 데이터가 바뀌지 않으므로 다른 기능에 영향이 없다.
     */
    private Reverse dataCoupled(Forward footprint, Set<String> alreadyImpacted, Set<String> seeds) {
        Map<String, Double> coupledSql = new LinkedHashMap<>();

        Set<String> columnFiltered = new LinkedHashSet<>();
        for (String table : footprint.writtenTables()) {
            double tableConfidence = footprint.confidence().getOrDefault(table, 1.0);
            Set<String> changedColumns = config.columnCoupling() ? changedColumns(table, footprint) : null;
            for (GraphModel.Edge access : index.tableAccess(table)) {
                String sql = access.source();
                if (footprint.confidence().containsKey(sql)) continue;   // 변경 자신의 SQL 은 제외
                // 컬럼 수준 결합 : 변경이 값을 바꾼 컬럼을 이 SQL 이 쓰지 않으면 영향이 없다
                if (changedColumns != null && !touches(access, changedColumns)) {
                    columnFiltered.add(sql);
                    continue;
                }
                double candidate = config.dataCouplingFactor() * tableConfidence * access.confidence();
                if (candidate > coupledSql.getOrDefault(sql, 0.0)) {
                    coupledSql.put(sql, candidate);
                    coupledVia.put(sql, access);
                }
            }
        }
        columnFiltered.removeAll(coupledSql.keySet());
        stats.columnFiltered = columnFiltered.size();
        stats.coupledSqlStatements = coupledSql.size();
        if (coupledSql.isEmpty()) return Reverse.empty();

        // 공통 테이블이면 대상이 수백 개가 될 수 있다. 신뢰도 상위만 남긴다.
        List<Map.Entry<String, Double>> targets = new ArrayList<>(coupledSql.entrySet());
        targets.sort(Map.Entry.<String, Double>comparingByValue().reversed());
        if (targets.size() > config.maxCoupledSql()) {
            targets = targets.subList(0, config.maxCoupledSql());
            stats.truncated = true;
        }

        Map<String, Double> merged = new LinkedHashMap<>();
        Map<String, Integer> depth = new LinkedHashMap<>();
        Map<String, GraphModel.Edge> parent = new LinkedHashMap<>();

        for (Map.Entry<String, Double> entry : targets) {
            Reverse partial = reversePropagate(Set.of(entry.getKey()), entry.getValue(), seeds);
            for (Map.Entry<String, Double> hit : partial.confidence().entrySet()) {
                if (alreadyImpacted.contains(hit.getKey())) continue;
                if (seeds.contains(hit.getKey())) continue;
                Double previous = merged.get(hit.getKey());
                if (previous == null || hit.getValue() > previous) {
                    merged.put(hit.getKey(), hit.getValue());
                    depth.put(hit.getKey(), partial.depth().getOrDefault(hit.getKey(), 0));
                    GraphModel.Edge edge = partial.parent().get(hit.getKey());
                    if (edge != null) parent.put(hit.getKey(), edge);
                }
            }
        }
        return new Reverse(merged, depth, parent);
    }

    /**
     * 이번 변경(발자국 안의 SQL)이 이 테이블에서 값을 바꾸는 컬럼.
     * null 이면 전체로 본다 (INSERT · DELETE, 또는 컬럼을 모르는 SQL).
     */
    private Set<String> changedColumns(String table, Forward footprint) {
        Set<String> out = new LinkedHashSet<>();
        for (GraphModel.Edge edge : index.tableAccess(table)) {
            if (edge.relation() != RelationType.WRITES) continue;
            if (!footprint.confidence().containsKey(edge.source())) continue;
            Set<String> written = columnsOf(edge, "writeColumns");
            if (written == null || written.contains("*")) return null;
            out.addAll(written);
        }
        return out.isEmpty() ? null : out;
    }

    /** 이 접근(SQL → 테이블)이 바뀐 컬럼 중 하나라도 읽거나 쓰는지. 컬럼을 모르면 그렇다고 본다. */
    private static boolean touches(GraphModel.Edge access, Set<String> changedColumns) {
        Set<String> used = columnsOf(access, "columns");
        if (used == null || used.isEmpty() || used.contains("*")) return true;
        for (String c : used) if (changedColumns.contains(c)) return true;
        return false;
    }

    /** 엣지 증거의 컬럼 목록. DB 를 거치면 List 가 아닌 다른 Collection 일 수 있다. */
    private static Set<String> columnsOf(GraphModel.Edge edge, String key) {
        Object v = edge.evidence() == null ? null : edge.evidence().get(key);
        if (!(v instanceof java.util.Collection<?> c)) return null;
        Set<String> out = new LinkedHashSet<>();
        for (Object o : c) if (o != null) out.add(o.toString());
        return out;
    }

    // ── 결과 조립 ─────────────────────────────────────────────────────

    private List<ImpactResult.Impacted> assemble(Set<String> seeds, Reverse code,
                                                 Forward footprint, Reverse coupled) {
        Map<String, ImpactResult.Impacted> result = new LinkedHashMap<>();

        for (String seed : seeds) {
            result.put(seed, build(seed, ImpactResult.Kind.CHANGED, 1.0, 0, code));
        }
        for (Map.Entry<String, Double> entry : code.confidence().entrySet()) {
            if (seeds.contains(entry.getKey())) continue;
            if (entry.getValue() < config.confidenceThreshold()) continue;
            result.put(entry.getKey(), build(entry.getKey(), ImpactResult.Kind.CODE_IMPACT,
                    entry.getValue(), code.depth().getOrDefault(entry.getKey(), 0), code));
            stats.codeImpact++;
        }
        for (Map.Entry<String, Double> entry : footprint.confidence().entrySet()) {
            NodeType type = index.typeOf(entry.getKey());
            if (type != NodeType.SQL && type != NodeType.TABLE) continue;
            if (result.containsKey(entry.getKey())) continue;
            result.put(entry.getKey(), build(entry.getKey(), ImpactResult.Kind.DATA_FOOTPRINT,
                    entry.getValue(), 0, footprintPath(entry.getKey())));
            stats.dataFootprint++;
        }
        for (Map.Entry<String, Double> entry : coupled.confidence().entrySet()) {
            if (result.containsKey(entry.getKey())) continue;
            if (entry.getValue() < config.confidenceThreshold()) continue;
            result.put(entry.getKey(), build(entry.getKey(), ImpactResult.Kind.DATA_COUPLED,
                    entry.getValue(), coupled.depth().getOrDefault(entry.getKey(), 0), coupled));
            stats.dataCoupled++;
        }

        for (ImpactResult.Impacted impacted : result.values()) {
            stats.maxDepth = Math.max(stats.maxDepth, impacted.depth());
            stats.weightedCount.merge(impacted.kind(), impacted.confidence(), Double::sum);
        }

        List<ImpactResult.Impacted> sorted = new ArrayList<>(result.values());
        sorted.sort(Comparator.comparingDouble(ImpactResult.Impacted::confidence).reversed());
        return sorted;
    }

    private ImpactResult.Impacted build(String key, ImpactResult.Kind kind,
                                        double confidence, int depth, Reverse source) {
        return build(key, kind, confidence, depth, source == null ? List.of() : evidencePath(key, source));
    }

    private ImpactResult.Impacted build(String key, ImpactResult.Kind kind,
                                        double confidence, int depth, List<ImpactResult.Step> path) {
        GraphModel.Node node = index.node(key);
        return new ImpactResult.Impacted(key,
                node == null ? key : node.name(),
                node == null ? "?" : node.type().name(),
                node == null ? null : node.filePath(),
                kind, confidence, depth, path);
    }

    /** parent 포인터를 거슬러 올라가 "왜 영향받는가" 를 경로로 만든다. 문서 6.8. */
    private List<ImpactResult.Step> evidencePath(String key, Reverse source) {
        List<ImpactResult.Step> steps = new ArrayList<>();
        String current = key;
        Set<String> guard = new LinkedHashSet<>();

        while (guard.add(current)) {
            GraphModel.Edge edge = source.parent().get(current);
            GraphModel.Node node = index.node(current);
            steps.add(0, new ImpactResult.Step(current,
                    node == null ? current : node.name(),
                    node == null ? "?" : node.type().name(),
                    edge == null ? "CHANGED" : edge.relation().name(),
                    source.confidence().getOrDefault(current, 0.0)));
            if (edge == null) break;
            current = edge.target();
        }
        // Phase C 는 결합된 SQL 에서 새로 출발하므로, 거기까지 어떻게 왔는지를 앞에 붙인다.
        // 이게 없으면 "왜 로그인이 영향받는가" 를 설명할 수 없다.
        steps.addAll(0, couplingPrefix(steps.isEmpty() ? key : steps.get(0).nodeKey()));
        return steps;
    }

    /** 결합 SQL 앞에 [변경 심볼 … → 쓰기 SQL → TABLE] 구간을 붙인다. */
    private List<ImpactResult.Step> couplingPrefix(String coupledSqlKey) {
        GraphModel.Edge access = coupledVia.get(coupledSqlKey);
        if (access == null || lastFootprint == null) return List.of();

        String tableKey = access.target();
        List<ImpactResult.Step> prefix = new ArrayList<>(footprintPath(tableKey));
        // 테이블 → 결합된 SQL 로 건너뛰는 지점을 명시한다.
        GraphModel.Node table = index.node(tableKey);
        prefix.add(new ImpactResult.Step(tableKey,
                table == null ? tableKey : table.name(), "TABLE",
                "DATA_COUPLING(" + access.relation().name() + ")",
                config.dataCouplingFactor()));
        return prefix;
    }

    /**
     * 정방향 parent 를 거슬러 변경 심볼부터 key 까지의 경로를 만든다.
     * 데이터 발자국 자체의 증거 경로이자, Phase C 경로의 앞부분이 된다.
     */
    private List<ImpactResult.Step> footprintPath(String key) {
        List<ImpactResult.Step> path = new ArrayList<>();
        if (lastFootprint == null) return path;
        String current = key;
        Set<String> guard = new LinkedHashSet<>();
        while (guard.add(current)) {
            GraphModel.Edge edge = lastFootprint.parent().get(current);
            GraphModel.Node node = index.node(current);
            path.add(0, new ImpactResult.Step(current,
                    node == null ? current : node.name(),
                    node == null ? "?" : node.type().name(),
                    edge == null ? "CHANGED" : edge.relation().name(),
                    lastFootprint.confidence().getOrDefault(current, 0.0)));
            if (edge == null) break;
            current = edge.source();
        }
        return path;
    }
}
