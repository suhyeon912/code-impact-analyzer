package com.gradproject.impact.web;

import com.gradproject.impact.repository.ProjectStore;
import com.gradproject.impact.repository.QueryStore;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/** 대시보드 통계. 화면이 한 번의 요청으로 그리도록 모아서 준다 (docs/10-frontend.md 10.7). */
@RestController
public class DashboardController {

    private final QueryStore query;
    private final ProjectStore projects;

    public DashboardController(QueryStore query, ProjectStore projects) {
        this.query = query;
        this.projects = projects;
    }

    @GetMapping("/api/v1/dashboard/summary")
    public QueryStore.DashboardView summary(@RequestParam(defaultValue = "30") int days) {
        return query.dashboard(Math.max(1, Math.min(365, days)), projects.list());
    }
}
