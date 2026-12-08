import { test, expect } from '@playwright/test';
import { ShotDetector, type ShotEvent } from '../src/analysis/shotDetector';
import { angleAt } from '../src/pose/angles';
import { evaluateShot, computeBaseline } from '../src/coach/coachRules';
import { GOOD, shotSequence, SIZE, keyframes, poseToLandmarks } from './helpers/synthShot';

function run(seq: ReturnType<typeof shotSequence>) {
  const d = new ShotDetector();
  const shots: ShotEvent[] = [];
  const states: string[] = [];
  d.onShot = (e) => shots.push(e);
  d.onStateChange = (s) => states.push(s);
  for (const f of seq) d.push(f.lm ? { t: f.t, lm: f.lm, side: 'right', width: SIZE.W, height: SIZE.H } : null, f.t);
  return { shots, states };
}

test('合成骨架的關節角度與設定一致（驗證測試資料本身）', () => {
  const lm = poseToLandmarks({ t: 0, upper: 160, elbow: 170, thigh: 0, knee: 0, jump: 0, lean: 0 });
  expect(angleAt(lm[12], lm[14], lm[16], SIZE.W, SIZE.H)).toBeCloseTo(170, 0);
});

test('一次完整投籃：只計 1 球，依序經過六個階段', () => {
  const { shots, states } = run(shotSequence([GOOD]));
  expect(shots).toHaveLength(1);
  expect(states.slice(0, 5)).toEqual(['ready', 'lift', 'extend', 'follow', 'cooldown']);
  const m = shots[0].metrics;
  expect(m.releaseElbow!).toBeGreaterThan(160);
  expect(m.kneeFlex!).toBeGreaterThan(40);
  expect(m.followMs!).toBeGreaterThan(350);
  expect(m.setElbow!).toBeLessThan(110);
});

test('連續 10 球（含 ±4px 抖動）：剛好 10 球，不重複計數', () => {
  const ps = Array.from({ length: 10 }, (_, i) => ({ ...GOOD, noise: 4, dip: 40 + i * 2 }));
  const { shots } = run(shotSequence(ps));
  expect(shots).toHaveLength(10);
});

test('15fps 低影格率仍能偵測，且不重複', () => {
  const { shots } = run(shotSequence([GOOD, GOOD, GOOD], 15));
  expect(shots).toHaveLength(3);
});

test('只是舉手（手肘一直彎著、沒有伸展）不算投籃', () => {
  const kf = keyframes(GOOD).map((k) => ({ ...k, elbow: Math.min(k.elbow, 95) }));
  const seq = [];
  for (let t = 0; t <= 3000; t += 33) {
    const k = kf.find((x) => x.t >= t) ?? kf[kf.length - 1];
    seq.push({ t, lm: poseToLandmarks(k) });
  }
  expect(run(seq).shots).toHaveLength(0);
});

test('投籃中途人離開畫面：這球不計', () => {
  const seq = shotSequence([GOOD]).map((f) => (f.t > 850 && f.t < 1700 ? { ...f, lm: null } : f));
  expect(run(seq).shots).toHaveLength(0);
});

test('教練回饋：好動作先講優點；膝蓋太直、手沒伸直、沒跟隨時會被指出', () => {
  const good = run(shotSequence([GOOD])).shots[0];
  const ge = evaluateShot(good.metrics, null);
  expect(ge.tips[0].kind).toBe('good');
  expect(ge.score!).toBeGreaterThanOrEqual(85);

  const bad = run(shotSequence([{ ...GOOD, dip: 8, releaseElbow: 150, followMs: 120 }])).shots[0];
  expect(bad).toBeTruthy();
  const be = evaluateShot(bad.metrics, null);
  expect(be.score!).toBeLessThan(ge.score!);
  const fix = be.tips.find((t) => t.kind === 'fix')!;
  expect(fix).toBeTruthy();
  expect(['kneeFlex', 'releaseElbow', 'followMs']).toContain(fix.metric);
  expect(fix.evidence).toMatch(/參考/);
  // 每個建議都附上量測值
  for (const t of be.tips) expect(t.evidence).toMatch(/\d/);
});

test('個人基準：3 球好球後改用自己的中位數判斷', () => {
  const goods = run(shotSequence([GOOD, { ...GOOD, dip: 55 }, { ...GOOD, dip: 45 }])).shots.map((s) => s.metrics);
  const base = computeBaseline(goods);
  expect(base.kneeFlex!.n).toBe(3);
  const shallow = run(shotSequence([{ ...GOOD, dip: 28 }])).shots[0];
  const ev = evaluateShot(shallow.metrics, base);
  const knee = ev.metrics.find((m) => m.key === 'kneeFlex')!;
  expect(knee.basis).toBe('personal');
  expect(knee.status).not.toBe('good'); // 一般標準算合格（≥25°），但比自己的好球淺很多
});
