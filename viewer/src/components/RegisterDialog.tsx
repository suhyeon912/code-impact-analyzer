import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ApiError, registerProject, workspaceFolders, type Project, type WorkspaceListing } from '../api';
import { Icon } from './Icon';

/**
 * 홈 위 「새 저장소 등록」 대화상자 (캔버스 검토 A-1 · A-2). 새 분석 화면으로 가지 않고 홈에서 끝낸다.
 * 경로를 손으로 적지 않고 서버가 보는 workspace 폴더 목록에서 고른다 (목록에 없는 곳은 「직접 입력」).
 * 오류는 대화상자 안 빨간 띠로 보이고, 등록되면 닫히면서 새 저장소가 골라진다 (A-3).
 */
export function RegisterDialog({ onClose, onDone }: { onClose: () => void; onDone: (p: Project) => void }) {
  const [listing, setListing] = useState<WorkspaceListing | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [manual, setManual] = useState(false);
  const [rootPath, setRootPath] = useState('');
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLElement>(null);
  const id = useId();

  const load = useCallback(() => {
    setLoadError(null);
    workspaceFolders()
      .then((l) => {
        setListing(l);
        // 고를 수 있는 폴더가 하나뿐이면 미리 골라 둔다
        const open = l.folders.filter((f) => f.repositories > 0 && !f.projectId);
        setPicked((p) => p ?? (open.length === 1 ? open[0].path : null));
      })
      .catch((e) => { setListing(null); setLoadError(e instanceof Error ? e.message : String(e)); });
  }, []);
  useEffect(load, [load]);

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

  const target = manual ? rootPath.trim() : picked ?? '';
  const pickedName = listing?.folders.find((f) => f.path === picked)?.name;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!target) return;
    setError(null);
    setBusy(true);
    try {
      onDone(await registerProject(target, name.trim() || undefined));
    } catch (err) {
      setError(err instanceof ApiError || err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const folders = listing?.folders ?? [];
  const root = listing?.root ?? '/workspace';

  // 화면 전환 애니메이션(transform)이 fixed 의 기준이 되지 않도록 body 아래에 그린다
  return createPortal(
    <div className="dlg-dim" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <section className="dlg" role="dialog" aria-modal="true" aria-labelledby={`${id}-t`} ref={box}>
        <h2 id={`${id}-t`}><Icon name="create_new_folder" />새 저장소 등록</h2>
        <p className="dlg-lead">workspace 폴더에 넣어 둔 프로젝트를 고릅니다. 폴더 아래(깊이 3 이내)의 Git 저장소를 모두 찾아 함께 분석합니다.</p>
        <form onSubmit={submit}>
          {!manual && (
            <div className="dlg-field">
              <span className="dlg-label">
                프로젝트 폴더
                <button type="button" className="dlg-link" onClick={load} aria-label="폴더 목록 새로 고침"><Icon name="refresh" />새로 고침</button>
              </span>
              {loadError ? (
                <div className="dlg-empty">폴더 목록을 불러오지 못했습니다: {loadError}</div>
              ) : !listing ? (
                <div className="dlg-empty">불러오는 중…</div>
              ) : !listing.exists || folders.length === 0 ? (
                <div className="dlg-empty">
                  <b>{root}</b> 에 폴더가 없습니다.<br />
                  PC 의 <b>code-impact-analyzer-git/workspace</b> 폴더에 프로젝트를 복사하거나 <code>git clone</code> 한 뒤 새로 고침을 누르십시오.
                </div>
              ) : (
                <ul className="dlg-folders" role="radiogroup" aria-label="workspace 폴더">
                  {folders.map((f) => {
                    const done = !!f.projectId;
                    const noGit = f.repositories === 0;
                    const on = picked === f.path;
                    return (
                      <li key={f.path}>
                        <button type="button" role="radio" aria-checked={on} disabled={done || noGit}
                                className={`dlg-folder${on ? ' on' : ''}`}
                                onClick={() => { setPicked(f.path); setError(null); }}>
                          <Icon name={on ? 'radio_button_checked' : 'folder'} />
                          <span className="dlg-folder-name">{f.name}</span>
                          <span className="dlg-folder-sub">
                            {done ? '이미 등록됨' : noGit ? 'Git 저장소 없음' : `Git 저장소 ${f.repositories}개`}
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
              <span className="dlg-hint">
                PC 의 <b>code-impact-analyzer-git/workspace</b> 폴더가 서버의 <b>{root}</b> 입니다. 목록에 없는 프로젝트는 그 폴더에 넣으면 나타납니다.
              </span>
            </div>
          )}
          {manual && (
            <label className="dlg-field">프로젝트 폴더 (서버 경로)
              <input autoFocus className={error ? 'bad' : ''} value={rootPath} onChange={(e) => setRootPath(e.target.value)}
                     placeholder={`${root}/my-project`} aria-invalid={!!error} />
              <span className="dlg-hint">서버가 볼 수 있는 경로입니다. Docker 로 실행했다면 workspace 폴더 아래만 볼 수 있습니다.</span>
            </label>
          )}
          <button type="button" className="dlg-link dlg-switch" onClick={() => { setManual(!manual); setError(null); }}>
            {manual ? '← workspace 폴더 목록에서 고르기' : '경로 직접 입력'}
          </button>
          <label className="dlg-field">표시 이름
            <input value={name} onChange={(e) => setName(e.target.value)}
                   placeholder={!manual && pickedName ? `비우면 ${pickedName}` : '비우면 폴더 이름'} />
          </label>
          {error && <div className="dlg-err" role="alert"><Icon name="error" />{error}</div>}
          <div className="dlg-acts">
            <button type="button" className="btn btn-ghost" onClick={onClose}>취소</button>
            <button type="submit" className="btn btn-primary" disabled={busy || !target}><Icon name={busy ? 'hourglass_top' : 'check'} />등록</button>
          </div>
        </form>
      </section>
    </div>,
    document.body,
  );
}
