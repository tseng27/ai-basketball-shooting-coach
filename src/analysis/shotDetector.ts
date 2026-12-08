import type { NormalizedLandmark } from '@mediapipe/tasks-vision';
import { angleAt, MIN_CONFIDENCE } from '../pose/angles';
import { LM, SIDE_JOINTS, type Side } from '../pose/landmarks';
import type { ShotMetrics, ShotPhaseTimes } from './shotMetrics';

/**
 * 投籃事件偵測（只用人體骨架，不辨識球）
 *
 * 狀態機：IDLE → READY(預備) → LIFT(舉球) → EXTEND(手臂伸展) → RELEASE(疑似出手)
 *        → FOLLOW(跟隨動作) → END(動作結束) → COOLDOWN → IDLE
 * - 每個狀態有逾時，動作不完整就放棄，不計數
 * - 一球結束後有冷卻時間，而且手腕必須回到肩膀以下才能開始下一球，避免重複計數
 */

export type ShotState = 'idle' | 'ready' | 'lift' | 'extend' | 'follow' | 'cooldown';

export const STATE_LABELS: Record<ShotState, string> = {
  idle: '等待預備姿勢',
  ready: '預備姿勢',
  lift: '舉球',
  extend: '手臂伸展',
  follow: '跟隨動作',
  cooldown: '動作結束',
};

export interface PoseSample {
  t: number; // 毫秒
  lm: NormalizedLandmark[];
  side: Side;
  width: number;
  height: number;
}

export interface ShotEvent {
  phases: ShotPhaseTimes;
  metrics: ShotMetrics;
  side: Side;
  /** 用於這球分析的影格數 */
  frames: number;
}

export interface DetectorConfig {
  cooldownMs: number;
  liftTimeoutMs: number;
  extendTimeoutMs: number;
  followMaxMs: number;
  lostTimeoutMs: number;
  releaseElbowMin: number;
}

export const DEFAULT_CONFIG: DetectorConfig = {
  cooldownMs: 1000,
  liftTimeoutMs: 1500,
  extendTimeoutMs: 1000,
  followMaxMs: 2500,
  lostTimeoutMs: 600,
  releaseElbowMin: 135,
};

interface Frame {
  t: number;
  valid: boolean;
  wristUp: number; // (肩 y - 腕 y) / 軀幹長；> 0 表示手腕高於肩膀
  aboveHead: boolean;
  elbow: number | null;
  knee: number | null;
  shoulder: number | null;
  forearmTilt: number | null;
  trunkLean: number | null;
  hipX: number; // 像素
  torso: number; // 像素
}

const vis = (p?: NormalizedLandmark) => (p ? (p.visibility ?? 0) : 0);

function toFrame(s: PoseSample): Frame {
  const j = SIDE_JOINTS[s.side];
  const { lm, width: W, height: H } = s;
  const sh = lm[j.shoulder], el = lm[j.elbow], wr = lm[j.wrist], hip = lm[j.hip], kn = lm[j.knee], an = lm[j.ankle];
  const nose = lm[LM.nose];
  const valid = [sh, el, wr, hip].every((p) => vis(p) >= MIN_CONFIDENCE);
  const torso = sh && hip ? Math.hypot((sh.x - hip.x) * W, (sh.y - hip.y) * H) : 0;
  const ok3 = (a?: NormalizedLandmark, b?: NormalizedLandmark, c?: NormalizedLandmark) =>
    !!a && !!b && !!c && Math.min(vis(a), vis(b), vis(c)) >= MIN_CONFIDENCE;
  const tiltFromVertical = (from: NormalizedLandmark, to: NormalizedLandmark) => {
    const dx = (to.x - from.x) * W, dy = (to.y - from.y) * H;
    const n = Math.hypot(dx, dy);
    return n ? (Math.acos(Math.max(-1, Math.min(1, -dy / n))) * 180) / Math.PI : null; // 0° = 正上方
  };
  return {
    t: s.t,
    valid: valid && torso > 10,
    wristUp: valid && torso ? ((sh.y - wr.y) * H) / torso : -9,
    aboveHead: !!(wr && nose && vis(nose) >= MIN_CONFIDENCE ? wr.y < nose.y : wr && sh && (sh.y - wr.y) * H > torso * 0.45),
    elbow: ok3(sh, el, wr) ? angleAt(sh, el, wr, W, H) : null,
    knee: ok3(hip, kn, an) ? angleAt(hip, kn, an, W, H) : null,
    shoulder: ok3(el, sh, hip) ? angleAt(el, sh, hip, W, H) : null,
    forearmTilt: el && wr && vis(el) >= MIN_CONFIDENCE && vis(wr) >= MIN_CONFIDENCE ? tiltFromVertical(el, wr) : null,
    trunkLean: sh && hip && vis(sh) >= MIN_CONFIDENCE && vis(hip) >= MIN_CONFIDENCE ? tiltFromVertical(hip, sh) : null,
    hipX: hip ? hip.x * W : 0,
    torso,
  };
}

