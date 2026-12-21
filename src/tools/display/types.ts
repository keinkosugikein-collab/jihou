import type { ContentPage } from '../../data';
import type { Messages } from '../../i18n';

export type DisplayPage = ContentPage;

/** ClockShell.astro から shell.ts に渡す設定 */
export interface DisplayConfig {
  messages: Pick<Messages, 'display' | 'wake' | 'common'> & { clock: Pick<Messages['clock'], 'date' | 'weekdays' | 'am' | 'pm'> };
}
