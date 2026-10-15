package com.gradproject.impact.engine.parser.java;

import com.github.javaparser.JavaParser;
import com.github.javaparser.ParserConfiguration;
import com.github.javaparser.symbolsolver.JavaSymbolSolver;
import com.github.javaparser.symbolsolver.resolution.typesolvers.CombinedTypeSolver;
import com.github.javaparser.symbolsolver.resolution.typesolvers.JavaParserTypeSolver;
import com.github.javaparser.symbolsolver.resolution.typesolvers.ReflectionTypeSolver;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Set;
import java.util.stream.Stream;

/**
 * 대상 프로젝트의 Java 소스 루트를 찾아 SymbolSolver 가 붙은 파서를 만든다.
 * 멀티 모듈 프로젝트를 지원하기 위해 src/main/java, src/test/java 를 전부 수집한다.
 */
public final class JavaSourceSet {

    private final Path projectRoot;
    private final List<Path> sourceRoots;
    private final List<Path> sourceFiles;
    private final JavaParser parser;

    private JavaSourceSet(Path projectRoot, List<Path> sourceRoots, List<Path> sourceFiles, JavaParser parser) {
        this.projectRoot = projectRoot;
        this.sourceRoots = sourceRoots;
        this.sourceFiles = sourceFiles;
        this.parser = parser;
    }

    public static JavaSourceSet discover(Path projectRoot) throws IOException {
        List<Path> roots = findSourceRoots(projectRoot);
        if (roots.isEmpty()) {
            // 표준 레이아웃이 아닌 경우 프로젝트 루트 자체를 소스 루트로 본다.
            roots = List.of(projectRoot);
        }

        ParserConfiguration config = new ParserConfiguration()
                .setLanguageLevel(ParserConfiguration.LanguageLevel.JAVA_21)
                .setAttributeComments(false);

        CombinedTypeSolver typeSolver = new CombinedTypeSolver();
        // jreOnly = true : 분석기 자신의 클래스패스가 대상 프로젝트 해석에 끼어들지 않게 한다.
        typeSolver.add(new ReflectionTypeSolver(true));
        for (Path root : roots) {
            typeSolver.add(new JavaParserTypeSolver(root, config));
        }
        config.setSymbolResolver(new JavaSymbolSolver(typeSolver));

        List<Path> files = new ArrayList<>();
        for (Path root : roots) {
            files.addAll(findJavaFiles(root));
        }
        files.sort(Comparator.naturalOrder());

        return new JavaSourceSet(projectRoot, roots, files, new JavaParser(config));
    }

    /**
     * 소스 트리에 들어 있지만 분석 대상이 아닌 디렉터리.
     * 빌드 산출물이나 워크트리 사본을 걸러내지 않으면 같은 클래스가 여러 번 잡혀
     * 그래프에 유령 노드가 생기고 해석 통계도 왜곡된다.
     *
     * <p>실측: 저장소 A 는 Java 파일이 522개로 보이지만
     * {@code .claude/worktrees} 와 {@code bin} 의 사본을 제외하면 실제로는 192개다.
     */
    private static final Set<String> EXCLUDED_DIRS = Set.of(
            ".git", ".claude", ".idea", ".gradle", ".settings",
            "node_modules", "build", "target", "out", "dist", "bin", "generated");

    private static List<Path> findSourceRoots(Path projectRoot) throws IOException {
        try (Stream<Path> walk = Files.walk(projectRoot, 10)) {
            return walk.filter(Files::isDirectory)
                    .filter(p -> !isExcluded(projectRoot, p))
                    .filter(JavaSourceSet::isSourceRoot)
                    .sorted()
                    .toList();
        }
    }

    /** 경로 어딘가에 제외 대상 디렉터리 이름이 끼어 있으면 건너뛴다. */
    private static boolean isExcluded(Path projectRoot, Path path) {
        Path relative = projectRoot.relativize(path);
        for (Path segment : relative) {
            if (EXCLUDED_DIRS.contains(segment.toString())) return true;
        }
        return false;
    }

    private static boolean isSourceRoot(Path dir) {
        // 드라이브 루트(D:\)는 getFileName() 이 null 이므로 각 단계를 개별로 확인한다.
        String name = fileName(dir);
        if (!"java".equals(name)) return false;
        Path parent = dir.getParent();
        String parentName = fileName(parent);
        if (!"main".equals(parentName) && !"test".equals(parentName)) return false;
        return "src".equals(fileName(parent.getParent()));
    }

    private static String fileName(Path path) {
        if (path == null) return null;
        Path name = path.getFileName();
        return name == null ? null : name.toString();
    }

    private static List<Path> findJavaFiles(Path root) throws IOException {
        if (!Files.isDirectory(root)) return List.of();
        try (Stream<Path> walk = Files.walk(root)) {
            return walk.filter(Files::isRegularFile)
                    .filter(p -> p.getFileName().toString().endsWith(".java"))
                    .filter(p -> !p.getFileName().toString().equals("package-info.java"))
                    .filter(p -> !p.getFileName().toString().equals("module-info.java"))
                    .toList();
        }
    }

    /** 프로젝트 루트 기준 상대 경로. 그래프 노드의 filePath 에 쓴다. */
    public String relativePath(Path file) {
        try {
            return projectRoot.relativize(file).toString().replace('\\', '/');
        } catch (IllegalArgumentException e) {
            return file.toString().replace('\\', '/');
        }
    }

    /** 테스트 소스 루트에 속하는 파일인지. */
    public boolean isTestSource(Path file) {
        String p = file.toString().replace('\\', '/');
        return p.contains("/src/test/java/");
    }

    public Path projectRoot() {
        return projectRoot;
    }

    public List<Path> sourceRoots() {
        return sourceRoots;
    }

    public List<Path> sourceFiles() {
        return sourceFiles;
    }

    public JavaParser parser() {
        return parser;
    }
}
