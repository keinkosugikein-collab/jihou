// アナログ時計の描き方。共通の動き（時刻合わせ・設定・全画面）は shell.ts。
//
// - カチカチ：1秒に1回、3本の針の角度を書き換える
// - なめらか：秒針はブラウザのアニメーション（1分で1周）に任せる。プログラムが毎回描くことはしないので軽い。
//   毎フレーム（1秒に60回）描くとCPUを多く使うため、1秒に10回（0.6度ずつ）進める。見た目はほぼなめらかで、
//   CPUは毎フレームの約半分（2026-12-21の計測）。区切りの分だけ遅れないよう、半分（0.05秒）先に進めておく。
//   アニメーションの位置は正しい時刻に合わせ、時刻の基準が変わったときと、ずれが出たときだけ合わせ直す
import { ANALOG_FIELDS, handAngles, msIntoMinute } from './engine.ts';
import { jstParts } from '../../shared/jst.ts';
import { startClock } from './shell.ts';

/** なめらかな秒針の位置が、正しい時刻からこれ以上ずれたら合わせ直す（ミリ秒） */
const DRIFT_MS = 40;
/** なめらかな秒針の進み方：1分を600に区切る（1秒に10回） */
const SWEEP_STEPS = 600;
/** 区切りの半分だけ先に進めて、正しい時刻とのずれを ±0.05秒に収める */
const SWEEP_LEAD_MS = 60_000 / SWEEP_STEPS / 2;

const root = document.querySelector<HTMLElement>('.dsp-analog');
if (root) {
  startClock(root, ANALOG_FIELDS, 'jihou:v1:analog:settings', ({ config, el, dateText }) => {
    const { am, pm } = config.messages.clock;
    const hands = { h: el('hand-h'), m: el('hand-m'), s: el('hand-s') };
    const dateEl = el('date');
    const spoken = el('spoken');
    let motion = 'tick';
    let sweep: Animation | null = null;
    let last = { h: NaN, m: NaN, s: NaN };
    let lastDate = '';
    let lastSpoken = '';

    const turn = (node: HTMLElement, deg: number) => {
      node.style.transform = `rotate(${deg}deg)`;
    };

    function startSweep(now: number) {
      if (!sweep) {
        hands.s.style.transform = '';
        sweep = hands.s.animate([{ transform: 'rotate(0deg)' }, { transform: 'rotate(360deg)' }], {
          duration: 60_000,
          iterations: Infinity,
          easing: `steps(${SWEEP_STEPS})`,
        });
      }
      sweep.currentTime = (msIntoMinute(now) + SWEEP_LEAD_MS) % 60_000;
    }

    function stopSweep() {
      sweep?.cancel();
      sweep = null;
    }

    return {
      apply(s) {
        motion = s.motion;
        last = { h: NaN, m: NaN, s: NaN };
        if (motion !== 'smooth') stopSweep();
      },
      render(now, force) {
        const a = handAngles(now, 'tick');
        if (a.h !== last.h) turn(hands.h, a.h);
        if (a.m !== last.m) turn(hands.m, a.m);
        if (motion === 'smooth') {
          const at = (msIntoMinute(now) + SWEEP_LEAD_MS) % 60_000;
          const current = Number(sweep?.currentTime ?? NaN) % 60_000;
          const gap = Math.abs(current - at);
          if (!sweep || force || Math.min(gap, 60_000 - gap) > DRIFT_MS) startSweep(now);
        } else if (a.s !== last.s) {
          turn(hands.s, a.s);
        }
        last = a;
        const date = dateText(now);
        if (force || date !== lastDate) {
          lastDate = date;
          dateEl.textContent = date;
        }
        // 読み上げ用の時刻は分が変わったときだけ書き換える
        const p = jstParts(now);
        const text = `${p.hour < 12 ? am : pm}${p.hour % 12}時${p.minute}分`;
        if (text !== lastSpoken) {
          lastSpoken = text;
          spoken.textContent = text;
        }
      },
      resync(now) {
        if (motion === 'smooth') startSweep(now);
      },
      pause() {
        stopSweep();
        last = { h: NaN, m: NaN, s: NaN };
      },
    };
  });
}
