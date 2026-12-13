// ヘッダーの「ツール▼」は details で開閉する。外側のタップと Escape でも閉じられるようにする
const menu = document.querySelector<HTMLDetailsElement>('.tool-menu');
if (menu) {
  document.addEventListener('click', (e) => {
    if (menu.open && !menu.contains(e.target as Node)) menu.open = false;
  });
  // capture で先に受け、メニューを閉じるだけの Escape が全画面解除などに使われないようにする
  window.addEventListener(
    'keydown',
    (e) => {
      if (e.key !== 'Escape' || !menu.open) return;
      e.preventDefault();
      menu.open = false;
      menu.querySelector('summary')!.focus();
    },
    true,
  );
}
