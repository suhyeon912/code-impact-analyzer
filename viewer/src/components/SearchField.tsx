import { forwardRef, type FocusEvent, type KeyboardEvent } from 'react';
import { Icon } from './Icon';

/**
 * 앱 공통 검색칸 : 알약 모양 · 연회색 바탕 · 테두리 없음, 초점이 들어오면 흰 바탕 + 파랑 테두리.
 * 영향 보고(이름 · 파일 검색)와 의존 그래프(노드 검색)가 같이 쓴다. 화면마다 따로 꾸미지 않는다.
 *  - shortcut : 오른쪽 끝 단축키 표시 (예 : '/'). 눌렀을 때 초점을 옮기는 일은 쓰는 쪽이 한다.
 *  - className : 놓일 자리의 너비 등 배치만 (모양은 바꾸지 않는다)
 * Esc 를 누르면 글자를 비우고 초점을 뺀다 (onKeyDown 에서 preventDefault 하면 막을 수 있음).
 */
export const SearchField = forwardRef<HTMLInputElement, {
  value: string;
  onChange: (v: string) => void;
  placeholder: string;
  label: string;
  shortcut?: string;
  className?: string;
  onKeyDown?: (e: KeyboardEvent<HTMLInputElement>) => void;
  onFocus?: (e: FocusEvent<HTMLInputElement>) => void;
  onBlur?: (e: FocusEvent<HTMLInputElement>) => void;
}>(function SearchField({ value, onChange, placeholder, label, shortcut, className, onKeyDown, onFocus, onBlur }, ref) {
  return (
    <div className={`sf${className ? ` ${className}` : ''}`}>
      <Icon name="search" />
      <input ref={ref} type="text" value={value} placeholder={placeholder} aria-label={label} spellCheck={false}
             onChange={(e) => onChange(e.target.value)} onFocus={onFocus} onBlur={onBlur}
             onKeyDown={(e) => {
               onKeyDown?.(e);
               if (!e.defaultPrevented && e.key === 'Escape') { onChange(''); e.currentTarget.blur(); }
             }} />
      {shortcut && <kbd aria-hidden="true">{shortcut}</kbd>}
    </div>
  );
});
