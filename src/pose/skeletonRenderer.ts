import type { NormalizedLandmark } from '@mediapipe/tasks-vision';
import { BONES, SIDE_JOINTS, TRACKED_JOINTS } from './landmarks';
import { MIN_CONFIDENCE, type BodyAngles, type JointAngle } from './angles';

const colorFor = (v: number) => (v >= 0.75 ? '#00FF66' : v >= MIN_CONFIDENCE ? '#FFE600' : '#FF3B30');

/** 在與影片同尺寸的 Canvas 上畫骨架、關節點、角度與信心度 */
export class SkeletonRenderer {
  private ctx: CanvasRenderingContext2D;
  showConfidence = true;
  mirrored = false;

  constructor(public canvas: HTMLCanvasElement) {
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D 不支援');
    this.ctx = ctx;
  }

  resize(w: number, h: number) {
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
  }

  clear() {
    this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
  }

  draw(lm: NormalizedLandmark[], angles: BodyAngles | null) {
    const { ctx, canvas } = this;
    const W = canvas.width, H = canvas.height;
    // 依「實際顯示大小」縮放線寬與字級，讓手機直立小畫面也看得清楚
    const s = W / (canvas.clientWidth || W);
    this.clear();
    const px = (p: NormalizedLandmark) => [p.x * W, p.y * H] as const;
    const v = (p: NormalizedLandmark) => p.visibility ?? 0;

    ctx.lineCap = 'round';
    for (const [a, b] of BONES) {
      const pa = lm[a], pb = lm[b];
      if (!pa || !pb) continue;
      const c = Math.min(v(pa), v(pb));
      ctx.globalAlpha = c < MIN_CONFIDENCE ? 0.35 : 1;
      ctx.strokeStyle = '#000';
      ctx.lineWidth = 7 * s;
      ctx.beginPath(); ctx.moveTo(...px(pa)); ctx.lineTo(...px(pb)); ctx.stroke();
      ctx.strokeStyle = colorFor(c);
      ctx.lineWidth = 4 * s;
      ctx.beginPath(); ctx.moveTo(...px(pa)); ctx.lineTo(...px(pb)); ctx.stroke();
    }
    ctx.globalAlpha = 1;
    const active = angles ? new Set(Object.values(SIDE_JOINTS[angles.side])) : new Set<number>();
    for (const i of TRACKED_JOINTS) {
      const p = lm[i];
      if (!p) continue;
      const [x, y] = px(p);
      const r = (active.has(i) ? 7 : 5) * s;
      ctx.globalAlpha = v(p) < MIN_CONFIDENCE ? 0.4 : 1;
      ctx.fillStyle = '#000';
      ctx.beginPath(); ctx.arc(x, y, r + 2 * s, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = active.has(i) ? '#FFFFFF' : colorFor(v(p));
      ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
      if (this.showConfidence && active.has(i)) {
        this.label(`${Math.round(v(p) * 100)}%`, x + 8 * s, y + 20 * s, 12 * s, colorFor(v(p)));
      }
    }
    ctx.globalAlpha = 1;

    if (angles) {
      const j = SIDE_JOINTS[angles.side];
      const put = (idx: number, name: string, a: JointAngle, dy: number) => {
        const p = lm[idx];
        if (!p || a.degrees === null) return;
        const [x, y] = px(p);
        this.label(`${name} ${Math.round(a.degrees)}°`, x + 10 * s, y + dy * s, 20 * s, '#FFE600');
      };
      put(j.elbow, '肘', angles.elbow, -12);
      put(j.knee, '膝', angles.knee, -12);
      put(j.shoulder, '肩', angles.shoulder, -36); // 肩、肘常很靠近，肩的標籤放高一點避免重疊
    }
  }

  /** 黑色描邊的大字，戶外陽光下也看得清楚；鏡像時把文字轉回正向 */
  private label(text: string, x: number, y: number, size: number, color: string) {
    const { ctx } = this;
    ctx.save();
    if (this.mirrored) {
      ctx.translate(x, y);
      ctx.scale(-1, 1);
      ctx.translate(-x, -y);
    }
    ctx.font = `800 ${Math.round(size)}px system-ui, -apple-system, "PingFang TC", "Noto Sans TC", sans-serif`;
    ctx.lineJoin = 'round';
    ctx.lineWidth = Math.max(4, size / 4);
    ctx.strokeStyle = '#000';
    ctx.strokeText(text, x, y);
    ctx.fillStyle = color;
    ctx.fillText(text, x, y);
    ctx.restore();
  }
}
