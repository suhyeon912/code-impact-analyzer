package com.gradproject.impact.engine.parser.java;

/**
 * Frontend 와 Backend 의 endpoint 문자열을 같은 정규형으로 맞춘다.
 * 문서 04-extraction-rules.md 4.3 · 4.7 참조.
 *
 * <p>양쪽이 같은 규칙을 써야 매칭이 되므로, W4 의 TS 분석기도 이 클래스를 기준으로 삼는다.
 */
public final class EndpointPath {

    private EndpointPath() {
    }

    /** 클래스 prefix 와 메서드 path 를 이어 붙인다. */
    public static String join(String prefix, String path) {
        String a = prefix == null ? "" : prefix.trim();
        String b = path == null ? "" : path.trim();
        if (a.isEmpty()) return normalizePath(b);
        if (b.isEmpty()) return normalizePath(a);
        return normalizePath(a + "/" + b);
    }

    /**
     * 경로 정규화.
     * <ul>
     *   <li>중복 슬래시 축약, 선행 슬래시 보장, 후행 슬래시 제거</li>
     *   <li>query string 제거</li>
     *   <li>경로 변수를 와일드카드로 통일 : {@code {id}} {@code :id} → {@code {}}</li>
     * </ul>
     */
    public static String normalizePath(String raw) {
        if (raw == null) return "/";
        String p = raw.trim();

        int q = p.indexOf('?');
        if (q >= 0) p = p.substring(0, q);

        p = p.replaceAll("/{2,}", "/");
        if (!p.startsWith("/")) p = "/" + p;
        while (p.length() > 1 && p.endsWith("/")) p = p.substring(0, p.length() - 1);

        StringBuilder sb = new StringBuilder(p.length());
        for (String segment : p.split("/")) {
            if (segment.isEmpty()) continue;
            sb.append('/').append(normalizeSegment(segment));
        }
        return sb.isEmpty() ? "/" : sb.toString();
    }

    /**
     * 경로 변수 세그먼트를 {@code {}} 로 바꾼다.
     * Spring 의 {@code {id:[0-9]+}} 정규식 표기와 {@code :id} 표기를 모두 처리한다.
     */
    private static String normalizeSegment(String segment) {
        if (segment.isEmpty()) return segment;
        if (segment.startsWith("{") && segment.endsWith("}")) return "{}";
        if (segment.startsWith(":")) return "{}";
        // /files/{name}.json 처럼 세그먼트 안에 변수가 섞인 경우
        if (segment.indexOf('{') >= 0) return segment.replaceAll("\\{[^}]*}", "{}");
        return segment;
    }

    /** API 노드 키에 쓰는 표기. 예: {@code POST /api/member/update} */
    public static String display(String httpMethod, String path) {
        return httpMethod.toUpperCase() + " " + normalizePath(path);
    }
}
