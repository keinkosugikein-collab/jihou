import type { ContentPage } from '../../data';
import type { ChimeSettings } from '../../shared/chime.ts';
import type { Messages } from '../../i18n';

/** 用途ページごとに変える時計の初期設定（src/data/tools/clock/<lang>.json の clock） */
export interface ClockOptions {
  /** 発売時刻の欄を最初から開いておく */
  countdownOpen: boolean;
  /** 時報音の初期設定（利用者が変えたらブラウザに保存した方を使う） */
  chime: ChimeSettings;
  /** 発売時刻の時報音を、ほかのタブ・アプリを表示している間も鳴らす（shared/track-player.ts） */
  background?: boolean;
  /** アナログ時計に切り替えられるようにする */
  analog: boolean;
  /** 「午後3時25分40秒」の形でも表示する */
  readout: boolean;
  /** 数字をさらに大きくする */
  large: boolean;
}

export interface ClockPage extends ContentPage {
  clock: ClockOptions;
}

/** Clock.astro から app.ts に渡す設定 */
export interface ClockConfig {
  slug: string;
  chime: ChimeSettings;
  background: boolean;
  analog: boolean;
  readout: boolean;
  messages: Pick<Messages, 'clock' | 'sound' | 'wake' | 'countdown' | 'common'>;
}
