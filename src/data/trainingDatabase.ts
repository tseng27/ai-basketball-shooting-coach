import type { ShotMetrics, ShotPhaseTimes } from '../analysis/shotMetrics';
import type { CoachTip, MetricEvaluation } from '../coach/coachRules';

/** 本機 IndexedDB：訓練紀錄只存在這支手機，不上傳 */

export type DrillType = 'free' | 'ft10' | 'spot10';

export const DRILLS: Record<DrillType, { name: string; target: number | null; desc: string }> = {
  free: { name: '自由練習', target: null, desc: '不限球數，隨時結束' },
  ft10: { name: '罰球 10 球測驗', target: 10, desc: '固定罰球線 10 球，用來跟過去比較進步' },
  spot10: { name: '定點 10 球測驗', target: 10, desc: '選一個固定位置投 10 球，跟同位置的過去紀錄比較' },
};

export const SPOTS = ['正面', '左側 45 度', '右側 45 度', '左底角', '右底角', '罰球線'];

export interface SessionRecord {
  id?: number;
  startedAt: number;
  endedAt: number | null;
  drill: DrillType;
  spot: string | null;
  shotCount: number;
  madeCount: number;
  /** 有標記進／沒進的球數 */
  markedCount: number;
  avgScore: number | null;
  side: 'left' | 'right' | null;
}

export interface ShotRecord {
  id?: number;
  sessionId: number;
  index: number;
  at: number; // epoch ms
  side: 'left' | 'right';
  phases: ShotPhaseTimes;
  metrics: ShotMetrics;
  evaluations: MetricEvaluation[];
  score: number | null;
  tips: CoachTip[];
  usedBaseline: boolean;
  /** 使用者手動標記；系統不辨識球是否進框 */
  made: boolean | null;
  /** 使用者標記的「好球」，用來建立個人基準 */
  starred: boolean;
  /** 影片位置與索引（第三階段自動錄影） */
  video: { clipId: number | null; status: 'not-recorded' | 'recorded' | 'failed' };
  frames: number;
}

const DB_NAME = 'ai-basketball-coach';
const DB_VERSION = 1;

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        const sessions = db.createObjectStore('sessions', { keyPath: 'id', autoIncrement: true });
        sessions.createIndex('startedAt', 'startedAt');
        sessions.createIndex('drill', 'drill');
        const shots = db.createObjectStore('shots', { keyPath: 'id', autoIncrement: true });
        shots.createIndex('sessionId', 'sessionId');
        shots.createIndex('starred', 'starred');
        // 第三階段的投籃影片（Blob）
        const clips = db.createObjectStore('clips', { keyPath: 'id', autoIncrement: true });
        clips.createIndex('shotId', 'shotId');
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  return dbPromise;
}

