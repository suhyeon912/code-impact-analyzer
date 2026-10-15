package com.gradproject.impact.engine.parser.java;

import com.github.javaparser.ast.NodeList;
import com.github.javaparser.ast.body.MethodDeclaration;
import com.github.javaparser.ast.body.TypeDeclaration;
import com.github.javaparser.ast.expr.AnnotationExpr;
import com.github.javaparser.ast.expr.ArrayInitializerExpr;
import com.github.javaparser.ast.expr.BinaryExpr;
import com.github.javaparser.ast.expr.Expression;
import com.github.javaparser.ast.expr.FieldAccessExpr;
import com.github.javaparser.ast.expr.MemberValuePair;
import com.github.javaparser.ast.expr.NameExpr;
import com.github.javaparser.ast.expr.NormalAnnotationExpr;
import com.github.javaparser.ast.expr.SingleMemberAnnotationExpr;
import com.github.javaparser.ast.expr.StringLiteralExpr;
import com.github.javaparser.ast.nodeTypes.NodeWithAnnotations;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;

/**
 * Spring MVC 어노테이션에서 HTTP endpoint 를 추출한다.
 * 문서 04-extraction-rules.md 4.3 참조.
 *
 * <p>클래스의 {@code @RequestMapping} prefix 와 메서드의 매핑 어노테이션을 결합해
 * {@code POST /api/member/update} 형태의 API 식별자를 만든다.
 */
final class SpringEndpointExtractor {

    /** 축약형 어노테이션 → HTTP 메서드 */
    private static final Map<String, String> SHORTCUTS = Map.of(
            "GetMapping", "GET",
            "PostMapping", "POST",
            "PutMapping", "PUT",
            "DeleteMapping", "DELETE",
            "PatchMapping", "PATCH");

    private SpringEndpointExtractor() {
    }

    /** 하나의 endpoint. 같은 메서드가 여러 경로를 처리할 수 있으므로 목록으로 돌려준다. */
    record Endpoint(String httpMethod, String path) {
        String display() {
            return EndpointPath.display(httpMethod, path);
        }
    }

    /** 클래스 수준 {@code @RequestMapping} 의 경로 prefix 목록. 없으면 [""] */
    static List<String> classPrefixes(TypeDeclaration<?> decl) {
        Optional<AnnotationExpr> mapping = find(decl, "RequestMapping");
        if (mapping.isEmpty()) return List.of("");
        List<String> paths = paths(mapping.get());
        return paths.isEmpty() ? List.of("") : paths;
    }

    /** 컨트롤러 메서드가 처리하는 endpoint 목록. 매핑 어노테이션이 없으면 빈 목록. */
    static List<Endpoint> endpointsOf(MethodDeclaration md, List<String> classPrefixes) {
        List<Endpoint> result = new ArrayList<>();

        for (AnnotationExpr annotation : md.getAnnotations()) {
            String name = annotation.getNameAsString();

            String shortcut = SHORTCUTS.get(name);
            if (shortcut != null) {
                addAll(result, List.of(shortcut), paths(annotation), classPrefixes);
                continue;
            }
            if (name.equals("RequestMapping")) {
                addAll(result, httpMethods(annotation), paths(annotation), classPrefixes);
            }
        }
        return result;
    }

    private static void addAll(List<Endpoint> out, List<String> methods,
                               List<String> paths, List<String> prefixes) {
        List<String> effectivePaths = paths.isEmpty() ? List.of("") : paths;
        for (String httpMethod : methods) {
            for (String prefix : prefixes) {
                for (String path : effectivePaths) {
                    out.add(new Endpoint(httpMethod, EndpointPath.join(prefix, path)));
                }
            }
        }
    }

