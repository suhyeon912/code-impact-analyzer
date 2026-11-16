package com.gradproject.impact.experiment;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayDeque;
import java.util.Deque;
import java.util.HashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Stream;

/**
 * 대조군 B1 — 파일 참조 그래프 (문서 12.5 E1).
 *
 * <p>Java 의 {@code import} 문만으로 파일끼리 잇고(방향 무시), seed 파일에서 k 홉 안의 파일을 영향으로 본다.
 * 본 시스템의 그래프를 쓰지 않는 "단순 방식" 이다. 같은 패키지 참조(import 없음)와 Mapper XML 은 잡지 못한다.
 */
final class ImportGraph {

    private static final Pattern IMPORT = Pattern.compile("^\\s*import\\s+(static\\s+)?([\\w.]+?)(\\.\\*)?\\s*;", Pattern.MULTILINE);

    private final Map<String, Set<String>> adjacent = new HashMap<>();

    private ImportGraph() {
    }

    static ImportGraph build(Path root) throws IOException {
        ImportGraph g = new ImportGraph();
        Map<String, String> fileOfClass = new HashMap<>();      // a.b.C → src/main/java/a/b/C.java
        Map<String, Set<String>> filesOfPackage = new HashMap<>();
        Map<String, String> sources = new HashMap<>();
        try (Stream<Path> walk = Files.walk(root)) {
            for (Path p : walk.filter(f -> f.toString().endsWith(".java")).toList()) {
                String rel = root.relativize(p).toString().replace('\\', '/');
                if (rel.startsWith(".git/") || rel.contains("/build/")) continue;
                String src = Files.readString(p, StandardCharsets.UTF_8);
                sources.put(rel, src);
                String fqcn = fqcn(rel);
                if (fqcn != null) {
                    fileOfClass.put(fqcn, rel);
                    int dot = fqcn.lastIndexOf('.');
                    filesOfPackage.computeIfAbsent(dot < 0 ? "" : fqcn.substring(0, dot), k -> new LinkedHashSet<>()).add(rel);
                }
            }
        } catch (java.io.UncheckedIOException e) {
            throw e.getCause();
        }
        for (Map.Entry<String, String> e : sources.entrySet()) {
            Matcher m = IMPORT.matcher(e.getValue());
            while (m.find()) {
                String name = m.group(2);
                if (m.group(3) != null) {                        // a.b.* → 패키지의 모든 파일
                    for (String f : filesOfPackage.getOrDefault(name, Set.of())) g.link(e.getKey(), f);
                    continue;
                }
                // static import 는 a.b.C.member 이므로 앞쪽부터 줄여 가며 클래스를 찾는다
                String candidate = name;
                while (candidate.contains(".") && !fileOfClass.containsKey(candidate)) {
                    candidate = candidate.substring(0, candidate.lastIndexOf('.'));
                }
                String target = fileOfClass.get(candidate);
                if (target != null) g.link(e.getKey(), target);
            }
        }
        return g;
    }

    /** src/main/java/a/b/C.java → a.b.C (소스 루트는 마지막 "java/" 기준) */
    private static String fqcn(String rel) {
        int i = rel.lastIndexOf("/java/");
        if (i < 0) return null;
        return rel.substring(i + 6, rel.length() - 5).replace('/', '.');
    }

    private void link(String a, String b) {
        if (a.equals(b)) return;
        adjacent.computeIfAbsent(a, k -> new LinkedHashSet<>()).add(b);
        adjacent.computeIfAbsent(b, k -> new LinkedHashSet<>()).add(a);
    }

    /** seed 에서 hops 안에 닿는 파일 (seed 제외). */
    Set<String> reach(String seed, int hops) {
        Set<String> seen = new LinkedHashSet<>(List.of(seed));
        Deque<String> frontier = new ArrayDeque<>(List.of(seed));
        for (int h = 0; h < hops; h++) {
            Deque<String> next = new ArrayDeque<>();
            for (String f : frontier) {
                for (String n : adjacent.getOrDefault(f, Set.of())) if (seen.add(n)) next.add(n);
            }
            frontier = next;
        }
        seen.remove(seed);
        return seen;
    }
}
