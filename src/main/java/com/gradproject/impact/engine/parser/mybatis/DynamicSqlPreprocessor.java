package com.gradproject.impact.engine.parser.mybatis;

import org.w3c.dom.Element;
import org.w3c.dom.Node;
import org.w3c.dom.NodeList;

import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * MyBatis 동적 SQL 을 파서에 넣을 수 있는 형태로 바꾼다.
 * 문서 04-extraction-rules.md 4.5 의 전처리 10단계를 구현한다.
 *
 * <p>정규식이 아니라 DOM 을 직접 순회한다. {@code <if>} 안에 {@code <foreach>} 가 들어가는 식의
 * 중첩을 정규식으로 다루면 반드시 깨지기 때문이다.
 *
 * <p><b>조건 분기는 무시하고 모든 가지의 본문을 합집합으로 취한다.</b>
 * 어떤 분기가 실행될지 정적으로 알 수 없으므로 Recall 을 우선한다.
 * 이로 인한 오탐은 confidence 로 낮추지 않는다. 테이블 접근 자체는 코드에 실제로 존재하기 때문이다.
 */
final class DynamicSqlPreprocessor {

    private static final int MAX_INCLUDE_DEPTH = 5;

    /** 같은 파일 안의 {@code <sql id="...">} 조각. */
    private final Map<String, Element> localFragments;
    /** 프로젝트 전체 조각. 다른 파일의 공통 조각을 참조하는 경우가 많다. */
    private final FragmentRegistry registry;
    private final String namespace;

    private int includeResolved;
    private int includeUnresolved;

    DynamicSqlPreprocessor(String namespace, Map<String, Element> localFragments, FragmentRegistry registry) {
        this.namespace = namespace;
        this.localFragments = localFragments;
        this.registry = registry;
    }

    int includeResolved() {
        return includeResolved;
    }

    int includeUnresolved() {
        return includeUnresolved;
    }

    String toSql(Element statement) {
        StringBuilder sb = new StringBuilder(256);
        appendChildren(statement, sb, 0, new HashSet<>());
        return finalize(sb.toString());
    }

    private void appendChildren(Node parent, StringBuilder sb, int depth, Set<String> visitedFragments) {
        NodeList children = parent.getChildNodes();
        for (int i = 0; i < children.getLength(); i++) {
            append(children.item(i), sb, depth, visitedFragments);
        }
    }

    private void append(Node node, StringBuilder sb, int depth, Set<String> visitedFragments) {
        switch (node.getNodeType()) {
            case Node.TEXT_NODE, Node.CDATA_SECTION_NODE -> sb.append(' ').append(node.getNodeValue()).append(' ');
            case Node.ELEMENT_NODE -> appendElement((Element) node, sb, depth, visitedFragments);
            default -> {
                // 주석과 처리 명령은 버린다.
            }
        }
    }

    private void appendElement(Element element, StringBuilder sb, int depth, Set<String> visitedFragments) {
        switch (element.getTagName()) {

            // <where> 는 앞의 AND/OR 을 지워 주는 태그다. WHERE 1=1 로 바꾸면 항상 파싱된다.
            case "where" -> {
                sb.append(" WHERE 1=1 ");
                appendChildren(element, sb, depth, visitedFragments);
            }

            // <set> 은 후행 콤마를 지워 준다. SET 을 붙이고 나중에 콤마를 정리한다.
            case "set" -> {
                sb.append(" SET ");
                int start = sb.length();
                appendChildren(element, sb, depth, visitedFragments);
                stripTrailingComma(sb, start);
            }

            case "trim" -> {
                sb.append(' ').append(element.getAttribute("prefix")).append(' ');
                int start = sb.length();
                appendChildren(element, sb, depth, visitedFragments);
                stripTrailingComma(sb, start);
                sb.append(' ').append(element.getAttribute("suffix")).append(' ');
            }

            // 반복 구조는 테이블 추출에 무관하다. 자리만 채운다.
            case "foreach" -> sb.append(" (?) ");

            // 조건 태그는 껍데기만 벗기고 본문을 살린다 (합집합 전략).
            case "if", "choose", "when", "otherwise" ->
                    appendChildren(element, sb, depth, visitedFragments);

            case "include" -> appendInclude(element, sb, depth, visitedFragments);

            // <bind> 는 변수 선언이라 SQL 이 아니다. <selectKey> 는 별도 문이므로 여기서 제외한다.
            case "bind", "selectKey" -> {
            }

            default -> appendChildren(element, sb, depth, visitedFragments);
        }
    }

