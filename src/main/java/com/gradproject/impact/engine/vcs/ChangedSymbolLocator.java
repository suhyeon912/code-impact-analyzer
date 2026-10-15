package com.gradproject.impact.engine.vcs;

import com.gradproject.impact.engine.graph.GraphModel;
import com.gradproject.impact.engine.graph.NodeType;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * 변경된 라인 번호를 그래프의 선언 노드에 매핑한다.
 * 문서 03-pipeline.md 의 3단계.
 *
 * <p>규칙은 세 가지다.
 * <ol>
 *   <li>변경 라인을 포함하는 <b>가장 좁은</b> 선언을 찾는다</li>
 *   <li>어떤 선언에도 속하지 않는 변경(import, 필드 선언, 클래스 어노테이션)은
 *       <b>파일 전체 변경</b>으로 보고 그 파일의 모든 선언을 변경으로 승격한다</li>
 *   <li>XML 처럼 줄 정보가 없는 노드는 파일 단위로 처리한다</li>
 * </ol>
 *
 * <p>2번이 중요하다. 필드 타입이 바뀌면 그 클래스의 모든 메서드가 영향을 받으므로
 * "선언 밖의 변경 = 파일 전체 변경" 이 안전한 근사다.
 */
public final class ChangedSymbolLocator {

    /** 선언으로 인정할 노드 종류. FILE/CLASS 는 컨테이너라 제외한다. */
    private static final Set<NodeType> DECLARATION_TYPES = Set.of(
            NodeType.METHOD, NodeType.FUNCTION, NodeType.COMPONENT, NodeType.SQL, NodeType.TEST);

    private final GraphModel graph;
    /** filePath → 그 파일의 선언 노드들 */
    private final Map<String, List<GraphModel.Node>> byFile = new LinkedHashMap<>();
    /** filePath → 그 파일의 CLASS 노드들. 선언 밖 변경이 구조 변경인지 판별하는 데 쓴다. */
    private final Map<String, List<GraphModel.Node>> containersByFile = new LinkedHashMap<>();

    public ChangedSymbolLocator(GraphModel graph) {
        this.graph = graph;
        index();
    }

    private void index() {
        for (GraphModel.Node node : graph.nodes()) {
            if (node.filePath() == null) continue;
            if (DECLARATION_TYPES.contains(node.type())) {
                byFile.computeIfAbsent(node.filePath(), k -> new ArrayList<>()).add(node);
            } else if (node.type() == NodeType.CLASS) {
                containersByFile.computeIfAbsent(node.filePath(), k -> new ArrayList<>()).add(node);
            }
        }
    }

    public List<ChangeSet.ChangedSymbol> locate(List<ChangeSet.ChangedFile> files) {
        Map<String, ChangeSet.ChangedSymbol> result = new LinkedHashMap<>();

        for (ChangeSet.ChangedFile file : files) {
            if (!file.isSource()) continue;
            if (file.changeType() == ChangeSet.ChangeType.DELETE) {
                // 삭제된 파일의 선언은 현재 그래프에 없다. 호출자 쪽에서 미해결로 드러난다.
                continue;
            }
            List<GraphModel.Node> declarations = byFile.get(file.path());
            if (declarations == null || declarations.isEmpty()) continue;

            Set<Integer> changed = file.addedLines();

            // 줄 정보가 없는 노드(XML statement 등)만 있는 파일은 파일 단위로 처리한다.
            boolean anyWithLines = declarations.stream()
                    .anyMatch(n -> n.startLine() != null && n.endLine() != null);
            if (changed.isEmpty() || !anyWithLines) {
                for (GraphModel.Node node : declarations) put(result, node, "file-level", changed.size());
                continue;
            }

            // 1) 선언 안의 변경은 가장 좁은 선언에 귀속시킨다.
            for (GraphModel.Node node : declarations) {
                int overlap = countOverlap(changed, node);
                if (overlap > 0) put(result, node, "line-overlap", overlap);
            }

            // 2) 선언 밖이지만 클래스 본문 안의 변경은 구조 변경(필드·어노테이션)이다.
            //    해당 클래스의 선언 전체를 승격한다.
            for (GraphModel.Node container : structurallyChangedClasses(changed, file.path())) {
                for (GraphModel.Node node : declarations) {
                    if (!contains(container, node)) continue;
                    put(result, node, "class-structure", changed.size());
                }
            }
            // 3) 클래스 밖의 변경(import, package, 공백)은 무시한다.
        }
        return new ArrayList<>(result.values());
    }

