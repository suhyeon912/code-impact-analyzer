package com.gradproject.impact.engine.parser.mybatis;

import com.gradproject.impact.engine.AnalysisStats;
import com.gradproject.impact.engine.graph.GraphModel;
import com.gradproject.impact.engine.graph.NodeType;
import com.gradproject.impact.engine.graph.RelationType;
import org.w3c.dom.Document;
import org.w3c.dom.Element;
import org.w3c.dom.NodeList;
import org.xml.sax.InputSource;

import javax.xml.XMLConstants;
import javax.xml.parsers.DocumentBuilder;
import javax.xml.parsers.DocumentBuilderFactory;
import java.io.IOException;
import java.io.StringReader;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.stream.Stream;

/**
 * MyBatis Mapper XML 을 읽어 SQL 노드와 테이블 관계를 만든다.
 * 문서 04-extraction-rules.md 4.4 · 4.5 참조.
 *
 * <pre>
 *   Mapper Interface 메서드 ──EXECUTES──▶ SQL ──READS/WRITES──▶ TABLE
 * </pre>
 */
public final class MyBatisAnalyzer {

    private static final Set<String> STATEMENT_TAGS = Set.of("select", "insert", "update", "delete");
    private static final Set<String> EXCLUDED_DIRS = Set.of(
            ".git", ".claude", ".idea", ".gradle", ".settings",
            "node_modules", "build", "target", "out", "dist", "bin", "generated");

    private final Path projectRoot;
    private final GraphModel graph;
    private final AnalysisStats stats;
    private final List<String> warnings = new ArrayList<>();

    public MyBatisAnalyzer(Path projectRoot, GraphModel graph, AnalysisStats stats) {
        this.projectRoot = projectRoot;
        this.graph = graph;
        this.stats = stats;
    }

    public List<String> warnings() {
        return warnings;
    }

    /** 파싱해 둔 Mapper 파일 하나. */
    private record MapperFile(Path path, String relPath, String namespace,
                              Element root, Map<String, Element> localFragments) {
    }

    public void run() throws IOException {
        Map<String, List<GraphModel.Node>> methodsByOwner = indexMapperMethods();

        // 1차: 전부 파싱하고 <sql> 조각을 프로젝트 단위로 색인한다.
        // 조각이 다른 파일에 있는 경우가 많아 statement 처리 전에 색인이 완성되어야 한다.
        List<MapperFile> files = new ArrayList<>();
        FragmentRegistry registry = FragmentRegistry.empty();
        for (Path xml : findMapperXmls()) {
            try {
                MapperFile file = readMapperFile(xml);
                if (file == null) continue;
                files.add(file);
                file.localFragments().forEach((id, element) -> registry.add(file.namespace(), id, element));
            } catch (Exception e) {
                warnings.add(relative(xml) + " : " + e.getClass().getSimpleName() + " " + e.getMessage());
            }
        }

        // 2차: statement 처리
        Set<String> namespaces = new LinkedHashSet<>();
        for (MapperFile file : files) {
            namespaces.add(file.namespace());
            try {
                processStatements(file, registry, methodsByOwner);
            } catch (Exception e) {
                warnings.add(file.relPath() + " : " + e.getClass().getSimpleName() + " " + e.getMessage());
            }
        }
        countUnmappedMapperMethods(methodsByOwner, namespaces);
    }

    // ── XML 탐색 ──────────────────────────────────────────────────────

    private List<Path> findMapperXmls() throws IOException {
        try (Stream<Path> walk = Files.walk(projectRoot)) {
            return walk.filter(Files::isRegularFile)
                    .filter(p -> p.getFileName().toString().endsWith(".xml"))
                    .filter(p -> !isExcluded(p))
                    .filter(MyBatisAnalyzer::looksLikeMapper)
                    .sorted()
                    .toList();
        }
    }

    private boolean isExcluded(Path path) {
        Path relative = projectRoot.relativize(path);
        for (Path segment : relative) {
            if (EXCLUDED_DIRS.contains(segment.toString())) return true;
        }
        return false;
    }

    /** 전체 XML 을 DOM 으로 열기 전에 값싼 문자열 검사로 걸러낸다. */
    private static boolean looksLikeMapper(Path path) {
        try {
            if (Files.size(path) > 8L * 1024 * 1024) return false;
            String head = Files.readString(path, StandardCharsets.UTF_8);
            return head.contains("<mapper") && head.contains("namespace");
        } catch (Exception e) {
            return false;
        }
    }

    // ── 파일 단위 처리 ────────────────────────────────────────────────

