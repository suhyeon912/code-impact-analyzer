import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ApiError, getAnalysis, isFinished, listProjects, projectCommits, startAnalysis,
  type AnalysisListItem, type AnalysisView, type Commit, type Project,
} from '../api';
import { createPortal } from 'react-dom';
import { refLabel } from '../model';
import { Icon } from './Icon';
import { Dropdown } from './Dropdown';
import { RegisterDialog } from './RegisterDialog';

/** 저장소 목록 맨 아래 [+ 새 저장소 등록] 항목의 값. 고르면 홈 위에 등록 대화상자를 연다 (검토 A). */
const NEW_REPO = -1;

const LEVEL_COLOR: Record<string, string> = { LOW: '#1d7a3a', MEDIUM: '#946200', HIGH: '#b3262b', CRITICAL: '#5a1313' };

/** 비교 범위 하나. compareRef 가 없으면 작업 트리(커밋 전 수정 포함)와 비교한다. */
interface Range { key: string; baseRef: string; compareRef?: string; label: string; hint?: string }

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
  const [guide, setGuide] = useState(false);
  const [registering, setRegistering] = useState(false);
  const [added, setAdded] = useState<Project | null>(null);
  /** 등록 직후에는 커밋 전 수정분(HEAD → 작업 트리)을 고른다 (새 저장소에는 마지막 비교가 없다) */
  const preferRange = useRef<string | null>(null);
  useEffect(() => {
    if (!added) return;
    const t = setTimeout(() => setAdded(null), 8000);
    return () => clearTimeout(t);
  }, [added]);
  const onRegistered = (p: Project) => {
    setRegistering(false);
    setProjects((list) => [...list.filter((x) => x.id !== p.id), p]);
    preferRange.current = 'HEAD|';
    setProjectId(p.id);
    setAdded(p);
  };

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
    // 같은 비교가 짧은 해시 · 전체 해시로 두 번 나오지 않게 화면에 보이는 이름으로 거른다
    const seen = new Set<string>();
    const add = (r: Range) => { if (!seen.has(r.label)) { seen.add(r.label); out.push(r); } };
    const last = analyses.find((a) => a.projectId === projectId && a.baseRef && a.status.startsWith('COMPLETED') && a.dataCoupling);
    if (last?.baseRef) {
      const cmp = last.compareRef || undefined;
      add({ key: `${last.baseRef}|${cmp ?? ''}`, baseRef: last.baseRef, compareRef: cmp,
            label: `${refLabel(last.baseRef)} → ${cmp ? refLabel(cmp) : '작업 트리'}`, hint: '마지막 비교' });
    }
    commits.slice(1).forEach((c) => add({ key: `${c.sha}|HEAD`, baseRef: c.sha, compareRef: 'HEAD',
                                          label: `${c.shortSha} → HEAD`, hint: c.title }));
    add({ key: 'HEAD|', baseRef: 'HEAD', label: 'HEAD → 작업 트리', hint: '커밋 전 수정분' });
    return out;
  }, [analyses, projectId, commits]);
  useEffect(() => {
    const want = preferRange.current && ranges.find((r) => r.key === preferRange.current);
    setRangeKey(want ? want.key : ranges[0]?.key ?? '');
  }, [ranges]);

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
        <Dropdown variant="pill" icon="folder" label="저장소" value={projectId} scrollX
                  onChange={(v) => { if (v === NEW_REPO) setRegistering(true); else { preferRange.current = null; setProjectId(v); } }} disabled={!serverUp || busy}
                  className={added ? 'just-added' : undefined}
                  empty={serverUp ? '등록된 저장소 없음' : '서버 연결 안 됨'}
                  options={[...projects.map((p) => ({ value: p.id, label: p.name, hint: p.rootPath })),
                           { value: NEW_REPO, label: '+ 새 저장소 등록', hint: '폴더 경로를 등록하고 비교', pinned: true }]} />
        <span className="home-sep" aria-hidden="true" />
        <Dropdown variant="pill" icon="compare_arrows" label="비교 범위" value={rangeKey || null} onChange={setRangeKey}
                  disabled={disabled || ranges.length === 0}
                  options={ranges.map((r) => ({ value: r.key, label: r.label, hint: r.hint }))} />
        <button type="submit" className="home-go" disabled={disabled || !range} aria-label="분석 시작" title="분석 시작">
          <Icon name={busy ? 'hourglass_top' : 'arrow_forward'} />
        </button>
      </form>

      {busy && <p className="muted home-status">#{running!.id} 분석 중 · {running!.progress}%</p>}
      {error && <p className="home-status home-error">{error}</p>}

      {added && (
        <p className="home-toast" role="status"><Icon name="check_circle" />{added.name} 를 등록했습니다 — 비교 범위를 확인하고 → 를 누르세요</p>
      )}

      <nav className="home-recent" aria-label="최근 분석">
        {recent.map((a) => (
          <button key={a.id} className="home-chip" onClick={() => onOpen(a.id)}>
            <Icon name="history" />
            <span>#{a.id} · <b style={{ color: LEVEL_COLOR[a.riskLevel ?? ''] }}>{a.riskLevel} {a.riskTotal?.toFixed(1)}</b></span>
          </button>
        ))}
        <button className="home-chip" onClick={onSample}><Icon name="science" /><span>예제</span></button>
      </nav>

      <button className="home-help" onClick={() => setGuide(true)}><Icon name="help" />사용 방법</button>
      {guide && <Guide onClose={() => setGuide(false)} onSample={() => { setGuide(false); onSample(); }} />}
      {registering && <RegisterDialog onClose={() => setRegistering(false)} onDone={onRegistered} />}
    </div>
  );
}

