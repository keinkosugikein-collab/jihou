import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  CITIES, DEFAULT_CITY_IDS, MAX_CITIES, formatCitiesHash, normalize, parseCitiesHash, sanitizeIds, searchCities,
} from '../src/tools/world/cities.ts';
import {
  dayDiffFromJapan, isDaytime, isDst, isSupportedZone, isWeekend, isWorkHour, nextTransition, partsAt, zoneOffset, zoneTime,
} from '../src/tools/world/zone.ts';

const at = (iso: string) => Date.parse(iso);
const hms = (tz: string, iso: string) => {
  const z = zoneTime(tz, at(iso))!;
  const p = (n: number) => String(n).padStart(2, '0');
  return `${z.year}-${p(z.month)}-${p(z.day)} ${p(z.hour)}:${p(z.minute)}:${p(z.second)}`;
};

// ---- 都市の一覧 ----

test('都市の一覧：すべてのタイムゾーン名がこのブラウザ（Node の Intl）で使える', () => {
  for (const c of CITIES) {
    assert.ok(isSupportedZone(c.tz), `${c.ja}: ${c.tz}`);
    const offset = zoneOffset(c.tz, at('2026-12-18T00:00:00Z'))!;
    assert.ok(offset >= -12 * 60 && offset <= 14 * 60, `${c.ja}: 時差 ${offset}分`);
  }
});

test('都市の一覧：id と日本語名が重ならず、id は英小文字・数字・ハイフンだけ', () => {
  assert.ok(CITIES.length >= 200, `${CITIES.length}都市`);
  assert.equal(new Set(CITIES.map((c) => c.id)).size, CITIES.length);
  assert.equal(new Set(CITIES.map((c) => c.ja)).size, CITIES.length);
  for (const c of CITIES) {
    assert.match(c.id, /^[a-z0-9]+(-[a-z0-9]+)*$/, c.id);
    assert.ok(c.ja && c.en && c.country, c.id);
  }
});

test('都市の一覧：最初に表示する8都市がある', () => {
  assert.deepEqual(DEFAULT_CITY_IDS, ['tokyo', 'new-york', 'los-angeles', 'london', 'paris', 'seoul', 'singapore', 'sydney']);
  assert.deepEqual(sanitizeIds(DEFAULT_CITY_IDS), DEFAULT_CITY_IDS);
});

test('使えないタイムゾーン名は null（ページ全体は止めない）', () => {
  assert.equal(isSupportedZone('Asia/Nowhere'), false);
  assert.equal(zoneTime('Asia/Nowhere', Date.now()), null);
});

// ---- サマータイムの切り替わり ----

test('ニューヨーク：サマータイムの始まり（2027-03-14 2:00 → 3:00）', () => {
  const tz = 'America/New_York';
  assert.equal(hms(tz, '2027-03-14T06:59:59Z'), '2027-03-14 01:59:59');
  assert.equal(hms(tz, '2027-03-14T07:00:00Z'), '2027-03-14 03:00:00');
  assert.equal(zoneOffset(tz, at('2027-03-14T06:59:59Z')), -300);
  assert.equal(zoneOffset(tz, at('2027-03-14T07:00:00Z')), -240);
  assert.equal(isDst(tz, at('2027-03-14T06:59:59Z')), false);
  assert.equal(isDst(tz, at('2027-03-14T07:00:00Z')), true);
  const next = nextTransition(tz, at('2027-03-05T12:34:56Z'))!;
  assert.deepEqual(next, { at: at('2027-03-14T07:00:00Z'), offset: -240, toDst: true });
});

test('ニューヨーク：サマータイムの終わり（2027-11-07 2:00 → 1:00）', () => {
  const tz = 'America/New_York';
  assert.equal(hms(tz, '2027-11-07T05:59:59Z'), '2027-11-07 01:59:59');
  assert.equal(hms(tz, '2027-11-07T06:00:00Z'), '2027-11-07 01:00:00');
  assert.equal(isDst(tz, at('2027-11-07T05:59:59Z')), true);
  assert.equal(isDst(tz, at('2027-11-07T06:00:00Z')), false);
  assert.deepEqual(nextTransition(tz, at('2027-11-01T00:00:00Z')), { at: at('2027-11-07T06:00:00Z'), offset: -300, toDst: false });
});

