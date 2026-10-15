package com.gradproject.impact.engine.graph;

/** 그래프 노드 종류. 문서 05-graph-model.md 5.1 참조. */
public enum NodeType {
    FILE,
    CLASS,
    METHOD,
    FUNCTION,
    COMPONENT,
    SCREEN,
    API,
    SQL,
    TABLE,
    TEST,
    UNKNOWN
}
