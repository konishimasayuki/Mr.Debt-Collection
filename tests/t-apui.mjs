// 分割購入申込書の枠（顧客ページ）：違う所を選んで反映する。モーダルにしない（ほかの所は押せる）
import { 開く, 入る, check, 終わる } from './ui.js';

const b = await 開く();
const p = await 入る(b);
const errs = [];
p.on('pageerror', (e) => errs.push(String(e)));
await p.click('.tab:has-text("顧客一覧")');
await p.waitForSelector('tbody tr.clickable');
await p.click('td:has-text("申込 一郎")');
await p.waitForSelector('.ap-box');
await p.waitForTimeout(500);
const 枠 = p.locator('.ap-box');
console.log('■ 枠が出る');
check('見出し', (await 枠.innerText()).includes('分割購入申込書'), await 枠.innerText());
check('違う所が2件', (await 枠.locator('.ap-t tbody tr').count()) === 2, await 枠.locator('.ap-t tbody tr').count());
check('空いていた欄に入れた数が出る', (await 枠.innerText()).includes('空いていた欄に入れました'), await 枠.innerText());
check('モーダルではない（窓が出ていない）', (await p.locator('.modal, [role="dialog"]').count()) === 0);
check('空いていた欄は入っている（緊急連絡先）', (await p.locator('.kin').innerText()).includes('申込 次郎'), await p.locator('.kin').innerText());
await p.screenshot({ path: '/tmp/ap-before.png', fullPage: true });

console.log('■ 選んで反映');
await 枠.locator('tr:has-text("住所") .ap-pick.new input').check();
await 枠.locator('button:has-text("選んだ値で反映する")').click();
await p.waitForSelector('.ap-msg');
check('反映したと出る', (await 枠.locator('.ap-msg').innerText()).includes('申込書の値にしたもの 1件'), await 枠.locator('.ap-msg').innerText());
check('違う所が無くなる', (await 枠.innerText()).includes('今の値と違う所はありません'), await 枠.innerText());
await p.waitForTimeout(600);
check('住所が申込書の値になる', (await p.locator('.rec-top, .head-info, body').first().innerText()).includes('福岡県福岡市中央区4-5-6'));
console.log('■ 全部の項目');
await 枠.locator('button:has-text("申込書の全部の項目を見る")').click();
const 全 = await 枠.locator('.ap-all').innerText();
check('車・関係・緊急連絡先が見られる', 全.includes('ZRR80-1234567') && 全.includes('申込予定者との関係') && 全.includes('父') && 全.includes('モウシコミ ジロウ'), 全);
await p.screenshot({ path: '/tmp/ap-after.png', fullPage: true });
check('画面のエラーなし', errs.length === 0, errs);
await 終わる(b);
