import { app } from '../app';
import { navigate } from '../router';
import { KIND_LABELS } from '../pwa/offlineReadiness';
import { offlineSummary } from './homeView';
import { el, $, fmtMB } from './dom';

export function renderOffline(root: HTMLElement) {
  const v = el('main', { class: 'screen page' }, `
    <header class="page-head"><button class="back" id="back">‹ 返回</button><h1>離線準備檢查</h1></header>
    <div class="status-card static"><span class="label">結果</span><span class="value" id="summary"></span></div>
    <button class="big" id="recheck">🔄 重新檢查</button>
    <ul class="checklist" id="steps"></ul>
    <h2>必要資源</h2>
    <table class="res"><thead><tr><th>類型</th><th>檔案</th><th>大小</th><th>狀態</th></tr></thead><tbody id="rows"></tbody></table>
    <p class="tip" id="storage"></p>
    <p class="tip">建議：第一次在有網路時開啟並看到「可以離線使用」，再到球場關閉網路使用。iPhone 請用 Safari「分享 → 加入主畫面」安裝。</p>
  `);
  root.appendChild(v);
  $(v, '#back').onclick = () => navigate('home');
  $(v, '#recheck').onclick = async () => {
    $(v, '#summary').textContent = '檢查中…';
    await app.refreshReadiness();
    if (app.readiness?.allCached) await app.loadModel();
  };

  const update = () => {
    const s = offlineSummary();
    const sum = $(v, '#summary');
    sum.textContent = s.text;
    sum.className = `value ${s.cls}`;
    const r = app.readiness;
    const step = (ok: boolean | null, text: string) =>
      `<li class="${ok === null ? 'pending' : ok ? 'ok' : 'bad'}">${ok === null ? '…' : ok ? '✓' : '✗'} ${text}</li>`;
    const byKind = (k: string) => {
      const list = r?.entries.filter((e) => e.kind === k) ?? [];
      return list.length > 0 && list.every((e) => e.cached && e.sizeOk);
    };
    $(v, '#steps').innerHTML = [
      step(r ? r.swSupported : null, '瀏覽器支援 Service Worker 與快取'),
      step(r ? r.swActive : null, 'Service Worker 已啟用' + (r?.version ? `（版本 ${r.version}）` : '')),
      step(r ? r.controlled : null, '目前頁面由 Service Worker 提供（離線可重新開啟）'),
      step(r ? byKind('html') && byKind('js') && byKind('css') : null, '已快取 HTML / JavaScript / CSS'),
      step(r ? byKind('wasm') && byKind('wasm-loader') : null, '已快取 MediaPipe WASM'),
      step(r ? byKind('model') : null, '已快取 Pose Landmarker Lite 模型'),
      step(
        r ? (r.entries.some((e) => e.kind === 'audio') ? byKind('audio') : null) : null,
        r?.entries.some((e) => e.kind === 'audio') ? '已快取語音音訊' : '語音音訊（第四階段加入，目前無此資源）',
      ),
      step(
        app.modelTest.status === 'idle' || app.modelTest.status === 'loading' ? null : app.modelTest.status === 'ok',
        `AI 模型本機載入測試：${app.modelTest.detail || '等待資源完成後自動執行'}`,
      ),
    ].join('');
    if (app.precacheError) $(v, '#steps').innerHTML += `<li class="bad">✗ ${app.precacheError}</li>`;
    if (r?.error) $(v, '#steps').innerHTML += `<li class="warn">ℹ ${r.error}</li>`;
    if (app.precache && app.precache.done < app.precache.total)
      $(v, '#steps').innerHTML += `<li class="pending">下載進度 ${app.precache.done}/${app.precache.total}</li>`;

    $(v, '#rows').innerHTML = (r?.entries ?? [])
      .map(
        (e) => `<tr class="${e.cached && e.sizeOk ? 'ok' : 'bad'}"><td>${KIND_LABELS[e.kind] ?? e.kind}</td>
        <td class="file">${e.url}</td><td>${fmtMB(e.size)}</td><td>${e.cached ? (e.sizeOk ? '✓' : '大小不符') : '✗ 未快取'}</td></tr>`,
      )
      .join('') || '<tr><td colspan="4">尚無清單</td></tr>';
    if (r?.storage) {
      $(v, '#storage').textContent = `本機儲存：已用 ${fmtMB(r.storage.usage)} / 可用 ${fmtMB(r.storage.quota)}；持久儲存：${
        r.storage.persisted ? '已啟用（系統不會自動清除）' : '未啟用（空間不足時瀏覽器可能清除，建議安裝到主畫面）'
      }`;
    }
  };
  update();
  return app.subscribe(update);
}
