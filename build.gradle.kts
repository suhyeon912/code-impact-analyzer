plugins {
    java
    id("org.springframework.boot") version "3.3.4"
    id("io.spring.dependency-management") version "1.1.6"
}

group = "com.gradproject"
version = "0.1.0"

java {
    toolchain { languageVersion = JavaLanguageVersion.of(21) }
}

repositories { mavenCentral() }

dependencies {
    implementation("org.springframework.boot:spring-boot-starter-web")
    implementation("com.fasterxml.jackson.core:jackson-databind")

    // 영속화 — JPA 를 쓰지 않는다. 그래프 대량 삽입은 JdbcTemplate 배치가 필요하고,
    //          엔티티 매핑으로 얻을 이득이 없다 (근거: docs/05-graph-model.md).
    implementation("org.springframework.boot:spring-boot-starter-jdbc")
    implementation("org.flywaydb:flyway-core")
    runtimeOnly("org.flywaydb:flyway-database-postgresql")   // Flyway 10 부터 DB별 모듈 분리
    runtimeOnly("org.postgresql:postgresql")

    // 정적 분석
    implementation("com.github.javaparser:javaparser-symbol-solver-core:3.26.4")
    implementation("com.github.jsqlparser:jsqlparser:4.9")
    implementation("org.eclipse.jgit:org.eclipse.jgit:6.10.0.202406032230-r")

    testImplementation("org.springframework.boot:spring-boot-starter-test")

    // 저장 계층 통합 테스트 — 실제 PostgreSQL 16 컨테이너를 띄워 검증한다 (Docker 필요)
    testImplementation("org.springframework.boot:spring-boot-testcontainers")
    testImplementation("org.testcontainers:postgresql")
}

// Docker Engine 29 부터 최소 API 버전이 1.44 로 올라가, 그 전 Testcontainers 는 접속하지 못한다.
extra["testcontainers.version"] = "1.21.4"

tasks.withType<Test> { useJUnitPlatform() }

// 분석 엔진 CLI
//   ./gradlew runEngine -Pargs="--project <경로> --out out/graph.json"
tasks.register<JavaExec>("runEngine") {
    group = "impact"
    description = "정적 분석 엔진 CLI 실행"
    mainClass.set("com.gradproject.impact.engine.cli.EngineCli")
    classpath = sourceSets["main"].runtimeClasspath
    jvmArgs = listOf("-Dfile.encoding=UTF-8", "-Dstdout.encoding=UTF-8", "-Dstderr.encoding=UTF-8")
    if (project.hasProperty("args")) {
        args = (project.property("args") as String).trim().split(Regex("\\s+"))
    }
}

// ./gradlew runExperiment -Pargs="--repo <대상 저장소> --out <결과 폴더>"
tasks.register<JavaExec>("runExperiment") {
    group = "impact"
    description = "정확도 실험 E1/E2 실행 (문서 12-evaluation.md)"
    mainClass.set("com.gradproject.impact.experiment.AccuracyExperiment")
    classpath = sourceSets["main"].runtimeClasspath
    jvmArgs = listOf("-Dfile.encoding=UTF-8", "-Dstdout.encoding=UTF-8", "-Dstderr.encoding=UTF-8")
    if (project.hasProperty("args")) {
        args = (project.property("args") as String).trim().split(Regex("\\s+"))
    }
}