    /**
     * 선언 밖에서 바뀐 라인이 클래스 본문 안에 있는 경우를 찾는다.
     * 필드 타입이나 클래스 어노테이션이 바뀌면 그 클래스의 모든 메서드가 영향을 받는다.
     *
     * <p>import 문 한 줄이 바뀌었다고 파일 전체를 변경으로 올리면 안 된다.
     * 실측: 그 규칙으로는 저장소 A 변경 심볼이 전부 file-level 로 잡혀 1,046건이 됐다.
     */
    private List<GraphModel.Node> structurallyChangedClasses(Set<Integer> changed, String filePath) {
        List<GraphModel.Node> containers = containersByFile.get(filePath);
        if (containers == null || containers.isEmpty()) return List.of();

        List<GraphModel.Node> declarations = byFile.getOrDefault(filePath, List.of());
        List<GraphModel.Node> result = new ArrayList<>();

        for (GraphModel.Node container : containers) {
            if (container.startLine() == null || container.endLine() == null) continue;
            for (int line : changed) {
                if (!contains(container, line)) continue;
                boolean insideDeclaration = declarations.stream().anyMatch(d -> contains(d, line));
                if (!insideDeclaration) { result.add(container); break; }
            }
        }
        return result;
    }

    /** 선언이 이 클래스 본문 안에 있는지. */
    private static boolean contains(GraphModel.Node container, GraphModel.Node declaration) {
        if (container.startLine() == null || container.endLine() == null) return false;
        if (declaration.startLine() == null) return false;
        return declaration.startLine() >= container.startLine()
                && declaration.startLine() <= container.endLine();
    }

    private static boolean contains(GraphModel.Node node, int line) {
        Integer start = node.startLine();
        Integer end = node.endLine();
        return start != null && end != null && line >= start && line <= end;
    }

    /**
     * 가장 좁은 선언에만 귀속시키기 위해, 이 노드 안에 들어 있으면서
     * 더 좁은 다른 노드에 속하지 않는 라인만 센다.
     */
    private int countOverlap(Set<Integer> changed, GraphModel.Node node) {
        if (node.startLine() == null || node.endLine() == null) return 0;
        int count = 0;
        for (int line : changed) {
            if (!contains(node, line)) continue;
            if (hasNarrower(node, line)) continue;
            count++;
        }
        return count;
    }

    private boolean hasNarrower(GraphModel.Node node, int line) {
        List<GraphModel.Node> siblings = byFile.get(node.filePath());
        if (siblings == null) return false;
        int width = node.endLine() - node.startLine();
        for (GraphModel.Node other : siblings) {
            if (other == node || other.startLine() == null || other.endLine() == null) continue;
            if (!contains(other, line)) continue;
            if (other.endLine() - other.startLine() < width) return true;
        }
        return false;
    }

    private static void put(Map<String, ChangeSet.ChangedSymbol> result, GraphModel.Node node,
                            String reason, int changedLines) {
        result.merge(node.key(),
                new ChangeSet.ChangedSymbol(node.key(), node.filePath(), node.name(),
                        node.type().name(), reason, changedLines),
                (a, b) -> a.changedLines() >= b.changedLines() ? a : b);
    }

    /** 변경 심볼 중 그래프에 실제로 존재하는 노드 키 집합. 영향 전파의 seed 가 된다. */
    public static Set<String> seedKeys(List<ChangeSet.ChangedSymbol> symbols) {
        Set<String> keys = new LinkedHashSet<>();
        for (ChangeSet.ChangedSymbol symbol : symbols) {
            if (symbol.nodeKey() != null) keys.add(symbol.nodeKey());
        }
        return keys;
    }
}
