import { useState } from 'react';
import type { AnalysisOutput, ChangedFile } from '../types';
import { refLabel, shortSha } from '../model';
import { ApiError, fileDiff, type FileDiffResult } from '../api';
import { Icon } from './Icon';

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
function Delta({ add, del }: { add: number; del: number }) {
  return <><span className={add ? 'plus' : 'muted'}>+{add}</span> <span className={del ? 'minus' : 'muted'}>−{del}</span></>;
}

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
      <section className="panel">
        {c.repositories.map((r) => (
          <p key={r.name}><strong>{r.name}</strong> <span className="muted">{withSha(r.baseRef, r.baseSha)} → {withSha(r.compareRef, r.compareSha)} · 공통 조상 기준 비교</span></p>
        ))}
        <p>변경 파일 {c.files.length}건 · <Delta add={added} del={deleted} /> · 변경 심볼 {c.symbols.length}개</p>
      </section>
      {c.files.map((f) => {
        const symbols = c.symbols.filter((s) => s.filePath === f.path);
        return (
          <section key={f.path} className="panel">
            <h3>
              {f.path.substring(f.path.lastIndexOf('/') + 1)}
              <Delta add={f.addedLines.length} del={f.deletedLines.length} />
              <span className="type-tag">{f.changeType}</span>
            </h3>
            <p className="muted path">{f.path}</p>
            {symbols.length === 0 ? (
              <p className="muted empty">변경 심볼 없음 — 선언 밖(import·package·공백) 변경은 영향 분석에서 제외합니다.</p>
            ) : (
              <ul className="symbols">
                {symbols.map((s) => {
                  const canFocus = !!onFocus && !!s.nodeKey && impacted.has(s.nodeKey);
                  return (
                    <li key={s.nodeKey ?? s.name}>
                      <span className="sym-name"><i className="sym-dot" aria-hidden="true" />{s.name}</span>
                      <span className="type-tag">{s.nodeType}</span>
                      <span className="muted">{REASON_LABEL[s.reason] ?? s.reason} · {s.changedLines}줄</span>
                      {canFocus && <button className="link inline sym-link" onClick={() => onFocus!(s.nodeKey!)}><Icon name="account_tree" />영향 경로</button>}
                    </li>
                  );
                })}
              </ul>
            )}
            <DiffToggle file={f} analysisId={analysisId} />
          </section>
        );
      })}
    </div>
  );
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
      <button className="link inline" onClick={toggle}><Icon name={open ? 'expand_less' : 'difference'} />{open ? 'diff 닫기' : 'diff 보기'}</button>
      {open && (loading ? <p className="muted">불러오는 중…</p>
        : error ? <div className="banner warn">{error}</div>
        : diff && (
          <>
            {diff.worktree && <p className="muted hint">작업 트리 비교 — 현재 작업 트리 기준이라 분석 뒤에 고친 내용이 섞일 수 있습니다.</p>}
            {diff.text.trim() === ''
              ? <p className="muted">줄 내용 차이가 없습니다 (줄바꿈·권한만 바뀐 경우).</p>
              : <pre className="diff">{diff.text.split('\n').map((line, i) => (
                  <span key={i} className={diffClass(line)}>{line}{'\n'}</span>
                ))}</pre>}
            {diff.truncated && <p className="muted hint">파일이 커서 앞부분만 표시합니다.</p>}
          </>
        ))}
    </div>
  );
}

function diffClass(line: string) {
  if (line.startsWith('+++') || line.startsWith('---') || line.startsWith('diff ') || line.startsWith('index ')) return 'd-meta';
  if (line.startsWith('@@')) return 'd-hunk';
  if (line.startsWith('+')) return 'd-add';
  if (line.startsWith('-')) return 'd-del';
  return '';
}
