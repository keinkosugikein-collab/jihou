// 広告の読み込み（ADS_ENABLED のときだけ AdsLoader.astro から呼ばれる）。
//
// 1. ページの読み込みが終わり、時刻の補正の最初の測定（/api/time への5回の問い合わせ）が終わってから、
//    アドセンスのスクリプトを読み込む。広告の通信や処理が、往復時間の測定に混ざらないようにするため。
//    時刻の補正がないページ（ポモドーロ・インターバル）は、読み込みが終わって手が空いたら。
// 2. 各枠は、画面に近づいてから（1画面ぶん手前で）広告ユニットを作る。
// 3. 全画面表示のあいだは新しく読み込まない（表示も CSS で隠す）。
// 4. 広告が来なかった枠・スクリプトが読み込めなかったときは、枠をたたむ（CSS の .ad-empty）。

const SCRIPT_URL = 'https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js';
/** 時刻の補正の最初の測定を待つ上限 */
const SYNC_WAIT_MS = 8000;
/** 画面のどれだけ手前で読み込むか */
const NEAR = '100% 0px';

declare global {
  interface Window { adsbygoogle?: unknown[] }
}

const isFullscreen = () => !!document.fullscreenElement || !!document.querySelector('.is-full, .is-pseudo-full');

function afterLoad(): Promise<void> {
  return document.readyState === 'complete'
    ? Promise.resolve()
    : new Promise((resolve) => addEventListener('load', () => resolve(), { once: true }));
}

/** 時刻の補正の最初の測定が終わるまで待つ（sync-client.ts が html の data-time-sync で知らせる） */
function afterTimeSync(): Promise<void> {
  if (document.documentElement.dataset.timeSync !== 'measuring') return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => { clearTimeout(timer); resolve(); };
    const timer = setTimeout(done, SYNC_WAIT_MS);
    document.addEventListener('jihou:time-ready', done, { once: true });
  });
}

function idle(): Promise<void> {
  return new Promise((resolve) => {
    if ('requestIdleCallback' in window) requestIdleCallback(() => resolve(), { timeout: 2000 });
    else setTimeout(resolve, 200);
  });
}

function loadScript(): Promise<void> {
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.async = true;
    script.src = SCRIPT_URL;
    script.crossOrigin = 'anonymous';
    script.onload = () => resolve();
    script.onerror = () => reject(new Error('adsbygoogle'));
    document.head.append(script);
  });
}

/** 枠の中に広告ユニットを作って、アドセンスに埋めてもらう */
function fill(box: HTMLElement): void {
  const ins = document.createElement('ins');
  ins.className = 'adsbygoogle';
  ins.dataset.adClient = box.dataset.adClient!;
  ins.dataset.adSlot = box.dataset.adUnit!;
  if (box.dataset.adTest) ins.dataset.adtest = 'on';
  box.append(ins);
  // 広告が来なかったら（data-ad-status="unfilled"）枠をたたむ
  new MutationObserver((_, observer) => {
    const status = ins.dataset.adStatus;
    if (!status) return;
    observer.disconnect();
    if (status === 'unfilled') box.closest('.ad')?.classList.add('ad-empty');
  }).observe(ins, { attributes: true, attributeFilter: ['data-ad-status'] });
  try {
    (window.adsbygoogle = window.adsbygoogle || []).push({});
  } catch {
    box.closest('.ad')?.classList.add('ad-empty');
  }
}

export async function startAds(): Promise<void> {
  const boxes = [...document.querySelectorAll<HTMLElement>('.ad-box')];
  if (boxes.length === 0) return;
  await afterLoad();
  await afterTimeSync();
  await idle();
  try {
    await loadScript();
  } catch {
    // 広告を止める拡張機能など。空の枠を残さない
    for (const box of boxes) box.closest('.ad')?.classList.add('ad-empty');
    return;
  }

  const waiting = new Set(boxes);
  const near = new Set<HTMLElement>();
  const fillNear = () => {
    if (isFullscreen()) return;
    for (const box of near) {
      if (!waiting.has(box)) continue;
      waiting.delete(box);
      observer.unobserve(box);
      fill(box);
    }
    if (waiting.size === 0) {
      observer.disconnect();
      classWatch.disconnect();
      document.removeEventListener('fullscreenchange', fillNear);
    }
  };
  // 全画面（代用の表示を含む）から戻ったら、近くにある枠を読み込む
  const classWatch = new MutationObserver(fillNear);
  const observer = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      const box = entry.target as HTMLElement;
      if (entry.isIntersecting) near.add(box);
      else near.delete(box);
    }
    fillNear();
  }, { rootMargin: NEAR });
  for (const box of boxes) observer.observe(box);
  document.addEventListener('fullscreenchange', fillNear);
  classWatch.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
}
