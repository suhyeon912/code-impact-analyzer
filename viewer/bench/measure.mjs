// 영향 보고 성능 측정 (E-5 · 4). 빌드한 화면(dist)을 헤드리스 Chromium 에 띄우고 결과 JSON 을 「파일 열기」로 불러와 잰다.
//
//   npm run build                       (viewer 에서, dist 생성)
//   node bench/measure.mjs <결과.json> [<결과.json> …]
//
// 시작 · 종료 기준 (모든 항목 공통)
//   시작 = 사용자 입력 이벤트가 생긴 시각 (keydown · click 의 event.timeStamp, 파일 열기는 파일을 넣기 직전)
//   종료 = 그 입력으로 상세 목록(표 · 카드)이 바뀐 뒤 화면이 한 번 그려진 시각 (DOM 변경 감지 → requestAnimationFrame 두 번)
//   같은 조작을 5 번 해 가장 느린 값(최악)과 중앙값을 남긴다. 스크롤은 2 초 동안 프레임 간격을 재 끊긴 프레임 비율을 낸다.
// CPU 1 배 · 4 배 느리게(보급형 노트북 가정, DevTools 와 같은 방식) 두 번 잰다.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DIST = path.resolve(HERE, '../dist');
const EXE = process.env.CHROME ?? path.join(process.env.LOCALAPPDATA ?? '', 'ms-playwright/chromium_headless_shell-1243/chrome-headless-shell-win64/chrome-headless-shell.exe');
const files = process.argv.slice(2);
if (!files.length) { console.error('사용법 : node bench/measure.mjs <결과.json> …'); process.exit(1); }
if (!fs.existsSync(path.join(DIST, 'index.html'))) { console.error('dist 가 없습니다. 먼저 npm run build'); process.exit(1); }

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.woff2': 'font/woff2', '.woff': 'font/woff', '.svg': 'image/svg+xml', '.png': 'image/png' };

// 화면 안에서 「입력 → 목록 바뀜 → 그려짐」 까지를 잰다
const IN_PAGE = () => {
  window.__bench = {
    last: 0,
    arm(kind) { // 다음 입력 이벤트의 시각을 시작으로 잡는다
      return new Promise((resolve) => {
        const on = (e) => { window.removeEventListener(kind, on, true); resolve(e.timeStamp); };
        window.addEventListener(kind, on, true);
      });
    },
    settled(timeout = 5000) { // 상세 목록의 조건(data-state)이 바뀌어 다시 그린 뒤, 화면이 한 번 그려질 때까지
      const target = document.querySelector('#sec-list');
      return new Promise((resolve) => {
        const finish = (ok) => { mo.disconnect(); clearTimeout(t); requestAnimationFrame(() => requestAnimationFrame(() => resolve(ok ? performance.now() : NaN))); };
        const mo = new MutationObserver(() => finish(true));
        mo.observe(target, { attributes: true, attributeFilter: ['data-state'] });
        const t = setTimeout(() => finish(false), timeout);
      });
    },
  };
};