test('ロンドン：サマータイムの始まり（2027-03-28 1:00 → 2:00）', () => {
  assert.equal(hms('Europe/London', '2027-03-28T00:59:59Z'), '2027-03-28 00:59:59');
  assert.equal(hms('Europe/London', '2027-03-28T01:00:00Z'), '2027-03-28 02:00:00');
  assert.deepEqual(nextTransition('Europe/London', at('2027-03-20T00:00:00Z')), { at: at('2027-03-28T01:00:00Z'), offset: 60, toDst: true });
});

test('シドニー（南半球）：1月はサマータイム中、4月に終わり10月に始まる', () => {
  const tz = 'Australia/Sydney';
  assert.equal(isDst(tz, at('2027-01-15T00:00:00Z')), true);
  assert.equal(isDst(tz, at('2027-07-15T00:00:00Z')), false);
  assert.equal(hms(tz, '2027-04-03T15:59:59Z'), '2027-04-04 02:59:59');
  assert.equal(hms(tz, '2027-04-03T16:00:00Z'), '2027-04-04 02:00:00');
  assert.deepEqual(nextTransition(tz, at('2027-03-25T00:00:00Z')), { at: at('2027-04-03T16:00:00Z'), offset: 600, toDst: false });
  assert.deepEqual(nextTransition(tz, at('2026-09-25T00:00:00Z')), { at: at('2026-10-03T16:00:00Z'), offset: 660, toDst: true });
});

test('サマータイムのない都市は、切り替えの予告が出ない', () => {
  for (const tz of ['Asia/Tokyo', 'America/Phoenix', 'Australia/Brisbane', 'Asia/Singapore']) {
    assert.equal(nextTransition(tz, at('2027-01-01T00:00:00Z'), 366 * 86_400_000), null, tz);
    assert.equal(isDst(tz, at('2027-07-01T00:00:00Z')), false, tz);
  }
});

test('切り替えの予告は14日先まで', () => {
  assert.equal(nextTransition('America/New_York', at('2027-02-27T00:00:00Z')), null);
  assert.ok(nextTransition('America/New_York', at('2027-03-01T00:00:00Z')));
});

// ---- 日付変更線・半端な時差 ----

test('日付変更線をまたぐ都市：同じ瞬間でも日付が違う', () => {
  const t = at('2026-12-18T12:00:00Z'); // 日本時間 12/18 21:00
  assert.equal(hms('Pacific/Kiritimati', '2026-12-18T12:00:00Z'), '2026-12-19 02:00:00');
  assert.equal(dayDiffFromJapan(t, zoneOffset('Pacific/Kiritimati', t)!), 1);
  assert.equal(hms('Pacific/Pago_Pago', '2026-12-18T12:00:00Z'), '2026-12-18 01:00:00');
  assert.equal(dayDiffFromJapan(t, zoneOffset('Pacific/Pago_Pago', t)!), 0);
  assert.equal(dayDiffFromJapan(t, zoneOffset('Pacific/Auckland', t)!), 1, 'オークランドは翌日 1:00');
  const morning = at('2026-12-18T00:30:00Z'); // 日本時間 12/18 9:30
  assert.equal(dayDiffFromJapan(morning, zoneOffset('Pacific/Honolulu', morning)!), -1, 'ホノルルは前日 14:30');
  assert.equal(dayDiffFromJapan(morning, zoneOffset('America/New_York', morning)!), -1);
  assert.equal(dayDiffFromJapan(morning, zoneOffset('Asia/Tokyo', morning)!), 0);
});

