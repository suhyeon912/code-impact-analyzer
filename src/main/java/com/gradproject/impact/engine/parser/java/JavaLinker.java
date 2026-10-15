package com.gradproject.impact.engine.parser.java;

import com.gradproject.impact.engine.AnalysisStats;
import com.gradproject.impact.engine.graph.GraphModel;
import com.gradproject.impact.engine.graph.GraphModel.Keys;
import com.gradproject.impact.engine.graph.NodeType;
import com.gradproject.impact.engine.graph.RelationType;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * 파일 단위 파싱에서 미해결로 남은 참조를 프로젝트 전체 인덱스로 확정한다.
 * 파싱은 파일마다 독립적이지만 링크는 전역 정보가 필요하기 때문에 단계를 나눈다.
 */
final class JavaLinker {

    private static final double W_HEURISTIC = 0.80;
    /** 인자 개수가 맞지 않지만 이름이 유일한 경우 (varargs, 기본 인자 등) */
    private static final double W_ARITY_MISMATCH = 0.60;
    private static final int MAX_SUPERCLASS_DEPTH = 10;

    private final GraphModel graph;
    private final AnalysisStats stats;
    private final Set<String> projectSimpleNames;

    JavaLinker(GraphModel graph, AnalysisStats stats, Set<String> projectSimpleNames) {
        this.graph = graph;
        this.stats = stats;
        this.projectSimpleNames = projectSimpleNames;
    }

    /**
     * java.lang.Object 와 java.lang.Enum 이 제공하는 메서드.
     * 프로젝트가 선언하지 않았다면 JDK 호출이므로 해석 실패가 아니다.
     */
    private static final Set<String> JDK_INHERITED_METHODS = Set.of(
            "equals/1", "hashCode/0", "toString/0", "getClass/0", "clone/0",
            "notify/0", "notifyAll/0", "wait/0", "wait/1", "wait/2", "finalize/0",
            "name/0", "ordinal/0", "values/0", "valueOf/1", "compareTo/1", "getDeclaringClass/0");

    void link(Set<String> projectClasses,
              List<JavaAnalyzer.PendingCall> pendingCalls,
              List<JavaAnalyzer.PendingTypeRef> pendingTypeRefs) {

        linkTypeRefs(projectClasses, pendingTypeRefs);

        Map<String, List<String>> byOwnerAndName = buildMethodNameIndex();
        Map<String, String> superclassOf = buildSuperclassMap();
        for (JavaAnalyzer.PendingCall call : pendingCalls) {
            linkCall(call, projectClasses, byOwnerAndName, superclassOf);
        }
        redistributeInterfaceCalls();
        linkTests();
    }

    /**
     * 테스트 메서드가 실제로 부르는 프로덕션 코드에 TESTS 엣지를 건다.
     * 문서 04-extraction-rules.md 4.8.
     *
     * <p>naming convention(XxxTest → Xxx)이 아니라 호출 관계를 쓴다.
     * {@code @Mock} 으로 대체된 의존은 실제로 실행되지 않으므로 호출에도 나타나지 않는다.
     * 이름만 보고 매핑하면 실행되지 않는 코드까지 커버된 것으로 잡힌다.
     */
    private void linkTests() {
        List<GraphModel.Edge> snapshot = new ArrayList<>(graph.edges());
        for (GraphModel.Edge edge : snapshot) {
            if (edge.relation() != RelationType.CALLS || edge.confidence() <= 0) continue;
            GraphModel.Node source = graph.node(edge.source());
            GraphModel.Node target = graph.node(edge.target());
            if (source == null || target == null) continue;
            if (source.type() != NodeType.TEST) continue;
            if (target.type() == NodeType.TEST) continue;

            graph.addEdge(GraphModel.Edge.of(edge.source(), edge.target(), RelationType.TESTS,
                            edge.confidence())
                    .evidence("method", "test-call"));
            stats.testsEdges++;
        }
    }

    // ── 인터페이스 → 구현체 재분배 (W2) ────────────────────────────────

