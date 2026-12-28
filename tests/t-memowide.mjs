// 顧客一覧の右端のメモが見切れないこと（memo-wide-seed.mjs の土台で走らせる）
// 名前の欄に札が多い人・よみが長い人・長いメモの人がいても、表が入れ物より広くならない
import { 開く, 入る, check, 終わる } from './ui.js';

const b = await 開く();
for (const 幅 of [1760, 1366, 1024]) {
  console.log(`■ 画面の幅 ${幅}px`);
  const p = await 入る(b, 幅, 900);
  await p.click('.tab:has-text("顧客一覧")');
  await p.waitForSelector('tbody tr.clickable');
  await p.waitForTimeout(700);
  const r = await p.evaluate(() => {
    const tw = document.querySelector('.card.tw');
    const t = tw.querySelector('table');
    const th = [...t.querySelectorAll('thead th')].pop();
    const 長い = [...t.querySelectorAll('tbody tr.clickable')]
      .find((tr) => tr.innerText.includes('アオヤマ')).querySelector('td.memo');
    const 箱 = tw.getBoundingClientRect();
    return {
      箱: Math.round(tw.clientWidth), 表: Math.round(t.scrollWidth),
      右端の見出し: th.innerText.trim(), メモの幅: Math.round(th.getBoundingClientRect().width),
      メモの右端: Math.round(長い.getBoundingClientRect().right), 箱の右端: Math.round(箱.right),
    };
  });
  check('表が入れ物より広くならない（横にはみ出さない）', r.表 <= r.箱 + 1, r);
  check('右端の列はメモ', r.右端の見出し === 'メモ', r.右端の見出し);
  check('長いメモの欄も入れ物の中に収まる', r.メモの右端 <= r.箱の右端 + 1, r);
  check('メモの欄に幅が取れている（250px以上）', r.メモの幅 >= 250, r.メモの幅);
  const 会社 = await p.locator('tbody tr.clickable', { hasText: 'イシカワ' }).locator('td[data-label="債権譲渡会社"]');
  check('会社名を言葉の途中で折らない（1行）', await 会社.evaluate((e) => {
    const lh = parseFloat(getComputedStyle(e).lineHeight) || 20;
    const r2 = document.createRange(); r2.selectNodeContents(e);
    return r2.getClientRects().length === 1 || r2.getBoundingClientRect().height < lh * 1.5;
  }));
  await p.close();
}
await 終わる(b);