export class ShotDetector {
  state: ShotState = 'idle';
  shotCount = 0;
  onStateChange: ((s: ShotState) => void) | null = null;
  onRelease: ((t: number) => void) | null = null;
  onShot: ((e: ShotEvent) => void) | null = null;

  private buf: Frame[] = [];
  private stateT = 0;
  private lastValidT = 0;
  private side: Side = 'right';
  private times: Partial<ShotPhaseTimes> = {};
  private setFrame: Frame | null = null;
  private minElbowInLift = Infinity;
  private releaseFrame: Frame | null = null;
  private cooldownUntil = 0;
  private prev: Frame | null = null;

  constructor(private cfg: DetectorConfig = DEFAULT_CONFIG) {}

  reset() {
    this.go('idle', this.prev?.t ?? 0);
    this.buf = [];
    this.times = {};
  }

  private go(s: ShotState, t: number) {
    if (this.state === s) return;
    this.state = s;
    this.stateT = t;
    this.onStateChange?.(s);
  }

  /** 每一影格呼叫一次；沒有人體時傳 null */
  push(sample: PoseSample | null, now: number) {
    if (!sample) {
      if (this.state !== 'idle' && this.state !== 'cooldown' && now - this.lastValidT > this.cfg.lostTimeoutMs) this.reset();
      return;
    }
    this.side = sample.side;
    const f = toFrame(sample);
    // 只保留最近 6 秒，作為這一球的時間序列
    this.buf.push(f);
    while (this.buf.length && f.t - this.buf[0].t > 6000) this.buf.shift();
    if (!f.valid) {
      if (this.state !== 'idle' && this.state !== 'cooldown' && f.t - this.lastValidT > this.cfg.lostTimeoutMs) this.reset();
      return;
    }
    this.lastValidT = f.t;
    const dt = this.prev ? Math.max(1, f.t - this.prev.t) : 33;
    const vy = this.prev ? ((f.wristUp - this.prev.wristUp) * 1000) / dt : 0; // 軀幹長/秒
    this.prev = f;
    const inState = f.t - this.stateT;

    switch (this.state) {
      case 'cooldown':
        if (f.t >= this.cooldownUntil && f.wristUp < 0) this.go('idle', f.t);
        break;
      case 'idle':
        // 預備：手腕在肩膀以下（持球在腰到胸口）
        if (f.wristUp < -0.05 && f.wristUp > -1.6) {
          this.times = { ready: f.t };
          this.go('ready', f.t);
        }
        break;
      case 'ready':
        if (f.wristUp <= -1.6) this.go('idle', f.t);
        else if (f.wristUp > -0.05) this.times.ready = this.times.ready ?? f.t;
        if (f.wristUp > 0.1 && vy > 0.6) {
          this.times.lift = f.t;
          this.minElbowInLift = Infinity;
          this.setFrame = null;
          this.go('lift', f.t);
        }
        break;
      case 'lift':
        if (f.elbow !== null && f.elbow < this.minElbowInLift && f.wristUp > 0) {
          this.minElbowInLift = f.elbow;
          this.setFrame = f;
        }
        if (f.aboveHead && f.elbow !== null && f.elbow >= this.cfg.releaseElbowMin + 15) {
          // 快速出手：直接進入出手判定
          this.times.extend = f.t;
          this.go('extend', f.t);
          this.checkRelease(f, vy);
        } else if (f.aboveHead && f.elbow !== null && f.elbow > this.minElbowInLift + 12) {
          this.times.extend = f.t;
          this.go('extend', f.t);
        } else if (inState > this.cfg.liftTimeoutMs || f.wristUp < -0.3) {
          this.go('idle', f.t); // 只是舉手或放下，不算投籃
        }
        break;
      case 'extend':
        this.checkRelease(f, vy);
        if (this.state === 'extend' && (inState > this.cfg.extendTimeoutMs || f.wristUp < -0.1)) this.go('idle', f.t);
        break;
      case 'follow': {
        const r = this.releaseFrame!;
        const dropped = !f.aboveHead || f.wristUp < 0.3;
        if (dropped || f.t - r.t > this.cfg.followMaxMs) {
          this.times.followEnd = f.t;
          this.times.end = f.t;
          this.finishShot(f.t);
        }
        break;
      }
    }
  }