    private MapperFile readMapperFile(Path xml) throws Exception {
        Document doc = parseXml(xml);
        Element root = doc.getDocumentElement();
        if (root == null || !"mapper".equals(root.getTagName())) return null;

        String namespace = root.getAttribute("namespace").trim();
        if (namespace.isEmpty()) return null;
        stats.mapperXmlFiles++;

        return new MapperFile(xml, relative(xml), namespace, root, collectSqlFragments(root));
    }

    private void processStatements(MapperFile file, FragmentRegistry registry,
                                   Map<String, List<GraphModel.Node>> methodsByOwner) {
        String namespace = file.namespace();
        String relPath = file.relPath();
        DynamicSqlPreprocessor preprocessor =
                new DynamicSqlPreprocessor(namespace, file.localFragments(), registry);

        List<GraphModel.Node> candidateMethods = methodsByOwner.get(namespace);
        boolean namespaceHasInterface = candidateMethods != null;

        NodeList children = file.root().getChildNodes();
        for (int i = 0; i < children.getLength(); i++) {
            if (!(children.item(i) instanceof Element element)) continue;
            String tag = element.getTagName();
            if (!STATEMENT_TAGS.contains(tag)) continue;

            String id = element.getAttribute("id").trim();
            if (id.isEmpty()) continue;

            addStatement(namespace, id, tag, element, preprocessor, relPath,
                    candidateMethods, namespaceHasInterface);
        }
        stats.includeResolved += preprocessor.includeResolved();
        stats.includeUnresolved += preprocessor.includeUnresolved();
    }

    private void addStatement(String namespace, String id, String tag, Element element,
                              DynamicSqlPreprocessor preprocessor, String relPath,
                              List<GraphModel.Node> candidateMethods, boolean namespaceHasInterface) {

        String sqlKey = "sql:" + namespace + "." + id;
        String sql = preprocessor.toSql(element);
        stats.sqlStatements++;

        SqlTableExtractor.Result extracted = SqlTableExtractor.extract(sql);
        switch (extracted.method()) {
            case JSQLPARSER -> stats.sqlParsedByJSqlParser++;
            case REGEX -> stats.sqlParsedByRegex++;
            case FAILED -> stats.sqlParseFailed++;
        }
        boolean dynamicTable = DynamicSqlPreprocessor.hasDynamicTableName(sql);
        if (dynamicTable) stats.dynamicTableNames++;

        graph.addNode(GraphModel.Node.of(sqlKey, NodeType.SQL, id, namespace + "." + id)
                .at(relPath, lineOf(element), null)
                .meta("namespace", namespace)
                .meta("statementType", tag.toUpperCase(Locale.ROOT))
                .meta("parseMethod", extracted.method().name())
                .meta("parseError", extracted.parseError())
                .meta("dynamicTableName", dynamicTable)
                .meta("orphan", !namespaceHasInterface));

        if (!namespaceHasInterface) stats.orphanSqlStatements++;

        linkToMapperMethod(sqlKey, id, candidateMethods, relPath);
        linkToTables(sqlKey, extracted, tag, relPath);
    }

    /**
     * Mapper 인터페이스 메서드 ↔ XML statement 연결.
     * 규칙은 {@code namespace == FQCN} 그리고 {@code statement id == 메서드명} 이다.
     * XML 에는 인자 개수 정보가 없으므로 이름이 같은 메서드 전부에 건다 (오버로드는 드물다).
     */
    private void linkToMapperMethod(String sqlKey, String id,
                                    List<GraphModel.Node> candidateMethods, String relPath) {
        if (candidateMethods == null) return;
        for (GraphModel.Node method : candidateMethods) {
            if (!id.equals(String.valueOf(method.metadata().get("methodName")))) continue;
            graph.addEdge(GraphModel.Edge.of(method.key(), sqlKey, RelationType.EXECUTES, 1.0)
                    .evidence("file", relPath)
                    .evidence("method", "namespace-id"));
            stats.executesEdges++;
            method.metadata().put("hasSql", true);
        }
    }

    private void linkToTables(String sqlKey, SqlTableExtractor.Result extracted, String tag, String relPath) {
        double confidence = extracted.method() == SqlTableExtractor.Method.REGEX ? 0.6 : 1.0;
        boolean writeStatement = SqlTableExtractor.isWriteStatement(tag);

        for (String table : extracted.tables()) {
            String tableKey = "table:" + table;
            if (!graph.hasNode(tableKey)) stats.tables++;
            graph.addNode(GraphModel.Node.of(tableKey, NodeType.TABLE, table, table));

            // 쓰기 대상 테이블만 WRITES 다. 서브쿼리에 등장한 테이블은 읽기일 뿐이다.
            boolean isWrite = writeStatement && extracted.writeTables().contains(table);
            RelationType relation = isWrite ? RelationType.WRITES : RelationType.READS;
            GraphModel.Edge edge = GraphModel.Edge.of(sqlKey, tableKey, relation, confidence)
                    .evidence("file", relPath)
                    .evidence("method", extracted.method().name().toLowerCase(Locale.ROOT));
            // 컬럼 수준 데이터 결합에 쓴다. 없으면 컬럼을 모르는 것이므로 테이블 단위로 결합한다
            Set<String> columns = extracted.columns().get(table);
            if (columns != null) edge.evidence("columns", List.copyOf(columns));
            Set<String> written = extracted.writeColumns().get(table);
            if (isWrite && written != null) edge.evidence("writeColumns", List.copyOf(written));
            graph.addEdge(edge);
            if (isWrite) stats.writesEdges++;
            else stats.readsEdges++;
        }
    }

