package com.gradproject.impact.service;

import com.gradproject.impact.engine.vcs.ChangeAnalyzer;
import org.eclipse.jgit.api.Git;
import org.eclipse.jgit.api.ListBranchCommand;
import org.eclipse.jgit.lib.ObjectId;
import org.eclipse.jgit.lib.Ref;
import org.eclipse.jgit.lib.Repository;
import org.eclipse.jgit.revwalk.RevCommit;
import org.springframework.stereotype.Service;

import java.io.IOException;
import java.nio.file.Path;
import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;
import java.util.TreeSet;

/**
 * 저장소·비교 화면용 Git 조회 (읽기 전용). 비교 기준·대상을 목록에서 고르게 한다 (문서 10.4, M02).
 * 프로젝트 폴더 아래 저장소를 엔진과 같은 규칙(ChangeAnalyzer.findRepositories)으로 찾는다.
 */
@Service
public class GitBrowser {

    public record RepositoryRefs(String name, String path, String currentBranch, String headSha,
                                 boolean clean, List<String> branches, List<String> tags) {
    }

    /**
     * @param commonBranches 모든 저장소에 있는 브랜치. 엔진은 저장소마다 같은 이름의 기준 브랜치를 찾으므로
     *                       화면은 이 목록을 먼저 보여 준다
     */
    public record ProjectRefs(List<RepositoryRefs> repositories, List<String> commonBranches) {
    }

    public record CommitItem(String repository, String sha, String shortSha, String title, String author,
                             Instant time) {
    }

    public ProjectRefs refs(Path projectRoot) throws IOException {
        List<RepositoryRefs> repos = new ArrayList<>();
        Set<String> common = null;
        for (Path repoPath : ChangeAnalyzer.findRepositories(projectRoot)) {
            try (Git git = Git.open(repoPath.toFile())) {
                Repository repo = git.getRepository();
                Set<String> branches = new TreeSet<>();
                for (Ref ref : git.branchList().setListMode(ListBranchCommand.ListMode.ALL).call()) {
                    String name = Repository.shortenRefName(ref.getName());
                    if (name.endsWith("/HEAD")) continue;
                    // 원격 추적 브랜치는 origin/ 을 떼어 로컬 이름과 합친다. 엔진도 두 이름을 모두 찾는다.
                    branches.add(name.startsWith("origin/") ? name.substring("origin/".length()) : name);
                }
                List<String> tags = git.tagList().call().stream()
                        .map(r -> Repository.shortenRefName(r.getName())).sorted().toList();
                ObjectId head = repo.resolve("HEAD");
                boolean clean = git.status().call().isClean();
                repos.add(new RepositoryRefs(ChangeAnalyzer.repositoryName(projectRoot, repoPath),
                        repoPath.toString().replace('\\', '/'), repo.getBranch(),
                        head == null ? null : head.getName(), clean, List.copyOf(branches), tags));
                if (common == null) common = new LinkedHashSet<>(branches);
                else common.retainAll(branches);
            } catch (Exception e) {
                throw new IOException(repoPath + " 저장소를 읽지 못했습니다: " + e.getMessage(), e);
            }
        }
        return new ProjectRefs(repos, common == null ? List.of() : List.copyOf(new TreeSet<>(common)));
    }

    /**
     * ref 의 최근 커밋. 저장소가 여럿이면 저장소마다 limit 개씩 읽어 시간순으로 합친다.
     * 해당 ref 가 없는 저장소는 건너뛴다.
     */
    public List<CommitItem> commits(Path projectRoot, String ref, int limit) throws IOException {
        List<CommitItem> out = new ArrayList<>();
        for (Path repoPath : ChangeAnalyzer.findRepositories(projectRoot)) {
            try (Git git = Git.open(repoPath.toFile())) {
                ObjectId start = resolve(git.getRepository(), ref == null || ref.isBlank() ? "HEAD" : ref);
                if (start == null) continue;
                String name = ChangeAnalyzer.repositoryName(projectRoot, repoPath);
                for (RevCommit c : git.log().add(start).setMaxCount(limit).call()) {
                    out.add(new CommitItem(name, c.getName(), c.getName().substring(0, 7), c.getShortMessage(),
                            c.getAuthorIdent().getName(), Instant.ofEpochSecond(c.getCommitTime())));
                }
            } catch (Exception e) {
                throw new IOException(repoPath + " 커밋을 읽지 못했습니다: " + e.getMessage(), e);
            }
        }
        out.sort((a, b) -> b.time().compareTo(a.time()));
        return out.size() > limit ? out.subList(0, limit) : out;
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
