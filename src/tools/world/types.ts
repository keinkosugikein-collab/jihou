import type { ContentPage } from '../../data';
import type { Messages } from '../../i18n';

export type WorldPage = ContentPage;

/** World.astro から app.ts に渡す設定 */
export interface WorldConfig {
  messages: Pick<Messages, 'world' | 'wake' | 'common'> & { status: Messages['clock']['status']; device: Messages['clock']['device'] };
}
