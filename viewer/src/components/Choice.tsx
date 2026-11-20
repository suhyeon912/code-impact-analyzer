import type { ReactNode } from 'react';

/**
 * 앱 공통 체크 · 라디오 · 슬라이더 (시안 3 · Form controls).
 * 체크 · 라디오는 글자까지 누르는 영역 (label 로 감싼다). 모양은 styles.css 의 input[type=…] 한 곳.
 *  - className : 감싸는 label 의 배치 (예 : 그래프 필터 줄)
 */
export function Checkbox({
  checked, onChange, disabled, children, className, label,
}: {
  checked: boolean;
  onChange?: (v: boolean) => void;
  disabled?: boolean;
  children?: ReactNode;
  className?: string;
  /** 글자 없이 쓸 때 화면 낭독기용 이름 */
  label?: string;
}) {
  return (
    <label className={className}>
      <input type="checkbox" checked={checked} disabled={disabled} aria-label={label}
             onChange={(e) => onChange?.(e.target.checked)} readOnly={!onChange} />
      {children}
    </label>
  );
}

export function Radio({
  checked, onChange, disabled, children, className,
}: {
  checked: boolean;
  onChange: () => void;
  disabled?: boolean;
  children: ReactNode;
  className?: string;
}) {
  return (
    <label className={className}>
      <input type="radio" checked={checked} disabled={disabled} onChange={onChange} />
      {children}
    </label>
  );
}

/** 슬라이더 : 값은 옆에 숫자로 (쓰는 쪽이 둔다), 끄는 동안 바로 반영 */
export function Slider({
  value, min, max, step, onChange, disabled, label, className,
}: {
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (v: number) => void;
  disabled?: boolean;
  label?: string;
  className?: string;
}) {
  return (
    <input type="range" className={`slider${className ? ` ${className}` : ''}`} min={min} max={max} step={step} value={value}
           disabled={disabled} aria-label={label} onChange={(e) => onChange(Number(e.target.value))} />
  );
}
