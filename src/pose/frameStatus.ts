import type { NormalizedLandmark } from '@mediapipe/tasks-vision';
import { JOINT_NAMES, SIDE_JOINTS, type Side } from './landmarks';
import { MIN_CONFIDENCE } from './angles';

export type DetectionState = 'no-person' | 'partial' | 'ok';

export interface DetectionStatus {
  state: DetectionState;
  missing: string[]; // 信心度不足或超出畫面的關節名稱
}

/** 判斷人體是否在畫面中、拍攝側六個主要關節是否完整 */
export function evaluateDetection(lm: NormalizedLandmark[] | null, side: Side): DetectionStatus {
  if (!lm) return { state: 'no-person', missing: [] };
  const missing: string[] = [];
  for (const idx of Object.values(SIDE_JOINTS[side])) {
    const p = lm[idx];
    const inFrame = p && p.x >= 0 && p.x <= 1 && p.y >= 0 && p.y <= 1;
    if (!p || !inFrame || (p.visibility ?? 0) < MIN_CONFIDENCE) missing.push(JOINT_NAMES[idx]);
  }
  return { state: missing.length ? 'partial' : 'ok', missing };
}

export interface ImageQuality {
  brightness: number; // 0~255 平均亮度
  contrast: number; // 亮度標準差
  verdict: 'good' | 'dark' | 'bright' | 'flat';
}

/** 以 48x27 縮圖量測影像亮度與對比，判斷是否過暗、逆光或過曝 */
export class ImageQualityMeter {
  private c = document.createElement('canvas');
  private ctx = this.c.getContext('2d', { willReadFrequently: true })!;
  constructor() {
    this.c.width = 48;
    this.c.height = 27;
  }
  measure(video: HTMLVideoElement): ImageQuality | null {
    if (video.readyState < 2) return null;
    this.ctx.drawImage(video, 0, 0, this.c.width, this.c.height);
    const d = this.ctx.getImageData(0, 0, this.c.width, this.c.height).data;
    let sum = 0, sum2 = 0;
    const n = d.length / 4;
    for (let i = 0; i < d.length; i += 4) {
      const y = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
      sum += y;
      sum2 += y * y;
    }
    const brightness = sum / n;
    const contrast = Math.sqrt(Math.max(0, sum2 / n - brightness * brightness));
    const verdict = brightness < 45 ? 'dark' : brightness > 220 ? 'bright' : contrast < 12 ? 'flat' : 'good';
    return { brightness, contrast, verdict };
  }
}
