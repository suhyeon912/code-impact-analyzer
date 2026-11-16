package com.gradproject.impact.web;

import com.gradproject.impact.engine.vcs.ChangeAnalyzer;
import com.gradproject.impact.repository.ProjectStore;
import com.gradproject.impact.service.GitBrowser;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.io.IOException;
import java.net.URI;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;

/**
 * 프로젝트(저장소) 등록·선택과 비교 기준 조회. 문서 09-api.md 9.1 의 /repositories 에 해당한다.
 *
 * <p>문서는 원격 저장소(URL, PAT)를 등록하는 것으로 설계했지만, 엔진은 프로젝트 폴더 아래의 저장소 N개를
 * 한 번에 분석하므로 등록 단위를 "프로젝트 폴더" 로 바꿨다. 원격 clone 은 지원하지 않는다
 * (회사 저장소 인증 정보를 서버에 보관하지 않기 위함이기도 하다).
 */
@RestController
@RequestMapping("/api/v1/projects")
public class ProjectController {

    public record RegisterRequest(String rootPath, String name) {
    }

    private final ProjectStore projects;
    private final GitBrowser git;

    public ProjectController(ProjectStore projects, GitBrowser git) {
        this.projects = projects;
        this.git = git;
    }

    @GetMapping
    public List<ProjectStore.ProjectRow> list() {
        return projects.list();
    }

    /** 폴더 아래에 Git 저장소가 하나도 없으면 등록하지 않는다 (변경 분석을 할 수 없으므로). */
    @PostMapping
    public ResponseEntity<ProjectStore.ProjectRow> register(@RequestBody RegisterRequest body) throws IOException {
        if (body.rootPath() == null || body.rootPath().isBlank()) {
            throw new ApiException.BadRequest("invalid-request", "rootPath 는 필수입니다.");
        }
        Path root = Path.of(body.rootPath().trim()).toAbsolutePath().normalize();
        if (!Files.isDirectory(root)) {
            throw new ApiException.BadRequest("project-not-found", PathHints.folderMissing(body.rootPath(), root));
        }
        if (ChangeAnalyzer.findRepositories(root).isEmpty()) {
            throw new ApiException.BadRequest("no-git-repository",
                    "폴더 아래(깊이 3 이내)에서 Git 저장소를 찾지 못했습니다: " + root);
        }
        String name = body.name() == null || body.name().isBlank() ? root.getFileName().toString() : body.name().trim();
        long id = projects.register(root.toString().replace('\\', '/'), name);
        return ResponseEntity.created(URI.create("/api/v1/projects/" + id)).body(projects.find(id).orElseThrow());
    }

    @GetMapping("/{id}")
    public ProjectStore.ProjectRow get(@PathVariable long id) {
        return find(id);
    }

    @DeleteMapping("/{id}")
    public ResponseEntity<Void> delete(@PathVariable long id) {
        find(id);
        if (!projects.deleteIfUnused(id)) {
            throw new ApiException.Conflict("project-has-analyses",
                    "분석 기록이 있는 프로젝트는 지울 수 없습니다. 분석 이력을 먼저 지우십시오.", null);
        }
        return ResponseEntity.status(HttpStatus.NO_CONTENT).build();
    }

    /** 9.1 /refs — 저장소별 브랜치·태그, 그리고 모든 저장소에 공통인 브랜치. */
    @GetMapping("/{id}/refs")
    public GitBrowser.ProjectRefs refs(@PathVariable long id) throws IOException {
        return git.refs(rootOf(id));
    }

    /** 9.1 /commits — ref 의 최근 커밋 (저장소가 여럿이면 합쳐서 시간순). */
    @GetMapping("/{id}/commits")
    public List<GitBrowser.CommitItem> commits(@PathVariable long id, @RequestParam(required = false) String ref,
                                               @RequestParam(defaultValue = "20") int limit) throws IOException {
        return git.commits(rootOf(id), ref, Math.max(1, Math.min(100, limit)));
    }

    private ProjectStore.ProjectRow find(long id) {
        return projects.find(id).orElseThrow(() ->
                new ApiException.NotFound("project-not-found", "프로젝트 " + id + " 이(가) 없습니다.", null));
    }

    private Path rootOf(long id) {
        ProjectStore.ProjectRow p = find(id);
        if (p.rootPath() == null) {
            throw new ApiException.NotFound("project-not-found", "프로젝트 " + id + " 의 폴더 경로가 없습니다.", null);
        }
        Path root = Path.of(p.rootPath());
        if (!Files.isDirectory(root)) {
            throw new ApiException.NotFound("project-folder-missing", "등록된 폴더가 더 이상 없습니다: " + root, null);
        }
        return root;
    }
}
