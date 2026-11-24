import { Table, Row } from './Table';
import { useEffect, useMemo, useState } from 'react';
import { fmtTime, shortSha } from '../model';
import { Icon } from './Icon';
import { Panel } from './Surface';
import { Banner, ConfirmDialog } from './Feedback';
import { StatusChip } from './Tags';
import { Checkbox, Radio, Slider } from './Choice';
import { Button, LinkButton } from './Button';
import { TextField } from './TextField';
import { Dropdown } from './Dropdown';
import {
  ApiError, deleteProject, getAnalysis, isFinished, listProjects, projectCommits, projectRefs, registerProject, startAnalysis,
  type AnalysisView, type Commit, type Project, type RepositoryRefs,
} from '../api';

/** 진행 단계 표시 (docs/10-frontend.md 10.4). 서버 상태 값을 화면 단계로 묶는다. */
const STEPS: { label: string; statuses: string[] }[] = [
  { label: '분석 대기', statuses: ['PENDING'] },
  { label: '소스 분석 · 변경 수집 · 영향 전파', statuses: ['FETCHING', 'DIFFING', 'PARSING', 'PROPAGATING'] },
  { label: '그래프 · 결과 저장', statuses: ['BUILDING_GRAPH', 'SCORING', 'SELECTING_TESTS', 'NARRATING'] },
  { label: '완료', statuses: ['COMPLETED', 'COMPLETED_WITHOUT_NARRATION'] },
];

type RefMode = 'branch' | 'commit';

/**
 * 저장소 · 비교 (M01 저장소 등록·선택, M02 비교 기준 선택). docs/10-frontend.md 10.4.
 * 등록 단위는 Git 저장소들이 들어 있는 프로젝트 폴더다.
 */
