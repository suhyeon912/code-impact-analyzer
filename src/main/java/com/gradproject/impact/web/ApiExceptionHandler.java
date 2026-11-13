package com.gradproject.impact.web;

import com.gradproject.impact.service.AnalysisOrchestrator.AnalysisInProgressException;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.web.ErrorResponse;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.method.annotation.MethodArgumentTypeMismatchException;

import java.net.URI;

/** 모든 오류를 application/problem+json 으로 돌려준다. 문서 9.8. */
@RestControllerAdvice
public class ApiExceptionHandler {

    private static final Logger log = LoggerFactory.getLogger(ApiExceptionHandler.class);
    private static final String TYPE_BASE = "https://impact.local/errors/";

    @ExceptionHandler(ApiException.class)
    public ProblemDetail api(ApiException e) {
        return problem(e.status(), e.type(), e.getMessage(), e.analysisId());
    }

    @ExceptionHandler(AnalysisInProgressException.class)
    public ProblemDetail inProgress(AnalysisInProgressException e) {
        return problem(HttpStatus.CONFLICT, "analysis-in-progress", e.getMessage(), e.runningId());
    }

    @ExceptionHandler({HttpMessageNotReadableException.class, MethodArgumentTypeMismatchException.class})
    public ProblemDetail badInput(Exception e) {
        return problem(HttpStatus.BAD_REQUEST, "invalid-request", "요청 형식이 올바르지 않습니다.", null);
    }

    @ExceptionHandler(Exception.class)
    public ProblemDetail unexpected(Exception e) {
        // 없는 경로(404), 허용하지 않는 메서드(405) 등 Spring 이 이미 상태를 정한 오류는 그대로 돌려준다.
        if (e instanceof ErrorResponse known) return known.getBody();
        log.error("처리하지 못한 오류", e);
        return problem(HttpStatus.INTERNAL_SERVER_ERROR, "internal-error", "서버 내부 오류가 발생했습니다.", null);
    }

    private static ProblemDetail problem(HttpStatus status, String type, String detail, Long analysisId) {
        ProblemDetail p = ProblemDetail.forStatusAndDetail(status, detail);
        p.setType(URI.create(TYPE_BASE + type));
        p.setTitle(status.getReasonPhrase());
        if (analysisId != null) p.setProperty("analysisId", analysisId);
        return p;
    }
}
