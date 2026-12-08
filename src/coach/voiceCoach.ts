import type { CoachTip } from './coachRules';

/** 所有語音檔（public/audio/*.mp3），由 Service Worker 離線快取 */
export const VOICE_CLIPS = [
  'session_start', 'person_lost', 'baseline_prefix', 'drill_done',
  'good_extension', 'good_elbow', 'good_set_elbow', 'good_knee', 'good_leg_drive', 'good_follow', 'good_balance',
  'fix_extension', 'fix_elbow', 'fix_set_elbow', 'fix_knee_more', 'fix_knee_less', 'fix_leg_drive', 'fix_follow', 'fix_balance',
] as const;
export type ClipId = (typeof VOICE_CLIPS)[number];

/** 同一個問題連續出現時，隔幾球才再唸一次 */
const REPEAT_EVERY = 3;
const PERSON_LOST_GAP_MS = 12_000;

/**
 * 語音教練：只播放本機預錄音訊，不用網路、不用生成式 AI。
 * - 依序播放，不會疊音；排隊太多會丟掉舊的
 * - 同一個改善重點連續出現時不重複唸（第 3 次才再提醒）
 */
export class VoiceCoach {
  enabled = true;
  private ctx: AudioContext | null = null;
  private buffers = new Map<string, AudioBuffer>();
  private queue: string[] = [];
  private playing = false;
  private lastFix: string | null = null;
  private sameFixCount = 0;
  private lastGood: string | null = null;
  private samePraiseCount = 0;
  private lastLostAt = -Infinity;
  /** 最近播放紀錄（給畫面與測試看） */
  log: { t: number; clip: string; skipped?: string }[] = [];

  /** 必須在使用者點擊後呼叫（iOS 限制） */
  async unlock(): Promise<void> {
    if (!this.ctx) {
      const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new AC();
    }
    if (this.ctx.state === 'suspended') await this.ctx.resume().catch(() => undefined);
    // 播一個極短的靜音，讓 iOS 解除音訊鎖
    const b = this.ctx.createBuffer(1, 1, 22050);
    const src = this.ctx.createBufferSource();
    src.buffer = b;
    src.connect(this.ctx.destination);
    src.start();
  }

  async preload(): Promise<{ loaded: number; failed: string[] }> {
    if (!this.ctx) await this.unlock();
    const failed: string[] = [];
    await Promise.all(
      VOICE_CLIPS.map(async (id) => {
        if (this.buffers.has(id)) return;
        try {
          const res = await fetch(new URL(`audio/${id}.mp3`, document.baseURI).href);
          if (!res.ok) throw new Error(String(res.status));
          const data = await res.arrayBuffer();
          this.buffers.set(id, await this.ctx!.decodeAudioData(data));
        } catch {
          failed.push(id);
        }
      }),
    );
    return { loaded: this.buffers.size, failed };
  }

  say(clip: ClipId) {
    if (!this.enabled) {
      this.log.push({ t: Date.now(), clip, skipped: 'voice-off' });
      return;
    }
    if (this.queue.length >= 3) this.queue.shift();
    this.queue.push(clip);
    void this.pump();
  }

  /** 一球結束後的回饋：先講做得好的，再講要改的 */
  coachShot(tips: CoachTip[], usedBaseline: boolean) {
    const good = tips.find((t) => t.kind === 'good');
    const fix = tips.find((t) => t.kind === 'fix');
    let sayFix = !!fix;
    if (fix) {
      if (fix.audio === this.lastFix) {
        this.sameFixCount++;
        sayFix = this.sameFixCount % REPEAT_EVERY === 0;
        if (!sayFix) this.log.push({ t: Date.now(), clip: fix.audio, skipped: 'same-issue' });
      } else {
        this.lastFix = fix.audio;
        this.sameFixCount = 0;
      }
    } else {
      this.lastFix = null;
      this.sameFixCount = 0;
    }
    // 稱讚也不要每球重複同一句：換一個優點才唸，或同一句隔 3 球再唸
    if (good) {
      this.samePraiseCount = good.audio === this.lastGood ? this.samePraiseCount + 1 : 0;
      this.lastGood = good.audio;
      if (this.samePraiseCount % REPEAT_EVERY === 0) this.say(good.audio as ClipId);
      else this.log.push({ t: Date.now(), clip: good.audio, skipped: 'same-praise' });
    }
    if (fix && sayFix) {
      if (usedBaseline) this.say('baseline_prefix');
      this.say(fix.audio as ClipId);
    }
  }

  personLost() {
    const now = performance.now();
    if (now - this.lastLostAt < PERSON_LOST_GAP_MS) return;
    this.lastLostAt = now;
    this.say('person_lost');
  }

  private async pump() {
    if (this.playing || !this.ctx) return;
    const id = this.queue.shift();
    if (!id) return;
    const buf = this.buffers.get(id);
    if (this.ctx.state !== 'running') await this.ctx.resume().catch(() => undefined);
    const suspended = this.ctx.state !== 'running';
    this.log.push({ t: Date.now(), clip: id, skipped: !buf ? 'not-loaded' : suspended ? 'audio-suspended' : undefined });
    if (this.log.length > 50) this.log.shift();
    if (!buf || suspended) return void this.pump();
    this.playing = true;
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.connect(this.ctx.destination);
    src.onended = () => {
      this.playing = false;
      void this.pump();
    };
    src.start();
  }

  stop() {
    this.queue = [];
  }
}
