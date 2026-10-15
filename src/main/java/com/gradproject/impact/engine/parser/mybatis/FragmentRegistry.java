package com.gradproject.impact.engine.parser.mybatis;

import org.w3c.dom.Element;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * 프로젝트 전체의 {@code <sql id="...">} 조각 색인.
 *
 * <p>공통 조각을 한 파일에 모아 두고 다른 파일에서 {@code refid="ns.id"} 로 참조하는 구성이
 * 흔하므로, 파일 단위가 아니라 프로젝트 단위로 색인해야 한다.
 *
 * @param qualified {@code namespace.id} → 조각
 * @param byBareId  {@code id} → 조각 목록. 여러 namespace 에 같은 id 가 있을 수 있어 목록이다
 */
record FragmentRegistry(Map<String, Element> qualified, Map<String, List<Element>> byBareId) {

    static FragmentRegistry empty() {
        return new FragmentRegistry(new LinkedHashMap<>(), new LinkedHashMap<>());
    }

    void add(String namespace, String id, Element fragment) {
        qualified.put(namespace + "." + id, fragment);
        byBareId.computeIfAbsent(id, k -> new ArrayList<>()).add(fragment);
    }

    int size() {
        return qualified.size();
    }
}
