package com.gradproject.impact.engine.parser.java;

import com.github.javaparser.ast.body.ClassOrInterfaceDeclaration;
import com.github.javaparser.ast.body.TypeDeclaration;
import com.github.javaparser.ast.body.FieldDeclaration;
import com.github.javaparser.ast.body.VariableDeclarator;
import com.github.javaparser.ast.nodeTypes.NodeWithAnnotations;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * Lombok 이 컴파일 시점에 생성하는 멤버를 AST 수준에서 재현한다.
 *
 * <p>Lombok 은 어노테이션 프로세서라서 소스 AST 에는 getter/setter/log 가 존재하지 않는다.
 * 이를 보정하지 않으면 {@code vo.getNm()}, {@code log.info(...)} 같은 호출이 전부
 * 미해결로 집계되어 호출 그래프가 사실상 무너진다.
 *
 * <p>실측: 저장소 B 저장소 1,874개 파일 중 1,099개(59%)가 Lombok 을 사용한다.
 */
final class LombokSupport {

    private static final Set<String> LOGGER_ANNOTATIONS =
            Set.of("Slf4j", "Log4j", "Log4j2", "CommonsLog", "JBossLog", "Flogger", "XSlf4j");
    private static final Set<String> LOG_TYPES = Set.of(
            "org.slf4j.Logger");

    private LombokSupport() {
    }

    /** Lombok 이 만드는 메서드 (이름 + 인자 개수 + 반환 타입). */
    record Synth(String name, int arity, String returnType) {
    }

    static boolean usesLombok(TypeDeclaration<?> decl) {
        return !syntheticMethods(decl).isEmpty() || !syntheticFields(decl).isEmpty();
    }

    /**
     * {@code @Slf4j} 계열이 만드는 {@code log} 필드.
     * 타입을 FQCN 으로 주어야 프로젝트 밖 클래스로 정확히 판정된다.
     */
    static Map<String, String> syntheticFields(TypeDeclaration<?> decl) {
        for (String annotation : LOGGER_ANNOTATIONS) {
            if (has(decl, annotation)) {
                return Map.of("log", "org.slf4j.Logger");
            }
        }
        return Map.of();
    }

    static List<Synth> syntheticMethods(TypeDeclaration<?> decl) {
        List<Synth> result = new ArrayList<>();
        if (decl instanceof ClassOrInterfaceDeclaration c && c.isInterface()) return result;

        boolean data = has(decl, "Data");
        boolean value = has(decl, "Value");
        boolean classGetter = data || value || has(decl, "Getter");
        boolean classSetter = data || has(decl, "Setter");   // @Value 는 불변이므로 setter 없음

        for (FieldDeclaration field : decl.getFields()) {
            if (field.isStatic()) continue;
            boolean getter = classGetter || has(field, "Getter");
            boolean setter = classSetter || has(field, "Setter");
            if (!getter && !setter) continue;

            String typeText = field.getElementType().asString();
            for (VariableDeclarator var : field.getVariables()) {
                String name = var.getNameAsString();
                if (getter) {
                    result.add(new Synth(getterName(name, typeText), 0, typeText));
                }
                if (setter && !field.isFinal()) {
                    result.add(new Synth("set" + capitalize(name), 1, "void"));
                }
            }
        }

        if (data || value || has(decl, "EqualsAndHashCode")) {
            result.add(new Synth("equals", 1, "boolean"));
            result.add(new Synth("hashCode", 0, "int"));
        }
        if (data || value || has(decl, "ToString")) {
            result.add(new Synth("toString", 0, "java.lang.String"));
        }
        if (has(decl, "Builder") || has(decl, "SuperBuilder")) {
            result.add(new Synth("builder", 0, decl.getNameAsString() + "Builder"));
        }
        return result;
    }

    /** Lombok 규칙: primitive boolean 은 isXxx, 나머지는 getXxx. */
    private static String getterName(String fieldName, String typeText) {
        if ("boolean".equals(typeText)) {
            if (fieldName.length() > 2 && fieldName.startsWith("is")
                    && Character.isUpperCase(fieldName.charAt(2))) {
                return fieldName;
            }
            return "is" + capitalize(fieldName);
        }
        return "get" + capitalize(fieldName);
    }

    private static String capitalize(String s) {
        if (s.isEmpty()) return s;
        return Character.toUpperCase(s.charAt(0)) + s.substring(1);
    }

    private static boolean has(NodeWithAnnotations<?> node, String simpleName) {
        return node.getAnnotations().stream()
                .anyMatch(a -> a.getNameAsString().equals(simpleName));
    }

    /** 필드 테이블에 Lombok 합성 필드를 얹은 사본. */
    static Map<String, String> mergeFields(Map<String, String> declared, TypeDeclaration<?> decl) {
        Map<String, String> synthetic = syntheticFields(decl);
        if (synthetic.isEmpty()) return declared;
        Map<String, String> merged = new LinkedHashMap<>(declared);
        synthetic.forEach(merged::putIfAbsent);
        return merged;
    }

    static boolean isLoggerType(String fqcn) {
        return LOG_TYPES.contains(fqcn);
    }
}
