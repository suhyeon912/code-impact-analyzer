import { LineDelta, DiffText } from './ReportParts';
import { useState, type ReactNode } from 'react';
import { refLabel, shortSha } from '../model';
import { ApiError, fileDiff, type FileDiffResult } from '../api';
import { Panel } from './Surface';
import { Banner } from './Feedback';
import { TypeTag } from './Tags';
import { LinkButton } from './Button';
import type { AnalysisOutput, ChangedFile } from '../types';

const REASON_LABEL: Record<string, string> = {
  'line-overlap': '선언 내부 변경',
  'class-structure': '클래스 구조 변경 (필드·어노테이션)',
  'file-level': '파일 단위',
};

/**
 * 변경사항 (docs/10-frontend.md 10.5). 파일마다 diff 를 펼쳐 볼 수 있고(서버 분석만),
 * 변경 심볼을 누르면 그 심볼에서 시작하는 영향 경로를 의존 그래프에서 보여 준다.
 */
/** ref 이름이 이미 해시면 괄호 해시를 다시 붙이지 않는다 (769d1f1 (769d1f1) 방지). */
function withSha(ref: string | null | undefined, sha: string | null | undefined) {
  const label = refLabel(ref ?? undefined);
  const short = sha ? shortSha(sha) : '';
  return short && !label.startsWith(short) ? `${label} (${short})` : label;
}

/** 추가 · 삭제 줄 수. 0 은 색 없이 회색. */

export function ChangesView({ out, analysisId, onFocus }: {
  out: AnalysisOutput; analysisId?: number; onFocus?: (nodeKey: string) => void;
}) {
  const c = out.changes;
  if (!c) return <p className="muted">변경 분석 결과가 없습니다.</p>;
  const added = c.files.reduce((n, f) => n + f.addedLines.length, 0);
  const deleted = c.files.reduce((n, f) => n + f.deletedLines.length, 0);
  // 다른 노드의 영향 경로에 들어 있는 변경 심볼만 "영향 경로 보기" 를 단다 (아무 데도 이어지지 않은 getter 등은 빈 그래프가 된다)
  const impacted = new Set((out.impact?.nodes ?? []).filter((n) => n.kind !== 'CHANGED')
    .flatMap((n) => n.evidencePath.map((s) => s.nodeKey)));

  return (
    <div>
      {/* 요약 : 저장소가 하나면 한 줄 (범위 · 파일 · 줄 · 심볼) */}
      <Panel className="changes-sum">
        {c.repositories.map((r, i) => (
          <p key={r.name}><strong>{r.name}</strong> <span className="muted">{withSha(r.baseRef, r.baseSha)} → {withSha(r.compareRef, r.compareSha)} · 공통 조상 기준</span>
            {c.repositories.length === 1 && i === 0 && <span className="cs-stats">변경 파일 {c.files.length}건 · <LineDelta add={added} del={deleted} /> · 변경 심볼 {c.symbols.length}개</span>}</p>
        ))}
        {c.repositories.length > 1 && <p>변경 파일 {c.files.length}건 · <LineDelta add={added} del={deleted} /> · 변경 심볼 {c.symbols.length}개</p>}
      </Panel>
      {c.files.map((f) => {
        const symbols = c.symbols.filter((s) => s.filePath === f.path);
        // 변경 심볼이 없는 파일 (선언 밖 변경만) 은 제목 한 줄 + diff 로 줄인다 (E-8 · 7). 전체 경로는 제목 말풍선
        if (symbols.length === 0) return (
          <section key={f.path} className="panel file-empty">
            <h3 title={f.path}>
              {f.path.substring(f.path.lastIndexOf('/') + 1)}
              <LineDelta add={f.addedLines.length} del={f.deletedLines.length} />
              <TypeTag>{f.changeType}</TypeTag>
              <span className="muted fe-note" title="import · package · 공백처럼 선언 밖 변경은 영향 분석에서 제외합니다">선언 밖 변경만 · 영향 분석 제외</span>
            </h3>
            <DiffToggle file={f} analysisId={analysisId} />
          </section>
        );
        return (
          <section key={f.path} className="panel">
            <h3>
              {f.path.substring(f.path.lastIndexOf('/') + 1)}
              <LineDelta add={f.addedLines.length} del={f.deletedLines.length} />
              <TypeTag>{f.changeType}</TypeTag>
            </h3>
            <p className="muted path">{f.path}</p>
            <SymbolList symbols={symbols} canFocus={(s) => !!onFocus && !!s.nodeKey && impacted.has(s.nodeKey)} onFocus={onFocus} />
            <DiffToggle file={f} analysisId={analysisId} />
          </section>
        );
      })}
    </div>
  );
}

