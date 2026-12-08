import './style.css';
import { app } from './app';
import { registerServiceWorker, requestPersistentStorage } from './pwa/offlineReadiness';
import { renderHome } from './ui/homeView';
import { renderOffline } from './ui/offlineView';
import { renderSettings } from './ui/settingsView';
import { renderHistory } from './ui/historyView';
import { renderTraining } from './ui/trainingView';
import { toast } from './ui/dom';

import { parseHash, type Route } from './router';
import { renderTrainPicker } from './ui/trainPickerView';
import { renderSession } from './ui/sessionView';

type Cleanup = (() => void) | void;

const root = document.getElementById('app')!;
let cleanup: Cleanup;

function render() {
  const { route, params } = parseHash();
  if (typeof cleanup === 'function') cleanup();
  root.innerHTML = '';
  document.getElementById('toast')?.classList.remove('show');
  const views: Record<Route, (r: HTMLElement, p: URLSearchParams) => Cleanup> = {
    home: renderHome,
    train: renderTrainPicker,
    session: renderSession,
    training: renderTraining,
    history: renderHistory,
    settings: renderSettings,
    offline: renderOffline,
  };
  cleanup = (views[route] ?? renderHome)(root, params);
  window.scrollTo(0, 0);
}

window.addEventListener('hashchange', render);
window.addEventListener('online', () => { app.online = true; app.emit(); });
window.addEventListener('offline', () => { app.online = false; app.emit(); });

registerServiceWorker(async (msg) => {
  switch (msg.type) {
    case 'precache-progress':
      app.precache = { done: msg.done as number, total: msg.total as number };
      app.emit();
      break;
    case 'precache-error':
      app.precacheError = String(msg.message);
      app.emit();
      break;
    case 'sw-activated':
    case 'controllerchange':
      app.precacheError = null;
      await app.refreshReadiness();
      if (app.readiness?.allCached && app.modelTest.status !== 'ok') void app.loadModel();
      if (msg.type === 'controllerchange' && app.modelTest.status === 'ok') {
        app.updateReady = true;
        toast('App 已更新，重新開啟即可使用新版');
      }
      break;
  }
});

async function boot() {
  render();
  void requestPersistentStorage();
  await app.refreshReadiness();
  // 資源都在本機時，於首頁先把 AI 模型載入一次，確認離線推論可用（也讓開始訓練更快）
  if (app.readiness?.allCached) void app.loadModel();
}
void boot();
