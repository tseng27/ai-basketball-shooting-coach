import type { MetricKey, ShotMetrics } from '../analysis/shotMetrics';

/**
 * 本機規則引擎：每個指標的參考區間與提示。
 * 參考區間是常見投籃教學原則整理出的「一般參考值」，不是醫學或科學標準；
 * 累積 3 球以上自己標記的好球後，會改用「個人基準」判斷。
 */

export type Category = 'elbow' | 'knee' | 'extension' | 'follow' | 'balance';
export type Status = 'good' | 'ok' | 'fix';

export interface MetricRule {
  key: MetricKey;
  label: string;
  unit: '°' | 'ms' | '×';
  category: Category;
  /** 一般參考區間說明 */
  rangeText: string;
  /** 一般原則評分：回傳 0~100 */
  score: (v: number) => number;
  /** 偏離個人基準多少算需要注意 */
  baselineTolerance: (median: number) => number;
  /** 做得好時的說法 / 語音檔 */
  good: { text: string; audio: string };
  /** 需要改善時的說法 / 語音檔；可依數值方向不同 */
  fix: (v: number, ref: number | null) => { text: string; audio: string };
  /** 重要性（同分時優先提醒） */
  weight: number;
}

/** 在 [lo, hi] 內為 100，往外每偏離 1 單位扣 per 分 */
const band = (lo: number, hi: number, per: number) => (v: number) =>
  Math.max(0, Math.min(100, 100 - (v < lo ? (lo - v) * per : v > hi ? (v - hi) * per : 0)));

export const RULES: MetricRule[] = [
  {
    key: 'releaseElbow', label: '出手手肘伸展', unit: '°', category: 'extension', weight: 1.3,
    rangeText: '155°～180°（出手時手臂接近伸直）',
    score: band(155, 180, 3),
    baselineTolerance: () => 10,
    good: { text: '出手手臂有伸直', audio: 'good_extension' },
    fix: () => ({ text: '出手時手臂再伸直一點', audio: 'fix_extension' }),
  },
  {
    key: 'forearmTilt', label: '手肘位置（前臂垂直度）', unit: '°', category: 'elbow', weight: 1.1,
    rangeText: '0°～20°（舉球最高點時手肘在球的正下方、前臂接近垂直）',
    score: band(0, 20, 3),
    baselineTolerance: () => 10,
    good: { text: '手肘在球的正下方', audio: 'good_elbow' },
    fix: () => ({ text: '手肘放在球的正下方，前臂保持垂直', audio: 'fix_elbow' }),
  },
  {
    key: 'setElbow', label: '舉球手肘角度', unit: '°', category: 'elbow', weight: 0.8,
    rangeText: '70°～110°（舉球到最高點時手肘約彎成直角）',
    score: band(70, 110, 2.5),
    baselineTolerance: () => 15,
    good: { text: '舉球時手肘彎曲角度適當', audio: 'good_set_elbow' },
    fix: (v) =>
      v > 110
        ? { text: '舉球時手肘再彎一點，約九十度', audio: 'fix_set_elbow' }
        : { text: '舉球時手肘不要夾太緊，約九十度就好', audio: 'fix_set_elbow' },
  },
  {
    key: 'kneeFlex', label: '膝蓋彎曲', unit: '°', category: 'knee', weight: 1.2,
    rangeText: '25°～70°（預備時膝蓋有明顯彎曲，用腿發力）',
    score: band(25, 70, 4),
    baselineTolerance: (m) => Math.max(8, m * 0.25),
    good: { text: '膝蓋彎曲足夠', audio: 'good_knee' },
    fix: (v) =>
      v < 25
        ? { text: '膝蓋再多彎一點，用腿發力', audio: 'fix_knee_more' }
        : { text: '膝蓋蹲太深了，稍微淺一點更好控制', audio: 'fix_knee_less' },
  },
  {
    key: 'releaseKnee', label: '出手時腿部伸展', unit: '°', category: 'knee', weight: 0.9,
    rangeText: '155°～180°（出手時腿已伸直，力量往上傳）',
    score: band(155, 180, 3),
    baselineTolerance: () => 10,
    good: { text: '出手時腿有伸直，力量有傳上來', audio: 'good_leg_drive' },
    fix: () => ({ text: '出手時把腿伸直，力量往上傳', audio: 'fix_leg_drive' }),
  },
  {
    key: 'followMs', label: '跟隨動作時間', unit: 'ms', category: 'follow', weight: 1.0,
    rangeText: '400 毫秒以上（出手後手腕停在高點）',
    score: (v) => Math.max(0, Math.min(100, v >= 400 ? 100 : 100 - (400 - v) / 4)),
    baselineTolerance: (m) => Math.max(120, m * 0.35),
    good: { text: '跟隨動作有做完', audio: 'good_follow' },
    fix: () => ({ text: '出手後，手腕停在高點久一點', audio: 'fix_follow' }),
  },
  {
    key: 'trunkLean', label: '出手時身體傾斜', unit: '°', category: 'balance', weight: 1.0,
    rangeText: '0°～12°（出手時身體大致保持直立）',
    score: band(0, 12, 4),
    baselineTolerance: () => 6,
    good: { text: '身體保持平衡', audio: 'good_balance' },
    fix: () => ({ text: '身體保持平衡，不要前傾或後仰', audio: 'fix_balance' }),
  },
  {
    key: 'hipDrift', label: '身體水平飄移', unit: '×', category: 'balance', weight: 0.7,
    rangeText: '0～0.35 倍軀幹長（起跳落地位置接近）',
    score: (v) => Math.max(0, Math.min(100, v <= 0.35 ? 100 : 100 - (v - 0.35) * 200)),
    baselineTolerance: (m) => Math.max(0.15, m * 0.5),
    good: { text: '起跳落地很穩', audio: 'good_balance' },
    fix: () => ({ text: '身體保持平衡，垂直起跳、原地落地', audio: 'fix_balance' }),
  },
];

