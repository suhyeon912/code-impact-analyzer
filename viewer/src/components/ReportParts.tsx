import type { ReactNode } from 'react';

/**
 * 앱 공통 보고 부품 (시안 14 · Report parts). 모양은 styles.css 의 .sub-score · .tune-box · pre.diff 한 곳.
 */

/** 위험도 요소 한 줄 : 이름 · 막대 · 점수 (조정 중이면 ×가중치와 아래에 슬라이더), 아래 보조 글 */
export function ScoreRow({ label, value, measurable, weight, contribution, slider, note, lead }: {
  label: string;
  value: number;
  measurable: boolean;
  weight?: number;
  /** 총점에 더한 몫 (점수 × 가중치). 줄 순서의 기준이라 함께 보인다 */
  contribution?: number;
  slider?: ReactNode;
  note?: string | null;
  /** 기여 1 위 : 이름 · 막대를 굵게 (등급 색은 쓰지 않음) */
  lead?: boolean;
}) {
  return (
    <div className={`sub-score${lead ? ' lead' : ''}`}>
      <span className="sub-label">{label}</span>
      <div className="bar"><span style={{ width: `${measurable ? value : 0}%` }} /></div>
      <span className="sub-value">{measurable ? value.toFixed(1) : '측정 불가'}</span>
      {(weight != null || contribution != null) && (
        <span className="muted sub-weight" title="총점에 더한 몫 = 점수 × 가중치">
          {weight != null && <>×{weight.toFixed(2)} </>}{contribution != null && <>+{contribution.toFixed(1)}</>}
        </span>
      )}
      {slider}
      {note && <div className="muted sub-note">{note}</div>}
    </div>
  );
}

/** 가중치 조정 상자 : 연회색 판, 안내 · 버튼 줄(다시 계산 · 기본값 · 결과) · 오류 */
export function TuneBox({ hint, actions, children }: { hint: ReactNode; actions: ReactNode; children?: ReactNode }) {
  return (
    <div className="tune-box">
      <p className="muted hint">{hint}</p>
      <div className="tune-actions">{actions}</div>
      {children}
    </div>
  );
}

/** 늘어난 줄 · 줄어든 줄 (+3 −1) */
export function LineDelta({ add, del }: { add: number; del: number }) {
  return <><span className={add ? 'plus' : 'muted'}>+{add}</span> <span className={del ? 'minus' : 'muted'}>−{del}</span></>;
}

function diffClass(line: string) {
  if (line.startsWith('+++') || line.startsWith('---') || line.startsWith('diff ') || line.startsWith('index ')) return 'd-meta';
  if (line.startsWith('@@')) return 'd-hunk';
  if (line.startsWith('+')) return 'd-add';
  if (line.startsWith('-')) return 'd-del';
  return '';
}

/** diff 글 : 추가 초록 · 삭제 빨강 바탕, 머리 · 구간 줄은 회색 */
export function DiffText({ text }: { text: string }) {
  return (
    <pre className="diff">{text.split('\n').map((line, i) => (
      <span key={i} className={diffClass(line)}>{line}{'\n'}</span>
    ))}</pre>
  );
}
