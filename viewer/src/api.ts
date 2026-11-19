// REST API(/api/v1, docs/09-api.md) 호출과, 응답을 화면이 쓰는 AnalysisOutput 모양으로 바꾸는 어댑터.
// 화면 컴포넌트는 데이터가 API 에서 왔는지 엔진 JSON 파일에서 왔는지 알 필요가 없다.
import type { AnalysisOutput, ChangedFile, ChangedSymbol, GraphNode, Impacted, Kind, NodeType, Step } from './types';

const BASE = '/api/v1';

/** 오류 응답(application/problem+json)의 detail 을 그대로 보여 준다. */
export class ApiError extends Error {
  constructor(public status: number, message: string, public type?: string) {
    super(message);
  }
}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(BASE + path, { headers: { 'Content-Type': 'application/json' }, ...init });
  } catch {
    throw new ApiError(0, '분석 서버에 연결하지 못했습니다. 서버가 실행 중인지 확인하십시오.');
  }
  if (res.status === 204) return undefined as T;
  const body = await res.json().catch(() => null);
  if (!res.ok) {
    throw new ApiError(res.status, body?.detail ?? `요청 실패 (${res.status})`, body?.type?.split('/').pop());
  }
  return body as T;
}

// ── API 응답 형태 ─────────────────────────────────────────────────

export type Status =
  | 'PENDING' | 'FETCHING' | 'DIFFING' | 'PARSING' | 'BUILDING_GRAPH' | 'PROPAGATING' | 'SCORING'
  | 'SELECTING_TESTS' | 'NARRATING' | 'COMPLETED' | 'COMPLETED_WITHOUT_NARRATION' | 'FAILED';

export const isFinished = (s: Status) => s === 'COMPLETED' || s === 'COMPLETED_WITHOUT_NARRATION' || s === 'FAILED';

export interface AnalysisListItem {
  id: number; projectId: number; projectName: string; status: Status; progress: number;
  createdAt: string; finishedAt?: string; riskTotal?: number; riskLevel?: string;
  baseRef?: string; compareRef?: string; repositories: number; changedFiles: number; impactedNodes: number;
  dataCoupling: boolean;
}

export interface HistoryFilter { projectId?: number; level?: string; days?: number }

export interface Dashboard {
  days: number;
  projects: Project[];
  period: { analyses: number; completed: number; failed: number; avgRisk?: number; byLevel: Record<string, number> };
  trend: AnalysisListItem[];
  recent: AnalysisListItem[];
}

export const getDashboard = (days = 30) => call<Dashboard>(`/dashboard/summary?days=${days}`);

export const searchAnalyses = (f: HistoryFilter, page = 0, size = 20) => {
  const q = new URLSearchParams({ page: String(page), size: String(size) });
  if (f.projectId) q.set('projectId', String(f.projectId));
  if (f.level) q.set('level', f.level);
  if (f.days) q.set('days', String(f.days));
  return call<{ content: AnalysisListItem[]; page: { number: number; size: number; totalElements: number } }>(`/analyses?${q}`);
};

export interface AnalysisView {
  id: number; projectName: string; projectRoot: string; status: Status; progress: number;
  errorMessage?: string; createdAt: string; startedAt?: string; finishedAt?: string;
  config: { confidenceThreshold: number; dataCouplingFactor: number; enableDataCoupling: boolean };
  repositories: { id: number; name: string; path: string; baseRef: string; baseSha: string; compareRef: string; compareSha: string }[];
  summary?: {
    changedFiles: number; changedSymbols: number; impactedNodes: number; impactedScreens: number; impactedApis: number;
    dataCoupled: number; riskTotal?: number; riskLevel?: string; recommendedTests: number; coverageGaps: number;
    scenarios: number; unknownCount: number; truncated: boolean; warnings: string[];
  };
  impactStats?: Record<string, unknown>;
}

interface ImpactItem {
  nodeId: number; nodeKey: string; type: NodeType; name: string; filePath?: string; startLine?: number;
  kind: Kind; confidence: number; depth: number; hasTest: boolean; evidencePath?: Step[];
}

interface GraphNodeView {
  id: number; key: string; type: NodeType; label: string; sublabel?: string; kind?: Kind; confidence?: number;
  layer: string; fanIn: number; owner?: string; filePath?: string; startLine?: number;
}

