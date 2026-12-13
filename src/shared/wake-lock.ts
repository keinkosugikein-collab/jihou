// 「画面を消さない」（Screen Wake Lock API）。対応していないブラウザでは、押すとそのことを表示する。
// タブを切り替えると自動で解除されるので、戻ってきたときに取り直す。
export function setupWakeLock(
  button: HTMLButtonElement,
  note: HTMLElement,
  messages: { on: string; off: string; unsupported: string; failed: string },
): void {
  const supported = 'wakeLock' in navigator;
  let wanted = false;
  let lock: WakeLockSentinel | null = null;

  const render = () => {
    const on = wanted && lock !== null;
    button.textContent = on ? messages.on : messages.off;
    button.setAttribute('aria-pressed', String(on));
  };
  const say = (text: string) => {
    note.textContent = text;
    note.hidden = !text;
  };

  async function acquire() {
    try {
      lock = await navigator.wakeLock.request('screen');
      lock.addEventListener('release', () => {
        lock = null;
        render();
      });
      say('');
    } catch {
      lock = null;
      wanted = false;
      say(messages.failed);
    }
    render();
  }

  button.addEventListener('click', () => {
    if (!supported) return say(messages.unsupported);
    wanted = !wanted;
    if (wanted) void acquire();
    else void lock?.release();
    render();
  });

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && wanted && !lock) void acquire();
  });

  render();
}
