// オートリース状況とテナントタグの画面
import { check, 終わる, 開く, 入る } from './ui.js';
const b = await 開く();
const p = await 入る(b);
const タブ = (n) => p.click(`.tabs .tab:text-is("${n}")`);
const 絵 = process.env.SHOT;

await タブ('オートリース状況');
await p.waitForSelector('.ls-page tbody tr');
const 行数 = () => p.locator('.ls-page tbody tr').count();
check('全員出る', await 行数() === 36, await 行数());
const 題 = () => p.locator('.ls-h h3').allTextContents();
check('テナントごとに表が分かれる（未設定は最後）', (await 題()).join()
  === ['エンジン', 'スリーエイト', '未設定'].map((x) => `オートリース状況（${x}）`).join(), await 題());
check('27か月ぶんの列', await p.locator('.ls-page').nth(1).locator('thead th').count() === 28);
for (const [c, n] of [['ls-b', '青'], ['ls-y', '黄'], ['ls-r', '赤'], ['ls-x', '斜線']]) {
  check(`${n}のマスがある`, await p.locator(`.ls-page tbody td.${c}`).count() > 0);
}
if (絵) await p.screenshot({ path: `${絵}/lease.png` });
const 紙 = await p.pdf({ preferCSSPageSize: true, printBackground: true, ...(絵 ? { path: `${絵}/lease.pdf` } : {}) });
const 枚 = (紙.toString('latin1').match(/\/Type\s*\/Page\b/g) || []).length;
check('テナントごとに1枚（3枚）', 枚 === 3, 枚);
check('紙の向きは横', /MediaBox\s*\[\s*0 0 84[12][\d.]* 59[45]/.test(紙.toString('latin1')));

await p.selectOption('[data-k="テナントで絞る"]', { label: 'スリーエイト' });
check('テナントで絞れる', await 行数() === 12, await 行数());
check('選んだテナントの表だけになる', (await 題()).join() === 'オートリース状況（スリーエイト）', await 題());
await p.selectOption('[data-k="テナントで絞る"]', { label: '未設定' });
check('未設定で絞れる', await 行数() === 1);

// 一覧の返事を遅らせる。読み終える前に開けると、未設定の絞りが外れて全員が選ばれてしまう
await p.waitForTimeout(5100);   // 画面側の控え（5秒）が切れてから開く
await p.route('**/api/customers', async (r) => { await new Promise((x) => setTimeout(x, 800)); await r.continue(); });
await タブ('顧客一覧');
check('読み終えるまでテナントを付けるは押せない', await p.isDisabled('button:text-is("テナントを付ける")'));
await p.click('button:text-is("テナントを付ける")');
await p.waitForSelector('.tb-list');
check('はじめは未設定の方だけ', await p.locator('.tb-list label').count() === 1);
await p.waitForSelector('.modal [data-k="テナント"]:enabled');
await p.selectOption('.modal [data-k="テナント"]', { label: 'エンジン' });
await p.check('[data-k="全員を選ぶ"]');
if (絵) await p.screenshot({ path: `${絵}/bulk.png` });
await p.click('.modal-foot .btn-main');
await p.waitForSelector('.modal', { state: 'detached' });
await p.waitForFunction(() => document.querySelectorAll('td.nm .t-ten').length === 36);
check('まとめて付くと一覧に印が出る', true);

await タブ('設定');
await p.waitForSelector('[data-k="テナントタグ"] tbody .btn');
check('設定に人数が出る', (await p.textContent('[data-k="テナントタグ"] tbody')).includes('24名'));

// 設定からも一括で付けられる。スリーエイトの3名をエンジンへ移す
await p.click('button:text-is("顧客にまとめて付ける")');
await p.waitForSelector('.modal [data-k="テナント"]:enabled');
check('全員にテナントが付いていれば、全員から選べる', await p.locator('.tb-list label').count() === 36);
await p.selectOption('.modal [data-k="テナント"]', { label: 'エンジン' });
for (const n of ['01', '04', '07']) await p.check(`.tb-list label:has-text("見本 ${n}郎") input`);
if (絵) await p.screenshot({ path: `${絵}/setbulk.png` });
await p.click('.modal-foot .btn-main');
await p.waitForSelector('.modal', { state: 'detached' });
await p.waitForSelector('[data-k="テナントタグ"] td:has-text("27名")');
check('設定から付けると人数も変わる（27名・9名）', (await p.textContent('[data-k="テナントタグ"] tbody')).includes('9名'));

await p.click('button:text-is("＋ テナントを追加")');
await p.fill('.modal input', '新しい店');
await p.click('.modal-foot .btn-main');
await p.waitForSelector('[data-k="テナントタグ"] td:has-text("新しい店")');
check('設定から足せる', true);
if (絵) await p.locator('[data-k="テナントタグ"]').screenshot({ path: `${絵}/set.png` });
await 終わる(b);
