// 時報音を鳴らす時刻の計画（音そのものは sound.ts）。
// 「ピッ・ピッ・ピッ・ポーン」：3秒前・2秒前・1秒前に短い音、ちょうどの時刻に長い音
export interface ChimeSettings {
  /** 毎分0秒に鳴らす */
  minute: boolean;
  /** 発売時刻の何秒前から鳴らすか（0 は鳴らさない） */
  release: 0 | 3 | 10;
}

export interface ChimeEvent {
  /** 鳴らす時刻（エポックミリ秒） */
  at: number;
  kind: 'pip' | 'long';
}

export const RELEASE_LEADS = [0, 3, 10] as const;

const MINUTE = 60_000;

/** from 以上 to 未満に鳴らす音を、時刻順に返す。同じ時刻に重なったら長い音を優先する */
export function planChimes(from: number, to: number, settings: ChimeSettings, release: number | null): ChimeEvent[] {
  const events = new Map<number, ChimeEvent['kind']>();
  const add = (at: number, kind: ChimeEvent['kind']) => {
    if (at < from || at >= to) return;
    if (kind === 'long' || !events.has(at)) events.set(at, kind);
  };
  if (settings.minute) {
    // 0秒が to より後でも、その前のピッが範囲に入ることがあるので m - 3000 < to まで見る
    for (let m = Math.ceil(from / MINUTE) * MINUTE; m - 3000 < to; m += MINUTE) {
      for (let k = 3; k >= 1; k--) add(m - k * 1000, 'pip');
      add(m, 'long');
    }
  }
  if (settings.release > 0 && release !== null) {
    for (let k = settings.release; k >= 1; k--) add(release - k * 1000, 'pip');
    add(release, 'long');
  }
  return [...events].map(([at, kind]) => ({ at, kind })).sort((a, b) => a.at - b.at);
}

/** 保存されていた値を確かめて、おかしければ初期値を使う */
export function sanitizeChime(value: unknown, fallback: ChimeSettings): ChimeSettings {
  const v = (value ?? {}) as Partial<ChimeSettings>;
  return {
    minute: typeof v.minute === 'boolean' ? v.minute : fallback.minute,
    release: RELEASE_LEADS.includes(v.release as ChimeSettings['release']) ? v.release! : fallback.release,
  };
}
