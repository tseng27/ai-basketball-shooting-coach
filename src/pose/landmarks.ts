// MediaPipe Pose 33 點中，本 App 追蹤的主要關節索引（左右以「被拍攝者本人」為準）
export const LM = {
  nose: 0,
  leftShoulder: 11, rightShoulder: 12,
  leftElbow: 13, rightElbow: 14,
  leftWrist: 15, rightWrist: 16,
  leftHip: 23, rightHip: 24,
  leftKnee: 25, rightKnee: 26,
  leftAnkle: 27, rightAnkle: 28,
} as const;

export type Side = 'left' | 'right';

export const SIDE_JOINTS: Record<Side, { shoulder: number; elbow: number; wrist: number; hip: number; knee: number; ankle: number }> = {
  left: { shoulder: 11, elbow: 13, wrist: 15, hip: 23, knee: 25, ankle: 27 },
  right: { shoulder: 12, elbow: 14, wrist: 16, hip: 24, knee: 26, ankle: 28 },
};

export const JOINT_NAMES: Record<number, string> = {
  11: '左肩', 12: '右肩', 13: '左手肘', 14: '右手肘', 15: '左手腕', 16: '右手腕',
  23: '左髖', 24: '右髖', 25: '左膝', 26: '右膝', 27: '左腳踝', 28: '右腳踝',
};

export const TRACKED_JOINTS = [11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28];

/** 骨架連線（只畫主要關節） */
export const BONES: [number, number][] = [
  [11, 12], [11, 13], [13, 15], [12, 14], [14, 16],
  [11, 23], [12, 24], [23, 24],
  [23, 25], [25, 27], [24, 26], [26, 28],
];