interface TestItem {
  category: string; testNodeId?: number; nodeKey?: string; title: string; priority: number;
  rationale?: string; detail: Record<string, unknown>;
}

export interface NewAnalysis {
  projectId?: number; projectPath?: string; baseRef: string; compareRef?: string; projectName?: string;
  config?: { confidenceThreshold?: number; fanInThreshold?: number; enableDataCoupling?: boolean };
}

export interface Project {
  id: number; name: string; rootPath: string; createdAt: string; analysisCount: number;
  lastAnalysisId?: number; lastStatus?: Status; lastRiskLevel?: string; lastRiskTotal?: number; lastAnalyzedAt?: string;
}

export interface RepositoryRefs {
  name: string; path: string; currentBranch: string; headSha?: string; clean: boolean; branches: string[]; tags: string[];
}

export interface Commit { repository: string; sha: string; shortSha: string; title: string; author: string; time: string }

export const listProjects = () => call<Project[]>('/projects');

export const registerProject = (rootPath: string, name?: string) =>
  call<Project>('/projects', { method: 'POST', body: JSON.stringify({ rootPath, name }) });

/** 서버가 보는 workspace 폴더 바로 아래 폴더 (등록 대화상자에서 고른다) */
export interface WorkspaceFolder { name: string; path: string; repositories: number; projectId?: number | null }
export interface WorkspaceListing { root: string; exists: boolean; folders: WorkspaceFolder[] }
export const workspaceFolders = () => call<WorkspaceListing>('/workspace/folders');

export const deleteProject = (id: number) => call<void>(`/projects/${id}`, { method: 'DELETE' });

export const projectRefs = (id: number) =>
  call<{ repositories: RepositoryRefs[]; commonBranches: string[] }>(`/projects/${id}/refs`);

export const projectCommits = (id: number, ref: string, limit = 20) =>
  call<Commit[]>(`/projects/${id}/commits?ref=${encodeURIComponent(ref)}&limit=${limit}`);

// ── 호출 ──────────────────────────────────────────────────────────

export const listAnalyses = (size = 50) =>
  call<{ content: AnalysisListItem[] }>(`/analyses?size=${size}`).then((r) => r.content);

export const getAnalysis = (id: number) => call<AnalysisView>(`/analyses/${id}`);

export const startAnalysis = (req: NewAnalysis) =>
  call<{ id: number; status: Status; progress: number }>('/analyses', { method: 'POST', body: JSON.stringify(req) });

export const deleteAnalysis = (id: number) => call<void>(`/analyses/${id}`, { method: 'DELETE' });

// ── 어댑터 : API 응답 → AnalysisOutput ────────────────────────────