export function CompareView({ serverUp, onFinished, openRegister }: { serverUp: boolean; onFinished: (id: number) => void; openRegister?: boolean }) {
  const [projects, setProjects] = useState<Project[]>([]);
  const [confirmRemove, setConfirmRemove] = useState(false);   // 등록 해제 확인 대화상자
  const [loaded, setLoaded] = useState(false);
  const [projectId, setProjectId] = useState<number | null>(null);
  const [showRegister, setShowRegister] = useState(!!openRegister);
  useEffect(() => { if (openRegister) setShowRegister(true); }, [openRegister]);
  const [refs, setRefs] = useState<{ repositories: RepositoryRefs[]; commonBranches: string[] } | null>(null);
  const [commits, setCommits] = useState<Commit[]>([]);

  const [baseMode, setBaseMode] = useState<RefMode>('branch');
  const [baseBranch, setBaseBranch] = useState('');
  const [baseCommit, setBaseCommit] = useState('');
  // 작업 트리 / 현재 커밋(HEAD) / 과거 커밋. 과거 커밋은 서버가 임시 폴더에 꺼내 그 시점의 소스로 분석한다.
  const [compareMode, setCompareMode] = useState<'worktree' | 'head' | 'commit'>('worktree');
  const [compareCommit, setCompareCommit] = useState('');

  const [advanced, setAdvanced] = useState(false);
  const [threshold, setThreshold] = useState(0.15);
  const [fanIn, setFanIn] = useState(30);
  const [coupling, setCoupling] = useState(true);

  const [running, setRunning] = useState<AnalysisView | null>(null);
  const [error, setError] = useState<string | null>(null);

  const reload = async (select?: number) => {
    try {
      const list = await listProjects();
      setProjects(list);
      setLoaded(true);
      setProjectId((cur) => select ?? (cur && list.some((p) => p.id === cur) ? cur : list[0]?.id ?? null));
    } catch (e) {
      setError(msg(e));
    }
  };
  useEffect(() => { if (serverUp) reload(); }, [serverUp]);

  // 프로젝트를 고르면 브랜치와 최근 커밋을 읽는다
  useEffect(() => {
    setRefs(null);
    setCommits([]);
    if (projectId == null) return;
    projectRefs(projectId).then((r) => {
      setRefs(r);
      const branches = r.commonBranches.length ? r.commonBranches : r.repositories[0]?.branches ?? [];
      setBaseBranch(['develop', 'main', 'master'].find((b) => branches.includes(b)) ?? branches[0] ?? '');
      return projectCommits(projectId, r.repositories[0]?.currentBranch ?? 'HEAD', 20);
    }).then((c) => { if (c) { setCommits(c); setBaseCommit(c[1]?.sha ?? c[0]?.sha ?? ''); setCompareCommit(c[0]?.sha ?? ''); } })
      .catch((e) => setError(msg(e)));
  }, [projectId]);

  // 진행률 폴링 (docs/09-api.md 9.3 : 2초)
  useEffect(() => {
    if (!running || isFinished(running.status)) return;
    const t = setTimeout(async () => {
      try {
        const next = await getAnalysis(running.id);
        setRunning(next);
        if (next.status === 'FAILED') setError(next.errorMessage ?? '분석이 실패했습니다.');
        if (isFinished(next.status)) {
          reload(projectId ?? undefined);
          if (next.status !== 'FAILED') onFinished(next.id);
        }
      } catch (e) {
        setError(msg(e));
      }
    }, 2000);
    return () => clearTimeout(t);
  }, [running]);

  const branches = useMemo(
    () => (refs ? (refs.commonBranches.length ? refs.commonBranches : refs.repositories[0]?.branches ?? []) : []),
    [refs]);
  // 저장소가 여럿이면 같은 해시가 저장소마다 나올 수 있어 첫 번째만 남긴다 (목록 키 · 선택 값이 해시)
  const commitOptions = useMemo(() => {
    const seen = new Set<string>();
    return commits.filter((c) => !seen.has(c.sha) && seen.add(c.sha)).map((c) => ({
      value: c.sha, label: `${c.shortSha} ${c.title}`,
      hint: `${refs && refs.repositories.length > 1 ? `${c.repository} · ` : ''}${c.author} · ${fmtTime(c.time)}`,
    }));
  }, [commits, refs]);
  const project = projects.find((p) => p.id === projectId);
  const dirty = refs?.repositories.filter((r) => !r.clean) ?? [];
  const busy = !!running && !isFinished(running.status);
  const baseRef = baseMode === 'branch' ? baseBranch : baseCommit;

  const start = async () => {
    if (projectId == null || !baseRef) return;
    setError(null);
    try {
      const r = await startAnalysis({
        projectId, baseRef,
        compareRef: compareMode === 'head' ? 'HEAD' : compareMode === 'commit' ? compareCommit : undefined,
        config: { confidenceThreshold: threshold, fanInThreshold: fanIn, enableDataCoupling: coupling },
      });
      setRunning(await getAnalysis(r.id));
    } catch (e) {
      setError(msg(e));
    }
  };

  const remove = async () => {
    if (!project) return;
    try {
      await deleteProject(project.id);
      setProjectId(null);
      reload();
    } catch (e) {
      setError(msg(e));
    }
  };

  if (!serverUp) return <p className="muted">분석 서버에 연결되지 않아 저장소를 등록하거나 분석을 실행할 수 없습니다.</p>;

  return (
    <div className="compare">
      {error && <Banner tone="warn">{error}</Banner>}
      {confirmRemove && project && (
        <ConfirmDialog title="저장소 등록 해제" message={`'${project.name}' 등록을 지웁니다. 폴더와 코드는 그대로 남습니다.`} confirmLabel="등록 해제"
                       onConfirm={remove} onClose={() => setConfirmRemove(false)} />
      )}

      <Panel>
        <h3><Icon name="folder_open" />저장소</h3>
        <div className="row">
          <Dropdown className="grow" label="프로젝트" value={projectId} onChange={setProjectId} disabled={busy}
                    empty={loaded ? '등록된 프로젝트가 없습니다' : '불러오는 중…'}
                    options={projects.map((p) => ({ value: p.id, label: `${p.name} — ${p.rootPath}` }))} />
          <Button icon="create_new_folder" onClick={() => setShowRegister((v) => !v)} disabled={busy}>새 저장소</Button>
          {project && <Button variant="ghost" icon="folder_delete" onClick={() => setConfirmRemove(true)} disabled={busy}>등록 해제</Button>}
        </div>
        {showRegister && <RegisterForm onDone={(p) => { setShowRegister(false); reload(p.id); }} />}
        {refs && refs.repositories.length === 1 && (() => {
          const r = refs.repositories[0];
          return <p className="repo-line"><b>{r.name}</b> · 브랜치 {r.currentBranch} · HEAD <span className="mono">{shortSha(r.headSha)}</span> · {r.clean ? <span className="muted">변경 없음</span> : <StatusChip status="DIRTY">수정 중</StatusChip>}</p>;
        })()}
        {refs && refs.repositories.length > 1 && (
          <Table className="repos" head={<><th>Git 저장소</th><th>현재 브랜치</th><th>HEAD</th><th>작업 트리</th></>}>
              {refs.repositories.map((r) => (
                <Row key={r.path}>
                  <td className="name">{r.name}</td>
                  <td>{r.currentBranch}</td>
                  <td className="mono">{shortSha(r.headSha)}</td>
                  <td>{r.clean ? <span className="muted">변경 없음</span> : <StatusChip status="DIRTY">수정 중</StatusChip>}</td>
                </Row>
              ))}
            </Table>
        )}
        {project?.lastAnalysisId && (
          <p className="muted">최근 분석 #{project.lastAnalysisId} · {fmtTime(project.lastAnalyzedAt)}
            {project.lastRiskLevel && ` · ${project.lastRiskLevel} ${project.lastRiskTotal?.toFixed(1)}`} · 전체 {project.analysisCount}건</p>
        )}
      </Panel>

      {refs && (
        <Panel>
          <h3><Icon name="compare_arrows" />비교</h3>
          <div className="compare-grid">
            <span className="label">Base</span>
            <div className="choice">
              <Radio checked={baseMode === 'branch'} onChange={() => setBaseMode('branch')} disabled={busy}> 브랜치</Radio>
              <Dropdown label="Base 브랜치" value={baseBranch} onChange={setBaseBranch} disabled={busy || baseMode !== 'branch'}
                        options={branches.map((b) => ({ value: b, label: b }))} />
              <Radio checked={baseMode === 'commit'} onChange={() => setBaseMode('commit')} disabled={busy}> 커밋</Radio>
              <Dropdown className="grow" label="Base 커밋" value={baseCommit} onChange={setBaseCommit} disabled={busy || baseMode !== 'commit'}
                        options={commitOptions} />
            </div>

            <span className="label">Compare</span>
            <div className="choice">
              <Radio checked={compareMode === 'worktree'} onChange={() => setCompareMode('worktree')} disabled={busy}> 작업 트리 (커밋 전 수정 포함)</Radio>
              <Radio checked={compareMode === 'head'} onChange={() => setCompareMode('head')} disabled={busy}> 현재 커밋 (HEAD)</Radio>
              <Radio checked={compareMode === 'commit'} onChange={() => setCompareMode('commit')} disabled={busy}> 과거 커밋</Radio>
              <Dropdown className="grow" label="Compare 커밋" value={compareCommit} onChange={setCompareCommit} disabled={busy || compareMode !== 'commit'}
                        options={commitOptions} />
            </div>
          </div>
          <p className="muted hint">
            공통 조상부터의 변경만 분석합니다. 과거 커밋을 고르면 서버가 그 커밋을 임시 폴더에 꺼내 그 시점의 소스로 분석하며, 작업 폴더와 브랜치는 바뀌지 않습니다.
            {refs.repositories.length > 1 && ' 저장소가 여럿이면 저장소마다 같은 이름의 브랜치를 찾습니다.'}
          </p>
          {compareMode === 'head' && dirty.length > 0 && (
            <Banner>수정 중인 파일이 있는 저장소({dirty.map((r) => r.name).join(', ')})는 HEAD 와 작업 트리가 달라 줄 번호가 어긋날 수 있습니다. 작업 트리 비교를 권장합니다.</Banner>
          )}

          <LinkButton icon={advanced ? 'expand_more' : 'chevron_right'} onClick={() => setAdvanced((v) => !v)}>고급 설정</LinkButton>
          {advanced && (
            <div className="advanced">
              <label>신뢰도 기준값 τ <strong>{threshold.toFixed(2)}</strong>
                <Slider min={0.05} max={0.55} step={0.05} value={threshold} onChange={setThreshold} disabled={busy} />
                <span className="muted hint">이 값보다 신뢰도가 낮아지면 더 따라가지 않습니다. 결합 계수 κ(0.60)보다 작아야 데이터 결합이 동작합니다.</span>
              </label>
              <label>Fan-in 페널티 기준 <strong>{fanIn}</strong>
                <Slider min={5} max={100} step={5} value={fanIn} onChange={setFanIn} disabled={busy} />
                <span className="muted hint">이보다 많은 곳에서 부르는 공통 코드는 영향을 줄여서 계산합니다.</span>
              </label>
              <Checkbox className="check" checked={coupling} onChange={setCoupling} disabled={busy}>
                데이터 결합 분석 <span className="muted hint">끄면 코드 호출만 쓰는 대조군으로 실행합니다.</span>
              </Checkbox>
            </div>
          )}

          <div className="actions">
            <Button variant="primary" icon={busy ? 'hourglass_top' : 'play_arrow'} onClick={start} disabled={busy || !baseRef}>{busy ? '분석 중…' : '분석 시작'}</Button>
          </div>

          {running && (
            <div className="run-steps">
              {STEPS.map((s, i) => {
                const cur = STEPS.findIndex((x) => x.statuses.includes(running.status));
                const state = running.status === 'FAILED' ? (i === Math.max(cur, 1) ? 'fail' : i < Math.max(cur, 1) ? 'done' : '')
                  : i < cur ? 'done' : i === cur ? (s.label === '완료' ? 'done' : 'now') : '';
                const icon = state === 'done' ? 'check_circle' : state === 'now' ? 'radio_button_checked' : state === 'fail' ? 'cancel' : 'radio_button_unchecked';
                return <span key={s.label} className={`run-step ${state}`}><Icon name={icon} />{s.label}</span>;
              })}
              <span className="muted">#{running.id} · {running.progress}%</span>
            </div>
          )}
        </Panel>
      )}
    </div>
  );
}

