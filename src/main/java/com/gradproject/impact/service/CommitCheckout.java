package com.gradproject.impact.service;

import com.gradproject.impact.engine.vcs.ChangeAnalyzer;
import org.eclipse.jgit.api.Git;
import org.eclipse.jgit.lib.ObjectId;
import org.eclipse.jgit.lib.Repository;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.stream.Stream;

/**
 * 과거 커밋끼리 비교 (12주차, M02).
 *
 * <p>엔진은 작업 트리의 소스로 그래프를 만들기 때문에, 비교 대상(Compare)이 지금 체크아웃과 다르면
 * diff 의 줄 번호와 그래프의 줄 번호가 어긋난다 (DiffCollector 가 거부한다).
 * 그래서 프로젝트의 저장소들을 임시 폴더에 같은 구조로 복제하고 비교 대상 커밋을 체크아웃한 뒤 그곳을 분석한다.
 * 사용자의 작업 폴더와 브랜치는 건드리지 않는다.
 */
public final class CommitCheckout implements AutoCloseable {

    private final Path originalRoot;
    private final Path tempRoot;
    private final List<String> warnings;

    private CommitCheckout(Path originalRoot, Path tempRoot, List<String> warnings) {
        this.originalRoot = originalRoot;
        this.tempRoot = tempRoot;
        this.warnings = warnings;
    }

    /** compareRef 가 어느 저장소에서든 지금 HEAD 와 다르면 임시 체크아웃이 필요하다. */
    public static boolean needed(Path projectRoot, String compareRef) throws IOException {
        if (compareRef == null || compareRef.isBlank() || compareRef.equals("HEAD")) return false;
        for (Path repoPath : ChangeAnalyzer.findRepositories(projectRoot)) {
            try (Repository repo = Git.open(repoPath.toFile()).getRepository()) {
                ObjectId target = resolve(repo, compareRef);
                if (target != null && !target.equals(repo.resolve("HEAD"))) return true;
            }
        }
        return false;
    }

    /**
     * 저장소마다 임시 폴더에 복제하고 compareRef 를 체크아웃한다.
     * compareRef 가 없는 저장소는 그 저장소의 HEAD 를 쓰고 경고를 남긴다.
     */
    public static CommitCheckout prepare(Path projectRoot, String compareRef) throws IOException {
        Path temp = Files.createTempDirectory("impact-checkout-");
        List<String> warnings = new ArrayList<>();
        CommitCheckout checkout = new CommitCheckout(projectRoot, temp.resolve(projectRoot.getFileName().toString()), warnings);
        try {
            for (Path repoPath : ChangeAnalyzer.findRepositories(projectRoot)) {
                Path target = checkout.tempRoot.resolve(projectRoot.relativize(repoPath).toString());
                String name = ChangeAnalyzer.repositoryName(projectRoot, repoPath);
                String sha;
                try (Repository repo = Git.open(repoPath.toFile()).getRepository()) {
                    ObjectId id = resolve(repo, compareRef);
                    if (id == null) {
                        id = repo.resolve("HEAD");
                        warnings.add(name + " : 비교 대상 " + compareRef + " 이(가) 없어 현재 HEAD 로 분석했습니다.");
                    }
                    sha = id.getName();
                }
                // 로컬 저장소 복제 : 모든 브랜치를 가져와야 Base 를 브랜치 이름으로 찾을 수 있다.
                try (Git clone = Git.cloneRepository()
                        .setURI(repoPath.toUri().toString())
                        .setDirectory(target.toFile())
                        .setCloneAllBranches(true)
                        .setNoCheckout(true)
                        .call()) {
                    clone.checkout().setName(sha).call();
                }
            }
            return checkout;
        } catch (Exception e) {
            checkout.close();
            throw new IOException("비교 대상 " + compareRef + " 을(를) 꺼내지 못했습니다: " + e.getMessage(), e);
        }
    }

    /** 분석할 폴더 (임시 복제본의 프로젝트 루트). */
    public Path root() {
        return tempRoot;
    }

    public List<String> warnings() {
        return warnings;
    }

    /** 결과에 남은 임시 경로를 원래 프로젝트 경로로 되돌린다. */
    public String restorePath(String path) {
        if (path == null) return null;
        String temp = tempRoot.toString().replace('\\', '/');
        String original = originalRoot.toString().replace('\\', '/');
        return path.replace('\\', '/').replace(temp, original);
    }

    @Override
    public void close() {
        Path dir = tempRoot.getParent();
        if (dir == null || !Files.exists(dir)) return;
        try (Stream<Path> walk = Files.walk(dir)) {
            for (Path p : walk.sorted(Comparator.reverseOrder()).toList()) {
                p.toFile().setWritable(true);   // Git 객체 파일은 읽기 전용이라 먼저 풀어야 지워진다
                Files.deleteIfExists(p);
            }
        } catch (IOException ignored) {
            // 임시 폴더 정리 실패는 분석 결과에 영향이 없다. OS 의 임시 폴더 정리에 맡긴다.
        }
    }

    /** 엔진(DiffCollector)과 같은 순서로 ref 이름을 찾는다. */
    private static ObjectId resolve(Repository repo, String ref) throws IOException {
        for (String candidate : List.of(ref, "refs/heads/" + ref, "refs/remotes/origin/" + ref, "origin/" + ref)) {
            ObjectId id = repo.resolve(candidate);
            if (id != null) return id;
        }
        return null;
    }
}
