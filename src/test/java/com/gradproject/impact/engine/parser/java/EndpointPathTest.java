package com.gradproject.impact.engine.parser.java;

import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 경로 정규화. 화면과 백엔드가 같은 정규형을 써야 매칭되므로,
 * 여기가 틀리면 FE-BE 매칭이 전면 실패한다 (W2 슬래시 중복 버그의 회귀 기준).
 */
class EndpointPathTest {

    @Test
    void 클래스_접두어와_메서드_경로를_슬래시_중복_없이_잇는다() {
        assertThat(EndpointPath.join("/api/member", "/update")).isEqualTo("/api/member/update");
        assertThat(EndpointPath.join("/api/member/", "/update")).isEqualTo("/api/member/update");
        assertThat(EndpointPath.join("api/member", "update")).isEqualTo("/api/member/update");
        assertThat(EndpointPath.join("", "/list")).isEqualTo("/list");
        assertThat(EndpointPath.join("/api", null)).isEqualTo("/api");
    }

    @Test
    void 경로_변수는_표기와_무관하게_와일드카드로_통일한다() {
        assertThat(EndpointPath.normalizePath("/api/member/{id}")).isEqualTo("/api/member/{}");
        assertThat(EndpointPath.normalizePath("/api/member/{id:[0-9]+}")).isEqualTo("/api/member/{}");
        assertThat(EndpointPath.normalizePath("/api/member/:id")).isEqualTo("/api/member/{}");
        assertThat(EndpointPath.normalizePath("/files/{name}.json")).isEqualTo("/files/{}.json");
    }

    @Test
    void query_string과_후행_슬래시를_제거한다() {
        assertThat(EndpointPath.normalizePath("/api/member/list/?page=1")).isEqualTo("/api/member/list");
        assertThat(EndpointPath.normalizePath("//api///member//")).isEqualTo("/api/member");
        assertThat(EndpointPath.normalizePath(null)).isEqualTo("/");
        assertThat(EndpointPath.normalizePath("/")).isEqualTo("/");
    }

    @Test
    void API_노드_표기() {
        assertThat(EndpointPath.display("post", "/api/member/update")).isEqualTo("POST /api/member/update");
    }
}
