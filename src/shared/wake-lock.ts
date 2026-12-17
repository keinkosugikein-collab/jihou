// 「画面を消さない」（Screen Wake Lock API）。対応していないブラウザでは、押すとそのことを表示する。
// タブを切り替えると自動で解除されるので、戻ってきたときに取り直す。
export function setupWakeLock(
  button: HTMLButtonElement,
  note: HTMLElement,
  messages: { on: string; off: string; unsupported: string; failed: string },
  /** initial: 最初からオンにする（取れなかったら、画面を操作したときにもう一度取る） */
  options: { initial?: boolean } = {},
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
    // 表示（オン・オフ）の反対にする。最初からオンの設定で、まだ取れていないときに押したらオンにする
    wanted = !(wanted && lock !== null);
    if (wanted) void acquire();
    else void lock?.release();
    render();
  });

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && wanted && !lock) void acquire();
  });

  if (options.initial && supported) {
    wanted = true;
    // ページを開いただけでは取れないブラウザがあるので、そのときは黙って待ち、最初の操作で取り直す
    navigator.wakeLock.request('screen').then((sentinel) => {
      lock = sentinel;
      lock.addEventListener('release', () => {
        lock = null;
        render();
      });
      render();
    }, () => {
      const retry = (event: Event) => {
        if (button.contains(event.target as Node)) return; // ボタンを押したときは、ボタンの処理に任せる
        removeEventListener('pointerdown', retry, true);
        if (wanted && !lock && !document.hidden) void acquire();
      };
      addEventListener('pointerdown', retry, true);
    });
  }

  render();
}
