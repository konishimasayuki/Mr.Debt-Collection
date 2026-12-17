// カレンダーの電話ボタン（tel-seed.mjs の土台で走らせる）
// 電話の記録はメモには足さず、顧客ページの「電話の記録」欄と、顧客一覧の「最後の電話」に出す
import { 開く, 入る, check, 終わる } from './ui.js';

const b = await 開く();
const p = await 入る(b);
const errs = [];
p.on('pageerror', (e) => errs.push(String(e)));

const 今日 = await p.evaluate(() => {
  const d = new Date(Date.now() + 9 * 3600000);
  return d.toISOString().slice(0, 10);
});
const 開く人 = async (pg, 名) => {
  await pg.click('.tab:has-text("顧客一覧")');
  await pg.waitForSelector('tbody tr.clickable');
  await pg.waitForTimeout(500);
  await pg.locator('tbody tr.clickable', { hasText: 名 }).locator('td.nm b').click();
  await pg.waitForSelector('.cal');
  await pg.waitForTimeout(600);
};
await 開く人(p, 'アオキ 一郎');

const 今日の枠 = p.locator(`.cal-c[data-iso="${今日}"]`);
const 電話 = 今日の枠.locator('button[data-k="電話"]');
const メモ = p.locator('.sec', { has: p.locator('h3:text-is("この顧客についてのメモ")') }).locator('textarea');
const 記録欄 = p.locator('[data-k="電話の記録"]');
const 赤 = 'rgb(208, 2, 27)';
const 黒 = 'rgb(22, 24, 26)';
const 色 = (l) => l.evaluate((e) => getComputedStyle(e).color);
const 時刻の形 = new RegExp(`^${今日.replace(/-/g, '/')} \\d{2}:\\d{2}$`);

console.log('■ 今日の枠に電話ボタンがある');
check('ある', (await 電話.count()) === 1);
check('はじめは黒い受話器', (await 色(電話)) === 黒, await 色(電話));
check('ほかの日（未来）には無い', (await p.locator('.cal-c button[data-k="電話"]').count()) === 1);
if (今日.slice(8) !== '01') {
  const 一日 = p.locator(`.cal-c[data-iso="${今日.slice(0, 8)}01"] [data-k="電話の印"]`);
  check('前に電話した日は赤い受話器（押せない）', (await 一日.count()) === 1 && (await 色(一日)) === 赤);
}
check('電話の記録の欄がある（メモの上）', await p.evaluate(() => {
  const a = document.querySelector('[data-k="電話の記録"]');
  const m = [...document.querySelectorAll('.sec h3')].find((h) => h.innerText === 'この顧客についてのメモ');
  return a && m && a.getBoundingClientRect().top < m.getBoundingClientRect().top;
}));

console.log('■ 押すと赤くなり、電話の記録に残る（メモには足さない）');
const 前の件数 = await 記録欄.locator('.tel-log-r').count();
await 電話.click();
await p.waitForTimeout(1200);
check('赤い受話器になる', (await 色(電話)) === 赤, await 色(電話));
await 電話.hover();
check('マウスが乗っても赤い受話器のまま', (await 色(電話)) === 赤);
check('電話の記録に1件ふえる', (await 記録欄.locator('.tel-log-r').count()) === 前の件数 + 1);
const 先頭 = 記録欄.locator('.tel-log-r').first();
check('新しい順（いちばん上が今かけた分）', 時刻の形.test((await 先頭.locator('.tel-log-at').innerText()).trim()),
  await 先頭.innerText());
check('「電話、繋がらず」と出る', (await 先頭.innerText()).includes('電話、繋がらず'));
check('メモには足さない', (await メモ.inputValue()) === '夜はつながりやすい', await メモ.inputValue());
check('電話を押しても、日の欄（約束を入れる欄）は開かない', (await p.locator('.day-box').count()) === 0);
await 記録欄.screenshot({ path: '/tmp/tel-log.png' });

console.log('■ 書きかけのメモがあっても消えない');
await メモ.fill('夜はつながりやすい\n書きかけの一言');
await 電話.click();
await p.waitForTimeout(1200);
check('書きかけが残る', (await メモ.inputValue()) === '夜はつながりやすい\n書きかけの一言', await メモ.inputValue());
check('2回目は回数が出る', (await 電話.innerText()).trim() === '2', await 電話.innerText());
await p.click('button:has-text("メモを保存")');
await p.waitForTimeout(1000);