  private checkRelease(f: Frame, vy: number) {
    if (this.state !== 'extend') return;
    if (f.elbow === null || f.elbow < this.cfg.releaseElbowMin || !f.aboveHead) return;
    const prevElbow = this.buf.length > 1 ? this.buf[this.buf.length - 2].elbow : null;
    const elbowStopped = prevElbow !== null && f.elbow - prevElbow < 4;
    if (elbowStopped || vy < 0.4 || f.elbow >= 165) {
      this.releaseFrame = f;
      this.times.release = f.t;
      this.onRelease?.(f.t);
      this.go('follow', f.t);
    }
  }

  private finishShot(t: number) {
    const ph = this.times as ShotPhaseTimes;
    const win = this.buf.filter((f) => f.t >= Math.min(ph.ready, ph.release - 2000) && f.t <= ph.end && f.valid);
    const pre = win.filter((f) => f.t <= ph.release && f.t >= ph.release - 2000);
    const nearRelease = win.filter((f) => Math.abs(f.t - ph.release) <= 150);
    const nums = (xs: (number | null)[]) => xs.filter((x): x is number => x !== null && Number.isFinite(x));
    const minOf = (xs: (number | null)[]) => (nums(xs).length ? Math.min(...nums(xs)) : null);
    const maxOf = (xs: (number | null)[]) => (nums(xs).length ? Math.max(...nums(xs)) : null);
    const median = (xs: (number | null)[]) => {
      const v = nums(xs).sort((a, b) => a - b);
      return v.length ? v[Math.floor(v.length / 2)] : null;
    };
    const kneeMin = minOf(pre.map((f) => f.knee));
    const torso = median(win.map((f) => f.torso)) ?? 1;
    const hips = win.map((f) => f.hipX);
    const metrics: ShotMetrics = {
      setElbow: this.setFrame?.elbow ?? null,
      forearmTilt: this.setFrame?.forearmTilt ?? null,
      kneeFlex: kneeMin !== null ? 180 - kneeMin : null,
      releaseKnee: maxOf(nearRelease.map((f) => f.knee)),
      releaseElbow: maxOf(nearRelease.map((f) => f.elbow)),
      releaseShoulder: median(nearRelease.map((f) => f.shoulder)),
      followMs: ph.followEnd - ph.release,
      trunkLean: median(nearRelease.map((f) => f.trunkLean)),
      hipDrift: hips.length > 2 ? (Math.max(...hips) - Math.min(...hips)) / torso : null,
    };
    this.shotCount++;
    this.cooldownUntil = t + this.cfg.cooldownMs;
    this.go('cooldown', t);
    this.onShot?.({ phases: { ...ph }, metrics, side: this.side, frames: win.length });
    this.times = {};
    this.releaseFrame = null;
  }
}
