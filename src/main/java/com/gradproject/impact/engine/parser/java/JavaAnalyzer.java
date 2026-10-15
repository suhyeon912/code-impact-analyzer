package com.gradproject.impact.engine.parser.java;

import com.github.javaparser.ParseResult;
import com.github.javaparser.ast.CompilationUnit;
import com.github.javaparser.ast.ImportDeclaration;
import com.github.javaparser.ast.body.BodyDeclaration;
import com.github.javaparser.ast.body.ClassOrInterfaceDeclaration;
import com.github.javaparser.ast.body.ConstructorDeclaration;
import com.github.javaparser.ast.body.EnumDeclaration;
import com.github.javaparser.ast.body.FieldDeclaration;
import com.github.javaparser.ast.body.MethodDeclaration;
import com.github.javaparser.ast.body.Parameter;
import com.github.javaparser.ast.body.RecordDeclaration;
import com.github.javaparser.ast.body.TypeDeclaration;
import com.github.javaparser.ast.body.VariableDeclarator;
import com.github.javaparser.ast.expr.Expression;
import com.github.javaparser.ast.expr.FieldAccessExpr;
import com.github.javaparser.ast.expr.MethodCallExpr;
import com.github.javaparser.ast.expr.NameExpr;
import com.github.javaparser.ast.expr.ThisExpr;
import com.github.javaparser.ast.type.ClassOrInterfaceType;
import com.github.javaparser.resolution.declarations.ResolvedMethodDeclaration;
import com.gradproject.impact.engine.AnalysisStats;
import com.gradproject.impact.engine.graph.GraphModel;
import com.gradproject.impact.engine.graph.GraphModel.Keys;
import com.gradproject.impact.engine.graph.NodeType;
import com.gradproject.impact.engine.graph.RelationType;

import java.io.IOException;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;

/**
 * Java 소스에서 CLASS / METHOD 노드와 호출 관계를 추출한다.
 *
 * <p>타입 해석은 문서 04-extraction-rules.md 4.2 의 3순위 전략을 따른다.
 * <ol>
 *   <li>JavaSymbolSolver 로 정확 해석 (confidence 0.95)</li>
 *   <li>실패 시 필드/파라미터/지역변수 선언 테이블 휴리스틱 (confidence 0.80)</li>
 *   <li>둘 다 실패하면 UNKNOWN 노드로 기록</li>
 * </ol>
 */
public final class JavaAnalyzer {

    private static final double W_SOLVER = 0.95;

    private final JavaSourceSet sourceSet;
    private final GraphModel graph = new GraphModel();
    private final AnalysisStats stats = new AnalysisStats();
    private final List<PendingCall> pendingCalls = new ArrayList<>();
    private final List<PendingTypeRef> pendingTypeRefs = new ArrayList<>();
    private final Set<String> projectClasses = new LinkedHashSet<>();
    private final Set<String> projectSimpleNames = new LinkedHashSet<>();
    private final List<String> parseErrors = new ArrayList<>();

    public JavaAnalyzer(JavaSourceSet sourceSet) {
        this.sourceSet = sourceSet;
    }

    public static Result analyze(Path projectRoot) throws IOException {
        return new JavaAnalyzer(JavaSourceSet.discover(projectRoot)).run();
    }

    public Result run() {
        List<Parsed> parsed = parseAll();
        for (Parsed p : parsed) {
            collectDeclarations(p);
        }
        buildProjectSimpleNames();
        for (Parsed p : parsed) {
            collectCalls(p);
        }
        new JavaLinker(graph, stats, projectSimpleNames).link(projectClasses, pendingCalls, pendingTypeRefs);
        adjustAmbiguousEndpoints();
        graph.computeFanCounts();
        return new Result(graph, stats, parseErrors);
    }

    // ── 파싱 ──────────────────────────────────────────────────────────

    private record Parsed(Path file, String relPath, boolean testSource, CompilationUnit cu) {
    }

