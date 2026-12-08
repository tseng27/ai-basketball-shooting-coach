export type ResolutionKey = '480p' | '720p' | '1080p';
export type Facing = 'environment' | 'user';
export type DelegatePref = 'auto' | 'GPU' | 'CPU';
export type HandPref = 'auto' | 'right' | 'left';

export interface Settings {
  resolution: ResolutionKey;
  autoAdjustResolution: boolean;
  delegate: DelegatePref;
  shootingHand: HandPref;
  defaultFacing: Facing;
  showConfidence: boolean;
  voiceEnabled: boolean;
}

const KEY = 'ai-coach-settings-v1';
const DEFAULTS: Settings = {
  resolution: '720p',
  autoAdjustResolution: true,
  delegate: 'auto',
  shootingHand: 'auto',
  defaultFacing: 'environment',
  showConfidence: true,
  voiceEnabled: true,
};

export function loadSettings(): Settings {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? { ...DEFAULTS, ...JSON.parse(raw) } : { ...DEFAULTS };
  } catch {
    return { ...DEFAULTS };
  }
}

export function saveSettings(s: Settings): void {
  localStorage.setItem(KEY, JSON.stringify(s));
}