    // ── 보조 ──────────────────────────────────────────────────────────

    /** MAPPER 스테레오타입 클래스의 메서드를 owner FQCN 으로 색인한다. */
    private Map<String, List<GraphModel.Node>> indexMapperMethods() {
        Map<String, List<GraphModel.Node>> index = new LinkedHashMap<>();
        for (GraphModel.Node method : graph.nodesOfType(NodeType.METHOD)) {
            Object owner = method.metadata().get("owner");
            if (owner == null) continue;
            index.computeIfAbsent(String.valueOf(owner), k -> new ArrayList<>()).add(method);
        }
        return index;
    }

    /**
     * SQL 로 이어지지 않은 Mapper 인터페이스 메서드를 센다. 연결률 지표의 분모가 된다.
     *
     * <p>대응하는 XML namespace 가 아예 없는 클래스는 제외한다.
     * {@code @Repository} 는 MyBatis 가 아닌 JDBC · JPA 구현체에도 붙으므로
     * 스테레오타입만 보고 세면 연결률이 왜곡된다.
     *
     * <p>실측: 저장소 A 의 미연결 25건 중 19건이
     * {@code JpaAccessLogRepository} 같은 비 MyBatis 클래스였다.
     */
    private void countUnmappedMapperMethods(Map<String, List<GraphModel.Node>> methodsByOwner,
                                            Set<String> mapperNamespaces) {
        for (Map.Entry<String, List<GraphModel.Node>> entry : methodsByOwner.entrySet()) {
            if (!mapperNamespaces.contains(entry.getKey())) continue;
            GraphModel.Node owner = graph.node("class:" + entry.getKey());
            if (owner == null) continue;

            for (GraphModel.Node method : entry.getValue()) {
                if (Boolean.TRUE.equals(method.metadata().get("hasSql"))) continue;
                if (method.metadata().get("synthetic") != null) continue;
                stats.mapperMethodsWithoutSql++;
            }
        }
    }

    /**
     * DTD 를 네트워크에서 가져오지 않도록 막는다.
     * MyBatis XML 은 mybatis.org 의 DTD 를 선언하므로, 막지 않으면
     * 파일마다 외부 요청이 나가 분석이 멈춘다. XXE 방어도 겸한다.
     */
    private static Document parseXml(Path path) throws Exception {
        DocumentBuilderFactory factory = DocumentBuilderFactory.newInstance();
        factory.setFeature(XMLConstants.FEATURE_SECURE_PROCESSING, true);
        factory.setFeature("http://apache.org/xml/features/nonvalidating/load-external-dtd", false);
        factory.setFeature("http://xml.org/sax/features/external-general-entities", false);
        factory.setFeature("http://xml.org/sax/features/external-parameter-entities", false);
        factory.setValidating(false);
        factory.setNamespaceAware(false);
        factory.setExpandEntityReferences(false);

        DocumentBuilder builder = factory.newDocumentBuilder();
        builder.setEntityResolver((publicId, systemId) -> new InputSource(new StringReader("")));
        return builder.parse(path.toFile());
    }

    private static Map<String, Element> collectSqlFragments(Element root) {
        Map<String, Element> fragments = new LinkedHashMap<>();
        NodeList children = root.getChildNodes();
        for (int i = 0; i < children.getLength(); i++) {
            if (!(children.item(i) instanceof Element element)) continue;
            if (!"sql".equals(element.getTagName())) continue;
            String id = element.getAttribute("id").trim();
            if (!id.isEmpty()) fragments.put(id, element);
        }
        return fragments;
    }

    /** DOM 은 줄 번호를 주지 않는다. UI 에서 파일만 열 수 있으면 충분하므로 null 을 쓴다. */
    private static Integer lineOf(Element element) {
        return null;
    }

    private String relative(Path file) {
        try {
            return projectRoot.relativize(file).toString().replace('\\', '/');
        } catch (IllegalArgumentException e) {
            return file.toString().replace('\\', '/');
        }
    }
}
