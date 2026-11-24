import { Icon } from './Icon';
import type { FormEvent, ReactNode } from 'react';

/**
 * 앱 공통 판 · 카드 (시안 6 · Card · List).
 *  - Panel    : 화면을 나누는 큰 판 (모서리 32 · 여백 24), 누를 수 없음
 *  - StatCard : 숫자 카드, 누르면 그 근거로 이동 (갈 곳이 없으면 비활성)
 */
export function Panel({ children, id, className, state }: { children: ReactNode; id?: string; className?: string; state?: string }) {
  // state : 지금 보이는 내용의 조건 (data-state). 성능 측정이 「입력이 화면에 반영된 시점」을 잡는 기준
  return <section id={id} className={`panel${className ? ` ${className}` : ''}`} data-state={state}>{children}</section>;
}

export function StatCard({ label, icon, value, sub, tone, onClick, variant, info, children }: {
  label: string;
  icon: string;
  value: ReactNode;
  /** verdict = 위험도 판정 카드 (E-2 · 1) : 넓게, 아래에 눈금 · 근거 줄(children) */
  variant?: 'verdict';
  /** 이름 옆 ⓘ 말풍선 (판정 카드처럼 뜻을 설명해야 할 때) */
  info?: ReactNode;
  children?: ReactNode;
  /** 보조 설명. 카드에 줄로 쓰지 않고 올렸을 때 말풍선으로 보인다 */
  sub?: string;
  /** 숫자 색 (예 : 'coupled' 데이터 결합 · 'risk-MEDIUM' 등급) */
  tone?: string;
  onClick?: () => void;
}) {
  if (variant === 'verdict') {
    // 판정 카드는 안에 ⓘ · 링크가 있어 버튼으로 감싸지 않는다
    return (
      <div className={`card verdict${tone ? ` ${tone}` : ''}`}>
        <div className="card-label"><Icon name={icon} />{label}{info}</div>
        <div className="card-value">{value}</div>
        {children}
      </div>
    );
  }
  return (
    <button type="button" className={`card${sub ? ' tip-b' : ''}${tone ? ` ${tone}` : ''}`} onClick={onClick} disabled={!onClick}
            data-tip={sub} aria-description={sub}>
      <div className="card-label"><Icon name={icon} />{label}</div>
      <div className="card-value">{value}</div>
    </button>
  );
}

/**
 * 목록 카드 (시안 6 · List card) : 이름 줄(이름 + 꼬리표 · 신뢰도 등) + 회색 보조 줄. 고르면 파랑 바탕,
 * 바로 아래에 상세(ListCardDetail)가 펼쳐진다. 키보드 Enter 로도 고른다.
 */
export function ListCards({ children, grid }: { children: ReactNode; grid?: boolean }) {
  return <ul className={`features${grid ? ' grid' : ''}`}>{children}</ul>;
}

export function ListCard({ title, meta, sub, selected, onSelect, nodeKey }: {
  title: ReactNode;
  /** 이름 줄 오른쪽 (꼬리표 · 신뢰도 막대 · 공백 표시) */
  meta?: ReactNode;
  /** 둘째 줄. 고른 카드에서만 보인다 */
  sub?: ReactNode;
  selected?: boolean;
  onSelect?: () => void;
  /** 선택 동기화 · 스크롤 기준점용 노드 키 (data-node) */
  nodeKey?: string;
}) {
  return (
    <li className={`feature${selected ? ' selected' : ''}`} data-node={nodeKey} onClick={onSelect} tabIndex={onSelect ? 0 : undefined}
        aria-selected={onSelect ? !!selected : undefined}
        onKeyDown={onSelect ? (e) => { if (e.key === 'Enter') onSelect(); } : undefined}>
      <div className="feature-head"><span className="feature-name">{title}</span>{meta && <span className="feature-meta">{meta}</span>}</div>
      {sub && selected && <div className="muted feature-sub">{sub}</div>}
    </li>
  );
}

/** 고른 목록 카드 바로 아래 펼침 */
export function ListCardDetail({ children }: { children: ReactNode }) {
  return <li className="inline-evidence">{children}</li>;
}

/** 알약 줄 (시안 13 · 홈 비교 줄) : 선택 상자들 + 끝의 원형 버튼을 한 알약에. 제출하면 onSubmit */
export function PillBar({ label, onSubmit, children }: { label: string; onSubmit: (e: FormEvent) => void; children: ReactNode }) {
  return <form className="home-bar" onSubmit={onSubmit} aria-label={label}>{children}</form>;
}

/** 알약 줄 안 구분선 */
export function PillSep() {
  return <span className="home-sep" aria-hidden="true" />;
}

/** 고른 항목 고정 띠 (E-3 · 2) : 좁은 화면에서 펼친 증거 경로가 화면 밖으로 나가면 아래에 붙는다 */
export function SelectionBar({ children, onJump, onClear }: { children: ReactNode; onJump: () => void; onClear: () => void }) {
  return (
    <div className="sel-bar" role="status">
      <Icon name="route" /><span className="sb-name">{children}</span>
      <button type="button" className="sb-jump" onClick={onJump}>경로<Icon name="arrow_upward" /></button>
      <button type="button" className="sb-x" aria-label="선택 해제" onClick={onClear}><Icon name="close" /></button>
    </div>
  );
}
