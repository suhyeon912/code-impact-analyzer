import { Icon } from './Icon';
import type { CSSProperties, ReactNode } from 'react';

/**
 * 앱 공통 표 (시안 7 · Table). 모양은 styles.css 의 table.list 한 곳.
 *  - head : 머리 칸들 (<th> 또는 SortTh). 없으면 머리 없는 표
 *  - className : 표 변형 ('compact' 촘촘 · 'repos' 저장소 표)
 * 좁은 화면에서는 표만 가로로 밀린다 (페이지는 그대로).
 */
export function Table({ head, children, className }: { head?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <table className={`list${className ? ` ${className}` : ''}`}>
      {head && <thead><tr>{head}</tr></thead>}
      <tbody>{children}</tbody>
    </table>
  );
}

/** 누르면 정렬되는 머리 칸 : 같은 칸을 다시 누르면 방향이 바뀐다 */
export function SortTh({ label, active, desc, onClick, style }: {
  label: string;
  active: boolean;
  desc: boolean;
  onClick: () => void;
  style?: CSSProperties;
}) {
  return (
    <th style={style} className="sortable" aria-sort={active ? (desc ? 'descending' : 'ascending') : 'none'} onClick={onClick}>
      {label}{active && <Icon name={desc ? 'arrow_downward' : 'arrow_upward'} className="sort-icon" />}
    </th>
  );
}

/**
 * 표 줄. onOpen 이 있으면 누를 수 있는 줄 (오버 시 회색 바탕, Enter 로도 열림), selected = 고른 줄 (연파랑).
 * 진행 중 · 실패처럼 열 수 없는 줄은 onOpen 을 주지 않는다.
 */
export function Row({ children, onOpen, selected, className }: {
  children: ReactNode;
  onOpen?: () => void;
  selected?: boolean;
  className?: string;
}) {
  const cls = [onOpen && 'row-link', selected && 'selected', className].filter(Boolean).join(' ');
  return (
    <tr className={cls || undefined} onClick={onOpen} tabIndex={onOpen ? 0 : undefined}
        onKeyDown={onOpen ? (e) => { if (e.key === 'Enter' && e.target === e.currentTarget) onOpen(); } : undefined}>
      {children}
    </tr>
  );
}
