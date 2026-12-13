// root を全画面表示にする。ボタンの文言は切り替えて表示する
export function setupFullscreen(
  root: HTMLElement,
  button: HTMLButtonElement,
  labels: { enter: string; exit: string },
): void {
  const isPseudo = () => root.classList.contains('is-pseudo-full');

  const render = () => {
    const on = document.fullscreenElement === root || isPseudo();
    root.classList.toggle('is-full', on);
    button.textContent = on ? labels.exit : labels.enter;
  };

  /** iPhone の Safari は要素の全画面に対応していないため、画面いっぱいの表示で代用する */
  const setPseudo = (on: boolean) => {
    root.classList.toggle('is-pseudo-full', on);
    document.documentElement.classList.toggle('no-scroll', on);
    render();
  };

  button.addEventListener('click', async () => {
    if (isPseudo()) return setPseudo(false);
    if (document.fullscreenElement) return document.exitFullscreen();
    try {
      if (!root.requestFullscreen) throw new Error('unsupported');
      // 要求の結果が返ってこない環境（アプリ内ブラウザなど）もあるので、待ち時間を区切る
      await Promise.race([
        root.requestFullscreen(),
        new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 1500)),
      ]);
    } catch {
      setPseudo(true);
    }
  });

  document.addEventListener('fullscreenchange', () => {
    // 本物の全画面になったら代用表示は解除する
    if (document.fullscreenElement) setPseudo(false);
    else render();
  });

  // window で受けるので、ツール側（document）が Escape を使って preventDefault した場合は何もしない
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !e.defaultPrevented && isPseudo()) setPseudo(false);
  });

  render();
}