console.log('■ 日の枠を押すと、今までどおり約束の欄が開く');
await 今日の枠.locator('.cal-d').click();
await p.waitForTimeout(500);
check('開く', (await p.locator('.day-box').count()) === 1);

console.log('■ 押し間違いは、日の欄から1回ずつ取り消せる');
const 日の電話 = p.locator('.day-box [data-k="その日の電話"]');
check('その日の電話が2回並ぶ', (await 日の電話.locator('.day-tel-r').count()) === 2);
await 日の電話.locator('.day-tel-r').last().locator('button:has-text("取り消す")').click();
await p.waitForTimeout(1500);
check('受話器の回数が消える（1回に戻る）', (await 電話.innerText()).trim() === '', await 電話.innerText());
check('赤いまま（まだ1回ある）', (await 色(電話)) === 赤);

console.log('■ 電話の記録の欄からも取り消せる');
const 件数 = await 記録欄.locator('.tel-log-r').count();
await 記録欄.locator('.tel-log-r').first().locator('button:has-text("取り消す")').click();
await p.waitForTimeout(1500);
check('記録が1件減る', (await 記録欄.locator('.tel-log-r').count()) === 件数 - 1);
check('今日の分が0回になると黒い受話器に戻る', (await 色(電話)) === 黒, await 色(電話));
check('メモはそのまま', (await メモ.inputValue()) === '夜はつながりやすい\n書きかけの一言', await メモ.inputValue());
await 電話.click();          // 一覧の確かめのため、もう一度かけておく
await p.waitForTimeout(1200);

console.log('■ 顧客一覧：右端にメモ、その下に最後の電話');
await p.click('.tab:has-text("顧客一覧")');
await p.waitForSelector('tbody tr.clickable');
await p.waitForTimeout(800);
const 見出し = await p.locator('.card.tw thead').innerText();
check('右端の列はメモ', 見出し.trim().endsWith('メモ'), 見出し);
check('残債金額の列は無い', !見出し.includes('残債金額'), 見出し);
const 行 = p.locator('tbody tr.clickable', { hasText: 'アオキ 一郎' });
const 欄 = 行.locator('td.memo');
check('メモが改行ごと出る', (await 欄.innerText()).includes('夜はつながりやすい\n書きかけの一言'), await 欄.innerText());
check('最後の電話が出る', /☎ 最後の電話 \d{2}\/\d{2} \d{2}:\d{2}（繋がらず・計2回）/.test(
  await 欄.locator('[data-k="最後の電話"]').innerText()), await 欄.locator('[data-k="最後の電話"]').innerText());
check('行に残債金額は出ない', !(await 行.innerText()).includes('残債'), await 行.innerText());
check('総額は表の上に出る', (await p.locator('.sum-row').innerText()).includes('残債金額の総額'));
await p.locator('.card.tw table').screenshot({ path: '/tmp/memo-list.png' });

console.log('■ スマホでも押せて、はみ出さない');
const sp = await 入る(b, 390, 844);
await sp.click('.tab:has-text("顧客一覧")');
await sp.waitForSelector('tbody tr.clickable');
await sp.waitForTimeout(600);
check('一覧がはみ出さない', await sp.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
check('スマホでも、最後の電話はメモの下に出る（横に並ばない）', await sp.evaluate(() => {
  const td = [...document.querySelectorAll('tbody tr.clickable')]
    .find((tr) => tr.innerText.includes('アオキ 一郎')).querySelector('td.memo');
  const t = td.querySelector('[data-k="最後の電話"]').getBoundingClientRect();
  const r = document.createRange(); r.selectNodeContents(td.querySelector('.memo-in').firstChild);
  return t.top >= r.getBoundingClientRect().bottom - 1;
}));
await 開く人(sp, 'アオキ 一郎');
const 枠 = await sp.locator(`.cal-c[data-iso="${今日}"] button[data-k="電話"]`).boundingBox();
check('指で押せる大きさ（20px以上）', 枠 && 枠.width >= 20 && 枠.height >= 20, 枠);
check('はみ出さない', await sp.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));

check('JSのエラーが出ていない', errs.length === 0, errs.slice(0, 3));
await 終わる(b);