    private List<Parsed> parseAll() {
        List<Parsed> result = new ArrayList<>();
        for (Path file : sourceSet.sourceFiles()) {
            stats.filesSeen++;
            try {
                ParseResult<CompilationUnit> pr = sourceSet.parser().parse(file);
                if (pr.isSuccessful() && pr.getResult().isPresent()) {
                    result.add(new Parsed(file, sourceSet.relativePath(file),
                            sourceSet.isTestSource(file), pr.getResult().get()));
                    stats.filesParsed++;
                } else {
                    stats.filesFailed++;
                    parseErrors.add(sourceSet.relativePath(file) + " : "
                            + (pr.getProblems().isEmpty() ? "unknown" : pr.getProblems().get(0).getMessage()));
                }
            } catch (Exception e) {
                stats.filesFailed++;
                parseErrors.add(sourceSet.relativePath(file) + " : " + e.getClass().getSimpleName());
            }
        }
        return result;
    }

    // ── 1차 : 선언 수집 ────────────────────────────────────────────────

    private void collectDeclarations(Parsed p) {
        String fileKey = Keys.file(p.relPath());
        graph.addNode(GraphModel.Node.of(fileKey, NodeType.FILE, fileName(p.relPath()), p.relPath())
                .at(p.relPath(), null, null)
                .meta("testSource", p.testSource()));

        // class / interface 뿐 아니라 enum, record 도 수집한다.
        // enum 을 빠뜨리면 EnumType.CONSTANT.method() 호출이 전부 미해결로 잡힌다.
        for (TypeDeclaration<?> decl : p.cu().findAll(TypeDeclaration.class)) {
            Optional<String> fqcnOpt = decl.getFullyQualifiedName();
            if (fqcnOpt.isEmpty()) continue;
            String fqcn = fqcnOpt.get();
            projectClasses.add(fqcn);
            stats.classes++;

            String classKey = Keys.clazz(fqcn);
            graph.addNode(GraphModel.Node.of(classKey, NodeType.CLASS, decl.getNameAsString(), fqcn)
                    .at(p.relPath(),
                            decl.getBegin().map(x -> x.line).orElse(null),
                            decl.getEnd().map(x -> x.line).orElse(null))
                    .meta("kind", typeKind(decl))
                    .meta("stereotype", Stereotype.of(decl, p.testSource()).name())
                    .meta("primary", hasAnnotation(decl, "Primary"))
                    .meta("testSource", p.testSource()));
            graph.addEdge(GraphModel.Edge.of(fileKey, classKey, RelationType.CONTAINS, 1.0));

            collectTypeRefs(decl, classKey, p.cu());
            collectMethods(decl, fqcn, classKey, p);
            collectEndpoints(decl, fqcn, p);
        }
    }

    private static String typeKind(TypeDeclaration<?> decl) {
        if (decl instanceof EnumDeclaration) return "enum";
        if (decl instanceof RecordDeclaration) return "record";
        if (decl instanceof ClassOrInterfaceDeclaration coid) return coid.isInterface() ? "interface" : "class";
        return "annotation";
    }

    private void collectTypeRefs(TypeDeclaration<?> decl, String classKey, CompilationUnit cu) {
        TypeContext ctx = TypeContext.of(cu);
        List<ClassOrInterfaceType> implemented = switch (decl) {
            case ClassOrInterfaceDeclaration c -> c.getImplementedTypes();
            case EnumDeclaration e -> e.getImplementedTypes();
            case RecordDeclaration r -> r.getImplementedTypes();
            default -> List.of();
        };
        for (ClassOrInterfaceType t : implemented) {
            pendingTypeRefs.add(new PendingTypeRef(classKey,
                    ctx.candidates(baseTypeName(t.getNameAsString())), RelationType.IMPLEMENTS));
        }
        if (decl instanceof ClassOrInterfaceDeclaration coid) {
            for (ClassOrInterfaceType t : coid.getExtendedTypes()) {
                pendingTypeRefs.add(new PendingTypeRef(classKey,
                        ctx.candidates(baseTypeName(t.getNameAsString())), RelationType.EXTENDS));
            }
        }
    }

