import { test, expect, type Page } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { GOOD, shotSequence, SIZE } from './helpers/synthShot';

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

test('PWA 離線快取、骨架辨識、斷線重開後繼續分析，並離線保存訓練紀錄', async ({ browser }) => {
  const server = await startServer();
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, permissions: ['camera'], acceptDownloads: true });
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

    // 7) 第四階段（仍在離線狀態）：罰球 10 球測驗 → 偵測、評分、語音、存檔
    //    骨架序列是合成資料，只驗證流程；真實投籃的辨識準確度需要實拍影片測試
    await page.setViewportSize({ width: 390, height: 844 });
    const runDrill = async (params: object[], markMadeLast: boolean) => {
      await page.goto(BASE + '?e2e=1#train');
      await page.click('[data-drill="ft10"]');
      await waitForDetection(page, ['ok', 'partial', 'no-person'], 3);
      const seq = shotSequence(params as never);
      await page.evaluate(({ seq, W, H }) => (window as any).__coachTest.inject(seq, W, H), { seq, W: SIZE.W, H: SIZE.H });
      await expect(page.locator('#stage')).toHaveAttribute('data-shots', '10');
      await expect(page.locator('#stage')).toHaveAttribute('data-saved', '10', { timeout: 10_000 });
      if (markMadeLast) await page.click('#m-made');
      const log = await page.evaluate(() => (window as any).__coachTest.voiceLog());
      await page.screenshot({ path: 'test-results/07-drill-feedback.png' });
      await page.click('#end');
      await expect(page.locator('[data-testid="shot-count"]')).toHaveText('10');
      return log as { clip: string; skipped?: string }[];
    };
    const log1 = await runDrill(Array.from({ length: 10 }, () => ({ ...GOOD, noise: 3 })), true);
    console.log('語音紀錄（第一次測驗）：', log1.map((l) => l.clip + (l.skipped ? `(${l.skipped})` : '')).join(', '));
    expect(log1.some((l) => l.clip.startsWith('good_'))).toBe(true);
    await page.screenshot({ path: 'test-results/08-session-analysis.png', fullPage: true });

    const bad = { ...GOOD, dip: 10, followMs: 150, noise: 3 };
    const log2 = await runDrill(Array.from({ length: 10 }, () => bad), false);
    const fixes = log2.filter((l) => l.clip.startsWith('fix_'));
    console.log('語音紀錄（第二次測驗）：', log2.map((l) => l.clip + (l.skipped ? `(${l.skipped})` : '')).join(', '));
    // 同一個問題不會每球都唸：10 球同樣毛病，實際排入播放的改善語音少於 10 次
    expect(fixes.filter((l) => l.skipped !== 'same-issue').length).toBeLessThan(10);
    expect(fixes.some((l) => l.skipped === 'same-issue')).toBe(true);
    await expect(page.locator('text=與上次罰球 10 球測驗比較')).toBeVisible();
    await page.screenshot({ path: 'test-results/09-drill-comparison.png', fullPage: true });

    // 8) 離線重開 App，紀錄仍在；匯出 CSV
    await page.goto(BASE + '#history');
    await page.reload();
    await expect(page.locator('.session-row')).toHaveCount(2);
    await expect(page.locator('.progress h3')).toContainText('罰球 10 球測驗（2 次）');
    const dl = page.waitForEvent('download');
    await page.click('#csv');
    const csv = readFileSync(await (await dl).path(), 'utf8');
    expect(csv.trim().split('\n')).toHaveLength(21); // 標題 + 20 球
    await page.screenshot({ path: 'test-results/10-history.png', fullPage: true });

    console.log('對外連線（非本機）請求：', external.length ? external : '無');
  } finally {
    if (server.exitCode === null) process.kill(-server.pid!, 'SIGTERM');
    await context.close();
  }
});
