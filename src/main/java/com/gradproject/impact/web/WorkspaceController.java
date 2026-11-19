package com.gradproject.impact.web;

import com.gradproject.impact.engine.vcs.ChangeAnalyzer;
import com.gradproject.impact.repository.ProjectStore;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.stream.Collectors;
import java.util.stream.Stream;

/**
 * 등록 대화상자의 「workspace 폴더 고르기」. 서버가 볼 수 있는 workspace 폴더 바로 아래 폴더를 보여 준다.
 *
 * <p>브라우저는 PC 의 실제 경로를 서버에 넘길 수 없고, 서버(Docker)는 workspace 로 연결된 폴더만 볼 수 있다.
 * 그래서 경로를 손으로 적게 하지 않고, 서버가 보는 폴더 목록에서 고르게 한다.
 */
@RestController
@RequestMapping("/api/v1/workspace")
public class WorkspaceController {

    /** repositories : 폴더 아래(깊이 3 이내) Git 저장소 수 (0 이면 등록할 수 없다). projectId : 이미 등록됐으면 그 프로젝트. */
    public record Folder(String name, String path, int repositories, Long projectId) {
    }

    public record Listing(String root, boolean exists, List<Folder> folders) {
    }

    private final Path root;
    private final ProjectStore projects;

    public WorkspaceController(@Value("${impact.workspace:./workspace}") String workspace, ProjectStore projects) {
        this.root = Path.of(workspace).toAbsolutePath().normalize();
        this.projects = projects;
    }

    @GetMapping("/folders")
    public Listing folders() throws IOException {
        String rootText = slash(root);
        if (!Files.isDirectory(root)) return new Listing(rootText, false, List.of());

        Map<String, Long> registered = projects.list().stream()
                .filter(p -> p.rootPath() != null)
                .collect(Collectors.toMap(p -> p.rootPath().replace('\\', '/'), ProjectStore.ProjectRow::id, (a, b) -> a));

        List<Folder> out = new ArrayList<>();
        try (Stream<Path> children = Files.list(root)) {
            for (Path dir : children.filter(Files::isDirectory)
                    .filter(d -> !d.getFileName().toString().startsWith("."))
                    .sorted(Comparator.comparing(d -> d.getFileName().toString().toLowerCase()))
                    .toList()) {
                String path = slash(dir);
                out.add(new Folder(dir.getFileName().toString(), path,
                        ChangeAnalyzer.findRepositories(dir).size(), registered.get(path)));
            }
        }
        return new Listing(rootText, true, out);
    }

    private static String slash(Path p) {
        return p.toString().replace('\\', '/');
    }
}
