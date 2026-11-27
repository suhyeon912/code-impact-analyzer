package com.gradproject.impact.engine.parser.mybatis;

import net.sf.jsqlparser.parser.CCJSqlParserUtil;
import net.sf.jsqlparser.schema.Column;
import net.sf.jsqlparser.schema.Table;
import net.sf.jsqlparser.statement.Statement;
import net.sf.jsqlparser.statement.delete.Delete;
import net.sf.jsqlparser.statement.insert.Insert;
import net.sf.jsqlparser.statement.merge.Merge;
import net.sf.jsqlparser.statement.select.AllColumns;
import net.sf.jsqlparser.statement.select.AllTableColumns;
import net.sf.jsqlparser.statement.select.Select;
import net.sf.jsqlparser.statement.update.Update;
import net.sf.jsqlparser.statement.update.UpdateSet;
import net.sf.jsqlparser.util.TablesNamesFinder;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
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
     * @param columns      테이블별로 이 문이 건드리는 컬럼 (읽기 + 쓰기). "*" 는 전체.
     *                     테이블이 없으면 컬럼을 모르는 것이다 (정규식 fallback 등)
     * @param writeColumns 쓰기 테이블별로 값이 바뀌는 컬럼. UPDATE 는 SET 컬럼,
     *                     INSERT · DELETE · MERGE 는 행 전체가 바뀌므로 "*"
     */
    record Result(Set<String> tables, Set<String> writeTables, Method method, String parseError,
                  Map<String, Set<String>> columns, Map<String, Set<String>> writeColumns) {
        static Result failed(String reason) {
            return new Result(Set.of(), Set.of(), Method.FAILED, reason, Map.of(), Map.of());
        }
    }

    /** 컬럼 전체를 뜻하는 표시. */
    static final String ALL_COLUMNS = "*";

    static Result extract(String sql) {
        if (sql == null || sql.isBlank()) return Result.failed("empty");

        try {
            Statement statement = CCJSqlParserUtil.parse(sql, p -> p.withTimeOut(PARSE_TIMEOUT_MS));
            ColumnFinder finder = new ColumnFinder();
            Set<String> all = normalize(finder.getTableList(statement));
            Set<String> writes = normalize(writeTargets(statement));
            all.addAll(writes);
            if (all.isEmpty()) return Result.failed("no-tables");
            Map<String, Set<String>> writeColumns = writeColumns(statement, writes);
            Map<String, Set<String>> columns = finder.columnsByTable(all);
            // SET 컬럼은 TablesNamesFinder 가 방문하지 않을 수 있어 직접 합친다
            writeColumns.forEach((t, cols) -> columns.computeIfAbsent(t, k -> new LinkedHashSet<>()).addAll(cols));
            return new Result(all, writes, Method.JSQLPARSER, null, columns, writeColumns);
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

    /** 쓰기 테이블별로 값이 바뀌는 컬럼. */
    private static Map<String, Set<String>> writeColumns(Statement statement, Set<String> writes) {
        Map<String, Set<String>> out = new LinkedHashMap<>();
        if (statement instanceof Update update) {
            Set<String> cols = new LinkedHashSet<>();
            if (update.getUpdateSets() != null) {
                for (UpdateSet set : update.getUpdateSets()) {
                    for (Column c : set.getColumns()) cols.add(columnName(c.getColumnName()));
                }
            }
            if (cols.isEmpty()) cols.add(ALL_COLUMNS);
            for (String t : writes) out.put(t, cols);
        } else {
            for (String t : writes) out.put(t, new LinkedHashSet<>(Set.of(ALL_COLUMNS)));
        }
        return out;
    }

    private static String columnName(String raw) {
        return raw.replace("\"", "").replace("`", "").replace("[", "").replace("]", "").trim()
                .toUpperCase(Locale.ROOT);
    }

    /**
     * 테이블 이름과 함께 컬럼 참조 · 별칭 · {@code *} 를 모은다.
     * 별칭이 없는 컬럼은 테이블이 하나면 그 테이블, 여럿이면 모든 테이블의 것으로 본다 (놓치지 않는 쪽).
     */
    private static final class ColumnFinder extends TablesNamesFinder {
        private final List<String[]> refs = new ArrayList<>();
        private final Map<String, String> aliases = new HashMap<>();
        private final Set<String> starQualifiers = new LinkedHashSet<>();
        private boolean star;

        @Override
        public void visit(Table table) {
            super.visit(table);
            if (table.getAlias() != null && table.getName() != null) {
                aliases.put(columnName(table.getAlias().getName()), tableName(table.getName()));
            }
        }

        @Override
        public void visit(Column column) {
            super.visit(column);
            Table t = column.getTable();
            String qualifier = t != null && t.getName() != null ? columnName(t.getName()) : null;
            refs.add(new String[]{qualifier, columnName(column.getColumnName())});
        }

        @Override
        public void visit(AllColumns allColumns) {
            super.visit(allColumns);
            star = true;
        }

        @Override
        public void visit(AllTableColumns allTableColumns) {
            super.visit(allTableColumns);
            if (allTableColumns.getTable() != null && allTableColumns.getTable().getName() != null) {
                starQualifiers.add(columnName(allTableColumns.getTable().getName()));
            } else {
                star = true;
            }
        }

        Map<String, Set<String>> columnsByTable(Set<String> tables) {
            Map<String, Set<String>> out = new LinkedHashMap<>();
            for (String t : tables) out.put(t, new LinkedHashSet<>());
            if (star) tables.forEach(t -> out.get(t).add(ALL_COLUMNS));
            for (String q : starQualifiers) {
                String t = resolve(q, tables);
                if (t == null) tables.forEach(x -> out.get(x).add(ALL_COLUMNS));
                else out.get(t).add(ALL_COLUMNS);
            }
            for (String[] ref : refs) {
                String t = ref[0] == null ? (tables.size() == 1 ? tables.iterator().next() : null)
                        : resolve(ref[0], tables);
                if (t == null) tables.forEach(x -> out.get(x).add(ref[1]));
                else out.get(t).add(ref[1]);
            }
            return out;
        }

        private String resolve(String qualifier, Set<String> tables) {
            String byAlias = aliases.get(qualifier);
            if (byAlias != null && tables.contains(byAlias)) return byAlias;
            String q = tableName(qualifier);
            return tables.contains(q) ? q : null;
        }
    }

    private static String tableName(String raw) {
        String n = raw.trim();
        int dot = n.lastIndexOf('.');
        if (dot >= 0) n = n.substring(dot + 1);
        return columnName(n);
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
        return new Result(tables, writes, Method.REGEX, parseError, Map.of(), Map.of());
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
