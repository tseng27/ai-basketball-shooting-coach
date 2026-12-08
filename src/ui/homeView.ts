import { app } from '../app';
import { navigate } from '../router';
import { CameraManager, type CameraPermission } from '../camera/cameraManager';
import { el, $ } from './dom';

const PERM_TEXT: Record<CameraPermission, string> = {
  unknown: '開始訓練時詢問',
  prompt: '尚未允許（開始訓練時會詢問）',
  granted: '已允許',
  denied: '已拒絕：請到瀏覽器設定允許相機',
  unsupported: '此瀏覽器不支援相機',
  insecure: '需要 HTTPS 網址才能使用相機',
};

export function offlineSummary(): { cls: string; text: string } {
  if (app.offlineReady) return { cls: 'ok', text: '✓ 可以離線使用' };
  if (app.precacheError) return { cls: 'bad', text: `✗ 離線資源下載失敗` };
  const r = app.readiness;
  if (r?.error && !app.precache) return { cls: 'warn', text: `尚未就緒：${r.error}` };
  if (app.precache && app.precache.done < app.precache.total)
    return { cls: 'warn', text: `離線資源下載中 ${app.precache.done}/${app.precache.total}` };
  if (r?.allCached && app.modelTest.status === 'loading') return { cls: 'warn', text: 'AI 模型本機載入測試中…' };
  if (r?.allCached && app.modelTest.status === 'fail') return { cls: 'bad', text: '✗ AI 模型無法在本機載入' };
  if (r && !r.allCached && r.entries.length) {
    const ok = r.entries.filter((e) => e.cached && e.sizeOk).length;
    return { cls: 'warn', text: `尚未完成：${ok}/${r.entries.length} 個檔案` };
  }
  return { cls: 'warn', text: '檢查中…' };
}

export function renderHome(root: HTMLElement) {
  const v = el('main', { class: 'screen home' }, `
    <header class="home-head">
      <img src="./icons/icon-192.png" alt="" width="64" height="64" />
      <div>
        <h1>AI 籃球投籃教練</h1>
        <p class="sub">戶外離線・手機本機 AI 分析</p>
      </div>
    </header>
    <button class="big primary" id="start">🏀 開始訓練</button>
    <div class="grid2">
      <button class="big" id="history">📋 歷史紀錄</button>
      <button class="big" id="settings">⚙️ 設定</button>
    </div>
    <button class="status-card" id="offline">
      <span class="label">離線狀態</span>
      <span class="value" id="offline-text"></span>
      <span class="net" id="net"></span>
    </button>
    <section class="info">
      <div><span>相機權限</span><b id="perm">檢查中…</b></div>
      <div><span>AI 模型</span><b id="model"></b></div>
      <div><span>功能</span><b>骨架辨識・投籃偵測・AI 教練・訓練紀錄</b></div>
    </section>
    <p class="tip">拍攝建議：手機橫放固定在三腳架，從身體<b>側面</b>拍攝，讓頭到腳踝完整入鏡。</p>
  `);
  root.appendChild(v);
  $(v, '#start').onclick = () => navigate('train');
  $(v, '#history').onclick = () => navigate('history');
  $(v, '#settings').onclick = () => navigate('settings');
  $(v, '#offline').onclick = () => navigate('offline');

  const update = () => {
    const s = offlineSummary();
    const t = $(v, '#offline-text');
    t.textContent = s.text;
    t.className = `value ${s.cls}`;
    $(v, '#net').textContent = app.online ? '目前有網路' : '目前離線';
    $(v, '#model').textContent =
      app.modelTest.status === 'idle' ? '尚未載入' : app.modelTest.detail;
  };
  update();
  void CameraManager.queryPermission().then((p) => ($(v, '#perm').textContent = PERM_TEXT[p]));
  return app.subscribe(update);
}
