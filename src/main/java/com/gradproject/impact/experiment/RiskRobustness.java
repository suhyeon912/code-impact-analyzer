package com.gradproject.impact.experiment;

import com.gradproject.impact.engine.risk.RiskScore;
import com.gradproject.impact.engine.risk.RiskScorer;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Random;
import java.util.Set;
import java.util.stream.IntStream;

/**
 * E3 — Risk Score 순위 강건성 (문서 07-risk-score.md 7.6, 12-evaluation.md 12.5 E3).
 *
 * <pre>
 *   1. 커밋마다 하위 점수 5종을 계산해 둔다
 *   2. 기본 가중치로 순위를 매긴다 (baseline)
 *   3. 각 가중치를 ±30% 범위에서 균등 무작위로 흔든 조합 1,000개 (합이 1이 되도록 재정규화)
 *   4. 조합마다 다시 순위를 매겨 Spearman ρ 와 상위 5개 Jaccard 를 구한다
 * </pre>
 */
final class RiskRobustness {

    record Result(int commits, int combinations, double rhoMedian, double rho5th, double rhoMin,
                  double jaccardMedian, double jaccard5th, double baselineSpread) {
    }

    private RiskRobustness() {
    }

    static Result run(List<List<RiskScore.SubScore>> perCommit, int combinations, double spread, long seed) {
        // 기본 가중치는 Map.of 라 JVM 마다 순회 순서가 달라진다. 같은 seed 로 같은 조합이 나오도록 이름순으로 고정한다.
        Map<String, Double> base = new java.util.TreeMap<>(RiskScorer.defaultWeights());
        double[] baseline = totals(perCommit, base);
        Random random = new Random(seed);
        List<Double> rhos = new ArrayList<>();
        List<Double> jaccards = new ArrayList<>();
        Set<Integer> baseTop = top(baseline, 5);
        for (int k = 0; k < combinations; k++) {
            Map<String, Double> w = new LinkedHashMap<>();
            double sum = 0;
            for (Map.Entry<String, Double> e : base.entrySet()) {
                double v = e.getValue() * (1 + (random.nextDouble() * 2 - 1) * spread);
                w.put(e.getKey(), v);
                sum += v;
            }
            for (Map.Entry<String, Double> e : w.entrySet()) e.setValue(e.getValue() / sum);
            double[] t = totals(perCommit, w);
            rhos.add(spearman(baseline, t));
            jaccards.add(jaccard(baseTop, top(t, 5)));
        }
        double max = java.util.Arrays.stream(baseline).max().orElse(0), min = java.util.Arrays.stream(baseline).min().orElse(0);
        return new Result(perCommit.size(), combinations, Metrics.median(rhos), percentile(rhos, 5),
                rhos.stream().mapToDouble(Double::doubleValue).min().orElse(Double.NaN),
                Metrics.median(jaccards), percentile(jaccards, 5), max - min);
    }

    static String format(Result r) {
        return String.format(Locale.ROOT,
                "커밋 %d 건, 가중치 조합 %d 개 (각 가중치 ±30%%, 재정규화)%n"
                        + "  Spearman ρ  중앙값 %.4f / 5퍼센타일 %.4f / 최솟값 %.4f%n"
                        + "  상위 5개 Jaccard  중앙값 %.3f / 5퍼센타일 %.3f%n"
                        + "  기본 가중치 총점 범위 %.1f 점%n",
                r.commits(), r.combinations(), r.rhoMedian(), r.rho5th(), r.rhoMin(),
                r.jaccardMedian(), r.jaccard5th(), r.baselineSpread());
    }

    private static double[] totals(List<List<RiskScore.SubScore>> perCommit, Map<String, Double> w) {
        return perCommit.stream().mapToDouble(subs -> RiskScorer.combine(subs, w)).toArray();
    }

    /** 순위상관. 동점은 평균 순위. */
    static double spearman(double[] a, double[] b) {
        double[] ra = ranks(a), rb = ranks(b);
        double ma = java.util.Arrays.stream(ra).average().orElse(0), mb = java.util.Arrays.stream(rb).average().orElse(0);
        double cov = 0, va = 0, vb = 0;
        for (int i = 0; i < ra.length; i++) {
            cov += (ra[i] - ma) * (rb[i] - mb);
            va += (ra[i] - ma) * (ra[i] - ma);
            vb += (rb[i] - mb) * (rb[i] - mb);
        }
        return va == 0 || vb == 0 ? 1.0 : cov / Math.sqrt(va * vb);
    }

    static double[] ranks(double[] x) {
        Integer[] idx = IntStream.range(0, x.length).boxed().toArray(Integer[]::new);
        java.util.Arrays.sort(idx, Comparator.comparingDouble(i -> x[i]));
        double[] r = new double[x.length];
        for (int i = 0; i < idx.length; ) {
            int j = i;
            while (j + 1 < idx.length && x[idx[j + 1]] == x[idx[i]]) j++;
            for (int k = i; k <= j; k++) r[idx[k]] = (i + j) / 2.0 + 1;
            i = j + 1;
        }
        return r;
    }

    /** 점수가 높은 n 개 (동점은 앞 순서). */
    static Set<Integer> top(double[] x, int n) {
        return new HashSet<>(IntStream.range(0, x.length).boxed()
                .sorted(Comparator.comparingDouble((Integer i) -> x[i]).reversed().thenComparing(i -> i))
                .limit(n).toList());
    }

    static double jaccard(Set<Integer> a, Set<Integer> b) {
        Set<Integer> inter = new HashSet<>(a);
        inter.retainAll(b);
        Set<Integer> union = new HashSet<>(a);
        union.addAll(b);
        return union.isEmpty() ? 1.0 : (double) inter.size() / union.size();
    }

    private static double percentile(List<Double> xs, int p) {
        List<Double> s = xs.stream().sorted().toList();
        if (s.isEmpty()) return Double.NaN;
        int i = (int) Math.floor(p / 100.0 * (s.size() - 1));
        return s.get(i);
    }
}
