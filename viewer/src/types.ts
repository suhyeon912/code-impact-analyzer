// 분석 엔진 CLI(EngineCli.Output)가 내보내는 JSON 의 형태.
// REST API 가 생기면 같은 구조를 /api/v1/analyses/{id}/* 에서 받는다 (docs/09-api.md).

export type NodeType =
  | 'FILE' | 'CLASS' | 'METHOD' | 'FUNCTION' | 'COMPONENT' | 'SCREEN'
  | 'API' | 'SQL' | 'TABLE' | 'TEST' | 'UNKNOWN';

export type Kind = 'CHANGED' | 'CODE_IMPACT' | 'DATA_FOOTPRINT' | 'DATA_COUPLED';

export interface GraphNode {
  key: string;
  type: NodeType;
  name: string;
  qualifiedName?: string;
  filePath?: string;
  startLine?: number;
  endLine?: number;
  metadata: Record<string, unknown>;
}

export interface GraphEdge {
  source: string;
  target: string;
  relation: string;
  confidence: number;
}

export interface Step {
  nodeKey: string;
  nodeName: string;
  nodeType: NodeType;
  relation: string;
  confidence: number;
}

export interface Impacted {
  nodeKey: string;
  name: string;
  nodeType: NodeType;
  filePath?: string;
  kind: Kind;
  confidence: number;
  depth: number;
  evidencePath: Step[];
}

export interface ChangedFile {
  repository: string;
  path: string;
  oldPath?: string;
  changeType: string;
  addedLines: number[];
  deletedLines: number[];
  source: boolean;
}

export interface ChangedSymbol {
  nodeKey: string | null;
  filePath: string;
  name: string;
  nodeType: string;
  reason: string;
  changedLines: number;
}

export interface RepositoryDiff {
  name: string;
  baseRef: string;
  compareRef: string;
  baseSha: string;
  compareSha: string;
  changedFiles: number;
}

export interface RiskScore {
  total: number;
  level: string;
  subScores: { name: string; value: number; measurable: boolean; note: string | null }[];
  contributors: { factor: string; value: string; impact: number }[];
  weights: Record<string, number>;
}

export interface TestSupport {
  existingTests: { nodeKey: string; name: string; filePath: string; priority: number; coveredNodes: number; grade: string }[];
  gaps: { nodeKey: string; name: string; nodeType: string; filePath: string; confidence: number; feature: string }[];
  scenarios: { title: string; rationale: string; evidence: string[]; source: string }[];
  projectHasTests: boolean;
}

export interface AnalysisOutput {
  meta: { projectRoot: string; generatedAt: string; engineVersion: string };
  stats: Record<string, number>;
  nodes: GraphNode[];
  edges: GraphEdge[];
  warnings: string[];
  changes: { repositories: RepositoryDiff[]; files: ChangedFile[]; symbols: ChangedSymbol[]; warnings: string[] } | null;
  impact: {
    nodes: Impacted[];
    stats: { seeds: number; codeImpact: number; dataFootprint: number; dataCoupled: number; writtenTables: number; coupledSqlStatements: number; maxDepth: number; truncated: boolean; elapsedMs: number };
  } | null;
  risk: RiskScore | null;
  testSupport: TestSupport | null;
}
