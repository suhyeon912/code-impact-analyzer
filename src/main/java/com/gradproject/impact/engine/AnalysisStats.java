package com.gradproject.impact.engine;

import com.fasterxml.jackson.annotation.JsonIgnore;

import java.util.ArrayList;
import java.util.List;

/**
 * 분석 파이프라인 전체가 공유하는 지표.
 * 주차별 게이트 판정과 논문의 커버리지 표에 그대로 쓴다
 * (문서 04-extraction-rules.md 4.9, 11-schedule.md 11.5).
 */
public final class AnalysisStats {

    // ── W1 : Java 파싱 ────────────────────────────────────────────────
    public int filesSeen;
    public int filesParsed;
    public int filesFailed;
    public int classes;
    public int methods;
    public int syntheticMethods;

    // ── W1 : 호출 타입 해석 ───────────────────────────────────────────
    public int totalCalls;
    public int externalCalls;
    public int resolvedBySolver;
    public int resolvedByHeuristic;
    public int resolvedButNoNode;
    public int ambiguousHeuristic;
    public int resolvedViaSuperclass;
    public int objectMethodCalls;
    public int unresolved;

    public int implementsEdges;
    public int extendsEdges;

    // ── W2 : Spring endpoint · 인터페이스 재분배 ──────────────────────
    public int controllers;
    public int endpoints;
    public int duplicateEndpoints;
    public int handlesEdges;
    public int endpointUnresolvedPaths;
    public int ambiguousEndpoints;
    public int methodImplementsEdges;
    public int interfaceCallsRedistributed;
    public int ambiguousImplTargets;

    // ── W3 : MyBatis · SQL ────────────────────────────────────────────
    public int mapperXmlFiles;
    public int sqlStatements;
    public int annotationSqlStatements;
    public int executesEdges;
    public int orphanSqlStatements;      // namespace 에 해당하는 인터페이스가 없음
    public int mapperMethodsWithoutSql;  // 인터페이스 메서드에 대응하는 SQL 이 없음
    public int includeResolved;
    public int includeUnresolved;
    public int sqlParsedByJSqlParser;
    public int sqlParsedByRegex;
    public int sqlParseFailed;
    public int tables;
    public int readsEdges;
    public int writesEdges;
    public int dynamicTableNames;        // ${} 로 테이블명이 결정되는 경우

    // ── W4 : 프런트엔드 ───────────────────────────────────────────────
    public int feFiles;
    public int feComponents;
    public int feFunctions;
    public int feScreens;
    public int feRenderEdges;
    public int feCallEdges;
    public int feApiCalls;
    public int feUrlUnknown;
    public long feElapsedMs;
    public int feEndpointsConsidered;
    public int feEndpointsMatched;
    public int feEndpointsUnmatched;
    public int feEndpointsAmbiguous;
    /** 매칭 실패 중 상위 경로(컨트롤러)부터 백엔드에 없는 호출. 백엔드가 분석 범위 밖이거나 삭제됨. */
    public int feEndpointsNoController;
    /** 매칭 실패 중 컨트롤러는 있으나 그 메서드가 없는 호출. 프런트가 없는 API 를 부른다. */
    public int feEndpointsNoMethod;
    /** 매칭 실패한 호출 "METHOD 정규화경로	원래경로	파일:줄" (실패 유형 분석용, 저장하지 않음). */
    @JsonIgnore
    public final List<String> feUnmatchedCalls = new ArrayList<>();
    public int feRequestEdges;
    public int feStaticCalls;
    public int feExternalCalls;
    public int feEmptyCalls;

    // ── W5 : 변경 분석 ────────────────────────────────────────────────
    public int changedRepositories;
    public int changedFiles;
    public int changedSourceFiles;
    public int changedSymbols;
    public int churn;
    public int testsEdges;

    /** 프로젝트 내부 호출 중 대상을 특정한 비율. 외부 라이브러리 호출은 분모에서 제외한다. */
    public double getResolutionRate() {
        int denom = resolvedBySolver + resolvedByHeuristic + resolvedButNoNode + unresolved;
        return denom == 0 ? 0.0 : (double) (resolvedBySolver + resolvedByHeuristic) / denom;
    }

    public double getSolverShare() {
        int denom = resolvedBySolver + resolvedByHeuristic;
        return denom == 0 ? 0.0 : (double) resolvedBySolver / denom;
    }

    /** Mapper 메서드 중 SQL 까지 연결된 비율. 문서 4.9 의 목표 98%. */
    public double getMapperLinkRate() {
        int denom = executesEdges + mapperMethodsWithoutSql;
        return denom == 0 ? 0.0 : (double) executesEdges / denom;
    }

    /** FE 호출 중 백엔드 endpoint 에 연결된 비율. 문서 4.9 의 목표 85%. */
    public double getEndpointMatchRate() {
        return feEndpointsConsidered == 0 ? 0.0 : (double) feEndpointsMatched / feEndpointsConsidered;
    }

    /**
     * 분석 범위 안 매칭률. 상위 경로부터 백엔드에 없는 호출(분석 대상 밖 서비스)을 분모에서 뺀다.
     * 정적 파일·외부 URL 을 빼는 것과 같은 이유다. 원래 지표({@link #getEndpointMatchRate})와 함께 보고한다.
     */
    public double getInScopeEndpointMatchRate() {
        int denom = feEndpointsConsidered - feEndpointsNoController;
        return denom <= 0 ? 0.0 : (double) feEndpointsMatched / denom;
    }

    /** FE 호출 중 URL 문자열을 확정한 비율. 문서 4.9 의 목표 70%. */
    public double getUrlResolutionRate() {
        int denom = feApiCalls + feUrlUnknown;
        return denom == 0 ? 0.0 : (double) feApiCalls / denom;
    }

    /** SQL 문 중 정규식 fallback 없이 테이블을 뽑아낸 비율. 문서 4.9 의 목표 90%. */
    public double getSqlParseRate() {
        int denom = sqlParsedByJSqlParser + sqlParsedByRegex + sqlParseFailed;
        return denom == 0 ? 0.0 : (double) sqlParsedByJSqlParser / denom;
    }
}
