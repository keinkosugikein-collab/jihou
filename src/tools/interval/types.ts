import type { ContentPage } from '../../data';
import type { Messages } from '../../i18n';

export type IntervalPage = ContentPage;

/** Interval.astro から app.ts に渡す設定 */
export interface IntervalConfig {
  messages: Pick<Messages, 'interval' | 'sound' | 'wake' | 'common'>;
}
