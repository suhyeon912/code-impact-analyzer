package com.gradproject.impact.experiment;

import com.gradproject.impact.engine.ProjectAnalyzer;
import com.gradproject.impact.engine.graph.GraphModel;
import com.gradproject.impact.engine.graph.NodeType;
import com.gradproject.impact.engine.impact.GraphIndex;
import com.gradproject.impact.engine.impact.ImpactPropagator;
import com.gradproject.impact.engine.impact.ImpactResult;
import com.gradproject.impact.engine.impact.PropagationConfig;
import com.gradproject.impact.engine.vcs.ChangeAnalyzer;
import com.gradproject.impact.engine.vcs.ChangeSet;
import com.gradproject.impact.engine.vcs.ChangedSymbolLocator;
import com.gradproject.impact.engine.risk.RiskScore;
import com.gradproject.impact.engine.risk.RiskScorer;
import org.eclipse.jgit.api.Git;

import java.io.IOException;
import java.io.PrintStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.stream.Stream;

/**
 * 정확도 실험 E1 (주 실험) 과 E2 (임계값 민감도). 문서 12-evaluation.md 12.3 ~ 12.5.
 *
 * <pre>
 *   ./gradlew runExperiment -Pargs="--repo D:/repoA/backend --out build/exp"
 * </pre>
 *
 * <p>커밋마다 대상 저장소를 임시 폴더에 복제해 그 커밋을 체크아웃하고(원본은 건드리지 않는다)
 * 그래프를 한 번 만든 뒤, seed 파일의 변경 심볼만 변경으로 넣어 조건별로 예측 파일을 구한다.
 * <ul>
 *   <li>B0 변경 파일만 — 예측 없음 (하한선)</li>
 *   <li>B1 파일 참조 그래프 — import 관계 2홉</li>
 *   <li>B2 코드 CIA — 본 시스템에서 데이터 결합을 끈 것</li>
 *   <li>T  제안 방식 — 본 시스템 전체</li>
 * </ul>
 * 평가 단위는 파일, 예측과 정답 모두 seed 파일은 뺀다.
 * 결과 CSV 에는 대상 저장소의 파일 경로가 들어가므로 저장소 밖(임시 폴더)에 둔다.
 */
public final class AccuracyExperiment {

    static final List<String> CONDITIONS = List.of("B0", "B1", "B2", "T", "TC");
    /** 민감도 분석의 변형 하나. group 별로 표를 따로 낸다. 나머지 파라미터는 기본값. */
    record Variant(String group, String label, PropagationConfig config) {
    }

    /**
     * E2 와 14주차 민감도 분석. τ 는 문서 12.5 E2, θ 는 같은 절의 부가 실험,
     * κ 와 maxCoupledSql 은 13주차 결과(τ 가 결과를 거의 바꾸지 않음)를 보고 추가했다.
     */
    static List<Variant> variants() {
        PropagationConfig d = PropagationConfig.defaults();
        List<Variant> v = new ArrayList<>();
        for (double tau : new double[]{0.05, 0.10, 0.15, 0.20, 0.30, 0.40, 0.50}) {
            v.add(new Variant("τ (신뢰도 임계값)", String.format(Locale.ROOT, "%.2f", tau), d.withThreshold(tau)));
        }
        for (double kappa : new double[]{0.20, 0.30, 0.40, 0.50, 0.60, 0.70, 0.80, 1.00}) {
            v.add(new Variant("κ (데이터 결합 계수, τ 0.15)", String.format(Locale.ROOT, "%.2f", kappa),
                    new PropagationConfig(d.confidenceThreshold(), d.fanInThreshold(), kappa,
                            d.maxImpactNodes(), true, d.maxCoupledSql())));
        }
        for (int max : new int[]{1, 2, 3, 5, 10, 20, 50, 300}) {
            v.add(new Variant("maxCoupledSql (재전파 SQL 상한)", String.valueOf(max),
                    new PropagationConfig(d.confidenceThreshold(), d.fanInThreshold(), d.dataCouplingFactor(),
                            d.maxImpactNodes(), true, max)));
        }
        for (int theta : new int[]{5, 10, 30, 50, 100, Integer.MAX_VALUE}) {
            v.add(new Variant("θ (fan-in 임계값)", theta == Integer.MAX_VALUE ? "∞" : String.valueOf(theta),
                    new PropagationConfig(d.confidenceThreshold(), theta, d.dataCouplingFactor(),
                            d.maxImpactNodes(), true, d.maxCoupledSql())));
        }
        return v;
    }