    /**
     * Spring 은 인터페이스를 주입하므로 호출 대상이 인터페이스 메서드로 잡힌다.
     * 그대로 두면 구현체가 바뀌었을 때 호출자에게 영향이 전파되지 않아 체인이 끊긴다.
     *
     * <p>두 가지를 추가한다.
     * <ol>
     *   <li>메서드 수준 IMPLEMENTS 엣지 (구현체 메서드 → 인터페이스 메서드).
     *       인터페이스가 바뀌면 구현체가 영향받는 경로가 된다.</li>
     *   <li>인터페이스 메서드를 향한 CALLS 를 구현체 메서드에도 복제.
     *       구현체가 바뀌면 호출자가 영향받는 경로가 된다.</li>
     * </ol>
     *
     * <p>원래 인터페이스 엣지는 지우지 않는다. 인터페이스 선언 자체의 변경도 실제 영향이기 때문이다.
     */
    private void redistributeInterfaceCalls() {
        Map<String, List<String>> implsOf = buildImplIndex();
        if (implsOf.isEmpty()) return;

        Map<String, List<String>> byOwnerAndName = buildMethodNameIndex();

        // 1) 메서드 수준 IMPLEMENTS
        Map<String, List<String>> implMethodsOf = new LinkedHashMap<>();
        for (Map.Entry<String, List<String>> entry : implsOf.entrySet()) {
            String interfaceFqcn = entry.getKey();
            for (GraphModel.Node ifaceMethod : methodsOf(interfaceFqcn, byOwnerAndName)) {
                String name = String.valueOf(ifaceMethod.metadata().get("methodName"));
                int arity = ((Number) ifaceMethod.metadata().get("arity")).intValue();

                List<String> targets = new ArrayList<>();
                for (String implFqcn : entry.getValue()) {
                    String implKey = Keys.method(implFqcn, name, arity);
                    if (!graph.hasNode(implKey)) continue;
                    targets.add(implKey);
                    graph.addEdge(GraphModel.Edge.of(implKey, ifaceMethod.key(), RelationType.IMPLEMENTS, 1.0)
                            .evidence("method", "interface-method"));
                    stats.methodImplementsEdges++;
                }
                if (!targets.isEmpty()) implMethodsOf.put(ifaceMethod.key(), targets);
            }
        }

        // 2) CALLS 복제. 순회 중 추가하므로 스냅샷을 먼저 뜬다.
        List<GraphModel.Edge> snapshot = new ArrayList<>(graph.edges());
        for (GraphModel.Edge edge : snapshot) {
            if (edge.relation() != RelationType.CALLS || edge.confidence() <= 0) continue;
            List<String> impls = implMethodsOf.get(edge.target());
            if (impls == null || impls.isEmpty()) continue;

            for (String implKey : impls) {
                double factor = implFactor(implKey, impls);
                if (factor <= 0) continue;
                graph.addEdge(GraphModel.Edge.of(edge.source(), implKey, RelationType.CALLS,
                                edge.confidence() * factor)
                        .evidence("file", edge.evidence().get("file"))
                        .evidence("line", edge.evidence().get("line"))
                        .evidence("method", "interface-impl"));
            }
            stats.interfaceCallsRedistributed++;
            if (impls.size() > 1) stats.ambiguousImplTargets++;
        }
    }

    /**
     * 구현체가 하나면 확정(1.0). 여럿이면 어느 것이 주입될지 알 수 없으므로 1/N 로 나눈다.
     * {@code @Primary} 가 있으면 그것만 1.0, 나머지는 0.1 로 낮춘다.
     */
    private double implFactor(String implKey, List<String> allImpls) {
        if (allImpls.size() == 1) return 1.0;

        String primary = null;
        for (String key : allImpls) {
            if (isPrimary(key)) {
                if (primary != null) { primary = null; break; }   // @Primary 가 둘 이상이면 무효
                primary = key;
            }
        }
        if (primary != null) return implKey.equals(primary) ? 1.0 : 0.1;
        return 1.0 / allImpls.size();
    }

    private boolean isPrimary(String methodKey) {
        GraphModel.Node method = graph.node(methodKey);
        if (method == null) return false;
        GraphModel.Node owner = graph.node(Keys.clazz(String.valueOf(method.metadata().get("owner"))));
        return owner != null && Boolean.TRUE.equals(owner.metadata().get("primary"));
    }

    /** 클래스 수준 IMPLEMENTS 엣지에서 인터페이스 → 구현체 목록을 만든다. */
    private Map<String, List<String>> buildImplIndex() {
        Map<String, List<String>> index = new LinkedHashMap<>();
        for (GraphModel.Edge edge : graph.edges()) {
            if (edge.relation() != RelationType.IMPLEMENTS) continue;
            if (!edge.source().startsWith("class:")) continue;   // 메서드 수준 엣지 제외
            index.computeIfAbsent(stripClassPrefix(edge.target()), k -> new ArrayList<>())
                    .add(stripClassPrefix(edge.source()));
        }
        return index;
    }

    private List<GraphModel.Node> methodsOf(String ownerFqcn, Map<String, List<String>> byOwnerAndName) {
        List<GraphModel.Node> result = new ArrayList<>();
        String prefix = ownerFqcn + "#";
        for (Map.Entry<String, List<String>> entry : byOwnerAndName.entrySet()) {
            if (!entry.getKey().startsWith(prefix)) continue;
            for (String key : entry.getValue()) {
                GraphModel.Node node = graph.node(key);
                if (node != null) result.add(node);
            }
        }
        return result;
    }

    /** EXTENDS 엣지에서 자식 → 부모 FQCN 맵을 만든다. 상속 메서드 조회에 쓴다. */
    private Map<String, String> buildSuperclassMap() {
        Map<String, String> map = new LinkedHashMap<>();
        for (GraphModel.Edge edge : graph.edges()) {
            if (edge.relation() != RelationType.EXTENDS) continue;
            map.put(stripClassPrefix(edge.source()), stripClassPrefix(edge.target()));
        }
        return map;
    }

    private static String stripClassPrefix(String key) {
        return key.startsWith("class:") ? key.substring(6) : key;
    }

