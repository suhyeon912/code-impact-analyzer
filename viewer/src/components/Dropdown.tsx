import { useEffect, useId, useRef, useState } from 'react';
import { Icon } from './Icon';

export interface DropdownOption<T> { value: T; label: string; hint?: string }

/**
 * 알약 모양 선택 상자. 누르는 영역(아이콘 · 값 · 화살표 전체)과 초점 테두리, 펼친 목록을 같은 디자인으로 맞춘다.
 * 기본 select 의 펼친 목록은 운영체제가 그려서 꾸밀 수 없으므로 목록을 직접 그린다.
 * 키보드 : ↑ ↓ 로 이동, Enter · Space 로 고르기, Esc 로 닫기.
 */
export function Dropdown<T extends string | number>({ icon, label, value, options, onChange, disabled, empty }: {
  icon: string;
  label: string;
  value: T | null;
  options: DropdownOption<T>[];
  onChange: (v: T) => void;
  disabled?: boolean;
  empty?: string;
}) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  const id = useId();
  const current = options.find((o) => o.value === value);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [open]);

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
    if (e.key === 'Escape') { e.preventDefault(); setOpen(false); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); setActive((i) => Math.min(options.length - 1, i + 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((i) => Math.max(0, i - 1)); }
    else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(active); }
    else if (e.key === 'Tab') setOpen(false);
  };

  return (
    <div className="dd" ref={root}>
      <button type="button" className={`dd-trigger${open ? ' open' : ''}`} onClick={toggle} onKeyDown={onKey}
              disabled={disabled} aria-label={label} aria-haspopup="listbox" aria-expanded={open}
              aria-controls={open ? id : undefined} aria-activedescendant={open ? `${id}-${active}` : undefined}>
        <Icon name={icon} />
        <span className="dd-value">{current?.label ?? empty ?? ''}</span>
        <Icon name="expand_more" className="dd-caret" />
      </button>
      {open && (
        <ul className="dd-menu" role="listbox" id={id} aria-label={label}>
          {options.map((o, i) => (
            <li key={String(o.value)} id={`${id}-${i}`} role="option" aria-selected={o.value === value}
                className={`dd-option${i === active ? ' active' : ''}${o.value === value ? ' selected' : ''}`}
                onMouseEnter={() => setActive(i)} onMouseDown={(e) => { e.preventDefault(); pick(i); }}>
              <span className="dd-text">{o.label}{o.hint && <small>{o.hint}</small>}</span>
              {o.value === value && <Icon name="check" className="dd-check" />}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