    private void collectMethods(TypeDeclaration<?> decl, String fqcn, String classKey, Parsed p) {
        for (MethodDeclaration md : directMethods(decl)) {
            stats.methods++;
            int arity = md.getParameters().size();
            boolean test = isTestMethod(md) || "TEST".equals(graph.node(classKey).metadata().get("stereotype"));
            addMethodNode(classKey, fqcn, md.getNameAsString(), arity, p.relPath(),
                    md.getBegin().map(x -> x.line).orElse(null),
                    md.getEnd().map(x -> x.line).orElse(null),
                    signatureText(md), md.getTypeAsString(), null,
                    p.testSource(), test);
        }

        // record 의 컴포넌트 accessor 는 컴파일러가 만든다.
        if (decl instanceof RecordDeclaration record) {
            for (Parameter component : record.getParameters()) {
                addSynthetic(classKey, fqcn, component.getNameAsString(), 0,
                        p.relPath(), component.getTypeAsString(), "record", p.testSource());
            }
        }

        // Lombok 이 생성하는 accessor 는 AST 에 없으므로 노드를 합성해 준다.
        for (LombokSupport.Synth synth : LombokSupport.syntheticMethods(decl)) {
            addSynthetic(classKey, fqcn, synth.name(), synth.arity(),
                    p.relPath(), synth.returnType(), "lombok", p.testSource());
        }
    }

    /**
     * Spring 컨트롤러의 매핑 어노테이션에서 API 노드와 HANDLES 엣지를 만든다.
     * 엣지 방향은 API → 핸들러 메서드다. 핸들러가 바뀌면 역방향 전파로 API 가 영향받는다.
     */
    private void collectEndpoints(TypeDeclaration<?> decl, String fqcn, Parsed p) {
        if (!SpringEndpointExtractor.isController(decl)) return;
        stats.controllers++;

        List<String> prefixes = SpringEndpointExtractor.classPrefixes(decl);
        for (MethodDeclaration md : directMethods(decl)) {
            stats.endpointUnresolvedPaths += SpringEndpointExtractor.unresolvedPathCount(md);

            List<SpringEndpointExtractor.Endpoint> endpoints =
                    SpringEndpointExtractor.endpointsOf(md, prefixes);
            if (endpoints.isEmpty()) continue;

            String handlerKey = Keys.method(fqcn, md.getNameAsString(), md.getParameters().size());
            for (SpringEndpointExtractor.Endpoint endpoint : endpoints) {
                String apiKey = "api:" + endpoint.display();
                boolean isNew = !graph.hasNode(apiKey);
                graph.addNode(GraphModel.Node.of(apiKey, NodeType.API, endpoint.display(), endpoint.display())
                        .at(p.relPath(), md.getBegin().map(x -> x.line).orElse(null), null)
                        .meta("httpMethod", endpoint.httpMethod())
                        .meta("path", endpoint.path()));
                if (isNew) stats.endpoints++;
                else stats.duplicateEndpoints++;

                graph.addEdge(GraphModel.Edge.of(apiKey, handlerKey, RelationType.HANDLES, 1.0)
                        .evidence("file", p.relPath())
                        .evidence("line", md.getBegin().map(x -> x.line).orElse(0)));
                stats.handlesEdges++;
            }
        }
    }

    /**
     * 같은 경로를 여러 핸들러가 선언한 경우 HANDLES 신뢰도를 1/N 로 낮춘다.
     *
     * <p>실측: 저장소 B 에서 서비스 X 와 서비스 Y 두 서비스가 {@code FileUtilController} 를
     * 각각 복사해 두어 9개 경로가 겹쳤다. 어느 서비스가 실제로 처리하는지는
     * 게이트웨이 라우팅 설정에 달려 있어 소스만으로는 알 수 없다.
     * 확정할 수 없는 것을 확정으로 두면 W4 의 FE-BE 연결이 두 서비스 모두에 잘못 붙는다.
     */
    private void adjustAmbiguousEndpoints() {
        Map<String, List<GraphModel.Edge>> byApi = new LinkedHashMap<>();
        for (GraphModel.Edge edge : graph.edges()) {
            if (edge.relation() == RelationType.HANDLES) {
                byApi.computeIfAbsent(edge.source(), k -> new ArrayList<>()).add(edge);
            }
        }
        for (Map.Entry<String, List<GraphModel.Edge>> entry : byApi.entrySet()) {
            List<GraphModel.Edge> handlers = entry.getValue();
            if (handlers.size() <= 1) continue;

            double confidence = 1.0 / handlers.size();
            for (GraphModel.Edge edge : handlers) {
                graph.setEdgeConfidence(edge.source(), edge.target(), RelationType.HANDLES, confidence);
            }
            GraphModel.Node api = graph.node(entry.getKey());
            if (api != null) api.metadata().put("ambiguousHandlers", handlers.size());
            stats.ambiguousEndpoints++;
        }
    }

