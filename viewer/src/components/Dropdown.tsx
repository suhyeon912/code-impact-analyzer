import { useEffect, useId, useRef, useState } from 'react';
import { Icon } from './Icon';

/** pinned : scrollX 목록에서 스크롤 영역 밖 맨 아래에 고정되는 항목 (예 : 「+ 새 저장소 등록」). 목록 끝에 둔다. */
export interface DropdownOption<T> { value: T; label: string; hint?: string; group?: string; pinned?: boolean }

/**
 * 앱 공통 선택 상자. 기본 select 의 펼친 목록은 운영체제가 그려서 꾸밀 수 없으므로 목록을 직접 그린다.
 *  - variant 'pill' : 홈 비교 줄의 알약 (아이콘 · 값 · 화살표 전체가 한 버튼)
 *  - variant 'box'  : 필터 · 폼에 쓰는 테두리 상자 (기존 select 자리)
 * 상자는 고른 값 너비, 펼친 목록은 상자보다 좁지 않게 (긴 항목이면 목록만 넓어진다).
 * scrollX : 긴 보조 글(경로)을 말줄임 없이 끝까지 보여 주고, 넘치면 항목 영역만 가로 스크롤한다 (막대는 그 영역 바로 아래).
 *           pinned 항목은 스크롤 영역 밖 구분선 아래에 고정된다.
 * 누르는 영역 = 오버 영역 = 초점 테두리. 키보드 : ↑ ↓ 이동, Enter · Space 고르기, Esc 닫기, Home · End.
 */
export function Dropdown<T extends string | number>({
  label, value, options, onChange, icon, disabled, empty, variant = 'box', className, align = 'left', scrollX = false, display,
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
  scrollX?: boolean;
  /** 상자에 고른 항목 이름 대신 보일 내용 (예 : 결과 화면 머리의 「프로젝트 #번호」) */
  display?: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement & HTMLUListElement>(null);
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

  const renderOption = (o: DropdownOption<T>, i: number) => (
    <li key={String(o.value)} role="presentation">
      {o.group && o.group !== options[i - 1]?.group && <div className="dd-group">{o.group}</div>}
      <div id={`${id}-${i}`} data-i={i} role="option" aria-selected={o.value === value}
           className={`dd-option${i === active ? ' active' : ''}${o.value === value ? ' selected' : ''}`}
           onMouseEnter={() => setActive(i)} onMouseDown={(e) => { e.preventDefault(); pick(i); }}>
        <span className="dd-text" title={o.hint ? `${o.label}\n${o.hint}` : o.label}><span>{o.label}</span>{o.hint && <small>{o.hint}</small>}</span>
      </div>
    </li>
  );

  return (
    <div className={`dd dd-${variant}${className ? ` ${className}` : ''}`} ref={root}>
      <button type="button" className={`dd-trigger${open ? ' open' : ''}`} onClick={toggle} onKeyDown={onKey}
              disabled={disabled} aria-label={label} aria-haspopup="listbox" aria-expanded={open}
              aria-controls={open ? id : undefined} aria-activedescendant={open ? `${id}-${active}` : undefined}>
        {icon && <Icon name={icon} />}
        <span className="dd-value">{display ?? current?.label ?? empty ?? ''}</span>
        <Icon name="expand_more" className="dd-caret" />
      </button>
      {open && (scrollX ? (
        <div className={`dd-menu dd-split${align === 'right' ? ' right' : ''}`} role="listbox" id={id} aria-label={label}>
          <div className="dd-scroll" ref={list}>
            <ul className="dd-scroll-inner">{options.map((o, i) => !o.pinned && renderOption(o, i))}</ul>
          </div>
          {options.some((o) => o.pinned) && <ul className="dd-pinned">{options.map((o, i) => o.pinned && renderOption(o, i))}</ul>}
        </div>
      ) : (
        <ul className={`dd-menu${align === 'right' ? ' right' : ''}`} role="listbox" id={id} aria-label={label} ref={list}>
          {options.map(renderOption)}
        </ul>
      ))}
    </div>
  );
}
