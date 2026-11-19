package com.gradproject.impact.web;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.gradproject.impact.PostgresTestBase;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.HashMap;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/** 등록 대화상자의 workspace 폴더 목록 : 저장소 수 · 등록 여부 · 숨김 폴더 제외. */
@SpringBootTest
@AutoConfigureMockMvc
class WorkspaceApiTest extends PostgresTestBase {

    // Spring 컨텍스트가 만들어지기 전에 경로가 있어야 하므로 @TempDir 대신 클래스 로딩 시점에 만든다
    static final Path WORKSPACE;

    static {
        try {
            WORKSPACE = Files.createTempDirectory("impact-workspace");
            cloneFixture(WORKSPACE);                                    // Git 저장소 1개
            Files.createDirectories(WORKSPACE.resolve("notes"));         // 저장소 없음
            Files.createDirectories(WORKSPACE.resolve(".cache"));        // 숨김 → 목록에서 뺀다
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
    }

    @DynamicPropertySource
    static void workspace(DynamicPropertyRegistry r) {
        r.add("impact.workspace", WORKSPACE::toString);
    }

    @Autowired MockMvc mvc;
    @Autowired ObjectMapper mapper;

    @Test
    void workspace_아래_폴더를_저장소_수와_등록_여부와_함께_준다() throws Exception {
        JsonNode before = folders();
        assertThat(before.get("exists").asBoolean()).isTrue();
        Map<String, JsonNode> byName = byName(before);
        assertThat(byName).containsOnlyKeys("notes", "sample-project");
        assertThat(byName.get("notes").get("repositories").asInt()).isZero();
        assertThat(byName.get("sample-project").get("repositories").asInt()).isEqualTo(1);
        assertThat(byName.get("sample-project").get("projectId").isNull()).isTrue();

        String path = byName.get("sample-project").get("path").asText();
        long id = mapper.readTree(mvc.perform(post("/api/v1/projects").contentType(MediaType.APPLICATION_JSON)
                        .content(mapper.writeValueAsString(Map.of("rootPath", path))))
                .andExpect(status().isCreated()).andReturn().getResponse().getContentAsString(StandardCharsets.UTF_8))
                .get("id").asLong();

        assertThat(byName(folders()).get("sample-project").get("projectId").asLong()).isEqualTo(id);
    }

    private JsonNode folders() throws Exception {
        return mapper.readTree(mvc.perform(get("/api/v1/workspace/folders")).andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString(StandardCharsets.UTF_8));
    }

    private static Map<String, JsonNode> byName(JsonNode listing) {
        Map<String, JsonNode> out = new HashMap<>();
        listing.get("folders").forEach(f -> out.put(f.get("name").asText(), f));
        return out;
    }
}
