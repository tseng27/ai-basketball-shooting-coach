/** 離線準備檢查：逐一確認 Service Worker 清單上的每個檔案都已完整存在本機快取 */

export interface ManifestEntry {
  url: string;
  size: number;
  hash: string;
  kind: string;
}

export interface EntryCheck extends ManifestEntry {
  cached: boolean;
  sizeOk: boolean;
}

export interface ReadinessReport {
  checkedAt: number;
  swSupported: boolean;
  swActive: boolean;
  controlled: boolean;
  version: string | null;
  entries: EntryCheck[];
  allCached: boolean;
  totalBytes: number;
  cachedBytes: number;
  storage?: { usage: number; quota: number; persisted: boolean };
  error?: string;
}

export const KIND_LABELS: Record<string, string> = {
  html: '主頁面',
  js: 'JavaScript',
  css: 'CSS 樣式',
  'wasm-loader': 'MediaPipe WASM 載入器',
  wasm: 'MediaPipe WASM',
  model: 'Pose Landmarker Lite 模型',
  manifest: 'PWA Manifest',
  icon: '圖示',
  audio: '語音教練音訊',
  other: '其他',
};

export function registerServiceWorker(
  onMessage: (msg: { type: string; [k: string]: unknown }) => void,
): void {
  if (!('serviceWorker' in navigator)) return;
  navigator.serviceWorker.addEventListener('message', (e) => onMessage(e.data));
  navigator.serviceWorker.addEventListener('controllerchange', () => onMessage({ type: 'controllerchange' }));
  if (import.meta.env.DEV) return; // 開發模式不註冊，避免快取干擾熱更新
  navigator.serviceWorker.register('./sw.js', { scope: './' }).catch((err) => {
    onMessage({ type: 'precache-error', message: `Service Worker 註冊失敗：${err?.message ?? err}` });
  });
}

async function askManifest(sw: ServiceWorker): Promise<{ version: string; cacheName: string; scope: string; entries: ManifestEntry[] }> {
  return new Promise((resolve, reject) => {
    const ch = new MessageChannel();
    const t = setTimeout(() => reject(new Error('Service Worker 無回應')), 4000);
    ch.port1.onmessage = (e) => {
      clearTimeout(t);
      resolve(e.data);
    };
    sw.postMessage({ type: 'get-manifest' }, [ch.port2]);
  });
}

export async function checkOfflineReadiness(): Promise<ReadinessReport> {
  const report: ReadinessReport = {
    checkedAt: Date.now(),
    swSupported: 'serviceWorker' in navigator && 'caches' in window,
    swActive: false,
    controlled: false,
    version: null,
    entries: [],
    allCached: false,
    totalBytes: 0,
    cachedBytes: 0,
  };
  try {
    if (navigator.storage?.estimate) {
      const est = await navigator.storage.estimate();
      const persisted = (await navigator.storage.persisted?.()) ?? false;
      report.storage = { usage: est.usage ?? 0, quota: est.quota ?? 0, persisted };
    }
  } catch {
    /* 部分瀏覽器不提供 */
  }
  if (!report.swSupported) {
    report.error = '此瀏覽器不支援 Service Worker，無法離線使用。';
    return report;
  }
  if (import.meta.env.DEV) {
    report.error = '開發模式（npm run dev）不啟用離線功能，請用 npm run build 後的版本測試。';
    return report;
  }
  const reg = await navigator.serviceWorker.getRegistration();
  const sw = reg?.active;
  report.controlled = !!navigator.serviceWorker.controller;
  if (!sw) {
    report.error = reg?.installing || reg?.waiting ? '離線資源下載中…' : 'Service Worker 尚未啟用。';
    return report;
  }
  report.swActive = true;
  try {
    const m = await askManifest(sw);
    report.version = m.version;
    const cache = await caches.open(m.cacheName);
    for (const e of m.entries) {
      const res = await cache.match(new URL(e.url, m.scope).href, { ignoreVary: true });
      let size = -1;
      if (res) size = (await res.blob()).size;
      const check: EntryCheck = { ...e, cached: !!res, sizeOk: size === e.size };
      report.entries.push(check);
      report.totalBytes += e.size;
      if (check.cached && check.sizeOk) report.cachedBytes += e.size;
    }
    const kinds = new Set(report.entries.map((e) => e.kind));
    const requiredKinds = ['html', 'js', 'css', 'wasm', 'wasm-loader', 'model', 'manifest', 'audio'];
    const missingKind = requiredKinds.filter((k) => !kinds.has(k));
    if (missingKind.length) report.error = `清單缺少必要資源類型：${missingKind.join(', ')}`;
    report.allCached = !missingKind.length && report.entries.length > 0 && report.entries.every((e) => e.cached && e.sizeOk);
  } catch (err) {
    report.error = (err as Error).message;
  }
  return report;
}

export async function requestPersistentStorage(): Promise<boolean> {
  try {
    return (await navigator.storage?.persist?.()) ?? false;
  } catch {
    return false;
  }
}
