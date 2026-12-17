import type { ContentPage } from '../../data';
import type { Messages } from '../../i18n';

export type PomodoroPage = ContentPage;

/** Pomodoro.astro から app.ts に渡す設定 */
export interface PomodoroConfig {
  messages: Pick<Messages, 'pomodoro' | 'sound' | 'wake' | 'common'>;
}
