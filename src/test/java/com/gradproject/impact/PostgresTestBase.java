package com.gradproject.impact;

import org.eclipse.jgit.api.Git;
import org.springframework.boot.testcontainers.service.connection.ServiceConnection;
import org.testcontainers.containers.PostgreSQLContainer;

import java.nio.file.Files;
import java.nio.file.Path;

/**
 * 실제 PostgreSQL 16 컨테이너를 쓰는 통합 테스트의 공통 부분.
 * 컨테이너는 테스트 JVM 하나에 한 번만 띄우고, 같은 설정의 Spring 컨텍스트도 테스트 클래스끼리 재사용된다.
 */
public abstract class PostgresTestBase {

    // PER_CLASS 에서는 Spring 컨텍스트가 @Container 시작보다 먼저 만들어지므로 클래스 로딩 시점에 띄운다.
    // 정리는 Testcontainers 의 Ryuk 컨테이너가 테스트 JVM 종료 후 맡는다.
    @ServiceConnection
    protected static final PostgreSQLContainer<?> POSTGRES = new PostgreSQLContainer<>("postgres:16-alpine");

    static {
        POSTGRES.start();
    }

    /** 검증용 예제 번들에서 작업 트리를 복원한다. 원본 fixtures 는 건드리지 않는다. */
    protected static Path cloneFixture(Path dir) throws Exception {
        Path project = dir.resolve("sample-project");
        if (Files.exists(project)) return project;
        try (Git ignored = Git.cloneRepository()
                .setURI(Path.of("fixtures", "sample-project.bundle").toAbsolutePath().toString())
                .setDirectory(project.toFile())
                .call()) {
            return project;
        }
    }
}
