package com.gradproject.impact.service;

import com.gradproject.impact.engine.ProjectAnalyzer;
import com.gradproject.impact.engine.impact.PropagationConfig;
import com.gradproject.impact.engine.vcs.ChangeSet;
import com.gradproject.impact.repository.AnalysisStore;
import com.gradproject.impact.repository.AnalysisStore.Status;
import com.gradproject.impact.repository.GraphStore;
import com.gradproject.impact.repository.Json;
import com.gradproject.impact.repository.ProjectStore;
import com.gradproject.impact.repository.ResultStore;
import org.eclipse.jgit.api.Git;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.event.EventListener;
import org.springframework.core.task.TaskExecutor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;

import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.ArrayList;
import java.util.HexFormat;
import java.util.List;

/**
 * 분석 한 건을 실행하고 결과를 DB 에 남긴다. 문서 03-pipeline.md 의 전체 흐름.
 *
 * <p>상태는 별도 트랜잭션으로 바로바로 기록한다. 화면이 진행률을 폴링하기 때문이다.
 * 결과 저장은 한 트랜잭션으로 묶어서, 중간에 실패하면 반쪽짜리 결과가 남지 않게 한다.
 * REST 진입점은 {@link #submitAsync} 로 분석 행만 만들고 실행은 전용 스레드 풀에 넘긴다.
 */
@Service
public class AnalysisOrchestrator {

    private static final Logger log = LoggerFactory.getLogger(AnalysisOrchestrator.class);

    /** 작업 트리 비교의 compare_ref 표기. */
    public static final String WORKTREE = "WORKTREE";

    /**
     * @param projectRoot  분석할 프로젝트 폴더 (하위 Git 저장소를 모두 찾는다)
     * @param projectName  null 이면 폴더 이름
     * @param baseRef      비교 기준. null 이면 변경 분석 없이 그래프만 만든다
     * @param compareRef   비교 대상. null 이면 작업 트리
     * @param seedPattern  노드 키에 이 문자열이 들어간 선언을 변경으로 간주 (실험용, 보통 null)
     */
    public record Request(Path projectRoot, String projectName, String baseRef, String compareRef,
                          PropagationConfig config, String seedPattern) {

        public static Request of(Path projectRoot, String baseRef) {
            return new Request(projectRoot, null, baseRef, null, PropagationConfig.defaults(), null);
        }

        public Request withConfig(PropagationConfig config) {
            return new Request(projectRoot, projectName, baseRef, compareRef, config, seedPattern);
        }
    }

    private final ProjectStore projects;
    private final AnalysisStore analyses;
    private final GraphStore graphs;
    private final ResultStore results;
    private final Json json;
    private final TransactionTemplate tx;
    private final TaskExecutor executor;
    private final Path tsAnalyzer;

    public AnalysisOrchestrator(ProjectStore projects, AnalysisStore analyses, GraphStore graphs,
                                ResultStore results, Json json, TransactionTemplate tx,
                                @Qualifier(AsyncConfig.ANALYSIS_EXECUTOR) TaskExecutor executor,
                                @Value("${impact.ts-analyzer:ts-analyzer/index.js}") String tsAnalyzer) {
        this.projects = projects;
        this.analyses = analyses;
        this.graphs = graphs;
        this.results = results;
        this.json = json;
        this.tx = tx;
        this.executor = executor;
        this.tsAnalyzer = Path.of(tsAnalyzer).toAbsolutePath().normalize();
    }

    @EventListener(ApplicationReadyEvent.class)
    public void cleanUpInterrupted() {
        int n = analyses.failInterrupted();
        if (n > 0) log.warn("이전 실행에서 끝나지 않은 분석 {}건을 FAILED 로 정리했습니다.", n);
    }

