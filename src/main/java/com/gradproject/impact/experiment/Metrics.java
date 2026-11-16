package com.gradproject.impact.experiment;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Set;

/** 문서 12.4 의 지표와 12.5 의 Wilcoxon signed-rank 검정. */
final class Metrics {

    private Metrics() {
    }

    /** 커밋 하나, 조건 하나의 결과. */
    record Score(int predicted, int tp, int fp, int fn) {

        static Score of(Set<String> predicted, Set<String> truth) {
            int tp = (int) predicted.stream().filter(truth::contains).count();
            return new Score(predicted.size(), tp, predicted.size() - tp, truth.size() - tp);
        }

        /** 예측이 없으면 정의되지 않는다 (NaN). */
        double precision() {
            return predicted == 0 ? Double.NaN : (double) tp / predicted;
        }

        double recall() {
            return tp + fn == 0 ? Double.NaN : (double) tp / (tp + fn);
        }

        /** 맞힌 것이 없으면 0. 예측이 없는 커밋도 F1 = 0 으로 센다. */
        double f1() {
            if (tp == 0) return 0.0;
            double p = precision(), r = recall();
            return 2 * p * r / (p + r);
        }
    }

    /** 조건 하나의 집계. */
    record Summary(int n, double microP, double microR, double microF1,
                   double macroP, int macroPN, double macroR, double macroF1,
                   double medianFp, double medianFn, double medianPredicted) {

        static Summary of(List<Score> scores) {
            int tp = 0, fp = 0, fn = 0;
            for (Score s : scores) { tp += s.tp(); fp += s.fp(); fn += s.fn(); }
            double mp = tp + fp == 0 ? Double.NaN : (double) tp / (tp + fp);
            double mr = tp + fn == 0 ? Double.NaN : (double) tp / (tp + fn);
            double mf = tp == 0 ? 0.0 : 2 * mp * mr / (mp + mr);
            List<Double> ps = scores.stream().map(Score::precision).filter(d -> !d.isNaN()).toList();
            return new Summary(scores.size(), mp, mr, mf,
                    mean(ps), ps.size(),
                    mean(scores.stream().map(Score::recall).filter(d -> !d.isNaN()).toList()),
                    mean(scores.stream().map(Score::f1).toList()),
                    median(scores.stream().map(s -> (double) s.fp()).toList()),
                    median(scores.stream().map(s -> (double) s.fn()).toList()),
                    median(scores.stream().map(s -> (double) s.predicted()).toList()));
        }
    }

    static double mean(List<Double> xs) {
        return xs.isEmpty() ? Double.NaN : xs.stream().mapToDouble(Double::doubleValue).average().orElse(Double.NaN);
    }

    static double median(List<Double> xs) {
        if (xs.isEmpty()) return Double.NaN;
        List<Double> s = xs.stream().sorted().toList();
        int m = s.size() / 2;
        return s.size() % 2 == 1 ? s.get(m) : (s.get(m - 1) + s.get(m)) / 2;
    }

    /**
     * Wilcoxon signed-rank (양측, 정규 근사, 동점 보정). 차이가 0 인 쌍은 버린다 (Wilcoxon 원래 방식).
     *
     * @return n(0 아닌 쌍), W+, z, p
     */
    record Wilcoxon(int n, double wPlus, double wMinus, double z, double p) {
    }

    static Wilcoxon wilcoxon(List<Double> a, List<Double> b) {
        List<double[]> d = new ArrayList<>();       // {|diff|, sign}
        for (int i = 0; i < a.size(); i++) {
            double diff = b.get(i) - a.get(i);
            if (Math.abs(diff) > 1e-12) d.add(new double[]{Math.abs(diff), Math.signum(diff)});
        }
        int n = d.size();
        if (n == 0) return new Wilcoxon(0, 0, 0, 0, 1.0);
        d.sort(Comparator.comparingDouble(x -> x[0]));
        double[] rank = new double[n];
        double tieCorrection = 0;
        for (int i = 0; i < n; ) {
            int j = i;
            while (j + 1 < n && Math.abs(d.get(j + 1)[0] - d.get(i)[0]) < 1e-12) j++;
            double r = (i + j) / 2.0 + 1;
            for (int k = i; k <= j; k++) rank[k] = r;
            int t = j - i + 1;
            tieCorrection += (Math.pow(t, 3) - t) / 48.0;
            i = j + 1;
        }
        double wPlus = 0, wMinus = 0;
        for (int i = 0; i < n; i++) {
            if (d.get(i)[1] > 0) wPlus += rank[i];
            else wMinus += rank[i];
        }
        double mean = n * (n + 1) / 4.0;
        double sd = Math.sqrt(n * (n + 1) * (2.0 * n + 1) / 24.0 - tieCorrection);
        double z = sd == 0 ? 0 : (wPlus - mean) / sd;
        double p = 2 * (1 - normalCdf(Math.abs(z)));
        return new Wilcoxon(n, wPlus, wMinus, z, Math.min(1.0, p));
    }

    /** 표준정규 누적분포 (Abramowitz–Stegun 7.1.26, 오차 1.5e-7). */
    static double normalCdf(double x) {
        double t = 1 / (1 + 0.3275911 * Math.abs(x) / Math.sqrt(2));
        double y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592)
                * t * Math.exp(-x * x / 2);
        return x >= 0 ? (1 + y) / 2 : (1 - y) / 2;
    }
}
