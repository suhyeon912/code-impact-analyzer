package com.gradproject.impact.web;

import com.fasterxml.jackson.core.type.TypeReference;
import com.gradproject.impact.engine.impact.PropagationConfig;
import com.gradproject.impact.engine.risk.RiskScore;
import com.gradproject.impact.engine.risk.RiskScorer;
import com.gradproject.impact.repository.AnalysisStore;
import com.gradproject.impact.repository.Json;
import com.gradproject.impact.repository.ProjectStore;
import com.gradproject.impact.repository.QueryStore;
import com.gradproject.impact.repository.QueryStore.ImpactFilter;
import com.gradproject.impact.service.AnalysisOrchestrator;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.net.URI;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

/**
 * 분석 실행·조회 API. 문서 09-api.md 9.2 ~ 9.7.
 *
 * <p>저장소 등록(9.1 /repositories)은 11주차 화면과 함께 붙인다. 그 전까지는 분석 요청에
 * 개발자 PC 의 프로젝트 폴더 경로를 직접 넣는다.
 */
@RestController
@RequestMapping("/api/v1/analyses")
public class AnalysisController {

    /**
     * POST /analyses 본문. 등록한 프로젝트는 projectId, 등록하지 않은 폴더는 projectPath 로 지정한다
     * (projectPath 로 분석하면 그 폴더도 자동으로 등록된다). config 를 생략하면 서버 기본값을 쓴다.
     */
    public record AnalysisRequest(Long projectId, String projectPath, String projectName, String baseRef,
                                  String compareRef, Config config) {
    }

    public record Config(Double confidenceThreshold, Integer fanInThreshold, Double dataCouplingFactor,
                         Boolean enableDataCoupling) {

        PropagationConfig toEngine() {
            PropagationConfig d = PropagationConfig.defaults();
            return new PropagationConfig(
                    confidenceThreshold != null ? confidenceThreshold : d.confidenceThreshold(),
                    fanInThreshold != null ? fanInThreshold : d.fanInThreshold(),
                    dataCouplingFactor != null ? dataCouplingFactor : d.dataCouplingFactor(),
                    d.maxImpactNodes(),
                    enableDataCoupling != null ? enableDataCoupling : d.enableDataCoupling(),
                    d.maxCoupledSql());   // τ ≥ κ 이면 생성자가 거부한다 → 400
        }
    }

    public record Accepted(long id, String status, int progress) {
    }

    public record RecalculateRequest(Map<String, Double> weights) {
    }

    private final AnalysisOrchestrator orchestrator;
    private final AnalysisStore analyses;
    private final QueryStore query;
    private final ProjectStore projects;
    private final Json json;

    public AnalysisController(AnalysisOrchestrator orchestrator, AnalysisStore analyses, QueryStore query,
                              ProjectStore projects, Json json) {
        this.orchestrator = orchestrator;
        this.analyses = analyses;
        this.query = query;
        this.projects = projects;
        this.json = json;
    }

    // ── 9.2 분석 실행 ─────────────────────────────────────────────────

    @PostMapping
    public ResponseEntity<Accepted> run(@RequestBody AnalysisRequest body) {
        String path = body.projectPath();
        if (body.projectId() != null) {
            path = projects.find(body.projectId()).map(ProjectStore.ProjectRow::rootPath).orElseThrow(() ->
                    new ApiException.NotFound("project-not-found", "프로젝트 " + body.projectId() + " 이(가) 없습니다.", null));
        }
        if (path == null || path.isBlank()) {
            throw new ApiException.BadRequest("invalid-request", "projectId 또는 projectPath 가 필요합니다.");
        }
        Path root = Path.of(path).toAbsolutePath().normalize();
        if (!Files.isDirectory(root)) {
            throw new ApiException.BadRequest("project-not-found", PathHints.folderMissing(path, root));
        }
        PropagationConfig config;
        try {
            config = body.config() == null ? PropagationConfig.defaults() : body.config().toEngine();
        } catch (IllegalArgumentException e) {
            throw new ApiException.BadRequest("invalid-config", e.getMessage());
        }
        long id = orchestrator.submitAsync(new AnalysisOrchestrator.Request(root, body.projectName(),
                blankToNull(body.baseRef()), blankToNull(body.compareRef()), config, null));
        return ResponseEntity.accepted().location(URI.create("/api/v1/analyses/" + id))
                .body(new Accepted(id, AnalysisStore.Status.PENDING.name(), 0));
    }