    /** 분석 행을 만든다. 실행은 {@link #execute} 로 따로 해서, 나중에 비동기로 넘길 수 있게 한다. */
    public long submit(Request request) {
        Path root = request.projectRoot().toAbsolutePath().normalize();
        String name = request.projectName() != null ? request.projectName() : root.getFileName().toString();
        String rootPath = root.toString().replace('\\', '/');
        long projectId = projects.findOrCreateByRoot(rootPath, name);   // 등록하지 않은 폴더도 분석하면 등록된다
        return analyses.create(projectId, rootPath, json.write(request.config()));
    }

    public long run(Request request) {
        long id = submit(request);
        execute(id, request);
        return id;
    }

    /**
     * REST 진입점(POST /analyses)용. 분석 행만 만들고 바로 돌려준 뒤 실행은 별도 스레드에서 한다.
     * 같은 프로젝트에 진행 중인 분석이 있으면 거부한다 (문서 9.8 analysis-in-progress).
     */
    public long submitAsync(Request request) {
        long id;
        synchronized (this) {   // 확인과 생성 사이에 같은 프로젝트 요청이 끼어들지 않게 한다
            Path root = request.projectRoot().toAbsolutePath().normalize();
            analyses.findRunning(root.toString().replace('\\', '/')).ifPresent(running -> {
                throw new AnalysisInProgressException(running);
            });
            id = submit(request);
        }
        executor.execute(() -> execute(id, request));
        return id;
    }

    /** 같은 프로젝트 폴더에 끝나지 않은 분석이 있을 때. */
    public static class AnalysisInProgressException extends RuntimeException {
        private final long runningId;

        public AnalysisInProgressException(long runningId) {
            super("같은 프로젝트의 분석 " + runningId + " 이(가) 아직 진행 중입니다.");
            this.runningId = runningId;
        }

        public long runningId() {
            return runningId;
        }
    }

    public void execute(long analysisId, Request request) {
        Path root = request.projectRoot().toAbsolutePath().normalize();
        long projectId = analyses.find(analysisId).orElseThrow().projectId();
        CommitCheckout checkout = null;
        try {
            analyses.start(analysisId);
            Path analyzeRoot = root;
            // 비교 대상이 지금 체크아웃과 다른 과거 커밋이면, 그 커밋을 임시 폴더에 꺼내 그곳을 분석한다.
            if (CommitCheckout.needed(root, request.compareRef())) {
                analyses.progress(analysisId, Status.FETCHING, 5);
                checkout = CommitCheckout.prepare(root, request.compareRef());
                analyzeRoot = checkout.root();
            }
            analyses.progress(analysisId, Status.PARSING, 10);
            ProjectAnalyzer.Result analyzed = ProjectAnalyzer.analyze(analyzeRoot, tsAnalyzer,
                    request.baseRef(), request.compareRef(), request.config(), request.seedPattern());

            analyses.progress(analysisId, Status.BUILDING_GRAPH, 70);
            String sourceKey = sourceKey(analyzed.changes());   // 임시 폴더가 남아 있을 때 계산한다 (작업 트리 상태 확인)
            ProjectAnalyzer.Result result = checkout == null ? analyzed : restorePaths(analyzed, checkout);
            tx.executeWithoutResult(status -> persist(analysisId, projectId, request, result, sourceKey));
            log.info("분석 {} 완료 : 노드 {} / 엣지 {}", analysisId,
                    result.graph().nodeCount(), result.graph().edgeCount());
        } catch (Exception e) {
            log.warn("분석 {} 실패", analysisId, e);
            analyses.fail(analysisId, e.getClass().getSimpleName() + ": " + e.getMessage());
        } finally {
            if (checkout != null) checkout.close();
        }
    }