    public static void main(String[] args) throws Exception {
        Map<String, String> opts = parseArgs(args);
        if (!opts.containsKey("repo")) {
            System.out.println("""
                    사용법
                      runExperiment --repo <대상 Git 저장소> [옵션]

                    옵션
                      --out        결과 폴더 (기본 build/experiment)
                      --ref        커밋을 수집할 ref (기본 HEAD)
                      --until      이 날짜(포함)까지의 커밋만 (예: 2026-09-10)
                      --limit      앞에서부터 N 건만 실행 (시험용)
                      --hops       B1 의 홉 수 (기본 2)
                      --list-only  커밋 수집 결과만 저장하고 끝낸다
                      --no-keyword-filter  커밋 메시지 키워드 제외를 끈다 (표본 비교용)
                      --no-sweep   민감도 분석(τ, κ, maxCoupledSql, θ)과 E3 를 건너뛴다
                    """);
            System.exit(2);
        }
        Path repo = Path.of(opts.get("repo")).toAbsolutePath().normalize();
        Path out = Path.of(opts.getOrDefault("out", "build/experiment")).toAbsolutePath().normalize();
        Files.createDirectories(out);
        Instant until = opts.containsKey("until")
                ? LocalDate.parse(opts.get("until")).plusDays(1).atStartOfDay(ZoneId.of("Asia/Seoul")).toInstant()
                : null;
        int hops = Integer.parseInt(opts.getOrDefault("hops", "2"));
        boolean sweep = !opts.containsKey("no-sweep");

        CommitMiner.Mined mined = CommitMiner.mine(repo, opts.getOrDefault("ref", "HEAD"), until,
                !opts.containsKey("no-keyword-filter"));
        List<CommitMiner.Sample> samples = mined.samples();
        if (opts.containsKey("limit")) samples = samples.subList(0, Math.min(samples.size(), Integer.parseInt(opts.get("limit"))));

        PrintStream log = System.out;
        log.printf("커밋 %d 건 조사 : merge %d / 메시지 제외 %d / 크기 제외 %d / 정답 없음 %d → 유효 %d 건%n",
                mined.scanned(), mined.merges(), mined.byKeyword(), mined.bySize(), mined.noGroundTruth(),
                mined.samples().size());
        writeSamples(out.resolve("commits.csv"), mined.samples());
        if (opts.containsKey("list-only")) return;

        Path ts = Path.of(System.getProperty("impact.tsAnalyzer", "ts-analyzer/index.js")).toAbsolutePath();
        List<Row> rows = new ArrayList<>();
        Map<Variant, List<Metrics.Score>> sweepScores = new LinkedHashMap<>();
        Path temp = Files.createTempDirectory("impact-exp-");
        Path clone = temp.resolve(repo.getFileName().toString());
        try (Git git = Git.cloneRepository().setURI(repo.toUri().toString()).setDirectory(clone.toFile())
                .setCloneAllBranches(true).setNoCheckout(true).call()) {
            int i = 0;
            for (CommitMiner.Sample s : samples) {
                i++;
                long started = System.nanoTime();
                try {
                    // 임시 복제본의 브랜치만 옮긴다. checkout 은 커밋 사이에 무시 파일이 바뀌면 충돌하므로 reset --hard + clean 을 쓴다.
                    git.reset().setMode(org.eclipse.jgit.api.ResetCommand.ResetType.HARD).setRef(s.sha()).call();
                    git.clean().setCleanDirectories(true).setForce(true).setIgnore(false).call();
                    Row row = evaluate(clone, ts, s, hops, sweep ? sweepScores : null);
                    row.elapsedMs = (System.nanoTime() - started) / 1_000_000;
                    rows.add(row);
                    log.printf("[%3d/%d] %s  GT %2d  B1 F1 %.2f  B2 F1 %.2f  T F1 %.2f  (%s, %d ms)%n",
                            i, samples.size(), s.sha().substring(0, 7), s.groundTruth().size(),
                            row.scores.get("B1").f1(), row.scores.get("B2").f1(), row.scores.get("T").f1(),
                            row.seedMode, row.elapsedMs);
                } catch (Exception e) {
                    log.printf("[%3d/%d] %s  실패: %s%n", i, samples.size(), s.sha().substring(0, 7), e.getMessage());
                }
            }
        } finally {
            deleteRecursively(temp);
        }

        writeRows(out.resolve("results.csv"), rows);
        writeCases(out.resolve("t-only-cases.txt"), rows);
        String summary = summarize(mined, rows, sweepScores, hops, until, repo);
        Files.writeString(out.resolve("summary.txt"), summary, StandardCharsets.UTF_8);
        log.println();
        log.println(summary);
        log.println("결과 폴더: " + out);
    }

