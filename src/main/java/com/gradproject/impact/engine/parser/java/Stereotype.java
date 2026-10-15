package com.gradproject.impact.engine.parser.java;

import com.github.javaparser.ast.body.ClassOrInterfaceDeclaration;
import com.github.javaparser.ast.body.TypeDeclaration;
import com.github.javaparser.ast.expr.AnnotationExpr;

import java.util.Locale;
import java.util.Set;

/** Spring 계층 판정. 문서 04-extraction-rules.md 4.1 참조. */
public enum Stereotype {

    CONTROLLER,
    SERVICE,
    MAPPER,
    COMPONENT,
    TEST,
    PLAIN;

    private static final Set<String> CONTROLLER_ANNOTATIONS = Set.of("RestController", "Controller");
    private static final Set<String> SERVICE_ANNOTATIONS = Set.of("Service");
    private static final Set<String> MAPPER_ANNOTATIONS = Set.of("Mapper", "Repository");
    private static final Set<String> COMPONENT_ANNOTATIONS = Set.of("Component", "Configuration", "RestControllerAdvice", "ControllerAdvice");
    private static final Set<String> TEST_ANNOTATIONS = Set.of(
            "SpringBootTest", "WebMvcTest", "DataJpaTest", "MybatisTest", "ExtendWith");

    public static Stereotype of(TypeDeclaration<?> decl, boolean testSource) {
        for (AnnotationExpr a : decl.getAnnotations()) {
            String name = a.getNameAsString();
            if (CONTROLLER_ANNOTATIONS.contains(name)) return CONTROLLER;
            if (SERVICE_ANNOTATIONS.contains(name)) return SERVICE;
            if (MAPPER_ANNOTATIONS.contains(name)) return MAPPER;
            if (COMPONENT_ANNOTATIONS.contains(name)) return COMPONENT;
        }
        if (testSource || hasTestAnnotation(decl) || decl.getNameAsString().endsWith("Test")) {
            return TEST;
        }
        // 어노테이션이 없는 Mapper 인터페이스 (XML 전용 프로젝트에서 흔하다)
        if (decl instanceof ClassOrInterfaceDeclaration coid && coid.isInterface()) {
            String fqcn = decl.getFullyQualifiedName().orElse("").toLowerCase(Locale.ROOT);
            if (fqcn.contains(".mapper.") || fqcn.contains(".dao.")
                    || fqcn.endsWith("mapper") || fqcn.endsWith("dao")) {
                return MAPPER;
            }
        }
        return PLAIN;
    }

    private static boolean hasTestAnnotation(TypeDeclaration<?> decl) {
        return decl.getAnnotations().stream()
                .anyMatch(a -> TEST_ANNOTATIONS.contains(a.getNameAsString()));
    }
}
