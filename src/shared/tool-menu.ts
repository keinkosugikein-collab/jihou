// ヘッダーのメニュー（グループ名と「メニュー▼」）。開閉は details に任せ、次を足す：
// - 1つ開いたら、ほかのメニューは閉じる
// - メニューの外側を押すと閉じる
// - Escape で閉じ、そのメニューのボタンに戻る（全画面の解除などには使わせない）
const menus = [...document.querySelectorAll<HTMLDetailsElement>('details[data-menu]')];
if (menus.length) {
  for (const menu of menus) {
    menu.addEventListener('toggle', () => {
      if (menu.open) for (const other of menus) if (other !== menu) other.open = false;
    });
  }
  document.addEventListener('click', (e) => {
    for (const menu of menus) if (menu.open && !menu.contains(e.target as Node)) menu.open = false;
  });
  window.addEventListener(
    'keydown',
    (e) => {
      const menu = menus.find((m) => m.open);
      if (e.key !== 'Escape' || !menu) return;
      e.preventDefault();
      e.stopPropagation();
      menu.open = false;
      menu.querySelector('summary')!.focus();
    },
    true,
  );
}
