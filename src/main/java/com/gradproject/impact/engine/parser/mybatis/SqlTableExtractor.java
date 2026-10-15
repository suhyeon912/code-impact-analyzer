package com.gradproject.impact.engine.parser.mybatis;

import net.sf.jsqlparser.parser.CCJSqlParserUtil;
import net.sf.jsqlparser.statement.Statement;
import net.sf.jsqlparser.statement.delete.Delete;
import net.sf.jsqlparser.statement.insert.Insert;
import net.sf.jsqlparser.statement.merge.Merge;
import net.sf.jsqlparser.statement.select.Select;
import net.sf.jsqlparser.statement.update.Update;
import net.sf.jsqlparser.util.TablesNamesFinder;

import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * SQL 문에서 참조 테이블과 접근 방향(읽기/쓰기)을 뽑는다.
 * 문서 04-extraction-rules.md 4.5 참조.
 */
final class SqlTableExtractor {

    /** JSqlParser 가 병적인 입력에서 멈추지 않도록 문당 상한을 둔다. */
    private static final long PARSE_TIMEOUT_MS = 3000;

    private static final Pattern FALLBACK = Pattern.compile(
            "(?i)\\b(?:FROM|JOIN|INTO|UPDATE)\\s+([A-Za-z_][A-Za-z0-9_$#]*)");

    /** SQL 예약어가 테이블명 자리에 잡히는 것을 막는다. */
    private static final Set<String> NOT_A_TABLE = Set.of(
            "SELECT", "DUAL", "SET", "VALUES", "WHERE", "AND", "OR", "ON", "AS",
            "LATERAL", "TABLE", "ONLY", "__DYN__");

    private SqlTableExtractor() {
    }

    enum Method { JSQLPARSER, REGEX, FAILED }

    /**
     * @param tables      참조 테이블 (대문자 정규화, 스키마 접두사 제거)
     * @param writeTables 그중 데이터를 바꾸는 테이블
     * @param method      어떤 경로로 뽑았는지. 정규식 fallback 은 confidence 를 낮춘다
     */
    record Result(Set<String> tables, Set<String> writeTables, Method method, String parseError) {
        static Result failed(String reason) {
            return new Result(Set.of(), Set.of(), Method.FAILED, reason);
        }
    }

    static Result extract(String sql) {
        if (sql == null || sql.isBlank()) return Result.failed("empty");

        try {
            Statement statement = CCJSqlParserUtil.parse(sql, p -> p.withTimeOut(PARSE_TIMEOUT_MS));
            Set<String> all = normalize(new TablesNamesFinder().getTableList(statement));
            Set<String> writes = normalize(writeTargets(statement));
            all.addAll(writes);
            if (all.isEmpty()) return Result.failed("no-tables");
            return new Result(all, writes, Method.JSQLPARSER, null);
        } catch (Exception | StackOverflowError e) {
            // 실패 사유를 남긴다. 논문의 한계점 절에서 어떤 문법이 걸리는지 근거로 쓴다.
            return regexFallback(sql, summarize(e));
        }
    }

    /** 예외 메시지에서 진단에 쓸 앞부분만 남긴다. */
    private static String summarize(Throwable e) {
        String message = e.getMessage();
        if (message == null) return e.getClass().getSimpleName();
        String flat = message.replaceAll("\\s+", " ").trim();
        return flat.length() <= 160 ? flat : flat.substring(0, 160) + "...";
    }

    /** DML 의 대상 테이블. 서브쿼리에 등장하는 테이블은 읽기이므로 여기서 제외된다. */
    private static List<String> writeTargets(Statement statement) {
        if (statement instanceof Insert insert) return List.of(insert.getTable().getName());
        if (statement instanceof Delete delete) return List.of(delete.getTable().getName());
        if (statement instanceof Merge merge) return List.of(merge.getTable().getName());
        if (statement instanceof Update update) return List.of(update.getTable().getName());
        return List.of();
    }

    /**
     * JSqlParser 가 실패하면 정규식으로 후퇴한다. Oracle 전용 문법이나
     * {@code ${}} 가 구조를 망가뜨린 경우가 대부분이다.
     */
    private static Result regexFallback(String sql, String parseError) {
        Set<String> tables = new LinkedHashSet<>();
        Matcher m = FALLBACK.matcher(sql);
        while (m.find()) {
            String name = m.group(1).toUpperCase(Locale.ROOT);
            if (!NOT_A_TABLE.contains(name)) tables.add(name);
        }
        if (tables.isEmpty()) return Result.failed(parseError);

        // 문 종류로 쓰기 대상을 추정한다. 첫 INTO / UPDATE 대상만 쓰기로 본다.
        Set<String> writes = new LinkedHashSet<>();
        Matcher w = Pattern.compile("(?i)\\b(?:INSERT\\s+INTO|UPDATE|DELETE\\s+FROM|MERGE\\s+INTO)\\s+([A-Za-z_][A-Za-z0-9_$#]*)")
                .matcher(sql);
        while (w.find()) {
            String name = w.group(1).toUpperCase(Locale.ROOT);
            if (!NOT_A_TABLE.contains(name)) writes.add(name);
        }
        return new Result(tables, writes, Method.REGEX, parseError);
    }

    /** 대문자 정규화 + 스키마 접두사 제거 + 예약어 제외. */
    private static Set<String> normalize(List<String> raw) {
        Set<String> out = new LinkedHashSet<>();
        for (String name : raw) {
            if (name == null || name.isBlank()) continue;
            String n = name.trim();
            int dot = n.lastIndexOf('.');
            if (dot >= 0) n = n.substring(dot + 1);
            n = n.replace("\"", "").replace("`", "").replace("[", "").replace("]", "")
                    .toUpperCase(Locale.ROOT);
            if (n.isBlank() || NOT_A_TABLE.contains(n)) continue;
            out.add(n);
        }
        return out;
    }

    /** XML 태그명으로 문 종류를 판정한다. select 이외는 쓰기 가능성이 있다. */
    static boolean isWriteStatement(String tagName) {
        return switch (tagName) {
            case "insert", "update", "delete" -> true;
            default -> false;
        };
    }
}
