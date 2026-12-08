import { loadSettings, saveSettings, type Settings } from './settings';
import { PoseEngine, type LoadStage } from './pose/poseEngine';
import { VoiceCoach } from './coach/voiceCoach';
import { checkOfflineReadiness, type ReadinessReport } from './pwa/offlineReadiness';

export type ModelTest = { status: 'idle' | 'loading' | 'ok' | 'fail'; detail: string };

type Listener = () => void;

/** 全 App 共用狀態 */
class AppState {
  settings: Settings = loadSettings();
  engine = new PoseEngine();
  voice = new VoiceCoach();
  readiness: ReadinessReport | null = null;
  precache: { done: number; total: number } | null = null;
  precacheError: string | null = null;
  modelTest: ModelTest = { status: 'idle', detail: '' };
  updateReady = false;
  online = navigator.onLine;
  private listeners = new Set<Listener>();

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
  emit() {
    this.listeners.forEach((fn) => fn());
  }

  updateSettings(patch: Partial<Settings>) {
    this.settings = { ...this.settings, ...patch };
    saveSettings(this.settings);
    this.emit();
  }

  /** 「可以離線使用」的唯一判斷：所有檔案已完整快取 + 頁面受 SW 控制 + AI 模型確實能從本機載入 */
  get offlineReady(): boolean {
    return !!this.readiness?.allCached && !!this.readiness?.controlled && this.modelTest.status === 'ok';
  }

  async refreshReadiness() {
    this.readiness = await checkOfflineReadiness();
    this.emit();
  }

  async loadModel(): Promise<void> {
    if (this.engine.ready) {
      this.modelTest = { status: 'ok', detail: `已載入（${this.engine.delegate}）` };
      this.emit();
      return;
    }
    const stageText: Record<LoadStage, string> = {
      wasm: '載入 MediaPipe WASM…',
      model: '讀取 Pose 模型…',
      init: '初始化 AI 推論…',
      ready: '完成',
    };
    this.modelTest = { status: 'loading', detail: stageText.wasm };
    this.emit();
    try {
      await this.engine.load(this.settings.delegate, (s, d) => {
        this.modelTest = { status: 'loading', detail: `${stageText[s]} ${d ?? ''}` };
        this.emit();
      });
      this.modelTest = {
        status: 'ok',
        detail: `已在本機載入（${this.engine.delegate}，${Math.round(this.engine.loadMs)} ms）`,
      };
    } catch (e) {
      this.modelTest = { status: 'fail', detail: `載入失敗：${(e as Error).message}` };
    }
    this.emit();
  }
}

export const app = new AppState();
