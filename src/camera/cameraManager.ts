import type { Facing, ResolutionKey } from '../settings';

export const RESOLUTIONS: Record<ResolutionKey, { width: number; height: number; label: string }> = {
  '480p': { width: 640, height: 480, label: '480p（省電）' },
  '720p': { width: 1280, height: 720, label: '720p（建議）' },
  '1080p': { width: 1920, height: 1080, label: '1080p（高畫質）' },
};

export type CameraPermission = 'unknown' | 'prompt' | 'granted' | 'denied' | 'unsupported' | 'insecure';

export interface CameraInfo {
  width: number;
  height: number;
  frameRate?: number;
  facing: Facing | 'unknown';
  label: string;
  deviceCount: number;
}

export class CameraError extends Error {
  constructor(public code: string, message: string) {
    super(message);
  }
}

function describeError(err: unknown): CameraError {
  const name = (err as { name?: string })?.name ?? '';
  switch (name) {
    case 'NotAllowedError':
    case 'SecurityError':
      return new CameraError('denied', '攝影機權限被拒絕。請到瀏覽器或系統設定允許此網站使用相機，然後重新整理。');
    case 'NotFoundError':
    case 'OverconstrainedError':
      return new CameraError('notfound', '找不到符合條件的攝影機。請嘗試切換鏡頭或降低解析度。');
    case 'NotReadableError':
    case 'AbortError':
      return new CameraError('busy', '攝影機正被其他 App 使用或無法讀取。請關閉其他相機 App 後再試。');
    default:
      return new CameraError('unknown', `攝影機啟動失敗：${(err as Error)?.message ?? String(err)}`);
  }
}

export class CameraManager {
  stream: MediaStream | null = null;
  facing: Facing = 'environment';
  resolution: ResolutionKey = '720p';
  onEnded: (() => void) | null = null;

  constructor(public video: HTMLVideoElement) {
    video.muted = true;
    video.playsInline = true;
    video.setAttribute('playsinline', '');
    video.setAttribute('muted', '');
  }

  static isSupported(): boolean {
    return !!navigator.mediaDevices?.getUserMedia;
  }

  static async queryPermission(): Promise<CameraPermission> {
    if (!window.isSecureContext) return 'insecure';
    if (!CameraManager.isSupported()) return 'unsupported';
    try {
      const st = await navigator.permissions.query({ name: 'camera' as PermissionName });
      return st.state as CameraPermission;
    } catch {
      return 'unknown'; // 部分瀏覽器（舊版 Safari/Firefox）不支援查詢相機權限
    }
  }

  get active(): boolean {
    return !!this.stream && this.stream.getVideoTracks().some((t) => t.readyState === 'live');
  }

  async start(facing: Facing, resolution: ResolutionKey): Promise<CameraInfo> {
    if (!window.isSecureContext) {
      throw new CameraError('insecure', '相機只能在 HTTPS 或 localhost 下使用。請使用 HTTPS 網址開啟本 App。');
    }
    if (!CameraManager.isSupported()) {
      throw new CameraError('unsupported', '此瀏覽器不支援攝影機存取（getUserMedia）。');
    }
    this.stop();
    this.facing = facing;
    this.resolution = resolution;
    const r = RESOLUTIONS[resolution];
    const constraints: MediaStreamConstraints = {
      audio: false,
      video: {
        facingMode: { ideal: facing },
        width: { ideal: r.width },
        height: { ideal: r.height },
        frameRate: { ideal: 30, max: 30 },
      },
    };
    try {
      this.stream = await navigator.mediaDevices.getUserMedia(constraints);
    } catch (err) {
      // 退而求其次：不限定解析度
      if ((err as { name?: string })?.name === 'OverconstrainedError') {
        this.stream = await navigator.mediaDevices
          .getUserMedia({ audio: false, video: { facingMode: { ideal: facing } } })
          .catch((e) => {
            throw describeError(e);
          });
      } else {
        throw describeError(err);
      }
    }

    // 若要求後鏡頭但瀏覽器給了前鏡頭（某些 Android），依名稱改選後鏡頭
    let track = this.stream.getVideoTracks()[0];
    const devices = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput');
    const got = track.getSettings().facingMode;
    if (facing === 'environment' && got === 'user' && devices.length > 1) {
      const back = devices.find((d) => /back|rear|environment|後/i.test(d.label));
      if (back) {
        this.stop();
        this.stream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: { deviceId: { exact: back.deviceId }, width: { ideal: r.width }, height: { ideal: r.height } },
        });
        track = this.stream.getVideoTracks()[0];
      }
    }
    track.addEventListener('ended', () => this.onEnded?.());

    this.video.srcObject = this.stream;
    await this.video.play().catch(() => undefined);
    await new Promise<void>((resolve) => {
      if (this.video.videoWidth > 0) return resolve();
      this.video.addEventListener('loadedmetadata', () => resolve(), { once: true });
    });

    const s = track.getSettings();
    return {
      width: this.video.videoWidth,
      height: this.video.videoHeight,
      frameRate: s.frameRate,
      facing: (s.facingMode as Facing) ?? (facing === 'environment' && devices.length <= 1 ? 'unknown' : facing),
      label: track.label,
      deviceCount: devices.length,
    };
  }

  stop(): void {
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    this.video.srcObject = null;
  }
}
