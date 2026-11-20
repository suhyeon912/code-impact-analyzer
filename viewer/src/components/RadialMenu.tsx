import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import { Icon } from './Icon';
import { IconButton } from './Button';

export type RadialItem = { key: string; label: string; icon: string; on?: boolean; disabled?: boolean; onSelect: () => void };

const R = 78;          // 가운데에서 아이콘 가운데까지 (화면 가운데에서 열 때)
const PAD = 30;        // 아이콘 가운데 ~ 화면 가장자리 최소 거리 (아이콘 반지름 22 + 여유)
const GAP = 54;        // 이웃 아이콘 가운데 사이 최소 거리 (아이콘 44 + 틈)
const LABEL = 130;     // 이름 알약이 펼쳐질 때 아이콘 옆으로 필요한 폭
const CLOSE_MS = 140;

/**
 * 가운데는 늘 누른 자리. 화면 가장자리 근처면 원 대신 화면 안쪽을 향한 호(부채꼴)에 아이콘을 놓는다.
 * 가장 긴 「안에 들어가는 각도 구간」을 찾아 고르게 나누고, 구간이 좁아 겹치면 반지름을 키운다.
 */
function layout(x: number, y: number, n: number, vw: number, vh: number) {
  const fits = (a: number, r: number) => {
    const px = x + Math.cos(a) * r, py = y + Math.sin(a) * r;
    return px >= PAD && px <= vw - PAD && py >= PAD && py <= vh - PAD;
  };
  const STEPS = 360;
  let best = { r: R, from: 0, len: 0 };
  for (const r of [R, 96, 116, 136, 160]) {
    const ok = Array.from({ length: STEPS }, (_, k) => fits((k / STEPS) * 2 * Math.PI, r));
    if (ok.every(Boolean)) {   // 원이 통째로 들어감 : 맨 위(홈)에서 시작해 시계 방향
      return Array.from({ length: n }, (_, i) => -Math.PI / 2 + (i * 2 * Math.PI) / n).map((a) => ({ a, r }));
    }
    // 원을 돌며 들어가는 각도가 가장 길게 이어진 구간
    let run = { from: 0, len: 0 };
    for (let s = 0; s < STEPS; s++) {
      if (!ok[s] || ok[(s - 1 + STEPS) % STEPS]) continue;   // 구간의 시작에서만 센다
      let len = 0;
      while (len < STEPS && ok[(s + len) % STEPS]) len++;
      if (len > run.len) run = { from: s, len };
    }
    const span = ((run.len - 1) / STEPS) * 2 * Math.PI;
    if (run.len > best.len) best = { r, from: run.from, len: run.len };
    if (n < 2 || (span / (n - 1)) * r >= GAP) { best = { r, from: run.from, len: run.len }; break; }
  }
  const start = (best.from / STEPS) * 2 * Math.PI;
  const span = ((best.len - 1) / STEPS) * 2 * Math.PI;
  return Array.from({ length: n }, (_, i) => ({ a: start + (n < 2 ? span / 2 : (span * i) / (n - 1)), r: best.r }));
}
const HINT_KEY = 'cia.radialHint';

/** 우클릭을 브라우저 메뉴로 남겨 둘 곳 : 입력칸 · 글자를 고른 상태 · Shift+우클릭 */
function keepNative(e: MouseEvent) {
  if (e.shiftKey) return true;
  const t = e.target as Element | null;
  if (t?.closest?.('input, textarea, select, [contenteditable=""], [contenteditable="true"]')) return true;
  const sel = window.getSelection();
  return !!sel && !sel.isCollapsed && sel.toString().trim() !== '';
}

/**
 * 우클릭 원형 메뉴 : 누른 자리를 가운데로 아이콘이 원 모양으로 퍼진다.
 * 아이콘에 올리면 바깥쪽으로 이름이 펼쳐지는 알약. 바깥 누르기 · Esc · 스크롤 · 화면 이동 = 닫기.
 * 키보드 : 메뉴 키(Shift+F10)로 화면 가운데에 열고, 화살표로 옮기고 Enter.
 */
