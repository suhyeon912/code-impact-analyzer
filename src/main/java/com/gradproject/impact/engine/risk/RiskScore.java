package com.gradproject.impact.engine.risk;

import java.util.List;
import java.util.Map;

/**
 * Risk Score 결과. 문서 07-risk-score.md 참조.
 *
 * <p>이 점수는 <b>여러 변경건을 놓고 어느 것부터 확인할지 정렬하는 지표</b>다.
 * 78점이라는 절대값이 결함 발생 확률과 대응한다고 주장하지 않는다.
 */
public record RiskScore(double total, String level,
                        List<SubScore> subScores,
                        List<Contributor> contributors,
                        Map<String, Double> weights) {

    /**
     * @param measurable 측정 불가면 false. 가중합에서 제외하고 나머지를 재정규화한다
     */
    public record SubScore(String name, double value, boolean measurable, String note) {
    }

    public record Contributor(String factor, String value, double impact) {
    }

    /** 문서 07 7.4 의 등급. 원본 기획서 12장과 동일하다. */
    public static String levelOf(double total) {
        if (total <= 30) return "LOW";
        if (total <= 60) return "MEDIUM";
        if (total <= 80) return "HIGH";
        return "CRITICAL";
    }
}