/** 사용 방법 안내 (홈 오른쪽 위 [사용 방법]). Esc · 바깥 누르기 · 닫기로 닫는다. */
function Guide({ onClose, onSample }: { onClose: () => void; onSample: () => void }) {
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);
  // 화면 전환 애니메이션(transform)이 fixed 의 기준이 되어 어둡게 덮는 판이 본문 폭에 갇히지 않도록 body 아래에 그린다
  return createPortal(
    <div className="guide-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <section className="guide" role="dialog" aria-modal="true" aria-labelledby="guide-title">
        <button ref={closeRef} className="btn icon-btn guide-x" aria-label="닫기" data-tip="닫기" onClick={onClose}><Icon name="close" /></button>
        <h2 id="guide-title"><Icon name="help" />사용 방법</h2>
        <p className="guide-lead">커밋 두 개를 비교해, 바뀐 코드가 어떤 기능과 데이터까지 닿는지 근거와 함께 보여 줍니다.</p>
        <ol className="guide-steps">
          <li><b>저장소 고르기</b><span>등록한 프로젝트 폴더를 고릅니다. 새 폴더는 저장소 목록 맨 아래 <b>+ 새 저장소 등록</b>으로 이 화면에서 바로 등록하며, Docker 로 실행했다면 <b>/workspace/폴더이름</b> 처럼 서버 기준 경로로 적습니다.</span></li>
          <li><b>비교 범위 고르기</b><span><span className="guide-chip">기준 커밋 → HEAD</span> 커밋한 변경, <span className="guide-chip">HEAD → 작업 트리</span> 아직 커밋하지 않은 수정을 봅니다. 브랜치 기준 비교와 신뢰도 · 데이터 결합 설정은 <b>새 분석</b> 화면에 있습니다.</span></li>
          <li><b>→ 버튼으로 분석</b><span>보통 10초 안팎이며, 진행률이 아래에 표시되고 끝나면 결과가 바로 열립니다.</span></li>
          <li><b>결과 읽기</b><span><b>영향 보고</b> 영향받는 기능과 위험도 · <b>의존 그래프</b> 왜 영향받는지 경로 · <b>변경사항</b> 바뀐 줄 · <b>테스트 지원</b> 다시 돌릴 테스트와 확인 목록. 주황색 <b>데이터 결합</b>은 코드 호출은 없지만 같은 테이블을 써서 함께 확인할 대상입니다.</span></li>
        </ol>
        <div className="guide-actions">
          <button className="btn" onClick={onClose}>닫기</button>
          <button className="btn btn-primary" onClick={onSample}><Icon name="science" />예제로 먼저 보기</button>
        </div>
      </section>
    </div>,
    document.body,
  );
}

const msg = (e: unknown) => (e instanceof ApiError || e instanceof Error ? e.message : String(e));
