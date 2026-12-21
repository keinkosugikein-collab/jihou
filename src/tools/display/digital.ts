// デジタル時計の描き方。共通の動き（時刻合わせ・設定・全画面）は shell.ts。
// 1秒に1回、変わった文字だけを書き換える（日付は日が変わったときだけ）。
import { DIGITAL_FIELDS, digitalAt } from './engine.ts';
import { startClock } from './shell.ts';

const root = document.querySelector<HTMLElement>('.dsp-digital');
if (root) {
  startClock(root, DIGITAL_FIELDS, 'jihou:v1:digital:settings', ({ config, el, dateText }) => {
    const { am, pm } = config.messages.clock;
    const parts = { ampm: el('ampm'), h: el('h'), m: el('m'), s: el('s') };
    const dateEl = el('date');
    let hour = '24';
    let lastDate = '';
    const setText = (node: HTMLElement, text: string) => {
      if (node.textContent !== text) node.textContent = text;
    };
    return {
      apply(s) {
        hour = s.hour;
      },
      render(now, force) {
        const d = digitalAt(now, hour);
        setText(parts.ampm, d.ampm === 'am' ? am : d.ampm === 'pm' ? pm : '');
        setText(parts.h, d.h);
        setText(parts.m, d.m);
        setText(parts.s, d.s);
        const date = dateText(now);
        if (force || date !== lastDate) {
          lastDate = date;
          setText(dateEl, date);
        }
      },
    };
  });
}
