import { Icon } from './Icon';
import { KIND_LABEL, refLabel } from '../model';
import type { ReactNode } from 'react';
import type { Kind } from '../types';
import type { AnalysisListItem } from '../api';

/**
 * 앱 공통 표시용 태그 (시안 5 · Chip · Tag). 상태 없음, 변형만. 색만으로 구분하지 않는다 (늘 글자 포함).
 * 모양은 styles.css 의 .kind-tag · .risk-chip · .status · .grade · .type-tag 한 곳.
 */

/** 영향 종류 : 진한 바탕 + 흰 글자 (그래프 노드 테두리와 같은 색) */
export function KindTag({ kind, children, className }: { kind: Kind; children?: ReactNode; className?: string }) {
  return <span className={`kind-tag kind-${kind}${className ? ` ${className}` : ''}`}>{children ?? KIND_LABEL[kind]}</span>;
}

/** 영향 종류 (가벼운 표시) : 색 점 + 글자. 탭처럼 여러 개가 나란할 때 꼬리표 대신 (점 색 = 표의 왼쪽 띠 · 그래프 테두리) */
export function KindDot({ kind, children }: { kind: Kind; children?: ReactNode }) {
  return <span className={`kind-dot kd-${kind}`}><i aria-hidden="true" />{children ?? KIND_LABEL[kind]}</span>;
}

/** Risk 등급 · 점수 : 연한 등급 색 바탕 + 진한 글자, CRITICAL 만 진한 바탕 */
export function RiskChip({ level, total }: { level: string; total?: number | null }) {
  return <span className={`risk-chip risk-${level}`}>{level}{total != null && ` ${total.toFixed(1)}`}</span>;
}

/** 처리 상태 (완료 · 실패 · 진행 · 수정 중) */
export function StatusChip({ status, children }: { status: string; children: ReactNode }) {
  return <span className={`status status-${status}`}>{children}</span>;
}

/** 테스트 지원 등급 (필수 · 권장 …) */
export function GradeTag({ grade, children }: { grade: string; children?: ReactNode }) {
  return <span className={`grade grade-${grade}`}>{children ?? grade}</span>;
}

/** 유형 표시 (노드 유형 · 변경 유형 · 대조군) : 회색 작은 글자 상자 */
export function TypeTag({ children, flush }: { children: ReactNode; flush?: boolean }) {
  return <span className={`type-tag${flush ? ' flush' : ''}`}>{children}</span>;
}

/** 비교 범위 (기준 → 비교, 저장소 수, 대조군 표시) : 분석 목록 표의 한 칸 */
export function CompareRange({ a }: { a: AnalysisListItem }) {
  if (!a.baseRef) return <span className="muted">-</span>;
  return (
    <span>
      {refLabel(a.baseRef)} → {refLabel(a.compareRef)}
      {a.repositories > 1 && <span className="muted"> · 저장소 {a.repositories}</span>}
      {!a.dataCoupling && <TypeTag>대조군</TypeTag>}
    </span>
  );
}


/** 테스트 공백 : 있으면 호박 경고, 없으면 회색 확인 */
export function GapTag({ gaps }: { gaps: number }) {
  return gaps > 0
    ? <span className="gap-tag" title="경로 위 노드 중 테스트가 커버하지 않는 수"><Icon name="report" />공백 {gaps}</span>
    : <span className="muted gap-ok"><Icon name="check_circle" />공백 없음</span>;
}

/**
 * 고른 대상의 증거 경로 위 단계 표시 : 테두리만 있는 회색 꼬리표 (선택 = 파란 바탕과 겹치지 않게 색을 쓰지 않음).
 * 단계 번호는 증거 경로의 순서 (1 = 변경 지점). 같은 노드가 두 번 지나가면 4·5 처럼.
 */
export function PathStepTag({ steps }: { steps: number[] }) {
  return <span className="path-step" title={`고른 대상의 증거 경로 ${steps.join(' · ')}번째 단계`}>경로 {steps.join('·')}</span>;
}

/**
 * 누를 수 있는 칩 (시안 5 · Chip · 아이콘 + 글자) : 연회색 알약, 올리면 회색. plain = 바탕 없는 글자 칩 (예 : 사용 방법)
 */
export function Chip({ icon, children, onClick, plain, className }: {
  icon: string;
  children: ReactNode;
  onClick: () => void;
  plain?: boolean;
  className?: string;
}) {
  return (
    <button type="button" className={`${plain ? 'home-help' : 'home-chip'}${className ? ` ${className}` : ''}`} onClick={onClick}>
      <Icon name={icon} /><span>{children}</span>
    </button>
  );
}

/**
 * 대상 이름 칸 (E-5 · 1) : 유형 꼬리표 · 클래스(회색) · 메서드(굵게) 한 줄. 좁으면 클래스부터 줄이고 메서드는 남긴다.
 * 클래스 · 메서드 구분은 화면에서만 (마지막 '.' 기준). API · SQL · TABLE 처럼 점이 이름의 일부인 유형은 통째로 굵게.
 */
export function NameCell({ name, type, title }: { name: string; type?: string; title?: string }) {
  const whole = !type || ['API', 'SQL', 'TABLE', 'SCREEN', 'FILE'].includes(type);
  const dot = whole ? -1 : name.lastIndexOf('.');
  return (
    <span className="name-cell" title={title ?? name}>
      {type && <TypeTag>{type}</TypeTag>}
      {dot > 0 && <span className="nc-owner">{name.slice(0, dot + 1)}</span>}
      <b className="nc-main">{dot > 0 ? name.slice(dot + 1) : name}</b>
    </span>
  );
}