    /**
     * {@code method = RequestMethod.POST} 를 읽는다.
     * 지정이 없으면 모든 메서드를 처리하므로 {@code ANY} 로 둔다.
     */
    private static List<String> httpMethods(AnnotationExpr annotation) {
        Expression value = attribute(annotation, "method");
        if (value == null) return List.of("ANY");

        List<String> result = new ArrayList<>();
        for (Expression e : flatten(value)) {
            String name = null;
            if (e instanceof FieldAccessExpr fa) name = fa.getNameAsString();
            else if (e instanceof NameExpr ne) name = ne.getNameAsString();
            if (name != null && !name.isBlank()) result.add(name.toUpperCase());
        }
        return result.isEmpty() ? List.of("ANY") : result;
    }

    /** {@code value} 또는 {@code path} 속성에서 경로 문자열을 뽑는다. */
    private static List<String> paths(AnnotationExpr annotation) {
        if (annotation instanceof SingleMemberAnnotationExpr single) {
            return literals(single.getMemberValue());
        }
        Expression value = attribute(annotation, "value");
        if (value == null) value = attribute(annotation, "path");
        return value == null ? List.of() : literals(value);
    }

    private static Expression attribute(AnnotationExpr annotation, String name) {
        if (!(annotation instanceof NormalAnnotationExpr normal)) return null;
        for (MemberValuePair pair : normal.getPairs()) {
            if (pair.getNameAsString().equals(name)) return pair.getValue();
        }
        return null;
    }

    /** 배열 초기화를 펼친다. */
    private static List<Expression> flatten(Expression value) {
        if (value instanceof ArrayInitializerExpr array) {
            List<Expression> out = new ArrayList<>();
            for (Expression e : array.getValues()) out.add(e);
            return out;
        }
        return List.of(value);
    }

    /**
     * 문자열 리터럴만 채택한다. 상수 참조({@code Api.MEMBER_UPDATE})는 해석하지 않고 버린다.
     * 억지로 추측하지 않는다는 원칙 7번에 따른 것이며, 누락 건수는 통계로 보고한다.
     */
    private static List<String> literals(Expression value) {
        List<String> out = new ArrayList<>();
        for (Expression e : flatten(value)) {
            String s = literal(e);
            if (s != null) out.add(s);
        }
        return out;
    }

    /** 문자열 리터럴, 또는 리터럴끼리의 + 연결만 처리한다. */
    private static String literal(Expression e) {
        if (e instanceof StringLiteralExpr s) return s.getValue();
        if (e instanceof BinaryExpr binary && binary.getOperator() == BinaryExpr.Operator.PLUS) {
            String left = literal(binary.getLeft());
            String right = literal(binary.getRight());
            if (left != null && right != null) return left + right;
        }
        return null;
    }

    /** 경로를 문자열로 확정하지 못한 매핑 어노테이션 수. 한계 보고용. */
    static int unresolvedPathCount(MethodDeclaration md) {
        int count = 0;
        for (AnnotationExpr annotation : md.getAnnotations()) {
            String name = annotation.getNameAsString();
            if (!SHORTCUTS.containsKey(name) && !name.equals("RequestMapping")) continue;
            boolean hasAttribute = annotation instanceof SingleMemberAnnotationExpr
                    || attribute(annotation, "value") != null
                    || attribute(annotation, "path") != null;
            if (hasAttribute && paths(annotation).isEmpty()) count++;
        }
        return count;
    }

    static boolean isController(TypeDeclaration<?> decl) {
        return find(decl, "RestController").isPresent() || find(decl, "Controller").isPresent();
    }

    private static Optional<AnnotationExpr> find(NodeWithAnnotations<?> node, String simpleName) {
        NodeList<AnnotationExpr> annotations = node.getAnnotations();
        for (AnnotationExpr a : annotations) {
            if (a.getNameAsString().equals(simpleName)) return Optional.of(a);
        }
        return Optional.empty();
    }

    /** 같은 endpoint 를 여러 메서드가 선언한 경우를 찾기 위한 집계용 맵. */
    static Map<String, List<String>> newDuplicateIndex() {
        return new LinkedHashMap<>();
    }
}
