// 화면 상태 도우미 (E-3 · 1 · 5)
import { useCallback, useEffect, useState } from 'react';

/**
 * 탭 안에서만 의미 있는 보기 상태 (검색어 · 종류 탭 · 정렬 · 더 보기 수). 주소에는 넣지 않고
 * 브라우저 세션에 두어 같은 분석의 탭을 오가도 남게 한다. 창을 닫으면 지워진다.
 */
export function useSessionState<T>(key: string, init: T): [T, (v: T) => void] {
  const [value, setValue] = useState<T>(() => {
    try {
      const raw = sessionStorage.getItem(key);
      return raw == null ? init : (JSON.parse(raw) as T);
    } catch {
      return init;
    }
  });
  const set = useCallback((v: T) => {
    setValue(v);
    try { sessionStorage.setItem(key, JSON.stringify(v)); } catch { /* 저장 못 해도 이번 화면에서는 유지 */ }
  }, [key]);
  return [value, set];
}

/** 화면 폭 기준 (디자인 토큰) : 1280 · 1024 · 768. CSS 의 @media 도 같은 값을 쓴다 */
export const BREAKPOINTS = { wide: 1280, mid: 1024, narrow: 768 } as const;
export type Breakpoint = 'wide' | 'mid' | 'narrow' | 'mobile';

const current = (): Breakpoint => {
  const w = window.innerWidth;
  return w >= BREAKPOINTS.wide ? 'wide' : w >= BREAKPOINTS.mid ? 'mid' : w >= BREAKPOINTS.narrow ? 'narrow' : 'mobile';
};

/**
 * 폭 판정은 한 곳에서만. 기준을 넘을 때만 값이 바뀌어 다시 그린다 (창을 끄는 동안 매 픽셀 다시 그리지 않음).
 * 값이 바뀌어도 컴포넌트를 새로 만들지 않으므로 선택 · 펼침 · 검색어는 그대로 남는다.
 */
export function useBreakpoint(): Breakpoint {
  const [bp, setBp] = useState<Breakpoint>(current);
  useEffect(() => {
    const qs = Object.values(BREAKPOINTS).map((w) => window.matchMedia(`(min-width: ${w}px)`));
    const on = () => setBp(current());
    qs.forEach((q) => q.addEventListener('change', on));
    return () => qs.forEach((q) => q.removeEventListener('change', on));
  }, []);
  return bp;
}
