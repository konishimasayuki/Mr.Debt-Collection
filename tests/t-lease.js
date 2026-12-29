// テナントタグと、Miamiオートリース料（振込日の表）の検査
import { client, call, check, done, reset } from './h.js';
await client.connect();
await call('setup', { method: 'POST', body: {} });
await reset();
const P = (n, body) => call(n, { method: 'POST', body });

console.log('── テナントタグ');
let t = (await call('tenants')).body.テナント;
check('はじめから エンジン・スリーエイト がある', t.map((x) => x.名前).join() === 'エンジン,スリーエイト', t);
const [E, S] = t;
check('同じ名前は断る', (await P('tenants', { 名前: 'エンジン' })).code === 400);
check('空の名前は断る', (await P('tenants', { 名前: ' ' })).code === 400);
const 三 = (await P('tenants', { 名前: '三つめ' })).body;
check('足せる', !!三.id, 三);
check('名前を変えられる', (await call('tenants', { method: 'PATCH', body: { id: 三.id, 名前: '四つめ' } })).code === 200);
check('ほかと同じ名前には変えられない', (await call('tenants', { method: 'PATCH', body: { id: 三.id, 名前: 'エンジン' } })).code === 400);
check('使っていなければ消せる', (await call('tenants', { method: 'DELETE', q: { id: 三.id } })).code === 200);
await call('setup', { method: 'POST', body: {} });
t = (await call('tenants')).body.テナント;
check('作り直しても2つのまま（増えない・戻らない）', t.length === 2, t);
check('ログインしていなければ見せない', (await call('tenants', { noauth: true })).code === 401
  && (await call('lease', { noauth: true })).code === 401);

console.log('── 顧客に付ける');
const 作る = async (名前, 他) => (await P('customers', { 名前, 月々の金額: 10000, 回数: 6, 支払日: 25, 開始月: '2025-01', ...他 })).body.id;
const A = await 作る('検査 一郎', { テナント: E.id });
const B = await 作る('検査 二郎', { 開始月: '2025-02' });
check('無いテナントは断る', (await P('customers', { 名前: 'だめ', 月々の金額: 1, テナント: 999 })).code === 400);
const 一覧 = async () => Object.fromEntries((await call('customers')).body.顧客.map((c) => [c.id, c.テナント]));
let l = await 一覧();
check('登録のときに付けられる', l[A] === 'エンジン' && l[B] === '', l);
check('対象の無いまとめて変更は断る', (await call('customers', { method: 'PATCH', body: { テナント: S.id } })).code === 400);
await call('customers', { method: 'PATCH', body: { テナント: S.id, 対象: [B] } });
l = await 一覧();
check('まとめて付ける（ほかの人は変わらない）', l[A] === 'エンジン' && l[B] === 'スリーエイト', l);
await call('customer', { method: 'PATCH', body: { id: A, テナント: S.id } });
check('顧客情報の編集で変えられる', (await call('customer', { q: { id: A } })).body.顧客.テナント === 'スリーエイト');
await call('customer', { method: 'PATCH', body: { id: A, テナント: '' } });
check('未設定に戻せる', (await 一覧())[A] === '');
await call('customer', { method: 'PATCH', body: { id: A, テナント: E.id } });
check('使っているテナントは消せない', (await call('tenants', { method: 'DELETE', q: { id: E.id } })).code === 400);

console.log('── 振込日の表');
const 払う = (日付, 金額) => P('payments', { 顧客id: A, 日付, 金額, メモ: '検査' });
await 払う('2025-01-25', 10000);                                   // 期日の当日 → 期日内
await 払う('2025-02-26', 10000);                                   // 1日遅れ → 月内
await 払う('2025-04-01', 10000);                                   // 3月ぶんを翌月1日 → 月またぎ
await 払う('2025-04-20', 4000); await 払う('2025-04-30', 6000);     // 分けて払った → 最後の日で月内
await 払う('2025-05-10', 3000);                                    // 途中まで
const r = (await call('lease')).body;
const a = r.顧客.find((c) => c.id === A), m = a.月;
const 印 = (k) => `${m[k].日} ${m[k].区分}`;
check('期日の当日は期日内', 印('2025-01') === '2025-01-25 期日内', m);
check('期日を過ぎて同じ月は月内', 印('2025-02') === '2025-02-26 月内', m);
check('翌月に入れば月またぎ。列は期日の月', 印('2025-03') === '2025-04-01 月またぎ', m);
check('分けて払えば、満額に届いた日', 印('2025-04') === '2025-04-30 月内', m);
check('途中までの回は日付を出さない', m['2025-05'].日 === null && m['2025-05'].一部 === true, m);
check('未入金の回は空', m['2025-06'].日 === null && !m['2025-06'].一部, m);
check('契約の始まりと終わりの月', a.初月 === '2025-01' && a.終月 === '2025-06', a);
check('並びは契約の始まった順・テナント付き', r.顧客.map((c) => c.テナント).join() === 'エンジン,スリーエイト', r.顧客);

console.log('── 前からあるデータベース');
await client.query('ALTER TABLE customer DROP COLUMN tenant_id');
await client.query('DROP TABLE tenant');
const 開 = await call('customers');
check('列も表も無くても、一覧を開けば追いつく', 開.code === 200 && 開.body.顧客.length === 2, 開.body);
check('タグも用意される', (await call('tenants')).body.テナント.length === 2);
await done();
