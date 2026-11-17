import { useEffect, useId, useRef, useState } from 'react';
import { Icon } from './Icon';

export interface DropdownOption<T> { value: T; label: string; hint?: string; group?: string }

/**
 * 앱 공통 선택 상자. 기본 select 의 펼친 목록은 운영체제가 그려서 꾸밀 수 없으므로 목록을 직접 그린다.
 *  - variant 'pill' : 홈 비교 줄의 알약 (아이콘 · 값 · 화살표 전체가 한 버튼)
 *  - variant 'box'  : 필터 · 폼에 쓰는 테두리 상자 (기존 select 자리)
 * 누르는 영역 = 오버 영역 = 초점 테두리. 키보드 : ↑ ↓ 이동, Enter · Space 고르기, Esc 닫기, Home · End.
 */
export function Dropdown<T extends string | number>({
  label, value, options, onChange, icon, disabled, empty, variant = 'box', className, align = 'left',
}: {
  label: string;
  value: T | null | undefined;
  options: DropdownOption<T>[];
  onChange: (v: T) => void;
  icon?: string;
  disabled?: boolean;
  empty?: string;
  variant?: 'pill' | 'box';
  className?: string;
  align?: 'left' | 'right';
}) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const id = useId();
  const current = options.find((o) => o.value === value);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [open]);

  // 고른 항목이 목록 안에서 보이게
  useEffect(() => {
    if (open) list.current?.querySelector<HTMLElement>(`[data-i="${active}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [open, active]);

  const toggle = () => {
    if (disabled || options.length === 0) return;
    setActive(Math.max(0, options.findIndex((o) => o.value === value)));
    setOpen((v) => !v);
  };
  const pick = (i: number) => { onChange(options[i].value); setOpen(false); };
  const onKey = (e: React.KeyboardEvent) => {
    if (disabled) return;
    if (!open && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) { e.preventDefault(); toggle(); return; }
    if (!open) return;
    const move = (i: number) => { e.preventDefault(); setActive(Math.max(0, Math.min(options.length - 1, i))); };
    if (e.key === 'Escape') { e.preventDefault(); setOpen(false); }
    else if (e.key === 'ArrowDown') move(active + 1);
    else if (e.key === 'ArrowUp') move(active - 1);
    else if (e.key === 'Home') move(0);
    else if (e.key === 'End') move(options.length - 1);
    else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(active); }
    else if (e.key === 'Tab') setOpen(false);
  };

  return (
    <div className={`dd dd-${variant}${className ? ` ${className}` : ''}`} ref={root}>
      <button type="button" className={`dd-trigger${open ? ' open' : ''}`} onClick={toggle} onKeyDown={onKey}
              disabled={disabled} aria-label={label} aria-haspopup="listbox" aria-expanded={open}
              aria-controls={open ? id : undefined} aria-activedescendant={open ? `${id}-${active}` : undefined}>
        {icon && <Icon name={icon} />}
        {/* 기본 select 처럼 가장 긴 항목 너비로 잡는다 (안 보이는 항목을 같은 칸에 겹쳐 둔다) → 펼친 목록과 너비가 같다 */}
        <span className="dd-value">
          {options.map((o) => (
            <span key={String(o.value)} className={o === current ? undefined : 'dd-ghost'} aria-hidden={o === current ? undefined : true}>{o.label}</span>
          ))}
          {!current && <span>{empty ?? ''}</span>}
        </span>
        <Icon name="expand_more" className="dd-caret" />
      </button>
      {open && (
        <ul className={`dd-menu${align === 'right' ? ' right' : ''}`} role="listbox" id={id} aria-label={label} ref={list}>
          {options.map((o, i) => (
            <li key={String(o.value)} role="presentation">
              {o.group && o.group !== options[i - 1]?.group && <div className="dd-group">{o.group}</div>}
              <div id={`${id}-${i}`} data-i={i} role="option" aria-selected={o.value === value}
                   className={`dd-option${i === active ? ' active' : ''}${o.value === value ? ' selected' : ''}`}
                   onMouseEnter={() => setActive(i)} onMouseDown={(e) => { e.preventDefault(); pick(i); }}>
                <span className="dd-text" title={o.hint ? `${o.label}\n${o.hint}` : o.label}><span>{o.label}</span>{o.hint && <small>{o.hint}</small>}</span>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
