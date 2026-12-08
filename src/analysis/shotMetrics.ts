/** 每一球的動作量測值（全部來自實際骨架辨識；量不到就是 null，不補值） */
export interface ShotMetrics {
  /** 舉球到最高點（set point）時的手肘角度（度） */
  setElbow: number | null;
  /** set point 時前臂與垂直線的夾角（度）：越小代表手肘越在球的正下方 */
  forearmTilt: number | null;
  /** 預備到出手間膝蓋最大彎曲量 = 180 - 最小膝蓋角度（度） */
  kneeFlex: number | null;
  /** 出手瞬間膝蓋角度（度）：接近伸直代表下肢力量有傳上來 */
  releaseKnee: number | null;
  /** 出手瞬間手肘角度（度） */
  releaseElbow: number | null;
  /** 出手瞬間肩膀角度（上臂與軀幹夾角，度） */
  releaseShoulder: number | null;
  /** 出手後手腕停留在頭部以上的時間（毫秒） */
  followMs: number | null;
  /** 出手瞬間軀幹與垂直線的夾角（度） */
  trunkLean: number | null;
  /** 整個投籃過程中髖部水平位移 / 軀幹長度 */
  hipDrift: number | null;
}

export type MetricKey = keyof ShotMetrics;

export interface ShotPhaseTimes {
  ready: number;
  lift: number | null;
  extend: number | null;
  release: number;
  followEnd: number;
  end: number;
}
