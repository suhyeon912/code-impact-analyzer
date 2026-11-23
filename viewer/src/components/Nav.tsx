import { Icon } from './Icon';
import { Button, LinkButton } from './Button';
import type { ReactNode } from 'react';

/**
 * 앱 공통 이동 (시안 4 · Nav · Tabs).
 *  - TopMenu    : 가운데 떠 있는 흰 알약 (아이콘만, 이름은 아래 말풍선). 홈 = 늘 검정 원, 지금 화면 = 연한 파랑
 *  - ResultTabs : 결과 머리의 글자 + 밑줄 탭, 지금 탭 = 파랑 글자 + 파랑 밑줄
 *  - Pager      : 이전 · 다음 (20건씩)
 *  - LoadMore   : 더 보기 (50건씩) · 모두 펼치기, 다 펼치면 사라짐
 */
export interface MenuItem { key: string; label: string; icon: string; on?: boolean; disabled?: boolean; onSelect: () => void }

export function TopMenu({ items, homeHref }: { items: MenuItem[]; homeHref: string }) {
  return (
    <nav className="pnav" aria-label="주 메뉴">
      <a className="pi pi-home tip-b" href={homeHref} aria-label="Code Impact Analyzer 홈" data-tip="홈">
        <Icon name="home" className="house" />
      </a>
      <span className="psep" aria-hidden="true" />
      {items.map((t) => (
        <button key={t.key} type="button" className={`pi tip-b${t.on ? ' on' : ''}`} aria-label={t.label} data-tip={t.label}
                aria-current={t.on ? 'page' : undefined} disabled={t.disabled} onClick={t.onSelect}>
          <Icon name={t.icon} />
        </button>
      ))}
    </nav>
  );
}

export function ResultTabs<T extends string>({ tabs, value, onChange, label }: {
  tabs: { value: T; label: string }[];
  value: T;
  onChange: (v: T) => void;
  label: string;
}) {
  return (
    <nav className="utabs" aria-label={label}>
      {tabs.map((t) => (
        <button key={t.value} type="button" className={`ut${value === t.value ? ' on' : ''}`} aria-current={value === t.value ? 'page' : undefined}
                onClick={() => onChange(t.value)}>{t.label}</button>
      ))}
    </nav>
  );
}

export function Pager({ page, pages, onChange }: { page: number; pages: number; onChange: (p: number) => void }) {
  if (pages <= 1) return null;
  return (
    <div className="pager">
      <Button variant="ghost" icon="chevron_left" disabled={page === 0} onClick={() => onChange(page - 1)}>이전</Button>
      <span className="muted">{page + 1} / {pages}</span>
      <Button variant="ghost" iconEnd="chevron_right" disabled={page + 1 >= pages} onClick={() => onChange(page + 1)}>다음</Button>
    </div>
  );
}

export function LoadMore({ shown, total, onMore, onAll }: { shown: number; total: number; onMore: () => void; onAll?: () => void }) {
  if (total <= shown) return null;
  return (
    <div className="more">
      <Button icon="expand_more" onClick={onMore}>더 보기 ({shown} / {total})</Button>
      {onAll && <LinkButton inline onClick={onAll}>모두 펼치기</LinkButton>}
    </div>
  );
}

/** 표 안 종류 탭 (E-2 · 4) : 알약 칩 한 줄, 고른 것 = 진한 바탕. 결과 화면 밑줄 탭과 단계를 구분한다 */
export function ChipTabs<T extends string>({ tabs, value, onChange, label }: {
  tabs: { value: T; label: ReactNode; count?: number }[];
  value: T;
  onChange: (v: T) => void;
  label: string;
}) {
  return (
    <div className="chip-tabs" role="tablist" aria-label={label}>
      {tabs.map((t) => (
        <button key={t.value} type="button" role="tab" aria-selected={value === t.value} className={`ct${value === t.value ? ' on' : ''}`}
                onClick={() => onChange(t.value)}>{t.label}{t.count != null && <b>{t.count}</b>}</button>
      ))}
    </div>
  );
}