    private static boolean hasAnnotation(TypeDeclaration<?> decl, String simpleName) {
        return decl.getAnnotations().stream().anyMatch(a -> a.getNameAsString().equals(simpleName));
    }

    private void addSynthetic(String classKey, String fqcn, String name, int arity,
                              String relPath, String returnType, String origin, boolean testSource) {
        String key = Keys.method(fqcn, name, arity);
        if (graph.hasNode(key)) return;   // 직접 작성한 메서드가 우선
        stats.syntheticMethods++;
        addMethodNode(classKey, fqcn, name, arity, relPath, null, null,
                name + "/" + arity, returnType, origin, testSource, false);
    }

    private void addMethodNode(String classKey, String fqcn, String name, int arity,
                               String relPath, Integer startLine, Integer endLine,
                               String signature, String returnType, String synthetic,
                               boolean testSource, boolean test) {
        String key = Keys.method(fqcn, name, arity);
        GraphModel.Node node = GraphModel.Node.of(key, test ? NodeType.TEST : NodeType.METHOD,
                        name, fqcn + "#" + name)
                .at(relPath, startLine, endLine)
                .meta("owner", fqcn)
                .meta("methodName", name)
                .meta("arity", arity)
                .meta("signature", signature)
                .meta("returnType", returnType)
                .meta("testSource", testSource)
                .meta("test", test);
        if (synthetic != null) {
            node.meta("synthetic", synthetic).meta("accessor", true);
        }
        graph.addNode(node);
        graph.addEdge(GraphModel.Edge.of(classKey, key, RelationType.CONTAINS, 1.0));
    }

    /** 중첩 타입의 멤버가 바깥 타입에 섞이지 않도록 직속 멤버만 고른다. */
    private static List<MethodDeclaration> directMethods(TypeDeclaration<?> decl) {
        List<MethodDeclaration> result = new ArrayList<>();
        for (BodyDeclaration<?> member : decl.getMembers()) {
            if (member instanceof MethodDeclaration md) result.add(md);
        }
        return result;
    }

    private static List<ConstructorDeclaration> directConstructors(TypeDeclaration<?> decl) {
        List<ConstructorDeclaration> result = new ArrayList<>();
        for (BodyDeclaration<?> member : decl.getMembers()) {
            if (member instanceof ConstructorDeclaration cd) result.add(cd);
        }
        return result;
    }

    // ── 2차 : 호출 수집 ────────────────────────────────────────────────

    private void collectCalls(Parsed p) {
        TypeContext typeCtx = TypeContext.of(p.cu());

        for (TypeDeclaration<?> decl : p.cu().findAll(TypeDeclaration.class)) {
            Optional<String> fqcnOpt = decl.getFullyQualifiedName();
            if (fqcnOpt.isEmpty()) continue;
            String fqcn = fqcnOpt.get();

            // @Slf4j 의 log 처럼 Lombok 이 만드는 필드를 선언 테이블에 얹는다.
            Map<String, String> fieldTypes = LombokSupport.mergeFields(fieldTypes(decl), decl);
            Map<String, String> ctorParamTypes = constructorParamTypes(decl);

            for (MethodDeclaration md : directMethods(decl)) {
                String fromKey = Keys.method(fqcn, md.getNameAsString(), md.getParameters().size());
                Map<String, String> localTypes = localTypes(md);

                for (MethodCallExpr call : md.findAll(MethodCallExpr.class)) {
                    stats.totalCalls++;
                    int callLine = call.getBegin().map(x -> x.line).orElse(0);

                    if (tryResolveWithSolver(call, fromKey, p.relPath(), callLine)) continue;

                    List<String> owners = scopeOwnerCandidates(
                            call.getScope().orElse(null), fqcn, typeCtx, localTypes, ctorParamTypes, fieldTypes);

                    if (owners.isEmpty()) {
                        // 체이닝 호출은 사슬의 뿌리를 보고 외부 라이브러리인지 판정한다.
                        List<String> rootCandidates = chainRootCandidates(
                                call.getScope().orElse(null), typeCtx, localTypes, ctorParamTypes, fieldTypes);
                        if (isOutsideProject(rootCandidates, projectSimpleNames)) {
                            stats.externalCalls++;
                        } else {
                            recordUnresolved(fromKey, call, p.relPath(), callLine, "complex-scope");
                        }
                        continue;
                    }
                    pendingCalls.add(new PendingCall(fromKey, owners, call.getNameAsString(),
                            call.getArguments().size(), p.relPath(), callLine));
                }
            }
        }
    }

