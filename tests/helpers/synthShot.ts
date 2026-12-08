/**
 * 測試用：以二維火柴人運動學產生「一次投籃」的 33 點骨架序列（側面、面向右）。
 * 這是合成資料，只用來驗證狀態機、評分與存檔流程的邏輯，不代表真實投籃辨識準確度。
 */
export interface Pose { t: number; upper: number; elbow: number; thigh: number; knee: number; jump: number; lean: number }
export interface ShotParams { dip: number; releaseElbow: number; followMs: number; setElbow: number; lean: number; noise: number }

export const GOOD: ShotParams = { dip: 50, releaseElbow: 172, followMs: 600, setElbow: 88, lean: 4, noise: 0 };

const W = 1280, H = 720;
type LM = { x: number; y: number; z: number; visibility: number };

function rnd(seed: number) {
  let s = seed;
  return () => ((s = (s * 16807) % 2147483647) / 2147483647) * 2 - 1;
}

export function keyframes(p: ShotParams): Pose[] {
  // upper: 上臂由正下方往前往上旋轉的角度；thigh/knee: 大腿前傾角與膝蓋彎曲量
  const k = (t: number, upper: number, elbow: number, kneeFlex: number, jump: number, lean = p.lean): Pose =>
    ({ t, upper, elbow, thigh: kneeFlex * 0.6, knee: kneeFlex, jump, lean });
  const r = 1000;
  return [
    k(0, 20, 150, 5, 0, 2),
    k(300, 35, 75, 10, 0, 2), // 預備：持球在胸前
    k(700, 40, 70, p.dip, 0, 2), // 下蹲
    k(900, 100, p.setElbow, p.dip * 0.6, 0), // 舉球到 set point
    k(r - 30, 140, (p.setElbow + p.releaseElbow) / 2, 10, 10),
    k(r, 160, p.releaseElbow, 0, 25), // 出手
    k(r + p.followMs * 0.5, 165, p.releaseElbow, 0, 10),
    k(r + p.followMs, 165, p.releaseElbow, 0, 0), // 跟隨動作維持
    k(r + p.followMs + 300, 60, 100, 5, 0, 2), // 手放下
    k(r + p.followMs + 900, 20, 150, 5, 0, 2),
  ];
}

function interp(kf: Pose[], t: number): Pose {
  if (t <= kf[0].t) return kf[0];
  for (let i = 1; i < kf.length; i++) {
    if (t <= kf[i].t) {
      const a = kf[i - 1], b = kf[i], u = (t - a.t) / (b.t - a.t);
      const m = (x: number, y: number) => x + (y - x) * u;
      return { t, upper: m(a.upper, b.upper), elbow: m(a.elbow, b.elbow), thigh: m(a.thigh, b.thigh), knee: m(a.knee, b.knee), jump: m(a.jump, b.jump), lean: m(a.lean, b.lean) };
    }
  }
  return kf[kf.length - 1];
}

const rad = (d: number) => (d * Math.PI) / 180;
const dir = (deg: number) => [Math.sin(rad(deg)), Math.cos(rad(deg))]; // 0=向下、90=向前、180=向上

export function poseToLandmarks(p: Pose, noise = 0, r = rnd(1)): LM[] {
  const ankle = [640, 640 - p.jump];
  const shinDir = dir(p.thigh - p.knee), thighDir = dir(p.thigh);
  const knee = [ankle[0] - 105 * shinDir[0], ankle[1] - 105 * shinDir[1]];
  const hip = [knee[0] - 110 * thighDir[0], knee[1] - 110 * thighDir[1]];
  const sh = [hip[0] + 130 * Math.sin(rad(p.lean)), hip[1] - 130 * Math.cos(rad(p.lean))];
  const ud = dir(p.upper - p.lean), fd = dir(p.upper - p.lean + (180 - p.elbow));
  const el = [sh[0] + 75 * ud[0], sh[1] + 75 * ud[1]];
  const wr = [el[0] + 70 * fd[0], el[1] + 70 * fd[1]];
  const nose = [sh[0] + 15, sh[1] - 55];
  const pts: number[][] = Array.from({ length: 33 }, () => [hip[0], hip[1]]);
  const set = (i: number, q: number[]) => (pts[i] = q);
  set(0, nose);
  // 右側（靠近鏡頭）與左側同位置，左側信心度較低（被身體遮住）
  [[12, sh], [14, el], [16, wr], [24, hip], [26, knee], [28, ankle], [11, sh], [13, el], [15, wr], [23, hip], [25, knee], [27, ankle]].forEach(([i, q]) => set(i as number, q as number[]));
  return pts.map((q, i) => ({
    x: (q[0] + noise * r()) / W,
    y: (q[1] + noise * r()) / H,
    z: 0,
    visibility: [11, 13, 15, 23, 25, 27].includes(i) ? 0.3 : 0.95,
  }));
}

/** 產生 n 球連續投籃的影格序列（fps 影格率，球與球之間間隔 gapMs） */
export function shotSequence(params: ShotParams[], fps = 30, gapMs = 800, startT = 0) {
  const out: { t: number; lm: LM[] | null }[] = [];
  const r = rnd(7);
  let t0 = startT;
  for (const p of params) {
    const kf = keyframes(p);
    const end = kf[kf.length - 1].t + gapMs;
    for (let t = 0; t <= end; t += 1000 / fps) out.push({ t: t0 + t, lm: poseToLandmarks(interp(kf, t), p.noise, r) });
    t0 += end + 1000 / fps;
  }
  return out;
}

export const SIZE = { W, H };
