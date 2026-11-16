package com.gradproject.impact.service;

import com.gradproject.impact.repository.QueryStore;
import org.eclipse.jgit.diff.DiffEntry;
import org.eclipse.jgit.diff.DiffFormatter;
import org.eclipse.jgit.diff.RawTextComparator;
import org.eclipse.jgit.lib.ObjectId;
import org.eclipse.jgit.lib.Repository;
import org.eclipse.jgit.revwalk.RevWalk;
import org.eclipse.jgit.storage.file.FileRepositoryBuilder;
import org.eclipse.jgit.treewalk.AbstractTreeIterator;
import org.eclipse.jgit.treewalk.CanonicalTreeParser;
import org.eclipse.jgit.treewalk.FileTreeIterator;
import org.eclipse.jgit.treewalk.filter.PathFilterGroup;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;

/**
 * 변경사항 화면의 "diff 보기" (docs/10-frontend.md 10.5, 3차 UI 개선).
 *
 * <p>분석 결과에는 바뀐 줄 번호만 저장한다. 파일 내용까지 저장하면 DB 가 저장소 사본이 되기 때문이다.
 * 대신 요청이 오면 저장된 base·compare 커밋으로 그 파일 하나의 unified diff 를 다시 만든다.
 * 작업 트리와 비교한 분석은 지금 작업 트리 기준이라, 분석 뒤에 파일을 고쳤다면 내용이 다를 수 있다.
 */
public final class FileDiff {

    /** 화면이 한 번에 그리기에 무리가 없는 크기. 넘으면 자른다. */
    static final int MAX_BYTES = 300_000;

    public record Result(String repository, String path, String baseSha, String compareSha,
                         boolean worktree, boolean truncated, String text) {
    }

    /** 저장소 폴더를 열 수 없을 때 (다른 PC·컨테이너에서 분석한 기록 등). */
    public static class Unavailable extends RuntimeException {
        public Unavailable(String message) {
            super(message);
        }
    }

    private FileDiff() {
    }

    /**
     * @param projectRoot 분석한 프로젝트 폴더 (changed_file 경로는 이 폴더 기준이다)
     * @param path        변경사항 화면의 파일 경로 (저장소가 하위 폴더면 그 폴더 이름이 앞에 붙어 있다)
     */
    public static Result of(String projectRoot, QueryStore.RepositoryRef repo, String path) throws IOException {
        Path repoDir = Path.of(repo.path());
        if (!Files.isDirectory(repoDir.resolve(".git")) && !Files.isRegularFile(repoDir.resolve(".git"))) {
            throw new Unavailable("저장소 폴더를 열 수 없습니다: " + repo.path()
                    + " (분석한 뒤 폴더를 옮겼거나, 다른 환경에서 실행한 분석입니다)");
        }
        String inRepo = stripPrefix(projectRoot, repo.path(), path);
        // 엔진(DiffCollector)은 작업 트리 비교를 "(작업 트리)" 로 기록한다. 예전 기록의 WORKTREE 표기도 받는다.
        boolean worktree = repo.compareRef() == null || AnalysisOrchestrator.WORKTREE.equals(repo.compareRef())
                || "(작업 트리)".equals(repo.compareRef());

        try (Repository repository = new FileRepositoryBuilder().setGitDir(repoDir.resolve(".git").toFile())
                .setWorkTree(repoDir.toFile()).build();
             ByteArrayOutputStream out = new ByteArrayOutputStream();
             DiffFormatter formatter = new DiffFormatter(out)) {
            formatter.setRepository(repository);
            formatter.setDiffComparator(RawTextComparator.DEFAULT);
            formatter.setPathFilter(PathFilterGroup.createFromStrings(inRepo));
            AbstractTreeIterator base = tree(repository, repo.baseSha());
            AbstractTreeIterator compare = worktree ? new FileTreeIterator(repository) : tree(repository, repo.compareSha());
            List<DiffEntry> entries = new ArrayList<>(formatter.scan(base, compare));
            for (DiffEntry entry : entries) formatter.format(entry);
            formatter.flush();

            byte[] bytes = out.toByteArray();
            boolean truncated = bytes.length > MAX_BYTES;
            String text = new String(bytes, 0, Math.min(bytes.length, MAX_BYTES), StandardCharsets.UTF_8)
                    .replace("\r\n", "\n");
            return new Result(repo.name(), path, repo.baseSha(), worktree ? null : repo.compareSha(), worktree, truncated, text);
        }
    }

    private static AbstractTreeIterator tree(Repository repository, String sha) throws IOException {
        if (sha == null) throw new Unavailable("비교한 커밋 정보가 없습니다.");
        ObjectId id = repository.resolve(sha);
        if (id == null) throw new Unavailable("저장소에서 커밋 " + sha.substring(0, Math.min(7, sha.length())) + " 을(를) 찾을 수 없습니다.");
        try (RevWalk walk = new RevWalk(repository)) {
            CanonicalTreeParser parser = new CanonicalTreeParser();
            parser.reset(repository.newObjectReader(), walk.parseCommit(id).getTree().getId());
            return parser;
        }
    }

    /** 프로젝트 기준 경로에서 저장소 폴더 부분을 뗀다. 저장소가 프로젝트 루트면 그대로. */
    static String stripPrefix(String projectRoot, String repoPath, String path) {
        String root = projectRoot.replace('\\', '/').replaceAll("/+$", "");
        String repoDir = repoPath.replace('\\', '/').replaceAll("/+$", "");
        if (!repoDir.startsWith(root) || repoDir.equals(root)) return path;
        String prefix = repoDir.substring(root.length() + 1) + "/";
        return path.startsWith(prefix) ? path.substring(prefix.length()) : path;
    }
}