    // ── 커밋 하나 평가 ────────────────────────────────────────────────

    static final class Row {
        CommitMiner.Sample sample;
        String seedMode;
        int seedSymbols;
        long elapsedMs;
        final Map<String, Metrics.Score> scores = new LinkedHashMap<>();
        /** T 는 맞혔고 B2 는 놓친 정답 파일과 그 근거 (사례 제시용). */
        final List<String> tOnly = new ArrayList<>();
        /** E3 용 위험도 하위 점수 (커밋 전체 변경 기준). */
        List<RiskScore.SubScore> riskSubScores;
    }

    static Row evaluate(Path root, Path ts, CommitMiner.Sample s, int hops,
                        Map<Variant, List<Metrics.Score>> sweepScores) throws IOException {
        Row row = new Row();
        row.sample = s;
        Set<String> truth = new LinkedHashSet<>(s.groundTruth());

        GraphModel graph = ProjectAnalyzer.analyze(root, ts, null, null, PropagationConfig.defaults(), null).graph();

        // seed : seed 파일 안의 변경 심볼. 못 찾으면(필드·import 만 바뀐 경우 등) 그 파일의 선언 전체.
        ChangeSet.Result changes = new ChangeAnalyzer(root, graph).analyze(s.parentSha(), s.sha());
        Set<String> seeds = ChangedSymbolLocator.seedKeys(changes.symbols().stream()
                .filter(sym -> s.seed().equals(sym.filePath())).toList());
        row.seedMode = "changed";
        if (seeds.isEmpty()) {
            row.seedMode = "file";
            for (GraphModel.Node n : graph.nodes()) {
                if ((n.type() == NodeType.METHOD || n.type() == NodeType.SQL)
                        && n.metadata().get("synthetic") == null && s.seed().equals(n.filePath())) seeds.add(n.key());
            }
        }
        row.seedSymbols = seeds.size();

        row.scores.put("B0", Metrics.Score.of(Set.of(), truth));
        row.scores.put("B1", Metrics.Score.of(sourcesOnly(ImportGraph.build(root).reach(s.seed(), hops)), truth));

        GraphIndex index = new GraphIndex(graph);
        ImpactResult b2 = seeds.isEmpty() ? null
                : new ImpactPropagator(index, PropagationConfig.defaults().withoutDataCoupling()).analyze(seeds);
        ImpactResult t = seeds.isEmpty() ? null
                : new ImpactPropagator(index, PropagationConfig.defaults().withColumnCoupling(false)).analyze(seeds);
        ImpactResult tc = seeds.isEmpty() ? null
                : new ImpactPropagator(index, PropagationConfig.defaults()).analyze(seeds);
        Set<String> b2Files = predictedFiles(b2, s.seed());
        Set<String> tFiles = predictedFiles(t, s.seed());
        row.scores.put("B2", Metrics.Score.of(b2Files, truth));
        row.scores.put("T", Metrics.Score.of(tFiles, truth));
        row.scores.put("TC", Metrics.Score.of(predictedFiles(tc, s.seed()), truth));

        if (t != null) {
            for (String f : truth) {
                if (!tFiles.contains(f) || b2Files.contains(f)) continue;
                t.nodes().stream().filter(n -> f.equals(n.filePath()) && n.kind() != ImpactResult.Kind.CHANGED)
                        .max(Comparator.comparingDouble(ImpactResult.Impacted::confidence))
                        .ifPresent(n -> row.tOnly.add(f + "  ← " + n.kind() + " " + n.nodeKey()
                                + String.format(Locale.ROOT, " (%.2f)  경로: ", n.confidence())
                                + String.join(" → ", n.evidencePath().stream()
                                .map(st -> st.relation() + ":" + st.nodeName()).toList())));
            }
        }

        if (sweepScores != null) {
            for (Variant v : variants()) {
                ImpactResult r = seeds.isEmpty() ? null : new ImpactPropagator(index, v.config()).analyze(seeds);
                sweepScores.computeIfAbsent(v, k -> new ArrayList<>()).add(Metrics.Score.of(predictedFiles(r, s.seed()), truth));
            }
            // E3 : 실제 사용과 같이 커밋의 변경 심볼 전체로 영향을 구하고 위험도 하위 점수를 남긴다
            Set<String> allSeeds = ChangedSymbolLocator.seedKeys(changes.symbols());
            if (!allSeeds.isEmpty()) {
                ImpactResult full = new ImpactPropagator(index, PropagationConfig.defaults()).analyze(allSeeds);
                row.riskSubScores = new RiskScorer(index).score(changes, full).subScores();
            }
        }
        return row;
    }

