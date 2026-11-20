import { forwardRef, type MouseEvent, type ReactNode } from 'react';
import { Icon } from './Icon';

/**
 * 앱 공통 버튼 (시안 1 · Button). 모양은 styles.css 의 .btn 계열 한 곳에서만 정한다 (화면마다 따로 꾸미지 않는다).
 *  - variant : 'primary' 주 동작(파랑) · 'default' 글자 · 'ghost' 회색 글자 · 'outline' 회색 테두리(대화상자 취소) · 'danger' 빨강(지우기 확인)
 *  - icon    : 글자 앞 아이콘, iconEnd : 글자 뒤 아이콘 (예 : 「다음 >」)
 *  - className : 놓일 자리의 배치만 (모양은 variant 로)
 */
export function Button({
  children, variant = 'default', icon, iconEnd, type = 'button', disabled, onClick, className, title, buttonRef,
}: {
  children: ReactNode;
  variant?: 'default' | 'primary' | 'ghost' | 'outline' | 'danger';
  buttonRef?: (b: HTMLButtonElement | null) => void;
  icon?: string;
  iconEnd?: string;
  type?: 'button' | 'submit';
  disabled?: boolean;
  onClick?: (e: MouseEvent<HTMLButtonElement>) => void;
  className?: string;
  title?: string;
}) {
  const v = variant === 'default' ? '' : ` btn-${variant}`;
  return (
    <button ref={buttonRef} type={type} className={`btn${v}${className ? ` ${className}` : ''}`} disabled={disabled} onClick={onClick} title={title}>
      {icon && <Icon name={icon} />}{children}{iconEnd && <Icon name={iconEnd} />}
    </button>
  );
}

/**
 * 앱 공통 링크 버튼 (시안 1 · Button 의 Link) : 파랑 글자, 올리면 밑줄. 글 안 이동 · 펼침 · 접기에 쓴다.
 *  - inline : 글 줄 안에 (위 여백 없음). 아니면 블록 아래에 16 띄움
 *  - as='span' : 누르는 곳이 바깥(예 : details 의 summary)일 때 모양만
 */
export function LinkButton({
  children, icon, iconEnd, inline, onClick, className, as = 'button',
}: {
  children: ReactNode;
  icon?: string;
  iconEnd?: string;
  inline?: boolean;
  onClick?: (e: MouseEvent<HTMLButtonElement>) => void;
  className?: string;
  as?: 'button' | 'span';
}) {
  const cls = `link${inline ? ' inline' : ''}${className ? ` ${className}` : ''}`;
  const body = <>{icon && <Icon name={icon} />}{children}{iconEnd && <Icon name={iconEnd} />}</>;
  return as === 'span' ? <span className={cls}>{body}</span> : <button type="button" className={cls} onClick={onClick}>{body}</button>;
}

type IconButtonProps = {
  icon: string;
  /** 화면 낭독기용 이름 (aria-label) */
  label: string;
  /** 디자인 말풍선 글 (없으면 label, false 면 말풍선 없음) */
  tip?: string | false;
  /** 'right' = 오른쪽 끝에 붙은 버튼이라 말풍선을 왼쪽으로 펼침 */
  tipSide?: 'right';
  /** 삭제처럼 되돌릴 수 없는 동작 (올리면 빨강) */
  danger?: boolean;
  /** 아이콘 옆 작은 숫자 표시 (예 : 적용된 필터 수) */
  badge?: ReactNode;
  disabled?: boolean;
  onClick?: (e: MouseEvent<HTMLButtonElement>) => void;
  /** 파일 고르기 버튼으로 쓸 때 : 누르면 파일 선택 창이 열린다 */
  file?: { accept: string; onPick: (f: File | undefined) => void };
  className?: string;
};

/** 앱 공통 아이콘 버튼 (글자 없이 아이콘만). 이름은 aria-label 과 디자인 말풍선(data-tip)으로 보인다. */
export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton(
  { icon, label, tip, tipSide, danger, badge, disabled, onClick, file, className }, ref,
) {
  const cls = `btn icon-btn${danger ? ' btn-ghost danger' : ''}${tipSide === 'right' ? ' tip-r' : ''}${className ? ` ${className}` : ''}`;
  const dataTip = tip === false ? undefined : tip ?? label;
  if (file) {
    // 파일 선택은 label 안의 숨은 input 을 눌러야 열린다 (모양은 같은 아이콘 버튼)
    return (
      <label className={cls} aria-label={label} data-tip={dataTip}>
        <Icon name={icon} />
        <input type="file" accept={file.accept} hidden onChange={(e) => file.onPick(e.target.files?.[0])} />
      </label>
    );
  }
  return (
    <button ref={ref} type="button" className={cls} aria-label={label} data-tip={dataTip} disabled={disabled} onClick={onClick}>
      <Icon name={icon} />{badge}
    </button>
  );
});

/** 원형 주 동작 (시안 1 · Button 의 Round) : 파랑 원 44, 진행 중에는 모래시계 · 회색 */
export function RoundButton({ icon, label, type = 'button', disabled, onClick, busy }: {
  icon: string;
  label: string;
  type?: 'button' | 'submit';
  disabled?: boolean;
  busy?: boolean;
  onClick?: () => void;
}) {
  return (
    <button type={type} className="home-go" disabled={disabled || busy} aria-label={label} title={label} onClick={onClick}>
      <Icon name={busy ? 'hourglass_top' : icon} />
    </button>
  );
}