    /** 분석 이력 (docs/10 10.8). 프로젝트·Risk 등급·기간으로 거른다. */
    @GetMapping
    public QueryStore.PageResult<QueryStore.AnalysisListItem> list(
            @RequestParam(required = false) Long projectId,
            @RequestParam(required = false) String project,
            @RequestParam(required = false) String level,
            @RequestParam(required = false) Integer days,
            @RequestParam(defaultValue = "0") int page, @RequestParam(defaultValue = "20") int size) {
        var filter = new QueryStore.HistoryFilter(projectId, project,
                level == null || level.isBlank() ? null : level.toUpperCase(Locale.ROOT),
                days == null ? null : clamp(days, 1, 3650));
        return query.analyses(filter, Math.max(page, 0), clamp(size, 1, 100));
    }

    // ── 9.3 상태 폴링 ─────────────────────────────────────────────────

    @GetMapping("/{id}")
    public QueryStore.AnalysisView get(@PathVariable long id) {
        return query.analysis(id).orElseThrow(() -> notFound(id));
    }

    @DeleteMapping("/{id}")
    public ResponseEntity<Void> delete(@PathVariable long id) {
        AnalysisStore.AnalysisRow row = analyses.find(id).orElseThrow(() -> notFound(id));
        if (!isTerminal(row.status())) {
            throw new ApiException.Conflict("analysis-in-progress", "진행 중인 분석은 삭제할 수 없습니다.", id);
        }
        analyses.delete(id);
        return ResponseEntity.noContent().build();
    }

    // ── 결과 조회 (완료된 분석만) ──────────────────────────────────────

    @GetMapping("/{id}/changes")
    public QueryStore.ChangesView changes(@PathVariable long id) {
        completed(id);
        return query.changes(id);
    }

    /**
     * 파일 하나의 unified diff (3차 UI 개선, 변경사항 화면의 diff 보기).
     * 내용은 저장하지 않으므로 저장된 base·compare 커밋으로 그때 다시 만든다.
     */
    @GetMapping("/{id}/changes/diff")
    public com.gradproject.impact.service.FileDiff.Result diff(@PathVariable long id,
                                                               @RequestParam String repository,
                                                               @RequestParam String path) {
        completed(id);
        QueryStore.AnalysisView view = query.analysis(id).orElseThrow(() -> notFound(id));
        QueryStore.RepositoryRef repo = view.repositories().stream()
                .filter(r -> r.name().equals(repository)).findFirst()
                .orElseThrow(() -> new ApiException.NotFound("repository-not-found", "이 분석에 없는 저장소입니다: " + repository, id));
        try {
            return com.gradproject.impact.service.FileDiff.of(view.projectRoot(), repo, path);
        } catch (com.gradproject.impact.service.FileDiff.Unavailable e) {
            throw new ApiException.NotFound("repository-unavailable", e.getMessage(), id);
        } catch (java.io.IOException e) {
            throw new ApiException.Conflict("diff-failed", "diff 를 만들지 못했습니다: " + e.getMessage(), id);
        }
    }

    /**
     * 9.4 영향 노드. kind·type 은 쉼표로 여러 개, sort 는 {@code confidence,desc} 형식.
     * includePath=true 면 증거 경로를 함께 준다 (화면이 노드마다 9.5 를 따로 부르지 않게).
     */
    @GetMapping("/{id}/impact")
    public QueryStore.ImpactPage impact(@PathVariable long id,
                                        @RequestParam(required = false) String kind,
                                        @RequestParam(required = false) String type,
                                        @RequestParam(required = false) Double minConfidence,
                                        @RequestParam(defaultValue = "confidence,desc") String sort,
                                        @RequestParam(defaultValue = "0") int page,
                                        @RequestParam(defaultValue = "50") int size,
                                        @RequestParam(defaultValue = "false") boolean includePath) {
        completed(id);
        String[] s = sort.split(",");
        boolean asc = s.length > 1 && s[1].trim().equalsIgnoreCase("asc");
        return query.impact(id, new ImpactFilter(csv(kind), csv(type), minConfidence, s[0].trim(), asc,
                Math.max(page, 0), clamp(size, 1, 2000), includePath));
    }

    /** 9.5 증거 경로. 한 노드가 여러 종류로 잡혔으면 kind 로 고를 수 있다. */
    @GetMapping("/{id}/impact/{nodeId}/path")
    public QueryStore.PathView path(@PathVariable long id, @PathVariable long nodeId,
                                    @RequestParam(required = false) String kind) {
        completed(id);
        return query.path(id, nodeId, kind == null ? null : kind.toUpperCase(Locale.ROOT))
                .orElseThrow(() -> new ApiException.NotFound("node-not-impacted",
                        "분석 " + id + " 의 영향 결과에 노드 " + nodeId + " 가 없습니다.", id));
    }

