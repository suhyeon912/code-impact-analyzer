package com.gradproject.impact.engine.vcs;

import org.eclipse.jgit.api.Git;
import org.eclipse.jgit.diff.DiffEntry;
import org.eclipse.jgit.diff.DiffFormatter;
import org.eclipse.jgit.diff.Edit;
import org.eclipse.jgit.diff.RawTextComparator;
import org.eclipse.jgit.lib.ObjectId;
import org.eclipse.jgit.lib.Repository;
import org.eclipse.jgit.revwalk.RevCommit;
import org.eclipse.jgit.revwalk.RevWalk;
import org.eclipse.jgit.revwalk.filter.RevFilter;
import org.eclipse.jgit.storage.file.FileRepositoryBuilder;
import org.eclipse.jgit.treewalk.CanonicalTreeParser;
import org.eclipse.jgit.treewalk.FileTreeIterator;
import org.eclipse.jgit.treewalk.AbstractTreeIterator;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;

/**
 * 두 ref 사이의 변경 파일과 변경 라인을 뽑는다.
 * 문서 03-pipeline.md 의 2단계.
 *
 * <p>공통 조상(merge-base)을 기준으로 비교한다. 단순 two-dot diff 를 쓰면
 * base 브랜치가 앞서 나간 경우 "내가 바꾸지 않은 변경" 까지 포함된다.
 */
public final class DiffCollector {

    private final Path repositoryPath;
    /** 프로젝트 루트 기준 저장소 위치. 그래프 노드의 filePath 와 맞추기 위한 접두어. */
    private final String pathPrefix;
    private final String repositoryName;

    public DiffCollector(Path repositoryPath, String pathPrefix, String repositoryName) {
        this.repositoryPath = repositoryPath;
        this.pathPrefix = pathPrefix;
        this.repositoryName = repositoryName;
    }

    public record Output(ChangeSet.RepositoryDiff info, List<ChangeSet.ChangedFile> files) {
    }

    /**
     * @param baseRef    비교 기준 (예: develop)
     * @param compareRef 비교 대상. null 이면 작업 트리(현재 체크아웃 상태)와 비교한다
     */
    public Output collect(String baseRef, String compareRef) throws IOException {
        try (Repository repository = new FileRepositoryBuilder()
                .setGitDir(repositoryPath.resolve(".git").toFile())
                .readEnvironment().findGitDir().build()) {

            ObjectId baseId = resolve(repository, baseRef);
            if (baseId == null) {
                throw new IOException("base ref 를 찾을 수 없습니다: " + baseRef);
            }
            ObjectId compareId = compareRef == null ? repository.resolve("HEAD") : resolve(repository, compareRef);
            if (compareId == null) {
                throw new IOException("compare ref 를 찾을 수 없습니다: " + compareRef);
            }

            ObjectId mergeBase = mergeBase(repository, baseId, compareId);
            ObjectId effectiveBase = mergeBase != null ? mergeBase : baseId;

            // 그래프는 작업 트리에서 만들어진다. compare ref 가 HEAD 와 다르면
            // diff 의 라인 번호와 그래프 노드의 라인 번호가 서로 다른 스냅샷을 가리키게 되어
            // 변경 심볼 매핑이 조용히 틀린다. 추측하지 않고 거부한다.
            ObjectId head = repository.resolve("HEAD");
            if (compareRef != null && head != null && !head.equals(compareId)) {
                throw new IOException(String.format(
                        "compare ref(%s) 가 현재 체크아웃(%s) 과 다릅니다. "
                        + "그래프는 작업 트리에서 만들어지므로 라인 번호가 어긋납니다. "
                        + "--compare 를 생략해 작업 트리와 비교하거나, 해당 ref 를 체크아웃하세요.",
                        compareId.getName().substring(0, 7), head.getName().substring(0, 7)));
            }

            List<ChangeSet.ChangedFile> files = diff(repository, effectiveBase, compareRef == null ? null : compareId);

            return new Output(new ChangeSet.RepositoryDiff(
                    repositoryName,
                    repositoryPath.toString().replace('\\', '/'),
                    baseRef,
                    compareRef == null ? "(작업 트리)" : compareRef,
                    effectiveBase.getName(),
                    compareId.getName(),
                    files.size()), files);
        }
    }

    private static ObjectId resolve(Repository repository, String ref) throws IOException {
        for (String candidate : new String[]{ref, "refs/heads/" + ref, "refs/remotes/origin/" + ref, "origin/" + ref}) {
            ObjectId id = repository.resolve(candidate);
            if (id != null) return id;
        }
        return null;
    }