test('30分・45分単位の時差', () => {
  const t = at('2026-12-18T12:00:00Z');
  assert.equal(zoneOffset('Asia/Kolkata', t), 330);
  assert.equal(zoneOffset('Asia/Kathmandu', t), 345);
  assert.equal(zoneOffset('America/St_Johns', t), -210);
  assert.equal(zoneOffset('Pacific/Chatham', t), 825);
  assert.equal(zoneOffset('Australia/Adelaide', t), 630);
  assert.equal(hms('Asia/Kathmandu', '2026-12-18T12:00:00Z'), '2026-12-18 17:45:00');
});

test('分の変わり目をまたいでも時差と秒が正しい（時差は分ごとに覚えておく）', () => {
  const tz = 'Europe/Paris';
  for (let t = at('2027-03-28T00:59:58Z'); t <= at('2027-03-28T01:00:02Z'); t += 500) {
    const offset = t < at('2027-03-28T01:00:00Z') ? 60 : 120;
    assert.equal(zoneOffset(tz, t), offset, new Date(t).toISOString());
    assert.deepEqual(zoneTime(tz, t), partsAt(t, offset));
  }
});

// ---- 昼夜・休日・勤務時間 ----

test('昼夜・休日・勤務時間の印', () => {
  assert.equal(isDaytime(5), false);
  assert.equal(isDaytime(6), true);
  assert.equal(isDaytime(17), true);
  assert.equal(isDaytime(18), false);
  assert.equal(isWeekend(0), true);
  assert.equal(isWeekend(6), true);
  assert.equal(isWeekend(5), false);
  const friday10 = partsAt(at('2026-12-18T10:00:00Z'), 0); // 金曜 10:00
  assert.equal(isWorkHour(friday10), true);
  assert.equal(isWorkHour(partsAt(at('2026-12-18T18:00:00Z'), 0)), false, '18時は勤務時間の外');
  assert.equal(isWorkHour(partsAt(at('2026-12-19T10:00:00Z'), 0)), false, '土曜は勤務時間にしない');
});

// ---- 共有URL ----

test('共有URL：#w= で都市を読み書きする', () => {
  assert.equal(formatCitiesHash(['tokyo', 'london']), 'w=tokyo,london');
  assert.deepEqual(parseCitiesHash('#w=tokyo,london'), ['tokyo', 'london']);
  assert.deepEqual(parseCitiesHash('#w=tokyo,nowhere,tokyo,paris'), ['tokyo', 'paris'], '知らない都市と重複は除く');
  assert.equal(parseCitiesHash('#w=nowhere'), null);
  assert.equal(parseCitiesHash('#t=2027-01-01T10:00'), null);
  assert.equal(parseCitiesHash(''), null);
  const many = CITIES.slice(0, 30).map((c) => c.id);
  assert.equal(parseCitiesHash(`#${formatCitiesHash(many)}`)!.length, MAX_CITIES);
});

// ---- 検索 ----

test('検索：日本語・ひらがな・英語・国名・旧名で見つかる', () => {
  const first = (q: string) => searchCities(q)[0]?.id;
  assert.equal(first('ロンドン'), 'london');
  assert.equal(first('ろん'), 'london');
  assert.equal(first('London'), 'london');
  assert.equal(first('ＬＯＮＤＯＮ'), 'london');
  assert.equal(first('にゅーよーく'), 'new-york');
  assert.equal(first('ニュー ヨーク'), 'new-york');
  assert.equal(first('とうきょう'), 'tokyo');
  assert.equal(first('キエフ'), 'kyiv');
  assert.equal(first('ハワイ'), 'honolulu');
  assert.ok(searchCities('イギリス').some((c) => c.id === 'london'));
  assert.ok(searchCities('オーストラリア', 20).some((c) => c.id === 'sydney'));
  assert.deepEqual(searchCities(''), []);
  assert.deepEqual(searchCities('zzzz'), []);
  assert.equal(normalize('サンホセ（コスタリカ）'), 'さんほせこすたりか');
});