    /** 1순위 : SymbolSolver. 성공하면 엣지를 만들고 true 를 돌려준다. */
    private boolean tryResolveWithSolver(MethodCallExpr call, String fromKey, String relPath, int line) {
        String owner;
        String name;
        int arity;
        try {
            ResolvedMethodDeclaration rmd = call.resolve();
            owner = rmd.declaringType().getQualifiedName();
            name = rmd.getName();
            arity = rmd.getNumberOfParams();
        } catch (Exception | StackOverflowError e) {
            return false;
        }

        if (!projectClasses.contains(owner)) {
            stats.externalCalls++;   // 외부 라이브러리 호출은 실패가 아니다
            return true;
        }

        String targetKey = Keys.method(owner, name, arity);
        if (!graph.hasNode(targetKey)) {
            stats.resolvedButNoNode++;
            return true;
        }

        graph.addEdge(GraphModel.Edge.of(fromKey, targetKey, RelationType.CALLS, W_SOLVER)
                .evidence("file", relPath)
                .evidence("line", line)
                .evidence("method", "symbol-solver"));
        stats.resolvedBySolver++;
        return true;
    }

    private void recordUnresolved(String fromKey, MethodCallExpr call, String relPath, int line, String reason) {
        stats.unresolved++;
        String unknownKey = Keys.unknown(relPath, line, reason);
        graph.addNode(GraphModel.Node.of(unknownKey, NodeType.UNKNOWN, call.getNameAsString(), null)
                .at(relPath, line, line)
                .meta("reason", reason)
                .meta("expression", truncate(call.toString(), 120)));
        graph.addEdge(GraphModel.Edge.of(fromKey, unknownKey, RelationType.CALLS, 0.0)
                .evidence("file", relPath)
                .evidence("line", line)
                .evidence("method", "unresolved"));
    }

    // ── 2순위 휴리스틱 : scope 식별자 → 선언 타입 ──────────────────────

    private List<String> scopeOwnerCandidates(Expression scope,
                                              String enclosingFqcn,
                                              TypeContext typeCtx,
                                              Map<String, String> locals,
                                              Map<String, String> ctorParams,
                                              Map<String, String> fields) {
        if (scope == null || scope instanceof ThisExpr) {
            return List.of(enclosingFqcn);
        }
        if (scope instanceof NameExpr nameExpr) {
            return identifierTypeCandidates(nameExpr.getNameAsString(), typeCtx, locals, ctorParams, fields);
        }
        if (scope instanceof FieldAccessExpr fieldAccess) {
            if (fieldAccess.getScope() instanceof ThisExpr) {
                String declared = fields.get(fieldAccess.getNameAsString());
                return declared == null ? List.of() : typeCtx.candidates(baseTypeName(declared));
            }
            // EnumType.CONSTANT.method() 형태. 대상 타입은 enum 자신이다.
            // 상수가 아닌 정적 필드라면 링커에서 메서드를 못 찾고 자연히 걸러진다.
            if (fieldAccess.getScope() instanceof NameExpr typeName) {
                String id = typeName.getNameAsString();
                if (!id.isEmpty() && Character.isUpperCase(id.charAt(0))
                        && !locals.containsKey(id) && !fields.containsKey(id)) {
                    return typeCtx.candidates(id);
                }
            }
        }
        // 체이닝(a.b().c()), 배열 접근, 람다 등은 해석하지 않는다.
        return List.of();
    }

