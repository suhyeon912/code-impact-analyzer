import { Icon } from './Icon';
import type { FormEvent, ReactNode } from 'react';

/**
 * 앱 공통 판 · 카드 (시안 6 · Card · List).
 *  - Panel    : 화면을 나누는 큰 판 (모서리 32 · 여백 24), 누를 수 없음
 *  - StatCard : 숫자 카드, 누르면 그 근거로 이동 (갈 곳이 없으면 비활성)
 */
export function Panel({ children, id, className }: { children: ReactNode; id?: string; className?: string }) {
  return <section id={id} className={`panel${className ? ` ${className}` : ''}`}>{children}</section>;
}

export function StatCard({ label, icon, value, sub, tone, onClick }: {
  label: string;
  icon: string;
  value: ReactNode;
  /** 보조 설명. 카드에 줄로 쓰지 않고 올렸을 때 말풍선으로 보인다 */
  sub?: string;
  /** 숫자 색 (예 : 'coupled' 데이터 결합 · 'risk-MEDIUM' 등급) */
  tone?: string;
  onClick?: () => void;
}) {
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
export function ListCards({ children }: { children: ReactNode }) {
  return <ul className="features">{children}</ul>;
}

export function ListCard({ title, meta, sub, selected, onSelect }: {
  title: ReactNode;
  /** 이름 줄 오른쪽 (꼬리표 · 신뢰도 막대 · 공백 표시) */
  meta?: ReactNode;
  /** 둘째 줄. 고른 카드에서만 보인다 */
  sub?: ReactNode;
  selected?: boolean;
  onSelect?: () => void;
}) {
  return (
    <li className={`feature${selected ? ' selected' : ''}`} onClick={onSelect} tabIndex={onSelect ? 0 : undefined}
        aria-selected={onSelect ? !!selected : undefined}
        onKeyDown={onSelect ? (e) => { if (e.key === 'Enter') onSelect(); } : undefined}>
      <div className="feature-head"><span className="feature-name">{title}</span>{meta}</div>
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