type Sym = AnalysisOutput['changes'] extends infer C ? C extends { symbols: (infer S)[] } ? S : never : never;

/** 같은 이유 · 유형 · 줄 수의 심볼이 GROUP_FROM 개 이상이면 (getter · setter 등) 한 줄로 묶고 펼칠 수 있게 */
const GROUP_FROM = 3;

function SymbolList({ symbols, canFocus, onFocus }: { symbols: Sym[]; canFocus: (s: Sym) => boolean; onFocus?: (nodeKey: string) => void }) {
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const reason = (s: Sym) => `${REASON_LABEL[s.reason] ?? s.reason} · ${s.changedLines}줄`;
  const row = (s: Sym) => (
    <li key={s.nodeKey ?? s.name}>
      <span className="sym-name"><i className="sym-dot" aria-hidden="true" />{s.name}</span>
      <TypeTag>{s.nodeType}</TypeTag>
      <span className="muted">{reason(s)}</span>
      {canFocus(s) && <LinkButton inline className="sym-link" icon="account_tree" onClick={() => onFocus!(s.nodeKey!)}>영향 경로</LinkButton>}
    </li>
  );
  // 영향 경로가 있는 심볼은 늘 따로 (누를 곳이 묶음 안에 숨지 않게)
  const key = (s: Sym) => `${s.nodeType}|${s.reason}|${s.changedLines}`;
  const sizes = new Map<string, number>();
  symbols.forEach((s) => { if (!canFocus(s)) sizes.set(key(s), (sizes.get(key(s)) ?? 0) + 1); });
  const items: ReactNode[] = [];
  const done = new Set<string>();
  for (const s of symbols) {
    const k = key(s);
    if (canFocus(s) || (sizes.get(k) ?? 0) < GROUP_FROM) { items.push(row(s)); continue; }
    if (done.has(k)) continue;
    done.add(k);
    const group = symbols.filter((x) => !canFocus(x) && key(x) === k);
    if (open[k]) { items.push(...group.map(row)); continue; }
    items.push(
      <li key={`g${k}`} className="sym-group">
        <span className="sym-name"><i className="sym-dot" aria-hidden="true" />{group.length}개 심볼</span>
        <TypeTag>{s.nodeType}</TypeTag>
        <span className="muted sym-names" title={group.map((x) => x.name).join('\n')}>{reason(s)} · {group.map((x) => x.name).join(', ')}</span>
        <LinkButton inline className="sym-link" iconEnd="expand_more" onClick={() => setOpen({ ...open, [k]: true })}>펼치기</LinkButton>
      </li>,
    );
  }
  return <ul className="symbols">{items}</ul>;
}

function DiffToggle({ file, analysisId }: { file: ChangedFile; analysisId?: number }) {
  const [open, setOpen] = useState(false);
  const [diff, setDiff] = useState<FileDiffResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  if (analysisId == null) return <p className="muted hint diff-note">diff 는 서버에서 실행한 분석에서만 볼 수 있습니다.</p>;

  const toggle = async () => {
    if (open) { setOpen(false); return; }
    setOpen(true);
    if (diff || loading) return;
    setLoading(true);
    setError(null);
    try {
      setDiff(await fileDiff(analysisId, file.repository, file.path));
    } catch (e) {
      setError(e instanceof ApiError ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="diff-box">
      <LinkButton inline icon={open ? 'expand_less' : 'difference'} onClick={toggle}>{open ? 'diff 닫기' : 'diff 보기'}</LinkButton>
      {open && (loading ? <p className="muted">불러오는 중…</p>
        : error ? <Banner tone="warn">{error}</Banner>
        : diff && (
          <>
            {diff.worktree && <p className="muted hint">작업 트리 비교 — 현재 작업 트리 기준이라 분석 뒤에 고친 내용이 섞일 수 있습니다.</p>}
            {diff.text.trim() === ''
              ? <p className="muted">줄 내용 차이가 없습니다 (줄바꿈·권한만 바뀐 경우).</p>
              : <DiffText text={diff.text} />}
            {diff.truncated && <p className="muted hint">파일이 커서 앞부분만 표시합니다.</p>}
          </>
        ))}
    </div>
  );
}

