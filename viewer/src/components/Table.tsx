import { Icon } from './Icon';
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';

/**
 * 앱 공통 표 (시안 7 · Table). 모양은 styles.css 의 table.list 한 곳.
 *  - head : 머리 칸들 (<th> 또는 SortTh). 없으면 머리 없는 표
 *  - className : 표 변형 ('compact' 촘촘 · 'repos' 저장소 표)
 * 좁은 화면에서는 표만 가로로 밀린다 (페이지는 그대로).
 */
/**
 * 열 폭 종류 (E-7 · A) : 숫자 · 짧은 꼬리표 열은 내용에 맞는 고정 폭, 이름 열(grow)이 남는 폭을 모두 차지.
 *  xs 64 (번호) · s 96 (숫자 · 짧은 꼬리표) · m 140 (등급 칩 · 일시) · l 220 (비교 범위 · 파일) · grow (나머지)
 */
export type ColWidth = 'xs' | 's' | 'm' | 'l' | 'grow';

export function Table({ head, children, className, colgroup, cols, stack }: {
  head?: ReactNode; children: ReactNode; className?: string; colgroup?: ReactNode;
  /** 열마다 폭 종류. 없으면 열을 같은 폭으로 나눈다 */
  cols?: ColWidth[];
  /**
   * 휴대폰 폭(768 미만)에서 한 행을 두 줄로 쌓는다 (E-8 · 2) : 1줄 = 꼬리표 · 숫자, 2줄 = 이름(td.name, 줄바꿈 허용).
   * 표 머리를 숨기므로 숫자 칸에는 data-label 로 이름을 붙인다 (예 : 커버 노드 3)
   */
  stack?: boolean;
}) {
  return (
    <table className={`list${stack ? ' stack' : ''}${className ? ` ${className}` : ''}`}>
      {colgroup ?? (cols && <colgroup>{cols.map((c, i) => <col key={i} className={`cw-${c}`} />)}</colgroup>)}
      {head && <thead><tr>{head}</tr></thead>}
      <tbody>{children}</tbody>
    </table>
  );
}

/** 누르면 정렬되는 머리 칸 : 같은 칸을 다시 누르면 방향이 바뀐다 */
export function SortTh({ label, active, desc, onClick, style, dirLabel, info }: {
  label: string;
  /** 정렬 방향 글 (예 : ['높은 순', '낮은 순']). 없으면 화살표만 */
  dirLabel?: [string, string];
  info?: ReactNode;
  active: boolean;
  desc: boolean;
  onClick: () => void;
  style?: CSSProperties;
}) {
  return (
    <th style={style} className="sortable" aria-sort={active ? (desc ? 'descending' : 'ascending') : 'none'} onClick={onClick}
        title={dirLabel ? `누르면 ${active && desc ? dirLabel[1] : dirLabel[0]}` : undefined}>
      {/* 글 · 화살표 · 방향 · ⓘ 를 한 줄 가운데로 (칸 자체는 표 칸이라 flex 를 줄 수 없어 안쪽을 감싼다) */}
      <span className="th-in">
        {label}{active && <Icon name={desc ? 'arrow_downward' : 'arrow_upward'} className="sort-icon" />}
        {active && dirLabel && <span className="sort-dir">{desc ? dirLabel[0] : dirLabel[1]}</span>}
        {info}
      </span>
    </th>
  );
}

/**
 * 표 줄. onOpen 이 있으면 누를 수 있는 줄 (오버 시 회색 바탕, Enter 로도 열림), selected = 고른 줄 (연파랑).
 * 진행 중 · 실패처럼 열 수 없는 줄은 onOpen 을 주지 않는다.
 */
export function Row({ children, onOpen, selected, className, nodeKey }: {
  children: ReactNode;
  /** 선택 동기화 · 스크롤 기준점용 노드 키 (data-node) */
  nodeKey?: string;
  onOpen?: () => void;
  selected?: boolean;
  className?: string;
}) {
  const cls = [onOpen && 'row-link', selected && 'selected', className].filter(Boolean).join(' ');
  return (
    <tr className={cls || undefined} data-node={nodeKey} onClick={onOpen} tabIndex={onOpen ? 0 : undefined}
        onKeyDown={onOpen ? (e) => { if (e.key === 'Enter' && e.target === e.currentTarget) onOpen(); } : undefined}>
      {children}
    </tr>
  );
}

/**
 * 보이는 행만 그리는 표 몸통 (E-3 · 3 / E-4 · 4) : 행 높이 고정, 표 머리는 바깥 상자 안에서 고정.
 * 500 행을 넘을 때만 쓴다 — 그 아래는 더 보기(50 행씩)가 더 단순하다.
 */
export function VirtualTable({ head, count, rowHeight = 37, height = 640, renderRow, scrollTo }: {
  head: ReactNode; count: number; rowHeight?: number; height?: number;
  renderRow: (i: number) => ReactNode;
  /** 이 행이 보이게 스크롤 (선택이 다른 화면에서 왔을 때) */
  scrollTo?: number;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [top, setTop] = useState(0);
  useEffect(() => {
    if (scrollTo == null || scrollTo < 0 || !box.current) return;
    const y = scrollTo * rowHeight;
    const el = box.current;
    if (y < el.scrollTop || y > el.scrollTop + height - rowHeight * 2) el.scrollTop = Math.max(0, y - height / 3);
  }, [scrollTo, rowHeight, height]);
  const first = Math.max(0, Math.floor(top / rowHeight) - 8);
  const last = Math.min(count, Math.ceil((top + height) / rowHeight) + 8);
  const rows: ReactNode[] = [];
  for (let i = first; i < last; i++) rows.push(renderRow(i));
  return (
    <div className="vt" ref={box} style={{ maxHeight: height }} onScroll={(e) => setTop(e.currentTarget.scrollTop)}>
      <table className="list">
        <thead><tr>{head}</tr></thead>
        <tbody>
          {first > 0 && <tr aria-hidden="true" style={{ height: first * rowHeight }} />}
          {rows}
          {last < count && <tr aria-hidden="true" style={{ height: (count - last) * rowHeight }} />}
        </tbody>
      </table>
    </div>
  );
}