    /** 영향 노드의 파일 (seed 파일과 소스가 아닌 파일 제외). */
    static Set<String> predictedFiles(ImpactResult impact, String seed) {
        Set<String> files = new LinkedHashSet<>();
        if (impact == null) return files;
        for (ImpactResult.Impacted n : impact.nodes()) {
            if (n.kind() == ImpactResult.Kind.CHANGED || n.filePath() == null) continue;
            if (n.filePath().equals(seed) || !CommitMiner.isSource(n.filePath())) continue;
            files.add(n.filePath());
        }
        return files;
    }

    private static Set<String> sourcesOnly(Set<String> files) {
        Set<String> r = new LinkedHashSet<>();
        for (String f : files) if (CommitMiner.isSource(f)) r.add(f);
        return r;
    }

    // ── 집계와 출력 ──────────────────────────────────────────────────

    static String summarize(CommitMiner.Mined mined, List<Row> rows, Map<Variant, List<Metrics.Score>> sweep,
                            int hops, Instant until, Path repo) {
        StringBuilder sb = new StringBuilder();
        sb.append("E1 대조군 비교 (파일 단위, Proxy GT)\n");
        sb.append(String.format(Locale.ROOT, "표본: 유효 커밋 %d 건 중 평가 %d 건%s, B1 = import %d홉%n",
                mined.samples().size(), rows.size(), until == null ? "" : " (기준일 " + until + " 이전)", hops));
        long changedSeed = rows.stream().filter(r -> r.seedMode.equals("changed")).count();
        sb.append(String.format(Locale.ROOT, "seed: 변경 심볼 %d 건 / 파일 전체 대체 %d 건%n%n",
                changedSeed, rows.size() - changedSeed));

        sb.append("조건  micro-P  micro-R  micro-F1  macro-P(n)      macro-R  macro-F1  예측중앙값  FP중앙값  FN중앙값\n");
        Map<String, List<Double>> f1s = new LinkedHashMap<>();
        for (String c : CONDITIONS) {
            List<Metrics.Score> scores = rows.stream().map(r -> r.scores.get(c)).toList();
            f1s.put(c, scores.stream().map(Metrics.Score::f1).toList());
            sb.append(line(c, Metrics.Summary.of(scores)));
        }

        // B2 vs T 는 13주차 결과 재현, T vs TC · B2 vs TC 는 컬럼 수준 결합의 효과
        for (String[] pair : new String[][]{{"B2", "T"}, {"T", "TC"}, {"B2", "TC"}}) {
            String a = pair[0], b = pair[1];
            Metrics.Wilcoxon w = Metrics.wilcoxon(f1s.get(a), f1s.get(b));
            long better = 0, worse = 0;
            for (int i = 0; i < rows.size(); i++) {
                double d = f1s.get(b).get(i) - f1s.get(a).get(i);
                if (d > 1e-12) better++;
                else if (d < -1e-12) worse++;
            }
            sb.append(String.format(Locale.ROOT,
                    "%nWilcoxon signed-rank (커밋별 F1, %s vs %s): 차이 있는 쌍 %d (%s 우세 %d / %s 우세 %d / 같음 %d), "
                            + "W+ %.1f, W- %.1f, z = %.3f, p = %.4f%n",
                    a, b, w.n(), b, better, a, worse, rows.size() - better - worse, w.wPlus(), w.wMinus(), w.z(), w.p()));
            // RQ1 은 Recall 상승폭과 Precision 손실을 함께 묻는다. 두 지표도 같은 검정으로 본다 (정의되는 커밋만).
            for (String metric : List.of("Recall", "Precision")) {
                List<Double> x = new ArrayList<>(), y = new ArrayList<>();
                for (Row r : rows) {
                    Metrics.Score sa = r.scores.get(a), sb2 = r.scores.get(b);
                    double va = metric.equals("Recall") ? sa.recall() : sa.precision();
                    double vb = metric.equals("Recall") ? sb2.recall() : sb2.precision();
                    if (Double.isNaN(va) || Double.isNaN(vb)) continue;
                    x.add(va);
                    y.add(vb);
                }
                Metrics.Wilcoxon wm = Metrics.wilcoxon(x, y);
                sb.append(String.format(Locale.ROOT,
                        "Wilcoxon (커밋별 %s, %s vs %s): 대상 %d, 차이 있는 쌍 %d, 평균 %s %.3f → %s %.3f, z = %.3f, p = %.4f%n",
                        metric, a, b, x.size(), wm.n(), a, Metrics.mean(x), b, Metrics.mean(y), wm.z(), wm.p()));
            }
        }
        long tOnlyCommits = rows.stream().filter(r -> !r.tOnly.isEmpty()).count();
        int tOnlyFiles = rows.stream().mapToInt(r -> r.tOnly.size()).sum();
        sb.append(String.format(Locale.ROOT, "T 만 찾은 정답 파일: %d 개 (%d 커밋) → t-only-cases.txt%n", tOnlyFiles, tOnlyCommits));

        if (!sweep.isEmpty()) {
            String group = null;
            for (Map.Entry<Variant, List<Metrics.Score>> e : sweep.entrySet()) {
                if (!e.getKey().group().equals(group)) {
                    group = e.getKey().group();
                    sb.append("\n민감도 — ").append(group).append(" (조건 TC, 컬럼 수준 결합)\n");
                    sb.append("값    micro-P  micro-R  micro-F1  macro-P(n)      macro-R  macro-F1  예측중앙값  FP중앙값  FN중앙값\n");
                }
                sb.append(line(e.getKey().label(), Metrics.Summary.of(e.getValue())));
            }
            List<List<RiskScore.SubScore>> risks = rows.stream()
                    .map(r -> r.riskSubScores).filter(java.util.Objects::nonNull).toList();
            if (risks.size() >= 5) {
                sb.append("\nE3 Risk Score 순위 강건성\n");
                sb.append(RiskRobustness.format(RiskRobustness.run(risks, 1000, 0.30, 42L)));
            }
        }
        long ms = rows.stream().mapToLong(r -> r.elapsedMs).sum();
        sb.append(String.format(Locale.ROOT, "%n커밋당 평균 %.1f 초 (그래프 생성 포함), 총 %.1f 분%n",
                rows.isEmpty() ? 0 : ms / 1000.0 / rows.size(), ms / 60000.0));
        return sb.toString();
    }

