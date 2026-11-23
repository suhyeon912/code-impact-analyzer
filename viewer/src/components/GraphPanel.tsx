import { IconButton } from './Button';
import { KindTag } from './Tags';
import { Icon } from './Icon';
import type { MouseEvent, PointerEvent, ReactNode } from 'react';
import type { Kind } from '../types';

/**
 * 앱 공통 의존 그래프 부품 (시안 12 · Graph panel). 모양은 styles.css 의 .gx-* 한 곳.
 */

/** 고른 노드 칩 : 연파랑 알약 + 닫기, pin = 잠시 표시한 노드 (흰 바탕 파랑 점선) */
export function NodeChip({ icon, children, closeLabel, closeTip, onClose, pin }: {
  icon: string;
  children: ReactNode;
  closeLabel: string;
  closeTip?: string;
  onClose: () => void;
  pin?: boolean;
}) {
  return (
    <span className={`gx-chip${pin ? ' pin' : ''}`}>
      <Icon name={icon} />{children}
      <button type="button" aria-label={closeLabel} data-tip={closeTip ?? closeLabel} onClick={onClose}><Icon name="close" /></button>
    </span>
  );
}

/** 검색칸 바로 아래 결과 목록 */
export function SearchResults({ label, children }: { label: string; children: ReactNode }) {
  return <div className="gx-results" role="listbox" aria-label={label}>{children}</div>;
}

/** 검색 결과 한 줄 : group 이 있으면 그 위에 묶음 제목, hidden = 지금 필터 밖 (회색) */
export function SearchHit({ name, kind, conf, active, hidden, group, onPick, onHover }: {
  name: ReactNode;
  kind?: Kind;
  conf: number;
  active: boolean;
  hidden?: boolean;
  group?: string;
  onPick: () => void;
  onHover: () => void;
}) {
  return (
    <div>
      {group && <h6>{group}</h6>}
      <button type="button" role="option" aria-selected={active} className={`gx-hit${active ? ' on' : ''}${hidden ? ' off' : ''}`}
              onMouseDown={(e: MouseEvent) => { e.preventDefault(); onPick(); }} onMouseEnter={onHover}>
        <span className="gx-hn">{name}</span>
        {hidden && <span className="gx-out">필터 밖</span>}
        {kind && <KindTag kind={kind} />}
        <span className="gx-hc">{conf.toFixed(2)}</span>
      </button>
    </div>
  );
}

/** 칸 폭 조절 손잡이 (끌기) */
export function ResizeGrip({ label, title, onPointerDown }: { label: string; title: string; onPointerDown: (e: PointerEvent<HTMLSpanElement>) => void }) {
  return <span className="gx-grip" role="separator" aria-orientation="vertical" aria-label={label} onPointerDown={onPointerDown} title={title} />;
}

/** 뒤로 : 앞 노드 이름 알약 (브라우저 뒤로 가기와 같음) */
export function BackPill({ children, onClick }: { children: ReactNode; onClick: () => void }) {
  return (
    <button type="button" className="gx-back" onClick={onClick} title="앞 노드로 (브라우저 뒤로 가기와 같음)">
      <Icon name="chevron_left" />{children}
    </button>
  );
}

/** 참조 카드 : 누르면 그 노드로 이동, 그래프에 없는 노드는 비활성 */
export function RefCard({ name, sub, disabled, onClick }: { name: ReactNode; sub?: ReactNode; disabled?: boolean; onClick: () => void }) {
  return (
    <button type="button" className="gx-ref" disabled={disabled} onClick={onClick}
            title={disabled ? '지금 그래프에 없는 노드 (영향 대상 아님)' : '그 노드로 이동'}>
      <b>{name}</b>
      <small>{sub}</small>
      {!disabled && <Icon name="chevron_right" />}
    </button>
  );
}

/**
 * 경로 단계 한 줄 : 번호 원(숫자 하나) + 관계 글 + 이름 + 신뢰도.
 *  - coupled : 데이터 결합 단계 (주황), me : 지금 노드 (파랑 이름), fold : 접힌 구간 (점 세 개)
 *  - drop : 가장 크게 준 곳의 비율 (×0.60)
 */
export function PathStep({ no, rel, name, conf, coupled, me, fold, drop, onEnter, onLeave }: {
  no?: number;
  rel: ReactNode;
  name: ReactNode;
  conf: number;
  coupled?: boolean;
  me?: boolean;
  fold?: boolean;
  drop?: number;
  onEnter?: () => void;
  onLeave?: () => void;
}) {
  return (
    <li className={`gx-step${coupled ? ' cpl' : ''}${me ? ' me' : ''}${fold ? ' fold' : ''}`} onMouseEnter={onEnter} onMouseLeave={onLeave}>
      {fold
        ? <em className="gx-no" aria-hidden="true"><Icon name="more_vert" /></em>
        : <em className={`gx-no${coupled ? ' co' : ''}`}>{no}</em>}
      <div>
        <div className={`gx-rel${coupled ? ' co' : ''}`}>{rel}</div>
        {fold ? name : <div className="gx-sn">{name}</div>}
      </div>
      <span className={`gx-cf${drop !== undefined ? ' drop' : ''}`}>{drop !== undefined && <i>×{drop.toFixed(2)}</i>}{conf.toFixed(2)}</span>
    </li>
  );
}

/** 접힌 경로 펼치기 */
export function UnfoldButton({ children, onClick }: { children: ReactNode; onClick: () => void }) {
  return <button type="button" className="gx-unfold" onClick={onClick}>{children}<Icon name="expand_more" /></button>;
}

/**
 * 파일 위치 : 끝 폴더 + 파일 · 줄. 좁으면 폴더 쪽만 줄여 파일 이름 · 줄 번호는 늘 보인다 (전체 경로는 말풍선 · 복사)
 */
export function FileLocation({ path, lines }: { path: string; lines?: string }) {
  const full = `${path}${lines ?? ''}`;
  const parts = path.split('/');
  const dir = parts.length > 1 ? `${parts.length > 2 ? '…/' : ''}${parts[parts.length - 2]}/` : '';
  const file = `${parts[parts.length - 1] ?? ''}${lines ?? ''}`;
  return (
    <div className="gx-loc">
      <Icon name="description" /><span className="gx-locp" title={full}><span className="d">{dir}</span><span className="f">{file}</span></span>
      <IconButton icon="content_copy" label="경로 복사" onClick={() => navigator.clipboard?.writeText(full)} />
    </div>
  );
}

/** 숫자 세 칸 (이름 + 큰 숫자) */
export function MetricGrid({ items }: { items: [ReactNode, ReactNode][] }) {
  return <div className="gx-met">{items.map(([k, v], i) => <div key={i}><span>{k}</span><b>{v}</b></div>)}</div>;
}

/** 작은 회색 안내 (아이콘 + 글) */
export function PanelNote({ icon, children, className = 'gx-note' }: { icon: string; children: ReactNode; className?: string }) {
  return <div className={className}><Icon name={icon} /><span>{children}</span></div>;
}