async function measureFile(browser, file, cpu) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.startsWith('/api/')) return route.fulfill({ status: 503, body: '' });
    const p = path.join(DIST, decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname));
    if (!p.startsWith(DIST) || !fs.existsSync(p)) return route.fulfill({ status: 404, body: '' });
    route.fulfill({ status: 200, contentType: TYPES[path.extname(p)] ?? 'application/octet-stream', body: fs.readFileSync(p) });
  });
  await page.addInitScript(() => { try { localStorage.setItem('cia.radialHint', '1'); sessionStorage.clear(); } catch { /* 무시 */ } });
  await page.addInitScript(IN_PAGE);
  await page.goto('http://bench.local/#/sample/default/report');
  await page.waitForSelector('.cards.summary');
  const cdp = await ctx.newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: cpu });

  const r = {};
  // 분석 열기 : 파일을 넣는 순간 ~ 요약 줄과 상세 목록이 그려짐 (JSON 읽기 · 색인 · 첫 그림 포함)
  {
    const t0 = await page.evaluate(() => performance.now());
    await page.setInputFiles('.phd input[type=file]', file);
    await page.waitForFunction(() => location.hash.startsWith('#/file/') && document.querySelectorAll('#sec-list tr[data-node], #sec-list li[data-node]').length > 0, null, { timeout: 120000 });
    const t1 = await page.evaluate(() => new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(() => res(performance.now())))));
    r.open = t1 - t0;
    // 구간 : 파일 읽기 · JSON 해석 · 색인 + 첫 그림 (앱의 performance.mark 기준)
    r.openParts = await page.evaluate(() => {
      const m = (n) => performance.getEntriesByName(n).at(-1)?.startTime;
      return { read: m('cia:open:read') - m('cia:open:start'), parse: m('cia:open:parsed') - m('cia:open:read'), render: m('cia:report:ready') - m('cia:open:parsed') };
    });
  }
  r.rows = await page.evaluate(() => Number(document.querySelector('.chip-tabs .ct b')?.textContent ?? 0));

  const timed = async (kind, act) => {
    const out = [];
    for (let i = 0; i < 5; i++) {
      const p = page.evaluate((k) => Promise.all([window.__bench.arm(k), window.__bench.settled()]).then(([a, b]) => b - a), kind);
      await page.waitForTimeout(20);
      await act(i);
      out.push(await p);
      await page.waitForTimeout(150);
    }
    const missed = out.filter((v) => Number.isNaN(v)).length;   // 화면 조건이 바뀌지 않은 입력 (측정 제외)
    const ok = out.filter((v) => !Number.isNaN(v)).sort((a, b) => a - b);
    return { med: ok[Math.floor(ok.length / 2)], max: ok[ok.length - 1], missed };
  };

  // 검색 : 한 글자 입력 → 표 바뀜
  await page.click('.vf-search input');
  const words = ['s', 'e', 'r', 'v', 'i'];
  r.search = await timed('keydown', (i) => page.keyboard.press(words[i]));
  // 지우기 (검색 해제)
  r.clear = await timed('keydown', () => page.keyboard.press('Backspace'));
  await page.fill('.vf-search input', '');
  await page.waitForTimeout(300);
  // 필터 : 최소 신뢰도 슬라이더 한 칸 → 표 바뀜 (주소 ?min 갱신 포함)
  await page.focus('.view-filter input[type=range]');
  r.filter = await timed('keydown', (i) => page.keyboard.press(i % 2 ? 'ArrowLeft' : 'ArrowRight'));
  // 종류 탭 전환
  const tabs = ['.chip-tabs .ct:nth-child(3)', '.chip-tabs .ct:nth-child(1)', '.chip-tabs .ct:nth-child(2)', '.chip-tabs .ct:nth-child(1)', '.chip-tabs .ct:nth-child(3)'];
  r.tab = await timed('click', (i) => page.click(tabs[i]));
  await page.click('.chip-tabs .ct:nth-child(1)');
  // 정렬 (대상 열) — 첫 정렬과 다시 누른 정렬
  r.sort = await timed('click', () => page.click('#sec-list th:nth-child(2)'));
  await page.click('#sec-list th:nth-child(1)');
  // 모두 펼치기 → 500 행을 넘으면 보이는 행만 그리는 표
  const all = page.locator('#sec-list .more a, #sec-list .more button', { hasText: '모두 펼치기' });
  if (await all.count()) {
    const t = await timed('click', async (i) => { if (i === 0) await all.first().click(); else await page.click('#sec-list th:nth-child(1)'); });
    r.expandAll = t;
  }
  // 스크롤 : 표 상자(보이는 행만) 또는 페이지를 2 초 동안 프레임마다 40px
  r.scroll = await page.evaluate(() => new Promise((resolve) => {
    const box = document.querySelector('.vt');
    const el = box ?? document.scrollingElement;
    const gaps = []; let last = performance.now(); const end = last + 2000;
    const step = (now) => {
      gaps.push(now - last); last = now;
      el.scrollTop += 40;
      if (now < end) requestAnimationFrame(step);
      else {
        const slow = gaps.filter((g) => g > 1000 / 60 * 1.5).length;
        resolve({ frames: gaps.length, dropped: slow / gaps.length, worst: Math.max(...gaps), mode: box ? '보이는 행만' : '페이지' });
      }
    };
    requestAnimationFrame(step);
  }));
  r.domRows = await page.evaluate(() => document.querySelectorAll('#sec-list tbody tr').length);
  await ctx.close();
  return r;
}

const browser = await chromium.launch({ executablePath: EXE });
const lines = [];
for (const f of files) {
  for (const cpu of [1, 4]) {
    const r = await measureFile(browser, f, cpu);
    const ms = (v) => (v == null ? '-' : `${Math.round(v.med)} / ${Math.round(v.max)}${v.missed ? ` (제외 ${v.missed})` : ''}`);
    lines.push(`| ${path.basename(f)} | ${r.rows} | ${cpu}배 | ${Math.round(r.open)} (읽기 ${Math.round(r.openParts.read)} · 해석 ${Math.round(r.openParts.parse)} · 색인+그림 ${Math.round(r.openParts.render)}) | ${ms(r.search)} | ${ms(r.clear)} | ${ms(r.filter)} | ${ms(r.tab)} | ${ms(r.sort)} | ${ms(r.expandAll)} | ${(r.scroll.dropped * 100).toFixed(1)}% (${r.scroll.mode}, 최악 ${Math.round(r.scroll.worst)}ms) | ${r.domRows} |`);
    console.error('done', path.basename(f), cpu);
  }
}
await browser.close();
console.log('| 데이터 | 영향 노드 | CPU | 분석 열기 | 검색 1글자 | 검색 지움 | 최소 신뢰도 | 종류 탭 | 정렬 | 모두 펼치기 | 스크롤 끊김 | 그린 행 |');
console.log('|---|---|---|---|---|---|---|---|---|---|---|---|');
console.log(lines.join('\n'));
console.log('\n(ms, 중앙값 / 최악 · 5회)');
