import { useEffect, useMemo, useState } from 'react';
import {
  ApiError, getAnalysis, isFinished, listProjects, projectCommits, startAnalysis,
  type AnalysisListItem, type AnalysisView, type Commit, type Project,
} from '../api';
import { refLabel } from '../model';
import { Icon } from './Icon';

const LEVEL_COLOR: Record<string, string> = { LOW: '#1d7a3a', MEDIUM: '#946200', HIGH: '#b3262b', CRITICAL: '#5a1313' };

/** 비교 범위 하나. compareRef 가 없으면 작업 트리(커밋 전 수정 포함)와 비교한다. */
interface Range { key: string; baseRef: string; compareRef?: string; label: string }

/**
 * 홈 (캔버스 "홈" 시안). 상단 메뉴 없이 로고 · 비교 한 줄 · 최근 분석만 둔다.
 * 세부 설정(기준 브랜치 · 고급 설정)은 새 분석 화면에서 한다.
 */
export function HomeView({ serverUp, analyses, onOpen, onSample, onFinished }: {
  serverUp: boolean | null;
  analyses: AnalysisListItem[];
  onOpen: (id: number) => void;
  onSample: () => void;
  onFinished: (id: number) => void;
}) {
  const [projects, setProjects] = useState<Project[]>([]);
  const [projectId, setProjectId] = useState<number | null>(null);
  const [commits, setCommits] = useState<Commit[]>([]);
  const [rangeKey, setRangeKey] = useState('');
  const [running, setRunning] = useState<AnalysisView | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!serverUp) return;
    listProjects().then((list) => {
      setProjects(list);
      // 마지막으로 분석한 프로젝트를 먼저 고른다
      const last = [...list].sort((a, b) => (b.lastAnalyzedAt ?? '').localeCompare(a.lastAnalyzedAt ?? ''))[0];
      setProjectId(last?.id ?? null);
    }).catch((e) => setError(msg(e)));
  }, [serverUp]);

  useEffect(() => {
    setCommits([]);
    if (projectId == null) return;
    projectCommits(projectId, 'HEAD', 10).then(setCommits).catch((e) => setError(msg(e)));
  }, [projectId]);

  // 범위 후보 : 이 프로젝트의 마지막 비교 → 최근 커밋 → HEAD, 그리고 커밋 전 수정분 (HEAD → 작업 트리)
  const ranges = useMemo<Range[]>(() => {
    const out: Range[] = [];
    const seen = new Set<string>();
    const add = (r: Range) => { if (!seen.has(r.key)) { seen.add(r.key); out.push(r); } };
    const last = analyses.find((a) => a.projectId === projectId && a.baseRef && a.status.startsWith('COMPLETED') && a.dataCoupling);
    if (last?.baseRef) {
      const cmp = last.compareRef || undefined;
      add({ key: `${last.baseRef}|${cmp ?? ''}`, baseRef: last.baseRef, compareRef: cmp,
            label: `${refLabel(last.baseRef)} → ${cmp ? refLabel(cmp) : '작업 트리'}` });
    }
    commits.slice(1).forEach((c) => add({ key: `${c.sha}|HEAD`, baseRef: c.sha, compareRef: 'HEAD', label: `${c.shortSha} → HEAD` }));
    add({ key: 'HEAD|', baseRef: 'HEAD', label: 'HEAD → 작업 트리' });
    return out;
  }, [analyses, projectId, commits]);
  useEffect(() => { setRangeKey(ranges[0]?.key ?? ''); }, [ranges]);

  // 진행률 폴링 (새 분석 화면과 같은 2초)
  useEffect(() => {
    if (!running || isFinished(running.status)) return;
    const t = setTimeout(async () => {
      try {
        const next = await getAnalysis(running.id);
        setRunning(next);
        if (next.status === 'FAILED') setError(next.errorMessage ?? '분석이 실패했습니다.');
        else if (isFinished(next.status)) onFinished(next.id);
      } catch (e) {
        setError(msg(e));
      }
    }, 2000);
    return () => clearTimeout(t);
  }, [running]);

  const busy = !!running && !isFinished(running.status);
  const range = ranges.find((r) => r.key === rangeKey);
  const start = async (e: React.FormEvent) => {
    e.preventDefault();
    if (projectId == null || !range) return;
    setError(null);
    try {
      const r = await startAnalysis({ projectId, baseRef: range.baseRef, compareRef: range.compareRef,
                                      config: { enableDataCoupling: true } });
      setRunning(await getAnalysis(r.id));
    } catch (err) {
      setError(msg(err));
    }
  };

  const recent = analyses.filter((a) => a.status.startsWith('COMPLETED')).slice(0, 2);
  const disabled = !serverUp || busy || projects.length === 0;
  return (
    <div className="home">
      <h1 className="home-logo"><Icon name="account_tree" />Code Impact Analyzer</h1>

      <form className="home-bar" onSubmit={start} aria-label="비교">
        <label className="home-pick">
          <Icon name="folder" />
          <select value={projectId ?? ''} onChange={(e) => setProjectId(Number(e.target.value))} disabled={disabled} aria-label="저장소">
            {projects.length === 0 && <option value="">{serverUp ? '등록된 저장소 없음' : '서버 연결 안 됨'}</option>}
            {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </label>
        <span className="home-sep" aria-hidden="true" />
        <label className="home-pick">
          <Icon name="compare_arrows" />
          <select value={rangeKey} onChange={(e) => setRangeKey(e.target.value)} disabled={disabled || ranges.length === 0} aria-label="비교 범위">
            {ranges.map((r) => <option key={r.key} value={r.key}>{r.label}</option>)}
          </select>
        </label>
        <button type="submit" className="home-go" disabled={disabled || !range} aria-label="분석 시작" title="분석 시작">
          <Icon name={busy ? 'hourglass_top' : 'arrow_forward'} />
        </button>
      </form>

      {busy && <p className="muted home-status">#{running!.id} 분석 중 · {running!.progress}%</p>}
      {error && <p className="home-status home-error">{error}</p>}

      <nav className="home-recent" aria-label="최근 분석">
        {recent.map((a) => (
          <button key={a.id} className="home-chip" onClick={() => onOpen(a.id)}>
            <Icon name="history" />
            <span>#{a.id} · <b style={{ color: LEVEL_COLOR[a.riskLevel ?? ''] }}>{a.riskLevel} {a.riskTotal?.toFixed(1)}</b></span>
          </button>
        ))}
        <button className="home-chip" onClick={onSample}><Icon name="science" /><span>예제</span></button>
      </nav>
    </div>
  );
}

const msg = (e: unknown) => (e instanceof ApiError || e instanceof Error ? e.message : String(e));