    private void linkTypeRefs(Set<String> projectClasses, List<JavaAnalyzer.PendingTypeRef> refs) {
        for (JavaAnalyzer.PendingTypeRef ref : refs) {
            String target = firstProjectClass(ref.candidates(), projectClasses);
            if (target == null) continue;   // 외부 인터페이스 상속은 그래프 대상이 아니다
            graph.addEdge(GraphModel.Edge.of(ref.fromClassKey(), Keys.clazz(target), ref.relation(), 1.0)
                    .evidence("method", "declaration"));
            if (ref.relation() == RelationType.IMPLEMENTS) stats.implementsEdges++;
            else stats.extendsEdges++;
        }
    }

    /** owner#name → 해당 이름의 모든 메서드 노드 키 (인자 개수가 다른 오버로드 포함) */
    private Map<String, List<String>> buildMethodNameIndex() {
        Map<String, List<String>> index = new LinkedHashMap<>();
        for (GraphModel.Node node : graph.nodesOfType(NodeType.METHOD)) {
            Object owner = node.metadata().get("owner");
            Object name = node.metadata().get("methodName");
            if (owner == null || name == null) continue;
            index.computeIfAbsent(owner + "#" + name, k -> new ArrayList<>()).add(node.key());
        }
        return index;
    }

    private void linkCall(JavaAnalyzer.PendingCall call,
                          Set<String> projectClasses,
                          Map<String, List<String>> byOwnerAndName,
                          Map<String, String> superclassOf) {

        boolean anyCandidateInProject = false;
        for (String candidate : call.ownerCandidates()) {
            if (!projectClasses.contains(candidate)) continue;
            anyCandidateInProject = true;

            // 상속 체인을 따라 올라가며 찾는다. 부모 클래스의 필드/accessor 를 쓰는 VO 가 흔하다.
            String owner = candidate;
            for (int depth = 0; owner != null && depth < MAX_SUPERCLASS_DEPTH; depth++) {

                // 1) 이름 + 인자 개수 정확 일치
                String exact = Keys.method(owner, call.methodName(), call.argCount());
                if (graph.hasNode(exact)) {
                    addCallEdge(call, exact, W_HEURISTIC, depth == 0 ? "field-table" : "superclass");
                    stats.resolvedByHeuristic++;
                    if (depth > 0) stats.resolvedViaSuperclass++;
                    return;
                }

                // 2) 이름만 일치 (varargs, 오버로드)
                List<String> sameName = byOwnerAndName.get(owner + "#" + call.methodName());
                if (sameName != null && !sameName.isEmpty()) {
                    if (sameName.size() == 1) {
                        addCallEdge(call, sameName.get(0), W_ARITY_MISMATCH, "arity-mismatch");
                    } else {
                        double split = W_ARITY_MISMATCH / sameName.size();
                        for (String target : sameName) {
                            addCallEdge(call, target, split, "ambiguous");
                        }
                        stats.ambiguousHeuristic++;
                    }
                    stats.resolvedByHeuristic++;
                    if (depth > 0) stats.resolvedViaSuperclass++;
                    return;
                }

                owner = superclassOf.get(owner);
            }
        }

        // 프로젝트 어디에도 없는 equals/name/values 등은 Object · Enum 상속 메서드다.
        if (JDK_INHERITED_METHODS.contains(call.methodName() + "/" + call.argCount())) {
            stats.objectMethodCalls++;
            stats.externalCalls++;
            return;
        }

        // 후보 중 프로젝트 클래스가 있었는데도 여기 왔다면, 그 클래스를 상속 체인까지
        // 뒤졌는데 메서드를 못 찾은 것이다. 외부로 넘기면 실패를 감추게 되므로 미해결로 남긴다.
        if (!anyCandidateInProject
                && JavaAnalyzer.isOutsideProject(call.ownerCandidates(), projectSimpleNames)) {
            stats.externalCalls++;
            return;
        }

        recordUnresolved(call);
    }

    private void addCallEdge(JavaAnalyzer.PendingCall call, String targetKey, double confidence, String how) {
        graph.addEdge(GraphModel.Edge.of(call.fromKey(), targetKey, RelationType.CALLS, confidence)
                .evidence("file", call.filePath())
                .evidence("line", call.line())
                .evidence("method", how));
    }

    private void recordUnresolved(JavaAnalyzer.PendingCall call) {
        stats.unresolved++;
        String key = Keys.unknown(call.filePath(), call.line(), "owner-not-in-project");
        graph.addNode(GraphModel.Node.of(key, NodeType.UNKNOWN, call.methodName(), null)
                .at(call.filePath(), call.line(), call.line())
                .meta("reason", "owner-not-in-project")
                .meta("candidates", call.ownerCandidates()));
        graph.addEdge(GraphModel.Edge.of(call.fromKey(), key, RelationType.CALLS, 0.0)
                .evidence("file", call.filePath())
                .evidence("line", call.line())
                .evidence("method", "unresolved"));
    }

    private static String firstProjectClass(List<String> candidates, Set<String> projectClasses) {
        for (String c : candidates) {
            if (projectClasses.contains(c)) return c;
        }
        return null;
    }
}
