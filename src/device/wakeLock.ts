export type WakeLockStatus = 'active' | 'released' | 'unsupported' | 'error';

/** Screen Wake Lock：訓練中防止螢幕休眠，切回前景時自動重新取得 */
export class ScreenWakeLock {
  private sentinel: WakeLockSentinel | null = null;
  private wanted = false;
  status: WakeLockStatus = 'released';
  onChange: ((s: WakeLockStatus) => void) | null = null;

  constructor() {
    document.addEventListener('visibilitychange', () => {
      if (this.wanted && document.visibilityState === 'visible') void this.acquire();
    });
  }

  static isSupported(): boolean {
    return 'wakeLock' in navigator;
  }

  private set(s: WakeLockStatus) {
    this.status = s;
    this.onChange?.(s);
  }

  async acquire(): Promise<WakeLockStatus> {
    this.wanted = true;
    if (!ScreenWakeLock.isSupported()) {
      this.set('unsupported');
      return this.status;
    }
    try {
      this.sentinel = await navigator.wakeLock.request('screen');
      this.sentinel.addEventListener('release', () => {
        if (this.status === 'active') this.set('released');
      });
      this.set('active');
    } catch {
      this.set('error');
    }
    return this.status;
  }

  async release(): Promise<void> {
    this.wanted = false;
    await this.sentinel?.release().catch(() => undefined);
    this.sentinel = null;
    this.set('released');
  }
}
