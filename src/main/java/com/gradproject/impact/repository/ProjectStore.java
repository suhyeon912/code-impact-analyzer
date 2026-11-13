package com.gradproject.impact.repository;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

/**
 * 프로젝트와 저장소. 지금은 개발자 PC 의 로컬 폴더를 분석하므로
 * 저장소 URL 자리에 {@code file:<절대 경로>} 를 넣는다. 원격 clone 은 저장소 등록 화면(11주차)에서 붙인다.
 */
@Repository
public class ProjectStore {

    private final JdbcTemplate jdbc;

    public ProjectStore(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    public long findOrCreateProject(String name) {
        return jdbc.queryForObject("""
                INSERT INTO project(name) VALUES (?)
                ON CONFLICT (name) DO UPDATE SET name = EXCLUDED.name
                RETURNING id""", Long.class, name);
    }

    /** 같은 경로의 저장소는 한 행으로 유지한다. 다른 프로젝트로 옮겨 분석하면 소속을 갱신한다. */
    public long upsertLocalRepository(long projectId, String name, String absolutePath) {
        String url = "file:" + absolutePath.replace('\\', '/');
        return jdbc.queryForObject("""
                INSERT INTO repository(project_id, name, url, workspace_path) VALUES (?, ?, ?, ?)
                ON CONFLICT (url) DO UPDATE
                   SET project_id = EXCLUDED.project_id, name = EXCLUDED.name, workspace_path = EXCLUDED.workspace_path
                RETURNING id""", Long.class, projectId, name, url, absolutePath);
    }
}
