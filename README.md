# AI 籃球投籃教練（AI Basketball Shooting Coach）

手機戶外使用、**沒有網路也能運作**的 AI 投籃動作分析 PWA。
所有 AI 推論（MediaPipe Pose Landmarker Lite）都在裝置本機執行，模型與 WASM 隨 App 部署並由 Service Worker 快取，執行時不依賴 CDN。

目前進度：第一階段（PWA、攝影機、離線模型、骨架辨識）＋第四階段（AI 教練、訓練紀錄），以及第四階段需要的投籃事件偵測（第二階段核心）。第三階段的自動錄影尚未製作。

線上版：https://tseng27.github.io/ai-basketball-shooting-coach/

## 開發

```bash
npm install
npm run dev        # 開發模式（不啟用 Service Worker）
npm run build      # 型別檢查 + 建置 + 產生 dist/sw.js
npm run preview    # 以正式版本在 http://localhost:4173 測試（可離線）
```

`npm run build` / `npm run dev` 前會自動執行 `prepare-assets`：
- 從 `node_modules/@mediapipe/tasks-vision/wasm` 複製 WASM 到 `public/mediapipe/wasm/`
- 確認 `public/models/pose_landmarker_lite.task` 存在（專案已內附；若缺少才在建置時下載一次）

## 測試

```bash
./scripts/make-fake-video.sh   # 由真人照片產生假攝影機影片（需要 ffmpeg）
npm run build
npx playwright test            # 需要已安裝 Google Chrome
```

自動測試會：
1. 首次開啟 → 等待 Service Worker 下載全部資源並在本機載入 AI 模型 → 顯示「可以離線使用」
2. 檢查離線清單中每個檔案（JS、CSS、WASM、模型…）都已完整快取（比對檔案大小）
3. 用 Chrome 假攝影機播放真人影像，確認骨架辨識與手肘／膝蓋／肩膀角度
4. 畫面無人時顯示「未偵測到人體」提醒
5. **關閉伺服器＋瀏覽器離線**，重新整理後 App 仍可啟動、仍顯示可以離線使用、仍可辨識骨架
6. 檢查整個過程沒有任何對外（非本機）網路請求

## 手機上使用

相機與 Service Worker 都需要 **HTTPS**。請部署到 HTTPS 網址（例如 GitHub Pages、Netlify、Cloudflare Pages），`base` 已設為相對路徑，可放在子目錄。

1. 有網路時用手機開啟網址，等首頁顯示「✓ 可以離線使用」
2. 加入主畫面（iPhone：Safari 分享 → 加入主畫面；Android：Chrome 選單 → 安裝應用程式）
3. 到球場後即可在無網路下開啟使用

## 結構

| 檔案 | 說明 |
|---|---|
| `src/camera/cameraManager.ts` | 攝影機：後鏡頭優先、前後切換、解析度、權限與錯誤訊息 |
| `src/device/wakeLock.ts` | Screen Wake Lock 與不支援時提示 |
| `src/pose/poseEngine.ts` | MediaPipe Pose Landmarker Lite（本機 WASM＋模型，GPU 失敗自動改 CPU） |
| `src/pose/angles.ts` | 手肘／膝蓋／肩膀角度（像素座標計算，信心度 < 0.5 不輸出） |
| `src/pose/skeletonRenderer.ts` | Canvas 骨架、關節、角度、信心度 |
| `src/pose/frameStatus.ts` | 人體在畫面狀態、部位超出、影像亮度／對比 |
| `src/pwa/offlineReadiness.ts` | 離線準備檢查（逐檔比對快取） |
| `src/analysis/shotDetector.ts` | 投籃事件狀態機（預備→舉球→伸展→出手→跟隨→結束），冷卻時間避免重複計數 |
| `src/coach/coachRules.ts` | 本機規則引擎：指標參考區間、評分、先優點後改善、個人基準 |
| `src/coach/voiceCoach.ts` | 本機語音檔播放，同一問題不連續重複 |
| `src/data/trainingDatabase.ts` | IndexedDB：訓練、每球數據、查詢、刪除、CSV/JSON 匯出 |
| `scripts/generate-voice.py` | 用 Piper 離線 TTS 產生 `public/audio/*.mp3`（可換成自己錄的聲音） |
| `sw/sw-template.js` | Service Worker 範本；建置時由 `vite.config.ts` 填入完整檔案清單 |

## 關於分析的限制

- 只分析人體骨架，不辨識球、不判斷進球；命中由使用者每球手動標記。
- 指標參考區間是常見投籃教學原則整理的一般參考值，不是醫學或科學標準；標記 3 球以上「好球」後改用個人基準。
- `tests/helpers/synthShot.ts` 產生的是合成骨架，只用來驗證狀態機與存檔流程，不代表真實投籃的辨識準確度。
- 語音檔由 Piper 中文模型 zh_CN-huayan 產生（大陸口音；模型授權標示為 Unknown，僅建議個人使用，可替換成自己錄音）。