    private void appendInclude(Element element, StringBuilder sb, int depth, Set<String> visitedFragments) {
        String refid = element.getAttribute("refid");
        if (refid.isBlank() || depth >= MAX_INCLUDE_DEPTH) {
            includeUnresolved++;
            return;
        }
        // refid 가 ${} 로 동적이면 해석하지 않는다.
        if (refid.contains("${")) {
            includeUnresolved++;
            return;
        }
        Element fragment = resolveFragment(refid);
        if (fragment == null) {
            includeUnresolved++;
            return;
        }
        if (!visitedFragments.add(refid)) return;   // 순환 include 방지
        includeResolved++;
        appendChildren(fragment, sb, depth + 1, visitedFragments);
        visitedFragments.remove(refid);
    }

    /**
     * refid 를 조각으로 해석한다. MyBatis 는 같은 파일 → 정규화된 {@code namespace.id} 순으로 찾는다.
     *
     * <p>실측: 저장소 A 는 공통 조각을 {@code _Common_SQL.xml} 에 모아 두고
     * 다른 21개 파일에서 {@code <include refid="common.DELCHK"/>} 로 참조한다.
     * 파일 단위 조각 맵만으로는 333건 전부 해석에 실패한다.
     */
    private Element resolveFragment(String refid) {
        Element local = localFragments.get(refid);
        if (local != null) return local;

        Element qualified = registry.qualified().get(refid);
        if (qualified != null) return qualified;

        qualified = registry.qualified().get(namespace + "." + refid);
        if (qualified != null) return qualified;

        // 접두어 없이 쓴 경우. 프로젝트 전체에서 유일할 때만 채택한다.
        List<Element> candidates = registry.byBareId().get(refid);
        return candidates != null && candidates.size() == 1 ? candidates.get(0) : null;
    }

    /** {@code <set>} / {@code <trim>} 본문 끝의 콤마를 지운다. */
    private static void stripTrailingComma(StringBuilder sb, int from) {
        int i = sb.length() - 1;
        while (i >= from && Character.isWhitespace(sb.charAt(i))) i--;
        if (i >= from && sb.charAt(i) == ',') sb.deleteCharAt(i);
    }

    /** 파라미터 자리 표시자 치환과 공백 정리. */
    private static String finalize(String raw) {
        String sql = raw;

        // #{...} 는 바인딩 파라미터 → ?
        sql = sql.replaceAll("#\\{[^}]*}", "?");

        // ${...} 는 문자열 치환. 식별자 자리에 올 수 있으므로 파싱 가능한 토큰으로 바꾼다.
        sql = sql.replaceAll("\\$\\{[^}]*}", "__DYN__");

        sql = sql.replaceAll("--[^\\n]*", " ");
        sql = sql.replaceAll("/\\*.*?\\*/", " ");
        sql = sql.replaceAll("\\s+", " ").trim();

        // 조건 태그를 벗기면서 생긴 앞머리 AND/OR 을 정리한다.
        sql = sql.replaceAll("(?i)\\bWHERE\\s+1=1\\s+(AND|OR)\\b", "WHERE 1=1 AND");
        return sql;
    }

    /** {@code ${}} 로 테이블명 자체가 동적인지. */
    static boolean hasDynamicTableName(String sql) {
        return sql.matches("(?is).*\\b(FROM|JOIN|INTO|UPDATE)\\s+__DYN__.*");
    }
}
