package com.gradproject.impact.engine.vcs;

import com.gradproject.impact.engine.graph.GraphModel;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;
import java.util.stream.Stream;

/**
 * 프로젝트를 이루는 저장소들을 찾아 각각 diff 하고, 변경 심볼로 환산한다.
 *
 * <p>하나의 애플리케이션이 여러 저장소로 쪼개져 있을 수 있다
 * (실측: 저장소 B = 6개 저장소). 문서 02-architecture.md 2.6.1 참조.
 */
public final class ChangeAnalyzer {

    private static final Set<String> EXCLUDED_DIRS = Set.of(
            ".git", ".claude", ".idea", ".gradle", "node_modules",
            "build", "target", "out", "dist", "bin", "generated");
    private static final int MAX_SCAN_DEPTH = 3;

    private final Path projectRoot;
    private final GraphModel graph;

    public ChangeAnalyzer(Path projectRoot, GraphModel graph) {
        this.projectRoot = projectRoot;
        this.graph = graph;
    }

    /**
     * @param baseRef    비교 기준 브랜치. 저장소마다 같은 이름을 찾는다
     * @param compareRef null 이면 각 저장소의 작업 트리와 비교한다
     */
    public ChangeSet.Result analyze(String baseRef, String compareRef) throws IOException {
        List<ChangeSet.RepositoryDiff> repositories = new ArrayList<>();
        List<ChangeSet.ChangedFile> files = new ArrayList<>();
        List<String> warnings = new ArrayList<>();

        List<Path> repos = findRepositories(projectRoot);
        if (repos.isEmpty()) {
            warnings.add("git 저장소를 찾지 못했습니다: " + projectRoot);
            return new ChangeSet.Result(repositories, files, List.of(), warnings);
        }

        for (Path repo : repos) {
            String prefix = relativePrefix(projectRoot, repo);
            String name = repositoryName(projectRoot, repo);
            try {
                DiffCollector.Output output = new DiffCollector(repo, prefix, name)
                        .collect(baseRef, compareRef);
                repositories.add(output.info());
                files.addAll(output.files());
            } catch (Exception e) {
                // 어떤 저장소에 해당 브랜치가 없을 수 있다. 나머지 저장소 분석은 계속한다.
                warnings.add(name + " : " + e.getMessage());
            }
        }

        List<ChangeSet.ChangedSymbol> symbols = new ChangedSymbolLocator(graph).locate(files);
        return new ChangeSet.Result(repositories, files, symbols, warnings);
    }

    /**
     * 프로젝트 루트 자체가 저장소면 그것만, 아니면 하위에서 찾는다.
     * 저장소 등록 화면이 브랜치 목록을 보여 줄 때도 같은 규칙을 쓴다.
     */
    public static List<Path> findRepositories(Path projectRoot) throws IOException {
        if (DiffCollector.isRepository(projectRoot)) return List.of(projectRoot);

        List<Path> found = new ArrayList<>();
        try (Stream<Path> walk = Files.walk(projectRoot, MAX_SCAN_DEPTH)) {
            for (Path dir : walk.filter(Files::isDirectory).sorted().toList()) {
                if (isExcluded(projectRoot, dir)) continue;
                if (DiffCollector.isRepository(dir)) found.add(dir);
            }
        }
        // 중첩 저장소는 바깥쪽만 남긴다.
        List<Path> result = new ArrayList<>();
        Set<String> seen = new LinkedHashSet<>();
        for (Path repo : found) {
            String key = repo.toString();
            boolean nested = result.stream().anyMatch(r -> key.startsWith(r.toString() + java.io.File.separator));
            if (!nested && seen.add(key)) result.add(repo);
        }
        return result;
    }

    private static boolean isExcluded(Path projectRoot, Path dir) {
        Path relative = projectRoot.relativize(dir);
        for (Path segment : relative) {
            if (EXCLUDED_DIRS.contains(segment.toString())) return true;
        }
        return false;
    }

    private static String relativePrefix(Path projectRoot, Path repo) {
        String prefix = projectRoot.relativize(repo).toString().replace('\\', '/');
        return prefix.equals(".") || prefix.isEmpty() ? "" : prefix;
    }

    /** 저장소 표시 이름 : 루트 자체가 저장소면 폴더 이름, 아니면 루트 기준 상대 경로. */
    public static String repositoryName(Path projectRoot, Path repo) {
        String prefix = relativePrefix(projectRoot, repo);
        return prefix.isEmpty() ? projectRoot.getFileName().toString() : prefix;
    }
}