    /** three-dot 의미. 두 커밋의 공통 조상을 찾는다. */
    private static ObjectId mergeBase(Repository repository, ObjectId a, ObjectId b) throws IOException {
        try (RevWalk walk = new RevWalk(repository)) {
            walk.setRevFilter(RevFilter.MERGE_BASE);
            walk.markStart(walk.parseCommit(a));
            walk.markStart(walk.parseCommit(b));
            RevCommit base = walk.next();
            return base == null ? null : base.getId();
        } catch (Exception e) {
            return null;
        }
    }

    private List<ChangeSet.ChangedFile> diff(Repository repository, ObjectId baseId, ObjectId compareId)
            throws IOException {

        try (ByteArrayOutputStream sink = new ByteArrayOutputStream();
             DiffFormatter formatter = new DiffFormatter(sink)) {

            formatter.setRepository(repository);
            formatter.setDetectRenames(true);
            // 공백·들여쓰기만 바뀐 것을 변경으로 잡으면 영향 범위가 무의미하게 넓어진다.
            formatter.setDiffComparator(RawTextComparator.WS_IGNORE_ALL);

            AbstractTreeIterator baseTree = treeOf(repository, baseId);
            AbstractTreeIterator compareTree = compareId == null
                    ? new FileTreeIterator(repository)
                    : treeOf(repository, compareId);

            List<ChangeSet.ChangedFile> result = new ArrayList<>();
            for (DiffEntry entry : formatter.scan(baseTree, compareTree)) {
                ChangeSet.ChangedFile file = toChangedFile(formatter, entry);
                // 권한(실행 비트)·줄바꿈·공백만 바뀐 파일은 줄 변경이 0 이다. 그대로 두면 파일 단위 변경으로 승격돼
                // 선언 전체가 변경 심볼이 된다. 실측: Windows 에서 clone 한 저장소를 리눅스 컨테이너에 마운트하면
                // 모든 파일이 이렇게 잡혔다 (14주차 배포). 이름 변경은 줄 변경이 없어도 남긴다.
                if (file.changeType() == ChangeSet.ChangeType.MODIFY
                        && file.addedLines().isEmpty() && file.deletedLines().isEmpty()) continue;
                result.add(file);
            }
            return result;
        }
    }

    private static AbstractTreeIterator treeOf(Repository repository, ObjectId commitId) throws IOException {
        try (RevWalk walk = new RevWalk(repository)) {
            RevCommit commit = walk.parseCommit(commitId);
            CanonicalTreeParser parser = new CanonicalTreeParser();
            parser.reset(repository.newObjectReader(), commit.getTree().getId());
            return parser;
        }
    }

    private ChangeSet.ChangedFile toChangedFile(DiffFormatter formatter, DiffEntry entry) throws IOException {
        Set<Integer> added = new LinkedHashSet<>();
        Set<Integer> deleted = new LinkedHashSet<>();

        for (Edit edit : formatter.toFileHeader(entry).toEditList()) {
            // Edit 의 라인 번호는 0-based 이고 끝은 배타적이다. 1-based 로 바꾼다.
            for (int line = edit.getBeginB() + 1; line <= edit.getEndB(); line++) added.add(line);
            for (int line = edit.getBeginA() + 1; line <= edit.getEndA(); line++) deleted.add(line);
        }

        ChangeSet.ChangeType type = switch (entry.getChangeType()) {
            case ADD -> ChangeSet.ChangeType.ADD;
            case DELETE -> ChangeSet.ChangeType.DELETE;
            case RENAME -> ChangeSet.ChangeType.RENAME;
            case COPY -> ChangeSet.ChangeType.COPY;
            default -> ChangeSet.ChangeType.MODIFY;
        };

        String newPath = entry.getChangeType() == DiffEntry.ChangeType.DELETE
                ? entry.getOldPath() : entry.getNewPath();
        String oldPath = entry.getChangeType() == DiffEntry.ChangeType.ADD ? null : entry.getOldPath();

        return new ChangeSet.ChangedFile(repositoryName, prefixed(newPath),
                oldPath == null ? null : prefixed(oldPath), type, added, deleted);
    }

    private String prefixed(String path) {
        return pathPrefix.isEmpty() ? path : pathPrefix + "/" + path;
    }

    /** 저장소가 맞는지 값싸게 확인한다. */
    public static boolean isRepository(Path dir) {
        return java.nio.file.Files.isDirectory(dir.resolve(".git"))
                || java.nio.file.Files.isRegularFile(dir.resolve(".git"));
    }

    /** 현재 체크아웃된 브랜치 이름. */
    public static String currentBranch(Path repositoryPath) {
        try (Git git = Git.open(repositoryPath.toFile())) {
            return git.getRepository().getBranch();
        } catch (Exception e) {
            return null;
        }
    }
}
