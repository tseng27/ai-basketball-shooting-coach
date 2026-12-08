import type { NormalizedLandmark } from '@mediapipe/tasks-vision';
import { SIDE_JOINTS, type Side } from './landmarks';

/** 可信的最低關鍵點信心度；低於此值不輸出角度，避免產生不實數據 */
export const MIN_CONFIDENCE = 0.5;

export interface JointAngle {
  /** 角度（度）；信心度不足時為 null */
  degrees: number | null;
  /** 三個關鍵點中最低的 visibility（0~1） */
  confidence: number;
}

export interface BodyAngles {
  side: Side;
  elbow: JointAngle;
  knee: JointAngle;
  shoulder: JointAngle;
}

const vis = (p: NormalizedLandmark | undefined) => (p ? (p.visibility ?? 0) : 0);

/**
 * 三點夾角（以 b 為頂點），換算成實際像素座標後計算，避免畫面長寬比造成角度偏差。
 */
export function angleAt(
  a: NormalizedLandmark,
  b: NormalizedLandmark,
  c: NormalizedLandmark,
  width: number,
  height: number,
): number {
  const v1x = (a.x - b.x) * width, v1y = (a.y - b.y) * height;
  const v2x = (c.x - b.x) * width, v2y = (c.y - b.y) * height;
  const dot = v1x * v2x + v1y * v2y;
  const n = Math.hypot(v1x, v1y) * Math.hypot(v2x, v2y);
  if (n === 0) return NaN;
  return (Math.acos(Math.max(-1, Math.min(1, dot / n))) * 180) / Math.PI;
}

function joint(lm: NormalizedLandmark[], ia: number, ib: number, ic: number, w: number, h: number): JointAngle {
  const a = lm[ia], b = lm[ib], c = lm[ic];
  const confidence = Math.min(vis(a), vis(b), vis(c));
  if (!a || !b || !c || confidence < MIN_CONFIDENCE) return { degrees: null, confidence };
  const d = angleAt(a, b, c, w, h);
  return { degrees: Number.isFinite(d) ? d : null, confidence };
}

/** 側拍時，靠近鏡頭那一側手臂的信心度較高；自動模式選信心度高的一側 */
export function pickSide(lm: NormalizedLandmark[], pref: 'auto' | Side): Side {
  if (pref !== 'auto') return pref;
  const score = (s: Side) => {
    const j = SIDE_JOINTS[s];
    return vis(lm[j.shoulder]) + vis(lm[j.elbow]) + vis(lm[j.wrist]);
  };
  return score('right') >= score('left') ? 'right' : 'left';
}

export function computeAngles(lm: NormalizedLandmark[], side: Side, width: number, height: number): BodyAngles {
  const j = SIDE_JOINTS[side];
  return {
    side,
    elbow: joint(lm, j.shoulder, j.elbow, j.wrist, width, height),
    knee: joint(lm, j.hip, j.knee, j.ankle, width, height),
    // 肩膀角度：上臂與軀幹的夾角（手肘—肩膀—髖部）
    shoulder: joint(lm, j.elbow, j.shoulder, j.hip, width, height),
  };
}
