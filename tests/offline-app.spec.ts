import { test, expect, type Page } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';

const PORT = 4174;
const BASE = `http://localhost:${PORT}/`;

function startServer(): Promise<ChildProcess> {
  return new Promise((resolve, reject) => {
    const p = spawn(process.execPath, ['node_modules/vite/bin/vite.js', 'preview', '--port', String(PORT), '--strictPort'], { stdio: 'pipe', detached: true });
    const t = setTimeout(() => reject(new Error('preview server 啟動逾時')), 20_000);
    p.stdout!.on('data', (d) => {
      if (String(d).includes(String(PORT))) {
        clearTimeout(t);
        resolve(p);
      }
    });
  });
}

async function stopServer(p: ChildProcess) {
  const exited = new Promise((r) => p.once('exit', r));
  process.kill(-p.pid!, 'SIGTERM');
  await exited;
  // 確認伺服器真的關閉
  await expect(fetch(BASE).then(() => 'up', () => 'down')).resolves.toBe('down');
}

async function waitForDetection(page: Page, states: string[], minFrames = 10) {
  await page.waitForFunction(
    ({ states, minFrames }) => {
      const s = document.querySelector('#stage') as HTMLElement | null;
      return !!s && states.includes(s.dataset.detection ?? '') && Number(s.dataset.frames) >= minFrames;
    },
    { states, minFrames },
    { timeout: 60_000 },
  );
}

test('第一階段：PWA 離線快取、骨架辨識、斷線重開後繼續分析', async ({ browser }) => {
  const server = await startServer();
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, permissions: ['camera'] });
  const page = await context.newPage();
  const external: string[] = [];
  page.on('request', (r) => {
    const u = new URL(r.url());
    if (!['localhost', '127.0.0.1'].includes(u.hostname) && !u.protocol.startsWith('data') && !u.protocol.startsWith('blob')) external.push(r.url());
  });
  page.on('requestfailed', (r) => console.log('[requestfailed]', r.url(), r.failure()?.errorText, 'sw:', r.serviceWorker() ? 'yes' : 'no'));
  page.on('console', (m) => {
    if (m.type() === 'error') console.log('[console.error]', m.text());
  });

  try {
    // 1) 首次開啟：Service Worker 下載所有資源，並實際在本機載入 AI 模型
    await page.goto(BASE);
    await expect(page.locator('#offline-text')).toHaveText('✓ 可以離線使用', { timeout: 90_000 });
    await page.screenshot({ path: 'test-results/01-home-ready.png' });

    await page.click('#offline');
    await expect(page.locator('#rows tr')).not.toHaveCount(0);
    const rows = await page.locator('#rows tr').allInnerTexts();
    console.log('離線資源清單：\n' + rows.join('\n'));
    expect(rows.some((r) => r.includes('pose_landmarker_lite.task') && r.includes('✓'))).toBe(true);
    expect(rows.some((r) => r.includes('vision_wasm_internal.wasm') && r.includes('✓'))).toBe(true);
    expect(rows.every((r) => r.trim().endsWith('✓'))).toBe(true);
    await page.screenshot({ path: 'test-results/02-offline-check.png', fullPage: true });

    // 2) 線上狀態：真實影像骨架辨識
    await page.goto(BASE + '#training');
    await waitForDetection(page, ['ok', 'partial']);
    const angles = JSON.parse((await page.locator('#stage').getAttribute('data-angles')) || 'null');
    console.log('線上辨識角度：', angles);
    expect(angles).not.toBeNull();
    expect(typeof angles.e).toBe('number');
    await page.screenshot({ path: 'test-results/03-training-portrait.png' });

    // 3) 人離開畫面（影片後 2 秒無人）→ 顯示提醒
    await waitForDetection(page, ['no-person']);
    await expect(page.locator('#banner')).toBeVisible({ timeout: 5_000 });
    await page.screenshot({ path: 'test-results/04-no-person.png' });

    // 4) 真正離線：關掉伺服器 + 瀏覽器離線模式，重新啟動 App
    await page.goto(BASE + '#home');
    await stopServer(server);
    await context.setOffline(true);
    await page.reload().catch((e) => console.log('reload error', e.message));
    console.log('SW controller after reload:', await page.evaluate(() => !!navigator.serviceWorker?.controller).catch((e) => e.message));
    await expect(page.locator('h1')).toHaveText('AI 籃球投籃教練');
    await expect(page.locator('#offline-text')).toHaveText('✓ 可以離線使用', { timeout: 60_000 });
    await expect(page.locator('#net')).toHaveText('目前離線');
    await page.screenshot({ path: 'test-results/05-offline-home.png' });

    // 5) 離線狀態下繼續 AI 分析
    await page.goto(BASE + '#training');
    await waitForDetection(page, ['ok', 'partial'], 15);
    const offAngles = JSON.parse((await page.locator('#stage').getAttribute('data-angles')) || 'null');
    console.log('離線辨識角度：', offAngles);
    expect(typeof offAngles.e).toBe('number');

    // 6) 橫向畫面
    await page.setViewportSize({ width: 844, height: 390 });
    await page.waitForTimeout(1500);
    await waitForDetection(page, ['ok', 'partial'], 20);
    await page.screenshot({ path: 'test-results/06-training-landscape-offline.png' });

    console.log('對外連線（非本機）請求：', external.length ? external : '無');
  } finally {
    if (server.exitCode === null) process.kill(-server.pid!, 'SIGTERM');
    await context.close();
  }
});
