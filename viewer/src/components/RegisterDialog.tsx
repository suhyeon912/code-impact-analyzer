import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ApiError, registerProject, type Project } from '../api';
import { Icon } from './Icon';

/**
 * 홈 위 「새 저장소 등록」 대화상자 (캔버스 검토 A-1 · A-2). 새 분석 화면으로 가지 않고 홈에서 끝낸다.
 * 오류는 대화상자 안 빨간 띠로 보이고, 등록되면 닫히면서 새 저장소가 골라진다 (A-3).
 */
export function RegisterDialog({ onClose, onDone }: { onClose: () => void; onDone: (p: Project) => void }) {
  const [rootPath, setRootPath] = useState('');
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLElement>(null);
  const id = useId();

  // Esc = 닫기, Tab 은 대화상자 안에서만 돈다
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); onClose(); }
      if (e.key !== 'Tab' || !box.current) return;
      const f = [...box.current.querySelectorAll<HTMLElement>('input, button:not(:disabled)')];
      if (!f.length) return;
      if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f[f.length - 1].focus(); }
      else if (!e.shiftKey && document.activeElement === f[f.length - 1]) { e.preventDefault(); f[0].focus(); }
    };
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('keydown', onKey); prev?.focus(); };
  }, [onClose]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rootPath.trim()) return;
    setError(null);
    setBusy(true);
    try {
      onDone(await registerProject(rootPath.trim(), name.trim() || undefined));
    } catch (err) {
      setError(err instanceof ApiError || err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  // 화면 전환 애니메이션(transform)이 fixed 의 기준이 되지 않도록 body 아래에 그린다
  return createPortal(
    <div className="dlg-dim" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <section className="dlg" role="dialog" aria-modal="true" aria-labelledby={`${id}-t`} ref={box}>
        <h2 id={`${id}-t`}><Icon name="create_new_folder" />새 저장소 등록</h2>
        <p className="dlg-lead">폴더 아래(깊이 3 이내)의 Git 저장소를 모두 찾아 함께 분석합니다. 등록하면 바로 이 화면에서 고를 수 있습니다.</p>
        <form onSubmit={submit}>
          <label className="dlg-field">프로젝트 폴더
            <input autoFocus className={error ? 'bad' : ''} value={rootPath} onChange={(e) => setRootPath(e.target.value)}
                   placeholder="/workspace/my-project" required aria-invalid={!!error} />
            <span className="dlg-hint">경로는 서버 기준입니다. docker compose 로 실행했다면 프로젝트를 workspace 폴더에 넣고 <b>/workspace/폴더이름</b> 으로 입력합니다.</span>
          </label>
          <label className="dlg-field">표시 이름
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="비우면 폴더 이름" />
          </label>
          {error && <div className="dlg-err" role="alert"><Icon name="error" />{error}</div>}
          <div className="dlg-acts">
            <button type="button" className="btn btn-ghost" onClick={onClose}>취소</button>
            <button type="submit" className="btn btn-primary" disabled={busy || !rootPath.trim()}><Icon name={busy ? 'hourglass_top' : 'check'} />등록</button>
          </div>
        </form>
      </section>
    </div>,
    document.body,
  );
}
