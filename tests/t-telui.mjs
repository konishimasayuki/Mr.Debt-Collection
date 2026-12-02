// カレンダーの電話ボタン（tel-seed.mjs の土台で走らせる）
import { 開く, 入る, check, 終わる } from './ui.js';

const b = await 開く();
const p = await 入る(b);
const errs = [];
p.on('pageerror', (e) => errs.push(String(e)));

const 今日 = await p.evaluate(() => {
  const d = new Date(Date.now() + 9 * 3600000);
  return d.toISOString().slice(0, 10);
});
await p.click('.tab:has-text("顧客一覧")');
await p.waitForSelector('tbody tr.clickable');
await p.waitForTimeout(500);
await p.locator('tbody tr.clickable', { hasText: 'アオキ 一郎' }).locator('td.nm b').click();
await p.waitForSelector('.cal');
await p.waitForTimeout(600);

const 今日の枠 = p.locator(`.cal-c[data-iso="${今日}"]`);
const 電話 = 今日の枠.locator('button[data-k="電話"]');
const メモ = p.locator('.sec', { has: p.locator('h3:text-is("この顧客についてのメモ")') }).locator('textarea');
const 赤 = 'rgb(208, 2, 27)';
const 黒 = 'rgb(22, 24, 26)';
const 色 = (l) => l.evaluate((e) => getComputedStyle(e).color);

console.log('■ 今日の枠に電話ボタンがある');
check('ある', (await 電話.count()) === 1);
check('はじめは赤くない', !(await 電話.getAttribute('class')).includes('on'));
check('はじめは黒い受話器', (await 色(電話)) === 黒, await 色(電話));
check('ほかの日（未来）には無い', (await p.locator('.cal-c button[data-k="電話"]').count()) === 1);
if (今日.slice(8) !== '01') {
  const 一日 = p.locator(`.cal-c[data-iso="${今日.slice(0, 8)}01"] [data-k="電話の印"]`);
  check('前に電話した日は赤い受話器（押せない）', (await 一日.count()) === 1
    && (await 色(一日)) === 赤);
}
await p.locator('.cal').screenshot({ path: '/tmp/tel-1.png' });

console.log('■ 押すと赤くなり、メモに足される');
await 電話.click();
await p.waitForTimeout(1200);
check('赤くなる', (await 電話.getAttribute('class')).includes('on'));
check('赤い受話器になる', (await 色(電話)) === 赤, await 色(電話));
await 電話.hover();
check('マウスが乗っても赤い受話器のまま', (await 色(電話)) === 赤, await 色(電話));
const 行 = (await メモ.inputValue()).split('\n');
check('前のメモは残る', 行[0] === '夜はつながりやすい', 行);
const 形 = new RegExp(`^${今日.replace(/-/g, '/')}/\\d{2}:\\d{2}に電話、繋がらず$`);
check('「yyyy/mm/dd/hh:mmに電話、繋がらず」が後ろに足される', 行.length === 2 && 形.test(行[1]), 行);
check('電話を押しても、日の欄（約束を入れる欄）は開かない', (await p.locator('.day-box').count()) === 0);
await p.locator('.cal').screenshot({ path: '/tmp/tel-2.png' });

console.log('■ 書きかけのメモがあっても消えない');
await メモ.fill((await メモ.inputValue()) + '\n書きかけの一言');
await 電話.click();
await p.waitForTimeout(1200);
const 後 = await メモ.inputValue();
check('書きかけが残る', 後.includes('書きかけの一言'), 後);
check('新しい1行も足される', 後.split('\n').filter((x) => 形.test(x)).length === 2, 後);
check('2回目は回数が出る', (await 電話.innerText()).trim() === '2', await 電話.innerText());
await p.click('button:has-text("メモを保存")');
await p.waitForTimeout(1000);

console.log('■ 日の枠を押すと、今までどおり約束の欄が開く');
await 今日の枠.locator('.cal-d').click();
await p.waitForTimeout(500);
check('開く', (await p.locator('.day-box').count()) === 1);

console.log('■ 押し間違いは、日の欄から1回ずつ取り消せる');
const 欄 = p.locator('.day-box [data-k="その日の電話"]');
check('その日の電話が2回並ぶ', (await 欄.locator('.day-tel-r').count()) === 2,
  await 欄.count() ? await 欄.innerText() : 'なし');
await 欄.locator('.day-tel-r').last().locator('button:has-text("取り消す")').click();
await p.waitForTimeout(1500);
check('受話器の回数が消える（1回に戻る）', (await 電話.innerText()).trim() === '', await 電話.innerText());
check('赤いまま（まだ1回ある）', (await 色(電話)) === 赤);
const 取後 = await メモ.inputValue();
check('メモから最後の1行が消える', 取後.split('\n').filter((x) => 形.test(x)).length === 1, 取後);
check('書きかけだった一言は残る', 取後.includes('書きかけの一言'), 取後);
await 今日の枠.locator('.cal-d').click();
await p.waitForTimeout(500);
await p.locator('.day-box [data-k="その日の電話"] button:has-text("取り消す")').click();
await p.waitForTimeout(1500);
check('0回になると黒い受話器に戻る', (await 色(電話)) === 黒 && !(await 電話.getAttribute('class')).includes('on'),
  await 色(電話));
check('メモから電話の行が無くなる', (await メモ.inputValue()).split('\n').filter((x) => 形.test(x)).length === 0,
  await メモ.inputValue());
await 電話.click();          // 読み直しの確かめのため、もう一度かけておく
await p.waitForTimeout(1200);

console.log('■ 読み直しても赤いまま（記録に残っている）');
await p.reload({ waitUntil: 'networkidle' });
await p.click('.tab:has-text("顧客一覧")');
await p.waitForSelector('tbody tr.clickable');
await p.locator('tbody tr.clickable', { hasText: 'アオキ 一郎' }).locator('td.nm b').click();
await p.waitForSelector('.cal');
await p.waitForTimeout(600);
check('赤い', (await p.locator(`.cal-c[data-iso="${今日}"] button[data-k="電話"]`).getAttribute('class')).includes('on'));
const 保存後 = await メモ.inputValue();
check('保存したメモに書きかけと電話1行', 保存後.includes('書きかけの一言')
  && 保存後.split('\n').filter((x) => 形.test(x)).length === 1, 保存後);

console.log('■ スマホでも押せて、はみ出さない');
const sp = await 入る(b, 390, 844);
await sp.click('.tab:has-text("顧客一覧")');
await sp.waitForSelector('tbody tr.clickable');
await sp.locator('tbody tr.clickable', { hasText: 'アオキ 一郎' }).locator('td.nm b').click();
await sp.waitForSelector('.cal');
await sp.waitForTimeout(600);
const 枠 = await sp.locator(`.cal-c[data-iso="${今日}"] button[data-k="電話"]`).boundingBox();
check('指で押せる大きさ（20px以上）', 枠 && 枠.width >= 20 && 枠.height >= 20, 枠);
check('はみ出さない', await sp.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
await sp.locator('.cal').screenshot({ path: '/tmp/tel-sp.png' });

check('JSのエラーが出ていない', errs.length === 0, errs.slice(0, 3));
await 終わる(b);