    /** 식별자 하나의 선언 타입 후보. 지역변수 &gt; 생성자 파라미터 &gt; 필드 순으로 찾는다. */
    private static List<String> identifierTypeCandidates(String id,
                                                         TypeContext typeCtx,
                                                         Map<String, String> locals,
                                                         Map<String, String> ctorParams,
                                                         Map<String, String> fields) {
        String declared = firstNonNull(locals.get(id), ctorParams.get(id), fields.get(id));
        if (declared != null) {
            return typeCtx.candidates(baseTypeName(declared));
        }
        // 대문자로 시작하면 정적 호출 대상 클래스일 가능성이 높다.
        if (!id.isEmpty() && Character.isUpperCase(id.charAt(0))) {
            return typeCtx.candidates(id);
        }
        return List.of();
    }

    /** 체이닝 호출에서 사슬의 뿌리가 되는 식별자의 타입 후보. */
    private static List<String> chainRootCandidates(Expression scope,
                                                    TypeContext typeCtx,
                                                    Map<String, String> locals,
                                                    Map<String, String> ctorParams,
                                                    Map<String, String> fields) {
        Expression cur = scope;
        while (cur instanceof MethodCallExpr mce) {
            if (mce.getScope().isEmpty()) return List.of();
            cur = mce.getScope().get();
        }
        if (cur instanceof FieldAccessExpr fa && fa.getScope() instanceof NameExpr typeName) {
            cur = typeName;
        }
        if (cur instanceof NameExpr nameExpr) {
            return identifierTypeCandidates(nameExpr.getNameAsString(), typeCtx, locals, ctorParams, fields);
        }
        return List.of();
    }

    private void buildProjectSimpleNames() {
        for (String fqcn : projectClasses) {
            int dot = fqcn.lastIndexOf('.');
            projectSimpleNames.add(dot >= 0 ? fqcn.substring(dot + 1) : fqcn);
        }
    }

    /**
     * 후보 타입이 프로젝트 밖인지 판정한다. 외부 라이브러리 호출을 미해결로 집계하면
     * Spring, JDK 호출까지 실패로 잡혀 해석 성공률이 왜곡된다.
     *
     * <ul>
     *   <li>후보가 FQCN 하나뿐이면 명시적 import 로 타입이 확정된 경우다.
     *       이 지점에 왔다는 것은 그 FQCN 이 프로젝트 클래스가 아니라는 뜻이므로 외부다.</li>
     *   <li>import 가 없으면 단순명이 프로젝트 어디에도 없을 때만 외부로 본다 (보수적).</li>
     * </ul>
     */
    static boolean isOutsideProject(List<String> candidates, Set<String> projectSimpleNames) {
        if (candidates.isEmpty()) return false;
        if (candidates.size() == 1 && candidates.get(0).indexOf('.') >= 0) return true;
        String last = candidates.get(candidates.size() - 1);
        int dot = last.lastIndexOf('.');
        String simpleName = dot >= 0 ? last.substring(dot + 1) : last;
        return !projectSimpleNames.contains(simpleName);
    }

    private static Map<String, String> fieldTypes(TypeDeclaration<?> decl) {
        Map<String, String> map = new LinkedHashMap<>();
        for (FieldDeclaration fd : decl.getFields()) {
            for (VariableDeclarator v : fd.getVariables()) {
                map.put(v.getNameAsString(), v.getTypeAsString());
            }
        }
        return map;
    }

    private static Map<String, String> constructorParamTypes(TypeDeclaration<?> decl) {
        Map<String, String> map = new LinkedHashMap<>();
        for (ConstructorDeclaration cd : directConstructors(decl)) {
            for (Parameter param : cd.getParameters()) {
                map.putIfAbsent(param.getNameAsString(), param.getTypeAsString());
            }
        }
        return map;
    }

