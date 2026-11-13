import type { AnalysisOutput } from '../types';
import { refLabel, shortSha } from '../model';

const REASON_LABEL: Record<string, string> = {
  'line-overlap': '선언 내부 변경',
  'class-structure': '클래스 구조 변경 (필드·어노테이션)',
  'file-level': '파일 단위',
};

export function ChangesView({ out }: { out: AnalysisOutput }) {
  const c = out.changes;
  if (!c) return <p className="muted">변경 분석 결과가 없습니다.</p>;
  const added = c.files.reduce((n, f) => n + f.addedLines.length, 0);
  const deleted = c.files.reduce((n, f) => n + f.deletedLines.length, 0);

  return (
    <div>
      <section className="panel">
        {c.repositories.map((r) => (
          <p key={r.name}><strong>{r.name}</strong> <span className="muted">{refLabel(r.baseRef)} ({shortSha(r.baseSha)}) → {refLabel(r.compareRef)} ({shortSha(r.compareSha)}) · 공통 조상 기준 비교</span></p>
        ))}
        <p>변경 파일 {c.files.length}건 · <span className="plus">+{added}</span> <span className="minus">−{deleted}</span> · 변경 심볼 {c.symbols.length}개</p>
      </section>
      {c.files.map((f) => {
        const symbols = c.symbols.filter((s) => s.filePath === f.path);
        return (
          <section key={f.path} className="panel">
            <h3>
              {f.path.substring(f.path.lastIndexOf('/') + 1)}
              <span className="plus">+{f.addedLines.length}</span> <span className="minus">−{f.deletedLines.length}</span>
              <span className="type-tag">{f.changeType}</span>
            </h3>
            <p className="muted path">{f.path}</p>
            {symbols.length === 0 ? (
              <p className="muted empty">변경 심볼 없음 — 선언 밖(import·package·공백) 변경은 영향 분석에서 제외합니다.</p>
            ) : (
              <ul className="symbols">
                {symbols.map((s) => (
                  <li key={s.nodeKey ?? s.name}>
                    <span className="sym-name">● {s.name}</span>
                    <span className="type-tag">{s.nodeType}</span>
                    <span className="muted">{REASON_LABEL[s.reason] ?? s.reason} · {s.changedLines}줄</span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        );
      })}
    </div>
  );
}
