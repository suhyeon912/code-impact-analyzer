package com.gradproject.impact.experiment;

import org.eclipse.jgit.api.Git;
import org.eclipse.jgit.diff.DiffEntry;
import org.eclipse.jgit.diff.DiffFormatter;
import org.eclipse.jgit.diff.Edit;
import org.eclipse.jgit.diff.RawTextComparator;
import org.eclipse.jgit.lib.Repository;
import org.eclipse.jgit.revwalk.RevCommit;
import org.eclipse.jgit.revwalk.RevWalk;
import org.eclipse.jgit.util.io.DisabledOutputStream;

import java.io.IOException;
import java.nio.file.Path;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Locale;

/**
 * Proxy GT 커밋 수집 (문서 12-evaluation.md 12.3).
 *
 * <pre>
 *   F       = 커밋에서 바뀐 소스 파일 (.java .xml .ts .tsx)
 *   seed(c) = F 중 변경 라인이 가장 많은 파일 1개 (삭제된 파일 제외)
 *   GT(c)   = F \ seed(c) 중 삭제되지 않은 파일
 * </pre>
 * 삭제된 파일은 커밋 시점 그래프에 없으므로 예측 대상이 될 수 없다. GT 에서 빼고 그 수를 기록한다.
 */
public final class CommitMiner {

    /** 문서 12.3 필터 + 12.2 "커밋 메시지 위생" 키워드. */
    static final List<String> EXCLUDED_KEYWORDS = List.of(
            "format", "typo", "rename", "merge",
            "반영", "원복", "임시", "수정", "롤백", "되돌", "revert", "wip", "temp", "test commit");

    static final int MIN_FILES = 2;
    static final int MAX_FILES = 15;

    public record ChangedFile(String path, int lines, boolean deleted) {
    }

    public record Sample(String sha, String parentSha, Instant time, String message,
                         List<ChangedFile> files, String seed, List<String> groundTruth) {
    }

    /** 수집 결과와 각 필터에서 빠진 수. 보고서의 표본 설명에 쓴다. */
    public record Mined(List<Sample> samples, int scanned, int merges, int byKeyword,
                        int bySize, int noGroundTruth) {
    }

    private CommitMiner() {
    }

    static boolean isSource(String path) {
        return path.endsWith(".java") || path.endsWith(".xml") || path.endsWith(".ts") || path.endsWith(".tsx");
    }

    static boolean excludedMessage(String message) {
        String m = message.toLowerCase(Locale.ROOT);
        return EXCLUDED_KEYWORDS.stream().anyMatch(m::contains);
    }

    /**
     * @param until null 이 아니면 이 시각 이전 커밋만 (문서의 조사 시점에 맞춰 표본을 고정할 때)
     */
    public static Mined mine(Path repoDir, String ref, Instant until) throws IOException {
        return mine(repoDir, ref, until, true);
    }

    public static Mined mine(Path repoDir, String ref, Instant until, boolean keywordFilter) throws IOException {
        List<Sample> samples = new ArrayList<>();
        int scanned = 0, merges = 0, byKeyword = 0, bySize = 0, noGt = 0;
        try (Git git = Git.open(repoDir.toFile());
             RevWalk walk = new RevWalk(git.getRepository());
             DiffFormatter diff = new DiffFormatter(DisabledOutputStream.INSTANCE)) {
            Repository repo = git.getRepository();
            diff.setRepository(repo);
            diff.setDiffComparator(RawTextComparator.DEFAULT);
            diff.setDetectRenames(true);
            walk.markStart(walk.parseCommit(repo.resolve(ref)));

            for (RevCommit c : walk) {
                Instant time = Instant.ofEpochSecond(c.getCommitTime());
                if (until != null && time.isAfter(until)) continue;
                scanned++;
                if (c.getParentCount() != 1) { merges++; continue; }
                if (keywordFilter && excludedMessage(c.getFullMessage())) { byKeyword++; continue; }

                RevCommit parent = walk.parseCommit(c.getParent(0));
                List<ChangedFile> files = new ArrayList<>();
                for (DiffEntry d : diff.scan(parent.getTree(), c.getTree())) {
                    boolean deleted = d.getChangeType() == DiffEntry.ChangeType.DELETE;
                    String path = deleted ? d.getOldPath() : d.getNewPath();
                    if (!isSource(path)) continue;
                    int lines = 0;
                    for (Edit e : diff.toFileHeader(d).toEditList()) lines += e.getLengthA() + e.getLengthB();
                    files.add(new ChangedFile(path, lines, deleted));
                }
                if (files.size() < MIN_FILES || files.size() > MAX_FILES) { bySize++; continue; }

                ChangedFile seed = files.stream().filter(f -> !f.deleted())
                        .max(Comparator.comparingInt(ChangedFile::lines)
                                .thenComparing(ChangedFile::path, Comparator.reverseOrder()))
                        .orElse(null);
                List<String> gt = seed == null ? List.of() : files.stream()
                        .filter(f -> !f.deleted() && !f.path().equals(seed.path()))
                        .map(ChangedFile::path).toList();
                if (gt.isEmpty()) { noGt++; continue; }

                samples.add(new Sample(c.getName(), parent.getName(), time,
                        c.getShortMessage(), files, seed.path(), gt));
            }
        }
        samples.sort(Comparator.comparing(Sample::time));   // 오래된 것부터
        return new Mined(samples, scanned, merges, byKeyword, bySize, noGt);
    }
}