function wrap<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function done(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

async function store(name: 'sessions' | 'shots' | 'clips', mode: IDBTransactionMode = 'readonly') {
  const db = await openDb();
  return db.transaction(name, mode).objectStore(name);
}

export async function createSession(drill: DrillType, spot: string | null): Promise<number> {
  const s = await store('sessions', 'readwrite');
  const rec: SessionRecord = {
    startedAt: Date.now(), endedAt: null, drill, spot, shotCount: 0, madeCount: 0, markedCount: 0, avgScore: null, side: null,
  };
  return (await wrap(s.add(rec))) as number;
}

export async function getSession(id: number): Promise<SessionRecord | undefined> {
  return wrap((await store('sessions')).get(id));
}

export async function listSessions(): Promise<SessionRecord[]> {
  const all = (await wrap((await store('sessions')).getAll())) as SessionRecord[];
  return all.sort((a, b) => b.startedAt - a.startedAt);
}

export async function getShots(sessionId: number): Promise<ShotRecord[]> {
  const idx = (await store('shots')).index('sessionId');
  const shots = (await wrap(idx.getAll(sessionId))) as ShotRecord[];
  return shots.sort((a, b) => a.index - b.index);
}

/** 重新計算一次訓練的統計（投籃數、命中、平均分數） */
async function refreshSession(sessionId: number, patch: Partial<SessionRecord> = {}) {
  const shots = await getShots(sessionId);
  const db = await openDb();
  const tx = db.transaction('sessions', 'readwrite');
  const s = tx.objectStore('sessions');
  const cur = (await wrap(s.get(sessionId))) as SessionRecord | undefined;
  if (!cur) return;
  const scores = shots.map((x) => x.score).filter((x): x is number => x !== null);
  const next: SessionRecord = {
    ...cur,
    ...patch,
    shotCount: shots.length,
    madeCount: shots.filter((x) => x.made === true).length,
    markedCount: shots.filter((x) => x.made !== null).length,
    avgScore: scores.length ? Math.round(scores.reduce((a, b) => a + b, 0) / scores.length) : null,
    side: shots[0]?.side ?? cur.side,
  };
  s.put(next);
  await done(tx);
}

export async function addShot(shot: Omit<ShotRecord, 'id'>): Promise<number> {
  const s = await store('shots', 'readwrite');
  const id = (await wrap(s.add(shot))) as number;
  await refreshSession(shot.sessionId);
  return id;
}

export async function updateShot(id: number, patch: Partial<ShotRecord>): Promise<void> {
  const db = await openDb();
  const tx = db.transaction('shots', 'readwrite');
  const s = tx.objectStore('shots');
  const cur = (await wrap(s.get(id))) as ShotRecord | undefined;
  if (!cur) return;
  s.put({ ...cur, ...patch });
  await done(tx);
  await refreshSession(cur.sessionId);
}

export async function endSession(id: number): Promise<void> {
  await refreshSession(id, { endedAt: Date.now() });
}

export async function deleteSession(id: number): Promise<void> {
  const shots = await getShots(id);
  const db = await openDb();
  const tx = db.transaction(['sessions', 'shots', 'clips'], 'readwrite');
  tx.objectStore('sessions').delete(id);
  for (const sh of shots) {
    tx.objectStore('shots').delete(sh.id!);
    if (sh.video.clipId !== null) tx.objectStore('clips').delete(sh.video.clipId);
  }
  await done(tx);
}

export async function deleteAll(): Promise<void> {
  const db = await openDb();
  const tx = db.transaction(['sessions', 'shots', 'clips'], 'readwrite');
  tx.objectStore('sessions').clear();
  tx.objectStore('shots').clear();
  tx.objectStore('clips').clear();
  await done(tx);
}

export async function getStarredShots(): Promise<ShotRecord[]> {
  const all = (await wrap((await store('shots')).getAll())) as ShotRecord[];
  return all.filter((s) => s.starred);
}

/** 匯出：完整 JSON（含每球數據），以及每球一列的 CSV（Excel 可開） */
export async function exportJson(): Promise<string> {
  const sessions = await listSessions();
  const out = [];
  for (const s of sessions) out.push({ ...s, shots: await getShots(s.id!) });
  return JSON.stringify({ app: 'AI Basketball Shooting Coach', exportedAt: new Date().toISOString(), sessions: out }, null, 2);
}

export async function exportCsv(): Promise<string> {
  const sessions = await listSessions();
  const cols = ['session_id', 'session_date', 'drill', 'spot', 'shot_no', 'shot_time', 'side', 'score', 'made', 'good_shot',
    'set_elbow_deg', 'forearm_tilt_deg', 'knee_flex_deg', 'release_knee_deg', 'release_elbow_deg', 'release_shoulder_deg',
    'follow_ms', 'trunk_lean_deg', 'hip_drift', 'tips'];
  const rows = [cols.join(',')];
  const esc = (v: unknown) => {
    const s = v === null || v === undefined ? '' : typeof v === 'number' ? (Number.isInteger(v) ? String(v) : v.toFixed(2)) : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  for (const s of sessions) {
    for (const sh of await getShots(s.id!)) {
      const m = sh.metrics;
      rows.push([
        s.id, new Date(s.startedAt).toLocaleString('zh-TW'), DRILLS[s.drill].name, s.spot, sh.index, new Date(sh.at).toLocaleTimeString('zh-TW'),
        sh.side, sh.score, sh.made === null ? '' : sh.made ? '進' : '沒進', sh.starred ? '是' : '',
        m.setElbow, m.forearmTilt, m.kneeFlex, m.releaseKnee, m.releaseElbow, m.releaseShoulder, m.followMs, m.trunkLean, m.hipDrift,
        sh.tips.map((t) => `${t.kind === 'good' ? '做得好' : '改善'}：${t.text}（${t.evidence}）`).join(' / '),
      ].map(esc).join(','));
    }
  }
  return '﻿' + rows.join('\n'); // BOM 讓 Excel 正確顯示中文
}