function RegisterForm({ onDone }: { onDone: (p: Project) => void }) {
  const [rootPath, setRootPath] = useState('');
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      onDone(await registerProject(rootPath.trim(), name.trim() || undefined));
    } catch (err) {
      setError(msg(err));
    }
  };
  return (
    <form className="register" onSubmit={submit}>
      <TextField className="grow" label="프로젝트 폴더" value={rootPath} onChange={setRootPath} autoFocus required invalid={!!error}
                 placeholder="/workspace/my-project 또는 D:/work/my-project"
                 hint={<>폴더 아래(깊이 3 이내)의 Git 저장소를 모두 찾아 함께 분석합니다.<br />
                   경로는 <b>서버 기준</b>입니다. <code>docker compose up</code> 으로 실행했다면 프로젝트를 <code>workspace</code> 폴더에 넣고 <code>/workspace/폴더이름</code> 으로 입력합니다.</>} />
      <TextField label="표시 이름" value={name} onChange={setName} placeholder="비우면 폴더 이름" />
      <Button variant="primary" icon="check" type="submit">등록</Button>
      {error && <Banner tone="warn" className="full">{error}</Banner>}
    </form>
  );
}

const msg = (e: unknown) => (e instanceof ApiError || e instanceof Error ? e.message : String(e));
