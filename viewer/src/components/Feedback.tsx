import { useEffect, useId, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from './Icon';
import { Button, IconButton, LinkButton } from './Button';

/**
 * 앱 공통 알림 · 대화상자 (시안 8 · Feedback).
 */

/**
 * 알림 띠 : 'info' 정보(파랑) · 'caution' 주의(호박, 데이터 결합 안내) · 'warn' 오류(빨강) · 'muted' 꺼짐(회색).
 * 모서리 20. className 은 배치만 (예 : 폼 안에서 한 줄 차지 'full').
 */
export function Banner({ tone = 'info', icon, children, className }: {
  tone?: 'info' | 'caution' | 'warn' | 'muted';
  icon?: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={`banner${tone === 'info' ? '' : ` ${tone}`}${className ? ` ${className}` : ''}`} role={tone === 'warn' ? 'alert' : undefined}>
      {icon && <Icon name={icon} />}{children}
    </div>
  );
}

/**
 * 대화상자 : 화면을 흐리게 덮고 정가운데. X · Esc · 바깥 누르기로 닫힘. 화면 전환 애니메이션(transform)이 fixed 의
 * 기준이 되지 않도록 body 아래에 그린다.
 *  - wide : 폭 600 (안내처럼 글이 긴 것), 아니면 520
 *  - actions : 아래 버튼 줄 (폼 안에서 제출 버튼을 둘 때는 children 안에 DialogActions 로)
 *  - initialFocus : 열릴 때 초점을 줄 곳 (지우는 확인은 취소에)
 */
export function Dialog({ title, icon, lead, onClose, children, actions, wide, initialFocus }: {
  title: string;
  icon: string;
  lead?: ReactNode;
  onClose: () => void;
  children?: ReactNode;
  actions?: ReactNode;
  wide?: boolean;
  initialFocus?: () => HTMLElement | null | undefined;
}) {
  const id = useId();
  const closeRef = useRef<HTMLButtonElement>(null);
  const box = useRef<HTMLElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  // 열릴 때 초점, Esc = 닫기, Tab 은 대화상자 안에서만 돈다, 닫히면 앞에 있던 곳으로 초점을 돌려준다
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    const first = box.current?.querySelector<HTMLElement>('[autofocus]');
    (initialFocus?.() ?? first ?? box.current)?.focus();   // 기본은 대화상자 자체 (닫기에 두면 말풍선이 바로 떠서)
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); close.current(); return; }
      if (e.key !== 'Tab' || !box.current) return;
      const f = [...box.current.querySelectorAll<HTMLElement>('input, button:not(:disabled), a[href]')];
      if (!f.length) return;
      if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f[f.length - 1].focus(); }
      else if (!e.shiftKey && document.activeElement === f[f.length - 1]) { e.preventDefault(); f[0].focus(); }
    };
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('keydown', onKey); prev?.focus(); };
    // 열릴 때 한 번만
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return createPortal(
    <div className="dlg-dim" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <section ref={box} tabIndex={-1} className={`dlg${wide ? ' wide' : ''}`} role="dialog" aria-modal="true" aria-labelledby={`${id}-t`}>
        <IconButton ref={closeRef} icon="close" label="닫기" tip="닫기 (Esc)" tipSide="right" className="dlg-x" onClick={onClose} />
        <h2 id={`${id}-t`}><Icon name={icon} />{title}</h2>
        {lead && <p className="dlg-lead">{lead}</p>}
        {children}
        {actions && <DialogActions>{actions}</DialogActions>}
      </section>
    </div>,
    document.body,
  );
}

/**
 * 펼침 알림 : 알림 띠 모양의 한 줄 요약 + 「자세히」, 누르면 아래에 내용이 펼쳐진다 (예 : 분석 경고 목록).
 */
export function Disclosure({ tone = 'muted', icon, summary, defaultOpen, children, className }: {
  /** fold = 띠 없이 「› 제목」 글자만 (예 : 주요 요인 · 참조처럼 평소엔 접어 두는 근거) */
  tone?: 'info' | 'caution' | 'warn' | 'muted' | 'fold';
  icon?: string;
  summary: ReactNode;
  defaultOpen?: boolean;
  children: ReactNode;
  className?: string;
}) {
  if (tone === 'fold') {
    return (
      <details className={`fold${className ? ` ${className}` : ''}`} open={defaultOpen}>
        <summary><Icon name="chevron_right" className="fold-chev" />{summary}</summary>
        {children}
      </details>
    );
  }
  return (
    <details className={`banner${tone === 'info' ? '' : ` ${tone}`}${className ? ` ${className}` : ''}`} open={defaultOpen}>
      <summary>{icon && <Icon name={icon} />}{summary} <LinkButton as="span" inline iconEnd="expand_more">자세히</LinkButton></summary>
      {children}
    </details>
  );
}

/** ⓘ 말풍선 : 카드 · 제목 옆에 붙여 설명 문단 대신 쓴다. 올리거나 Tab 으로 닿으면 보인다. */
export function InfoTip({ text, className }: { text: string; className?: string }) {
  return (
    <span className={`info-tip tip-b${className ? ` ${className}` : ''}`} tabIndex={0} role="img" aria-label={text} data-tip={text}>
      <Icon name="info" />
    </span>
  );
}

/** 대화상자 아래 버튼 줄 (오른쪽 정렬, 위 구분선) */
export function DialogActions({ children }: { children: ReactNode }) {
  return <div className="dlg-acts">{children}</div>;
}

/**
 * 지우기 확인 : 되돌릴 수 없는 동작은 이 대화상자 안에서만 빨강 버튼. 초점은 취소에 (실수 방지).
 */
export function ConfirmDialog({ title, message, confirmLabel, onConfirm, onClose }: {
  title: string;
  message: ReactNode;
  confirmLabel: string;
  onConfirm: () => void;
  onClose: () => void;
}) {
  const cancel = useRef<HTMLButtonElement | null>(null);
  return (
    <Dialog title={title} icon="delete" lead={message} onClose={onClose} initialFocus={() => cancel.current}
            actions={<>
              <Button variant="outline" buttonRef={(b) => { cancel.current = b; }} onClick={onClose}>취소</Button>
              <Button variant="danger" icon="delete" onClick={() => { onConfirm(); onClose(); }}>{confirmLabel}</Button>
            </>} />
  );
}

/** 완료 알림 (초록 알약, role=status) */
export function Toast({ icon = 'check_circle', children }: { icon?: string; children: ReactNode }) {
  return <p className="home-toast" role="status"><Icon name={icon} />{children}</p>;
}

/** 진행 · 오류 한 줄 (회색, 오류는 빨강) */
export function StatusLine({ error, children }: { error?: boolean; children: ReactNode }) {
  return <p className={`home-status${error ? ' home-error' : ' muted'}`} role={error ? 'alert' : undefined}>{children}</p>;
}