    private static String line(String label, Metrics.Summary s) {
        return String.format(Locale.ROOT, "%-5s %7s  %7s  %8s  %-14s  %7s  %8s  %10s  %8s  %8s%n",
                label, f(s.microP()), f(s.microR()), f(s.microF1()),
                f(s.macroP()) + "(" + s.macroPN() + ")", f(s.macroR()), f(s.macroF1()),
                f1(s.medianPredicted()), f1(s.medianFp()), f1(s.medianFn()));
    }

    private static String f(double d) {
        return Double.isNaN(d) ? "-" : String.format(Locale.ROOT, "%.3f", d);
    }

    private static String f1(double d) {
        return Double.isNaN(d) ? "-" : String.format(Locale.ROOT, "%.1f", d);
    }

    private static void writeSamples(Path file, List<CommitMiner.Sample> samples) throws IOException {
        List<String> lines = new ArrayList<>();
        lines.add("sha,time,files,gt,seed,seed_lines,message");
        for (CommitMiner.Sample s : samples) {
            int seedLines = s.files().stream().filter(f -> f.path().equals(s.seed())).mapToInt(CommitMiner.ChangedFile::lines).sum();
            lines.add(String.join(",", s.sha(), s.time().toString(), String.valueOf(s.files().size()),
                    String.valueOf(s.groundTruth().size()), s.seed(), String.valueOf(seedLines), csv(s.message())));
        }
        Files.write(file, lines, StandardCharsets.UTF_8);
    }

