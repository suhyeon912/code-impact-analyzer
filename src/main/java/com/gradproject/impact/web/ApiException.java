package com.gradproject.impact.web;

import org.springframework.http.HttpStatus;

/** 오류 응답(RFC 7807)으로 바뀌는 예외. type 은 문서 9.8 의 오류 종류 이름. */
public abstract class ApiException extends RuntimeException {

    private final HttpStatus status;
    private final String type;
    private final Long analysisId;

    protected ApiException(HttpStatus status, String type, String detail, Long analysisId) {
        super(detail);
        this.status = status;
        this.type = type;
        this.analysisId = analysisId;
    }

    public HttpStatus status() {
        return status;
    }

    public String type() {
        return type;
    }

    public Long analysisId() {
        return analysisId;
    }

    public static class BadRequest extends ApiException {
        public BadRequest(String type, String detail) {
            super(HttpStatus.BAD_REQUEST, type, detail, null);
        }
    }

    public static class NotFound extends ApiException {
        public NotFound(String type, String detail, Long analysisId) {
            super(HttpStatus.NOT_FOUND, type, detail, analysisId);
        }
    }

    public static class Conflict extends ApiException {
        public Conflict(String type, String detail, Long analysisId) {
            super(HttpStatus.CONFLICT, type, detail, analysisId);
        }
    }
}