export function RadialMenu({ items, hintEnabled }: { items: RadialItem[]; hintEnabled: boolean }) {
  const [at, setAt] = useState<{ x: number; y: number; kb: boolean } | null>(null);
  const [closing, setClosing] = useState(false);
  const [hint, setHint] = useState(false);
  const btns = useRef<(HTMLButtonElement | null)[]>([]);
  const back = useRef<Element | null>(null);
  const timer = useRef<number | undefined>(undefined);

  const close = useCallback((restore = false) => {
    setClosing(true);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => { setAt(null); setClosing(false); }, CLOSE_MS);
    if (restore && back.current instanceof HTMLElement) back.current.focus();
  }, []);

  useEffect(() => {
    const onMenu = (e: MouseEvent) => {
      if (e.defaultPrevented || keepNative(e)) return;
      e.preventDefault();
      const kb = e.clientX === 0 && e.clientY === 0;   // 메뉴 키로 열면 좌표가 0
      const vw = window.innerWidth, vh = window.innerHeight;
      const x = kb ? vw / 2 : e.clientX;   // 가운데 = 누른 자리 그대로 (가장자리면 아이콘 배치가 안쪽으로 휜다)
      const y = kb ? vh / 2 : e.clientY;
      if (!at) back.current = document.activeElement;
      window.clearTimeout(timer.current);
      setClosing(false);
      setAt({ x, y, kb });
      setHint(false);
      try { localStorage.setItem(HINT_KEY, '1'); } catch { /* 저장 못 해도 안내만 다시 뜸 */ }
    };
    window.addEventListener('contextmenu', onMenu);
    return () => window.removeEventListener('contextmenu', onMenu);
  }, [at]);

  // 열린 동안 : Esc · 스크롤 · 창 크기 · 주소 바뀜 = 닫기
  useEffect(() => {
    if (!at || closing) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); close(true); return; }
      const inMenu = btns.current.some((b) => b === document.activeElement);
      if (!inMenu && ['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp', 'Tab'].includes(e.key)) {
        e.preventDefault();
        btns.current.find((b) => b && !b.disabled)?.focus({ preventScroll: true });
      }
    };
    const onAway = () => close();
    window.addEventListener('keydown', onKey);
    window.addEventListener('wheel', onAway, { passive: true });
    window.addEventListener('resize', onAway);
    window.addEventListener('hashchange', onAway);
    window.addEventListener('blur', onAway);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('wheel', onAway);
      window.removeEventListener('resize', onAway);
      window.removeEventListener('hashchange', onAway);
      window.removeEventListener('blur', onAway);
    };
  }, [at, closing, close]);

  // 키보드(메뉴 키)로 열었을 때만 첫 단추에 초점. 마우스로 열었으면 화살표 · Tab 을 누를 때 첫 단추부터
  useEffect(() => {
    if (at?.kb && !closing) btns.current.find((b) => b && !b.disabled)?.focus({ preventScroll: true });
  }, [at, closing]);

  // 처음 한 번만 : 우클릭 메뉴가 있다는 안내
  useEffect(() => {
    if (!hintEnabled) return;
    let seen = false;
    try { seen = localStorage.getItem(HINT_KEY) === '1'; } catch { /* 없으면 보여 줌 */ }
    if (seen) return;
    const t = window.setTimeout(() => setHint(true), 1200);
    return () => window.clearTimeout(t);
  }, [hintEnabled]);
  const dismissHint = () => { setHint(false); try { localStorage.setItem(HINT_KEY, '1'); } catch { /* 무시 */ } };

  const move = (from: number, d: number) => {
    const n = items.length;
    for (let k = 1; k <= n; k++) {
      const i = (from + d * k + n * 2) % n;
      if (!items[i].disabled) { btns.current[i]?.focus(); return; }
    }
  };

  const spots = at ? layout(at.x, at.y, items.length, window.innerWidth, window.innerHeight) : [];

  return (
    <>
      {hint && (
        <div className="rm-hint" role="status">
          <Icon name="mouse" /><span><b>우클릭</b>하면 어디서든 메뉴가 열려요 · 브라우저 메뉴는 Shift+우클릭</span>
          <IconButton icon="close" label="안내 닫기" tip={false} onClick={dismissHint} />
        </div>
      )}
      {at && (
        <div className={`rm-dim${closing ? ' out' : ''}`} onPointerDown={(e) => { if (e.target === e.currentTarget && e.button === 0) close(); }}>
          <div className="rm-dot" style={{ left: at.x, top: at.y, '--r': `${spots[0]?.r ?? R}px` } as CSSProperties} />
          <div role="menu" aria-label="빠른 이동" className="rm" style={{ left: at.x, top: at.y }}>
            {items.map((it, i) => {
              const { a, r } = spots[i];
              const tx = Math.round(Math.cos(a) * r), ty = Math.round(Math.sin(a) * r);
              // 이름은 바깥쪽으로 펼치되, 그쪽 화면이 모자라면 반대쪽으로
              const ix = at.x + tx;
              let left = Math.cos(a) < -0.01;
              if (!left && ix + 22 + LABEL > window.innerWidth) left = true;
              else if (left && ix - 22 - LABEL < 0) left = false;
              return (
                <div key={it.key} className="rm-slot" style={{ '--tx': `${tx}px`, '--ty': `${ty}px`, '--i': i } as CSSProperties}>
                  <button ref={(b) => { btns.current[i] = b; }} role="menuitem" type="button"
                          className={`rm-it${left ? ' l' : ''} k-${it.key}${it.on && it.key !== 'home' ? ' on' : ''}`} disabled={it.disabled}
                          aria-current={it.on ? 'page' : undefined}
                          onClick={() => { it.onSelect(); close(); }}
                          onKeyDown={(e) => {
                            if (e.key === 'ArrowRight' || e.key === 'ArrowDown') { e.preventDefault(); move(i, 1); }
                            else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') { e.preventDefault(); move(i, -1); }
                            else if (e.key === 'Tab') { e.preventDefault(); move(i, e.shiftKey ? -1 : 1); }
                          }}>
                    <Icon name={it.icon} /><span className="rm-lb">{it.label}</span>
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </>
  );
}