export const RULE_BY_KEY = Object.fromEntries(RULES.map((r) => [r.key, r])) as Record<MetricKey, MetricRule>;

export function formatValue(rule: MetricRule, v: number): string {
  if (rule.unit === 'ms') return `${Math.round(v)} 毫秒`;
  if (rule.unit === '×') return `${v.toFixed(2)} 倍`;
  return `${Math.round(v)}°`;
}

export type Baseline = Partial<Record<MetricKey, { median: number; n: number }>>;

export interface MetricEvaluation {
  key: MetricKey;
  label: string;
  value: number;
  valueText: string;
  status: Status;
  score: number;
  /** 判斷依據 */
  basis: 'general' | 'personal';
  basisText: string;
}

export interface CoachTip {
  kind: 'good' | 'fix';
  metric: MetricKey;
  text: string;
  /** 依據哪個數據：例如「出手手肘伸展 142°（參考 155°～180°）」 */
  evidence: string;
  audio: string;
}

export interface ShotEvaluation {
  score: number | null;
  metrics: MetricEvaluation[];
  tips: CoachTip[];
}

export const MIN_BASELINE_SHOTS = 3;

export function evaluateShot(m: ShotMetrics, baseline: Baseline | null): ShotEvaluation {
  const evals: MetricEvaluation[] = [];
  let wSum = 0, sSum = 0;
  for (const rule of RULES) {
    const v = m[rule.key];
    if (v === null || !Number.isFinite(v)) continue;
    const general = rule.score(v);
    const b = baseline?.[rule.key];
    let status: Status;
    let basis: 'general' | 'personal' = 'general';
    let basisText = `一般參考 ${rule.rangeText}`;
    let score = general;
    if (b && b.n >= MIN_BASELINE_SHOTS) {
      const tol = rule.baselineTolerance(b.median);
      const dev = Math.abs(v - b.median);
      basis = 'personal';
      basisText = `個人基準 ${formatValue(rule, b.median)} ±${formatValue(rule, tol)}（你的 ${b.n} 球好球）`;
      status = dev <= tol ? 'good' : dev <= tol * 1.6 ? 'ok' : 'fix';
      score = Math.max(0, Math.min(100, 100 - Math.max(0, dev - tol) * (60 / tol)));
    } else {
      status = general >= 85 ? 'good' : general >= 60 ? 'ok' : 'fix';
    }
    evals.push({ key: rule.key, label: rule.label, value: v, valueText: formatValue(rule, v), status, score, basis, basisText });
    wSum += rule.weight;
    sSum += score * rule.weight;
  }
  // 總分：加權平均，再依最弱的一項扣分（一個明顯問題不會被其他好項目掩蓋）
  const minScore = Math.min(...evals.map((e) => e.score));
  const score = evals.length >= 3 ? Math.max(0, Math.round(sSum / wSum - 0.35 * (100 - minScore))) : null;

  // 先講做得好的（最重要的一項），再講最需要改的一項
  const tips: CoachTip[] = [];
  const byWeight = (a: MetricEvaluation, b: MetricEvaluation) => RULE_BY_KEY[b.key].weight - RULE_BY_KEY[a.key].weight;
  const good = evals.filter((e) => e.status === 'good').sort(byWeight)[0];
  if (good) {
    const r = RULE_BY_KEY[good.key];
    tips.push({ kind: 'good', metric: good.key, text: r.good.text, evidence: `${good.label} ${good.valueText}（${good.basisText}）`, audio: r.good.audio });
  }
  const worst = evals
    .filter((e) => e.status !== 'good')
    .sort((a, b) => a.score * (2 - RULE_BY_KEY[a.key].weight) - b.score * (2 - RULE_BY_KEY[b.key].weight))[0];
  if (worst && (worst.status === 'fix' || worst.score < 85)) {
    const r = RULE_BY_KEY[worst.key];
    const ref = baseline?.[worst.key]?.median ?? null;
    const f = r.fix(worst.value, ref);
    tips.push({ kind: 'fix', metric: worst.key, text: f.text, evidence: `${worst.label} ${worst.valueText}（${worst.basisText}）`, audio: f.audio });
  }
  return { score, metrics: evals, tips };
}

/** 由標記為好球的資料計算個人基準（中位數） */
export function computeBaseline(goodShots: ShotMetrics[]): Baseline {
  const out: Baseline = {};
  for (const rule of RULES) {
    const vals = goodShots.map((s) => s[rule.key]).filter((v): v is number => v !== null && Number.isFinite(v)).sort((a, b) => a - b);
    if (!vals.length) continue;
    const mid = Math.floor(vals.length / 2);
    out[rule.key] = { median: vals.length % 2 ? vals[mid] : (vals[mid - 1] + vals[mid]) / 2, n: vals.length };
  }
  return out;
}
