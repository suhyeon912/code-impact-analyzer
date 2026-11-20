import type { ReactNode } from 'react';

/**
 * 앱 공통 글자 입력칸 : 위에 이름, 아래에 도움말. 테두리 상자(높이 40 · 모서리 8), 초점이 들어오면 파랑 테두리,
 * 잘못된 값(invalid)이면 빨강 테두리. 저장소 등록(새 분석 화면 · 등록 대화상자)이 같이 쓴다.
 *  - className : 놓일 자리의 배치만 (예 : 줄에서 남는 폭 차지)
 */
export function TextField({
  label, value, onChange, placeholder, hint, invalid, autoFocus, required, className,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  hint?: ReactNode;
  invalid?: boolean;
  autoFocus?: boolean;
  required?: boolean;
  className?: string;
}) {
  return (
    <label className={`tf${className ? ` ${className}` : ''}`}>
      <span className="tf-label">{label}</span>
      <input value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} spellCheck={false}
             autoFocus={autoFocus} required={required} aria-invalid={invalid || undefined} className={invalid ? 'bad' : undefined} />
      {hint && <span className="tf-hint">{hint}</span>}
    </label>
  );
}
