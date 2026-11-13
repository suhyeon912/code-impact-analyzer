package com.gradproject.impact.web;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.gradproject.impact.PostgresTestBase;
import org.eclipse.jgit.api.Git;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/** 저장소·비교 화면 API : 프로젝트 등록, 브랜치·커밋 조회, 등록한 프로젝트로 분석 실행. */
@SpringBootTest
@AutoConfigureMockMvc
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class ProjectApiTest extends PostgresTestBase {

    @TempDir
    static Path workDir;

    @Autowired MockMvc mvc;
    @Autowired ObjectMapper mapper;

    Path project;
    long projectId;

    @BeforeAll
    void register() throws Exception {
        project = cloneFixture(workDir);
        JsonNode p = read(mvc.perform(post("/api/v1/projects").contentType(MediaType.APPLICATION_JSON)
                        .content(body(Map.of("rootPath", project.toString(), "name", "예제 프로젝트"))))
                .andExpect(status().isCreated()).andReturn());
        projectId = p.get("id").asLong();
        assertThat(p.get("name").asText()).isEqualTo("예제 프로젝트");
    }

    @Test
    void 등록한_프로젝트가_목록에_나온다() throws Exception {
        JsonNode list = read(mvc.perform(get("/api/v1/projects")).andExpect(status().isOk()).andReturn());
        List<Long> ids = new ArrayList<>();
        list.forEach(n -> ids.add(n.get("id").asLong()));
        assertThat(ids).contains(projectId);
    }

    @Test
    void 같은_폴더를_다시_등록하면_이름만_바뀐다() throws Exception {
        JsonNode again = read(mvc.perform(post("/api/v1/projects").contentType(MediaType.APPLICATION_JSON)
                        .content(body(Map.of("rootPath", project.toString(), "name", "예제 프로젝트"))))
                .andExpect(status().isCreated()).andReturn());
        assertThat(again.get("id").asLong()).isEqualTo(projectId);
    }

    @Test
    void Git_저장소가_없는_폴더는_등록하지_않는다() throws Exception {
        Path empty = Files.createDirectories(workDir.resolve("not-a-repo"));
        mvc.perform(post("/api/v1/projects").contentType(MediaType.APPLICATION_JSON)
                        .content(body(Map.of("rootPath", empty.toString()))))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.type").value("https://impact.local/errors/no-git-repository"));
    }

    @Test
    void 브랜치와_커밋을_고를_수_있게_준다() throws Exception {
        JsonNode refs = read(mvc.perform(get("/api/v1/projects/{id}/refs", projectId))
                .andExpect(status().isOk()).andReturn());
        JsonNode repo = refs.get("repositories").get(0);
        assertThat(refs.get("repositories").size()).isEqualTo(1);
        List<String> branches = new ArrayList<>();
        repo.get("branches").forEach(b -> branches.add(b.asText()));
        assertThat(branches).contains(repo.get("currentBranch").asText());
        assertThat(repo.get("clean").asBoolean()).isTrue();
        assertThat(refs.get("commonBranches").size()).isPositive();

        JsonNode commits = read(mvc.perform(get("/api/v1/projects/{id}/commits", projectId).param("limit", "2"))
                .andExpect(status().isOk()).andReturn());
        assertThat(commits.size()).isEqualTo(2);
        assertThat(commits.get(0).get("sha").asText()).isEqualTo(repo.get("headSha").asText());
        assertThat(commits.get(0).get("title").asText()).isNotBlank();
    }

    @Test
    void 등록한_프로젝트로_분석하고_분석_기록이_있으면_삭제를_막는다() throws Exception {
        long id = read(mvc.perform(post("/api/v1/analyses").contentType(MediaType.APPLICATION_JSON)
                        .content(body(Map.of("projectId", projectId, "baseRef", "HEAD~1"))))
                .andExpect(status().isAccepted()).andReturn()).get("id").asLong();
        long deadline = System.currentTimeMillis() + 120_000;
        String state = "";
        while (System.currentTimeMillis() < deadline) {
            state = read(mvc.perform(get("/api/v1/analyses/{id}", id)).andReturn()).get("status").asText();
            if (state.equals("COMPLETED") || state.equals("FAILED")) break;
            Thread.sleep(300);
        }
        assertThat(state).isEqualTo("COMPLETED");
        mvc.perform(get("/api/v1/analyses/{id}", id)).andExpect(jsonPath("$.projectName").value("예제 프로젝트"));
        mvc.perform(get("/api/v1/projects/{id}", projectId)).andExpect(jsonPath("$.lastRiskLevel").value("MEDIUM"));

        mvc.perform(delete("/api/v1/projects/{id}", projectId))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.type").value("https://impact.local/errors/project-has-analyses"));
    }

    @Test
    void 분석_기록이_없는_프로젝트는_지울_수_있다() throws Exception {
        Path other = workDir.resolve("other-repo");
        try (Git ignored = Git.init().setDirectory(other.toFile()).call()) {
            // 빈 저장소
        }
        long id = read(mvc.perform(post("/api/v1/projects").contentType(MediaType.APPLICATION_JSON)
                        .content(body(Map.of("rootPath", other.toString()))))
                .andExpect(status().isCreated()).andReturn()).get("id").asLong();
        mvc.perform(delete("/api/v1/projects/{id}", id)).andExpect(status().isNoContent());
        mvc.perform(get("/api/v1/projects/{id}", id)).andExpect(status().isNotFound());
    }

    private JsonNode read(MvcResult result) throws Exception {
        return mapper.readTree(result.getResponse().getContentAsString(StandardCharsets.UTF_8));
    }

    private String body(Object value) throws Exception {
        return mapper.writeValueAsString(value);
    }
}