    /** 임시 체크아웃에서 분석한 결과의 저장소 경로·경고 문구를 원래 프로젝트 경로로 되돌린다. */
    private static ProjectAnalyzer.Result restorePaths(ProjectAnalyzer.Result r, CommitCheckout checkout) {
        List<String> warnings = new ArrayList<>(checkout.warnings());
        r.warnings().forEach(w -> warnings.add(checkout.restorePath(w)));
        ChangeSet.Result changes = r.changes();
        if (changes != null) {
            List<ChangeSet.RepositoryDiff> repos = changes.repositories().stream()
                    .map(d -> new ChangeSet.RepositoryDiff(d.name(), checkout.restorePath(d.path()), d.baseRef(),
                            d.compareRef(), d.baseSha(), d.compareSha(), d.changedFiles()))
                    .toList();
            changes = new ChangeSet.Result(repos, changes.files(), changes.symbols(),
                    changes.warnings().stream().map(checkout::restorePath).toList());
        }
        return new ProjectAnalyzer.Result(r.graph(), r.stats(), warnings, changes, r.impact(), r.risk(), r.testSupport());
    }

    private void persist(long analysisId, long projectId, Request request,
                         ProjectAnalyzer.Result result, String sourceKey) {
        ChangeSet.Result changes = result.changes();
        if (changes != null) {
            for (ChangeSet.RepositoryDiff repo : changes.repositories()) {
                long repoId = projects.upsertLocalRepository(projectId, repo.name(), repo.path());
                analyses.addRepository(analysisId, repoId, repo.baseRef(),
                        repo.compareRef() != null ? repo.compareRef() : WORKTREE,
                        repo.baseSha(), repo.compareSha());
            }
        }

        GraphStore.Snapshot snapshot = graphs.saveOrReuse(projectId, sourceKey, result.graph());
        List<String> warnings = new ArrayList<>(result.warnings());
        if (snapshot.skippedEdges() > 0) {
            warnings.add("양 끝 노드가 없어 저장하지 않은 엣지 " + snapshot.skippedEdges() + "건");
        }

        if (changes != null) results.saveChanges(analysisId, changes, snapshot.nodeIds());
        if (result.impact() != null) results.saveImpact(analysisId, result.impact(), snapshot.nodeIds());
        if (result.risk() != null) results.saveRisk(analysisId, result.risk());
        if (result.testSupport() != null) {
            results.saveTestSupport(analysisId, result.testSupport(), snapshot.nodeIds());
        }

        // 영향 요약에 "프로젝트에 테스트 코드가 있는가" 를 함께 남긴다. 테스트 지원 화면의 안내 문구가 이 값으로 갈린다.
        java.util.Map<String, Object> impactStats = result.impact() == null ? new java.util.LinkedHashMap<>()
                : json.readMap(json.write(result.impact().stats()));
        if (result.testSupport() != null) impactStats.put("projectHasTests", result.testSupport().projectHasTests());
        analyses.complete(analysisId, snapshot.id(), json.write(result.stats()), json.write(warnings),
                json.write(impactStats));
    }

    /**
     * 그래프 재사용 키. 그래프는 작업 트리에서 만들어지므로, 모든 저장소의 작업 트리가 깨끗해서
     * 내용이 커밋과 같다고 확인될 때만 키를 만든다. 수정 중인 파일이 있으면 null (재사용 안 함).
     */
    static String sourceKey(ChangeSet.Result changes) {
        if (changes == null || changes.repositories().isEmpty()) return null;
        List<String> parts = new ArrayList<>();
        for (ChangeSet.RepositoryDiff repo : changes.repositories()) {
            if (repo.compareSha() == null || !isClean(Path.of(repo.path()))) return null;
            parts.add(repo.name() + ":" + repo.compareSha());
        }
        parts.sort(null);
        try {
            byte[] hash = MessageDigest.getInstance("SHA-256")
                    .digest(String.join("\n", parts).getBytes(StandardCharsets.UTF_8));
            return HexFormat.of().formatHex(hash);
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }

    private static boolean isClean(Path repo) {
        try (Git git = Git.open(repo.toFile())) {
            return git.status().call().isClean();
        } catch (Exception e) {
            return false;
        }
    }
}
