// 將 MediaPipe WASM 與 Pose Landmarker Lite 模型放到 public/，
// 讓它們跟著 App 一起部署、被 Service Worker 快取，執行時不依賴 CDN。
import { copyFileSync, existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const wasmSrc = join(root, 'node_modules/@mediapipe/tasks-vision/wasm');
const wasmDst = join(root, 'public/mediapipe/wasm');
mkdirSync(wasmDst, { recursive: true });
// FilesetResolver.forVisionTasks(basePath) 預設（非 ES module）只用這兩個檔案
for (const f of ['vision_wasm_internal.js', 'vision_wasm_internal.wasm']) {
  copyFileSync(join(wasmSrc, f), join(wasmDst, f));
}
console.log('[assets] MediaPipe WASM 已複製到 public/mediapipe/wasm');

// 模型只在開發/建置時下載一次，之後存放在專案內（public/models），執行時不連網
const MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/latest/pose_landmarker_lite.task';
const modelPath = join(root, 'public/models/pose_landmarker_lite.task');
if (!existsSync(modelPath) || statSync(modelPath).size < 1_000_000) {
  mkdirSync(dirname(modelPath), { recursive: true });
  console.log('[assets] 下載 Pose Landmarker Lite 模型（僅建置時一次）…');
  const res = await fetch(MODEL_URL);
  if (!res.ok) throw new Error(`模型下載失敗：HTTP ${res.status}`);
  writeFileSync(modelPath, Buffer.from(await res.arrayBuffer()));
}
console.log(`[assets] 模型就緒：${(statSync(modelPath).size / 1e6).toFixed(2)} MB`);