    /** 9.6 그래프 서브셋. */
    @GetMapping("/{id}/graph")
    public QueryStore.GraphView graph(@PathVariable long id,
                                      @RequestParam(required = false) Long focus,
                                      @RequestParam(defaultValue = "2") int hops,
                                      @RequestParam(defaultValue = "0") double minConfidence,
                                      @RequestParam(defaultValue = "150") int maxNodes) {
        AnalysisStore.AnalysisRow row = completed(id);
        return query.graph(id, row.snapshotId(), focus, clamp(hops, 1, 5), minConfidence, clamp(maxNodes, 1, 1000));
    }

    @GetMapping("/{id}/risk")
    public QueryStore.RiskView risk(@PathVariable long id) {
        completed(id);
        return query.risk(id).orElseThrow(() -> new ApiException.NotFound("risk-not-found",
                "위험도가 없습니다. 변경 분석 없이 실행한 분석입니다.", id));
    }

    /**
     * 9.7 가중치만 바꿔 재계산. 하위 점수는 저장되어 있으므로 가중합만 다시 구한다.
     * 결과는 저장하지 않는다 (화면에서 가중치를 바꿔 보는 용도).
     */
    @PostMapping("/{id}/risk/recalculate")
    public Map<String, Object> recalculate(@PathVariable long id, @RequestBody RecalculateRequest body) {
        completed(id);
        Map<String, Double> weights = body.weights();
        if (weights == null || weights.isEmpty()) {
            throw new ApiException.BadRequest("invalid-weights", "weights 는 필수입니다.");
        }
        double sum = weights.values().stream().mapToDouble(Double::doubleValue).sum();
        if (Math.abs(sum - 1.0) > 1e-6) {
            throw new ApiException.BadRequest("invalid-weights", String.format(Locale.ROOT, "가중치 합이 1 이 아닙니다 (%.3f).", sum));
        }
        if (!RiskScorer.defaultWeights().keySet().containsAll(weights.keySet())) {
            throw new ApiException.BadRequest("invalid-weights",
                    "알 수 없는 항목이 있습니다. 사용 가능 : " + RiskScorer.defaultWeights().keySet());
        }
        String stored = query.riskSubScoresJson(id);
        if (stored == null) {
            throw new ApiException.NotFound("risk-not-found", "위험도가 없습니다.", id);
        }
        List<RiskScore.SubScore> subs = json.read(stored, new TypeReference<>() {
        });
        double total = Math.round(RiskScorer.combine(subs, weights) * 10) / 10.0;
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("total", total);
        out.put("level", RiskScore.levelOf(total));
        out.put("weights", weights);
        out.put("subScores", subs);
        return out;
    }

    @GetMapping("/{id}/tests")
    public QueryStore.TestsView tests(@PathVariable long id) {
        completed(id);
        return query.tests(id);
    }

    // ── 도구 ──────────────────────────────────────────────────────────

    private AnalysisStore.AnalysisRow completed(long id) {
        AnalysisStore.AnalysisRow row = analyses.find(id).orElseThrow(() -> notFound(id));
        if (row.status() == AnalysisStore.Status.FAILED) {
            throw new ApiException.Conflict("analysis-failed", "실패한 분석입니다: " + row.errorMessage(), id);
        }
        if (!isTerminal(row.status())) {
            throw new ApiException.Conflict("analysis-in-progress",
                    "분석이 아직 진행 중입니다 (" + row.status() + ", " + row.progress() + "%).", id);
        }
        return row;
    }

    private static boolean isTerminal(AnalysisStore.Status s) {
        return s == AnalysisStore.Status.COMPLETED || s == AnalysisStore.Status.COMPLETED_WITHOUT_NARRATION
                || s == AnalysisStore.Status.FAILED;
    }

    private static ApiException notFound(long id) {
        return new ApiException.NotFound("analysis-not-found", "분석 " + id + " 이(가) 없습니다.", id);
    }

    private static List<String> csv(String v) {
        if (v == null || v.isBlank()) return null;
        return Arrays.stream(v.split(",")).map(String::trim).filter(x -> !x.isEmpty())
                .map(x -> x.toUpperCase(Locale.ROOT)).toList();
    }

    private static String blankToNull(String v) {
        return v == null || v.isBlank() ? null : v.trim();
    }

    private static int clamp(int v, int min, int max) {
        return Math.max(min, Math.min(max, v));
    }
}
