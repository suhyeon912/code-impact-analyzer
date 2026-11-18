/**
 * 불러오는 중 표시. 자리를 미리 잡아 두고(높이 고정) 0.3초 뒤에만 나타난다 —
 * 빨리 끝나는 요청에서 글자가 번쩍였다 사라지지 않게 하기 위함이다.
 */
export function Loading({ label = '불러오는 중…' }: { label?: string }) {
  return (
    <div className="loading" role="status" aria-live="polite">
      <span className="loading-spin" aria-hidden="true" />{label}
    </div>
  );
}
