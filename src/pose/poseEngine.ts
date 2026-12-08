import { FilesetResolver, PoseLandmarker, type NormalizedLandmark } from '@mediapipe/tasks-vision';
import type { DelegatePref } from '../settings';

/** 所有 AI 資源都從 App 自己的網址（Service Worker 快取）載入，不使用 CDN */
export const WASM_BASE = new URL('mediapipe/wasm', document.baseURI).href;
export const MODEL_URL = new URL('models/pose_landmarker_lite.task', document.baseURI).href;

export interface PoseFrame {
  landmarks: NormalizedLandmark[] | null;
  timestamp: number;
  inferenceMs: number;
}

export type LoadStage = 'wasm' | 'model' | 'init' | 'ready';

async function fetchWithProgress(url: string, onProgress?: (loaded: number, total: number) => void): Promise<Uint8Array> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`模型讀取失敗（HTTP ${res.status}）`);
  const total = Number(res.headers.get('content-length')) || 0;
  if (!res.body) return new Uint8Array(await res.arrayBuffer());
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let loaded = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    loaded += value.length;
    onProgress?.(loaded, total);
  }
  const out = new Uint8Array(loaded);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.length;
  }
  return out;
}

export class PoseEngine {
  private landmarker: PoseLandmarker | null = null;
  private loading: Promise<void> | null = null;
  private lastTs = -1;
  delegate: 'GPU' | 'CPU' | null = null;
  loadMs = 0;

  get ready(): boolean {
    return !!this.landmarker;
  }

  load(pref: DelegatePref, onStage?: (s: LoadStage, detail?: string) => void): Promise<void> {
    if (this.landmarker) return Promise.resolve();
    if (!this.loading) {
      this.loading = this.doLoad(pref, onStage).catch((e) => {
        this.loading = null;
        throw e;
      });
    }
    return this.loading;
  }

  private async doLoad(pref: DelegatePref, onStage?: (s: LoadStage, detail?: string) => void) {
    const t0 = performance.now();
    onStage?.('wasm');
    const fileset = await FilesetResolver.forVisionTasks(WASM_BASE);
    onStage?.('model');
    const model = await fetchWithProgress(MODEL_URL, (l, t) =>
      onStage?.('model', t ? `${Math.round((l / t) * 100)}%` : `${(l / 1e6).toFixed(1)} MB`),
    );
    onStage?.('init');
    const order: ('GPU' | 'CPU')[] = pref === 'CPU' ? ['CPU'] : pref === 'GPU' ? ['GPU', 'CPU'] : ['GPU', 'CPU'];
    let lastErr: unknown;
    for (const delegate of order) {
      try {
        this.landmarker = await PoseLandmarker.createFromOptions(fileset, {
          baseOptions: { modelAssetBuffer: model, delegate },
          runningMode: 'VIDEO',
          numPoses: 1,
          minPoseDetectionConfidence: 0.5,
          minPosePresenceConfidence: 0.5,
          minTrackingConfidence: 0.5,
        });
        this.delegate = delegate;
        break;
      } catch (e) {
        lastErr = e;
        console.warn(`[pose] ${delegate} 初始化失敗，改用下一種`, e);
      }
    }
    if (!this.landmarker) throw lastErr ?? new Error('Pose Landmarker 初始化失敗');
    this.loadMs = performance.now() - t0;
    onStage?.('ready', this.delegate ?? '');
  }

  detect(source: HTMLVideoElement): PoseFrame | null {
    if (!this.landmarker || source.readyState < 2) return null;
    let ts = performance.now();
    if (ts <= this.lastTs) ts = this.lastTs + 1; // VIDEO 模式時間戳必須遞增
    this.lastTs = ts;
    const t0 = performance.now();
    const result = this.landmarker.detectForVideo(source, ts);
    const inferenceMs = performance.now() - t0;
    return { landmarks: result.landmarks[0] ?? null, timestamp: ts, inferenceMs };
  }

  close(): void {
    this.landmarker?.close();
    this.landmarker = null;
    this.loading = null;
  }
}