/** 완료된 분석 하나를 화면 4종이 쓰는 모양으로 모은다. 요청은 병렬로 보낸다. */
export async function loadAnalysis(id: number): Promise<AnalysisOutput> {
  const [a, changes, impact, graph, risk, tests] = await Promise.all([
    getAnalysis(id),
    call<{ files: ApiChangedFile[]; unmatchedSymbols: ApiSymbol[] }>(`/analyses/${id}/changes`),
    call<{ content: ImpactItem[] }>(`/analyses/${id}/impact?size=2000&includePath=true`),
    call<{ nodes: GraphNodeView[] }>(`/analyses/${id}/graph?maxNodes=1000`),
    call<AnalysisOutput['risk']>(`/analyses/${id}/risk`).catch(() => null),
    call<{ existingTests: TestItem[]; coverageGaps: TestItem[]; scenarios: TestItem[]; projectHasTests: boolean }>(`/analyses/${id}/tests`),
  ]);

  // 그래프 노드 : 화면은 node key 로 찾고, 계층은 서버가 정한 layer 를 metadata 에 실어 쓴다.
  const nodes: GraphNode[] = graph.nodes.map((n) => ({
    key: n.key, type: n.type, name: n.label, filePath: n.filePath, startLine: n.startLine,
    metadata: { layer: n.layer, owner: n.owner, fanIn: n.fanIn },
  }));

  const impacted: Impacted[] = impact.content.map((n) => ({
    nodeKey: n.nodeKey, name: n.name, nodeType: n.type, filePath: n.filePath, kind: n.kind,
    confidence: n.confidence, depth: n.depth, evidencePath: n.evidencePath ?? [],
  }));
  const count = (k: Kind) => impacted.filter((n) => n.kind === k).length;
  const st = a.impactStats ?? {};

  const files: ChangedFile[] = changes.files.map((f) => ({
    repository: f.repository, path: f.path, oldPath: f.oldPath, changeType: f.changeType,
    addedLines: f.lines?.added ?? [], deletedLines: f.lines?.deleted ?? [], source: isSource(f.path),
  }));
  const symbols: ChangedSymbol[] = [...changes.files.flatMap((f) => f.symbols), ...changes.unmatchedSymbols].map((s) => ({
    nodeKey: s.nodeKey ?? null, filePath: s.filePath, name: s.name, nodeType: s.nodeType,
    reason: s.reason, changedLines: s.changedLines,
  }));

  return {
    meta: { projectRoot: a.projectRoot, generatedAt: a.finishedAt ?? a.createdAt, engineVersion: `api#${a.id}` },
    stats: {},
    nodes,
    edges: [],
    warnings: a.summary?.warnings ?? [],
    changes: a.repositories.length === 0 ? null : {
      repositories: a.repositories.map((r) => ({
        name: r.name, baseRef: r.baseRef, compareRef: r.compareRef, baseSha: r.baseSha, compareSha: r.compareSha,
        changedFiles: files.filter((f) => f.repository === r.name).length,
      })),
      files, symbols, warnings: [],
    },
    impact: impacted.length === 0 ? null : {
      nodes: impacted,
      stats: {
        seeds: count('CHANGED'), codeImpact: count('CODE_IMPACT'), dataFootprint: count('DATA_FOOTPRINT'),
        dataCoupled: count('DATA_COUPLED'), writtenTables: Number(st.writtenTables ?? 0),
        coupledSqlStatements: Number(st.coupledSqlStatements ?? 0), maxDepth: Number(st.maxDepth ?? 0),
        truncated: Boolean(st.truncated), elapsedMs: Number(st.elapsedMs ?? 0),
      },
    },
    risk,
    testSupport: {
      projectHasTests: tests.projectHasTests,
      existingTests: tests.existingTests.map((t) => ({
        nodeKey: t.nodeKey ?? '', name: t.title, filePath: String(t.detail.filePath ?? ''), priority: t.priority,
        coveredNodes: Number(t.detail.coveredNodes ?? 0), grade: t.rationale ?? '',
      })),
      gaps: tests.coverageGaps.map((g) => ({
        nodeKey: g.nodeKey ?? '', name: g.title, nodeType: String(g.detail.nodeType ?? ''),
        filePath: String(g.detail.filePath ?? ''), confidence: g.priority, feature: g.rationale ?? '',
      })),
      scenarios: tests.scenarios.map((s) => ({
        title: s.title, rationale: s.rationale ?? '', evidence: (s.detail.evidence as string[]) ?? [],
        source: String(s.detail.origin ?? 'RULE'),
      })),
    },
  };
}

interface ApiSymbol {
  nodeId?: number; nodeKey?: string; name: string; nodeType: string; filePath: string; reason: string; changedLines: number;
}

interface ApiChangedFile {
  id: number; repository: string; path: string; oldPath?: string; changeType: string;
  addedLines: number; deletedLines: number; lines?: { added: number[]; deleted: number[] }; symbols: ApiSymbol[];
}

const isSource = (p: string) => /\.(java|xml|ts|tsx|js|jsx)$/.test(p);

/** 가중치만 바꿔 총점을 다시 계산한다 (docs/09-api.md 9.7). 저장하지 않는다. 가중치 합은 1 이어야 한다. */
export const recalculateRisk = (id: number, weights: Record<string, number>) =>
  call<{ total: number; level: string; weights: Record<string, number> }>(`/analyses/${id}/risk/recalculate`,
    { method: 'POST', body: JSON.stringify({ weights }) });

export interface FileDiffResult {
  repository: string; path: string; baseSha: string; compareSha?: string;
  worktree: boolean; truncated: boolean; text: string;
}

/** 파일 하나의 unified diff (변경사항 화면, 3차 UI 개선). 내용은 저장하지 않으므로 서버가 그때 만든다. */
export const fileDiff = (id: number, repository: string, path: string) =>
  call<FileDiffResult>(`/analyses/${id}/changes/diff?repository=${encodeURIComponent(repository)}&path=${encodeURIComponent(path)}`);