    private static void writeRows(Path file, List<Row> rows) throws IOException {
        List<String> lines = new ArrayList<>();
        StringBuilder header = new StringBuilder("sha,gt,seed_mode,seed_symbols,ms");
        for (String c : CONDITIONS) header.append(",").append(c).append("_pred,").append(c).append("_tp,")
                .append(c).append("_fp,").append(c).append("_fn,").append(c).append("_f1");
        lines.add(header.toString());
        for (Row r : rows) {
            StringBuilder sb = new StringBuilder(String.join(",", r.sample.sha(), String.valueOf(r.sample.groundTruth().size()),
                    r.seedMode, String.valueOf(r.seedSymbols), String.valueOf(r.elapsedMs)));
            for (String c : CONDITIONS) {
                Metrics.Score s = r.scores.get(c);
                sb.append(String.format(Locale.ROOT, ",%d,%d,%d,%d,%.4f", s.predicted(), s.tp(), s.fp(), s.fn(), s.f1()));
            }
            lines.add(sb.toString());
        }
        Files.write(file, lines, StandardCharsets.UTF_8);
    }

    private static void writeCases(Path file, List<Row> rows) throws IOException {
        List<String> lines = new ArrayList<>();
        for (Row r : rows) {
            if (r.tOnly.isEmpty()) continue;
            lines.add(r.sample.sha().substring(0, 7) + "  " + r.sample.message());
            lines.add("  seed: " + r.sample.seed());
            r.tOnly.forEach(c -> lines.add("  " + c));
            lines.add("");
        }
        Files.write(file, lines, StandardCharsets.UTF_8);
    }

    private static String csv(String s) {
        return "\"" + s.replace("\"", "\"\"").replace('\n', ' ') + "\"";
    }

    private static Map<String, String> parseArgs(String[] args) {
        Map<String, String> opts = new LinkedHashMap<>();
        for (int i = 0; i < args.length; i++) {
            if (!args[i].startsWith("--")) continue;
            String key = args[i].substring(2);
            if (i + 1 < args.length && !args[i + 1].startsWith("--")) opts.put(key, args[++i]);
            else opts.put(key, "true");
        }
        return opts;
    }

    private static void deleteRecursively(Path dir) {
        if (!Files.exists(dir)) return;
        try (Stream<Path> walk = Files.walk(dir)) {
            for (Path p : walk.sorted(Comparator.reverseOrder()).toList()) {
                p.toFile().setWritable(true);
                Files.deleteIfExists(p);
            }
        } catch (IOException ignored) {
            // 임시 폴더 정리 실패는 결과에 영향이 없다
        }
    }

}