    private static Map<String, String> localTypes(MethodDeclaration md) {
        Map<String, String> map = new LinkedHashMap<>();
        for (Parameter param : md.getParameters()) {
            map.put(param.getNameAsString(), param.getTypeAsString());
        }
        for (VariableDeclarator v : md.findAll(VariableDeclarator.class)) {
            // var 선언은 초기화 식의 타입을 알아야 하므로 휴리스틱 대상에서 제외한다.
            String type = v.getTypeAsString();
            if (!"var".equals(type)) {
                map.put(v.getNameAsString(), type);
            }
        }
        return map;
    }

    // ── import 문맥 ────────────────────────────────────────────────────

    /** 단순 타입명을 FQCN 후보 목록으로 확장한다. */
    record TypeContext(String packageName, Map<String, String> explicitImports, List<String> wildcardPrefixes) {

        static TypeContext of(CompilationUnit cu) {
            String pkg = cu.getPackageDeclaration().map(pd -> pd.getNameAsString()).orElse("");
            Map<String, String> explicit = new LinkedHashMap<>();
            List<String> wildcards = new ArrayList<>();
            for (ImportDeclaration imp : cu.getImports()) {
                String name = imp.getNameAsString();
                if (imp.isAsterisk()) {
                    wildcards.add(name);
                } else if (!imp.isStatic()) {
                    int dot = name.lastIndexOf('.');
                    explicit.put(dot >= 0 ? name.substring(dot + 1) : name, name);
                }
            }
            return new TypeContext(pkg, explicit, wildcards);
        }

        /**
         * 명시적 import 가 있으면 그것만 돌려준다. JLS 6.4.1 에 따라 단일 타입 import 는
         * 같은 패키지의 동명 타입을 가리므로, 후보를 더 붙이면 오히려 잘못된 클래스에 붙는다.
         */
        List<String> candidates(String simpleName) {
            if (simpleName == null || simpleName.isBlank()) return List.of();
            if (simpleName.contains(".")) return List.of(simpleName);

            String explicit = explicitImports.get(simpleName);
            if (explicit != null) return List.of(explicit);

            List<String> out = new ArrayList<>(3);
            if (!packageName.isEmpty()) out.add(packageName + "." + simpleName);
            for (String prefix : wildcardPrefixes) out.add(prefix + "." + simpleName);
            out.add(simpleName);
            return out;
        }
    }

    // ── 보조 ──────────────────────────────────────────────────────────

    /** 제네릭 인자와 배열 표기를 떼어낸 기본 타입명. */
    static String baseTypeName(String typeText) {
        if (typeText == null) return null;
        String t = typeText.trim();
        int lt = t.indexOf('<');
        if (lt >= 0) t = t.substring(0, lt);
        return t.replace("[]", "").trim();
    }

    private static String signatureText(MethodDeclaration md) {
        StringBuilder sb = new StringBuilder(md.getNameAsString()).append('(');
        for (int i = 0; i < md.getParameters().size(); i++) {
            if (i > 0) sb.append(", ");
            sb.append(md.getParameter(i).getTypeAsString());
        }
        return sb.append(')').toString();
    }

    private static boolean isTestMethod(MethodDeclaration md) {
        return md.getAnnotations().stream().anyMatch(a -> {
            String n = a.getNameAsString();
            return n.equals("Test") || n.equals("ParameterizedTest") || n.equals("RepeatedTest");
        });
    }

    private static String firstNonNull(String... values) {
        for (String v : values) if (v != null) return v;
        return null;
    }

    private static String fileName(String relPath) {
        int slash = relPath.lastIndexOf('/');
        return slash >= 0 ? relPath.substring(slash + 1) : relPath;
    }

    private static String truncate(String s, int max) {
        String flat = s.replaceAll("\\s+", " ");
        return flat.length() <= max ? flat : flat.substring(0, max) + "...";
    }

    // ── 결과 타입 ──────────────────────────────────────────────────────

    /** 휴리스틱으로 소유 타입 후보까지만 좁힌 호출. 링크 단계에서 확정한다. */
    public record PendingCall(String fromKey, List<String> ownerCandidates,
                              String methodName, int argCount, String filePath, int line) {
    }

    public record PendingTypeRef(String fromClassKey, List<String> candidates, RelationType relation) {
    }

    public record Result(GraphModel graph, AnalysisStats stats, List<String> parseErrors) {
    }

}
