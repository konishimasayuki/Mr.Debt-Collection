// エンジンのフォームから届く分割購入申込書（api/intake-contact.js・api/_contact.js）
//  ・合言葉が無い・違うときは受け取らない
//  ・同じお名前の顧客が1人なら、届いたその場で結びつけ、空いている欄だけ入れる（今の値と違う所は変えない）
//  ・違う所は顧客ページで選んで反映する（申込書の値にする／今のまま。今のままは同じ値ならもう聞かない）
//  ・申込書の全部（application）・郵便番号・住所・連帯保証人も届く
//  ・いなければ預かり、顧客を登録したときに空いている欄へ入れる
//  ・入れ直し（新しいフォーム）が届いたら、古い預かりは使わない
//  ・同じお名前が2人なら入れずに預かる
//  ・同じフォームが2度届いても1件
process.env.MIAMI_LINK_KEY = 'test-link-key';
import { client, call, check, done, reset } from './h.js';

const 鍵 = { 'x-link-key': 'test-link-key' };
const 値 = (x = '') => ({
  emergencyName: '連絡 次郎' + x, emergencyRelation: '兄', emergencyTel: '080-3333-4444',
  emergencyAddress: '福岡県福岡市4-5-6' + x, workplace: '株式会社テスト工業' + x,
  workplaceTel: '0944-00-1111', workplaceAddress: '福岡県大川市7-8-9',
});
const 送る = (body, headers = 鍵) => call('intake-contact', { method: 'POST', noauth: true, headers, body });
const 登録 = (名前, extra = {}) => call('customers', { method: 'POST', body: {
  名前, 月々の金額: 30000, 回数: 24, 支払日: 27, 開始月: '2026-09', ...extra } });
const 見る = async (id) => (await call('customer', { q: { id } })).body.顧客;

(async () => {
  await client.connect();
  await reset();
  await call('setup', { method: 'POST', body: {} });

  console.log('■ 合言葉');
  let r = await 送る({ token: 't0', name: '誰か', values: 値() }, {});
  check('合言葉が無いと断る', r.code === 401, r);
  r = await 送る({ token: 't0', name: '誰か', values: 値() }, { 'x-link-key': 'ちがう' });
  check('合言葉が違うと断る', r.code === 401, r);
  r = await 送る({ token: 't0', name: '誰か', values: {} });
  check('中身が空なら断る', r.code === 400, r);
  r = await 送る({ ping: true });
  check('接続を試す：合言葉が合えば ok', r.code === 200 && r.body.ok === true, r);
  r = await 送る({ ping: true }, { 'x-link-key': 'ちがう' });
  check('接続を試す：合言葉が違えば断る', r.code === 401, r);
  const 件 = (await client.query('SELECT count(*)::int n FROM contact_inbox')).rows[0].n;
  check('接続を試しても何も残らない', 件 === 0, 件);

  console.log('■ 台帳にいる方には、その場で結びつけ、空いている欄だけ入れる');
  const a = (await 登録('入金 一郎', { 緊急連絡先名前: '前の人', 勤務先住所: '前の住所', 住所: '福岡県前の家1' })).body.id;
  const 申込書 = { guarantor: true, ap: { name: '入金 一郎', workType: '正社員', workYears: '3' }, gu: { name: '保証 花子', birth: '1970-01-02' } };
  r = await 送る({ token: 't1', name: '入金　一郎 様', car: 'ヴォクシー', app: 申込書, carInfo: { name: 'トヨタ ヴォクシー', mileage: '52,300 km' },
    values: { ...値(), workplaceAddress: '', postalCode: '8100001', address: '福岡県新しい家2', guarantorName: '保証 花子', guarantorRelation: '親', guarantorTel: '090-5555-6666', guarantorAddress: '佐賀県3' } });
  check('結びつけた', r.code === 200 && r.body.status === 'applied' && r.body.customerId === a, r.body);
  let c = await 見る(a);
  check('違う値は変えない（緊急連絡先の名前）', c.緊急連絡先名前 === '前の人', c.緊急連絡先名前);
  check('違う値は変えない（住所）', c.住所 === '福岡県前の家1', c.住所);
  check('空いていた欄は入る：続柄', c.緊急連絡先間柄 === '兄', c.緊急連絡先間柄);
  check('空いていた欄は入る：電話', c.緊急連絡先電話番号 === '080-3333-4444', c.緊急連絡先電話番号);
  check('空いていた欄は入る：勤務先名', c.勤務先名前 === '株式会社テスト工業', c.勤務先名前);
  check('空いていた欄は入る：郵便番号（123-4567 にそろえる）', c.郵便番号 === '810-0001', c.郵便番号);
  check('空いていた欄は入る：連帯保証人', c.保証人名前 === '保証 花子' && c.保証人間柄 === '親' && c.保証人電話番号 === '090-5555-6666', c);
  check('空で届いた欄は消さない', c.勤務先住所 === '前の住所', c.勤務先住所);
  let 申 = (await call('intake-contact', { q: { customer: a } })).body.申込書;
  check('顧客ページ：申込書の全部が見られる', 申 && 申.申込書 && 申.申込書.gu.name === '保証 花子' && 申.車.mileage === '52,300 km', 申);
  check('顧客ページ：違う所が2件（緊急連絡先の名前・住所）', 申.違う所.length === 2 && 申.違う所.map((x) => x.列).sort().join() === 'address,emergency_name', 申.違う所);
  check('顧客ページ：空いていた欄に入れた数', 申.空いていた欄に入れた === 10, 申.空いていた欄に入れた);
  r = await call('intake-contact', { q: { customer: a }, noauth: true });
  check('顧客ページ：ログインしていないと見られない', r.code === 401, r.code);
  r = await call('intake-contact', { method: 'PATCH', body: { id: 申.id, 申込書にする: ['address'], 今のまま: ['emergency_name'] } });
  c = await 見る(a);
  check('選んで反映：申込書の値にした所は変わる', r.code === 200 && c.住所 === '福岡県新しい家2', [r.body, c.住所]);
  check('選んで反映：今のままにした所は変わらない', c.緊急連絡先名前 === '前の人', c.緊急連絡先名前);
  check('選んで反映：違う所はもう出ない', r.body.申込書.違う所.length === 0, r.body.申込書.違う所);
  const 選記録 = (await client.query(`SELECT count(*)::int n FROM event WHERE customer_id=$1 AND text LIKE '%違う所を選んだ%'`, [a])).rows[0].n;
  check('選んだことが記録に残る', 選記録 === 1, 選記録);
  await call('customer', { method: 'PATCH', body: { id: a, 緊急連絡先名前: 'また別の人' } });
  申 = (await call('intake-contact', { q: { customer: a } })).body.申込書;
  check('今の値をあとで変えても、今のままにした所は申込書の値が同じならもう聞かない', 申.違う所.length === 0, 申.違う所);
  r = await 送る({ token: 't1', name: '入金 一郎', values: 値('X') });
  check('同じフォームの送り直しは1件のまま', r.body.again === true && r.body.status === 'applied', r.body);
  c = await 見る(a);
  check('送り直しでは書き換えない', c.緊急連絡先名前 === 'また別の人' && c.勤務先名前 === '株式会社テスト工業', [c.緊急連絡先名前, c.勤務先名前]);

  console.log('■ 台帳にいない方は預かり、登録したときに入れる');
  r = await 送る({ token: 't2', name: '納車 二郎', values: 値('古') });
  check('預かる', r.body.status === 'pending' && !r.body.ambiguous, r.body);
  r = await 送る({ token: 't3', name: '納車 二郎', values: 値('新') });
  check('入れ直しも預かる', r.body.status === 'pending', r.body);
  const b = (await 登録('納車 二郎', { 勤務先名前: '登録で入れた会社' })).body;
  check('登録の返事に「届いた連絡先」', b.届いた連絡先 === true, b);
  c = await 見る(b.id);
  check('新しいほうが入る', c.緊急連絡先名前 === '連絡 次郎新', c.緊急連絡先名前);
  申 = (await call('intake-contact', { q: { customer: b.id } })).body.申込書;
  check('登録のときに結びつき、違う所（勤務先名）が出る', 申 && 申.違う所.length === 1 && 申.違う所[0].列 === 'work_name', 申 && 申.違う所);
  check('登録で入れた値は残す（空いている欄だけ）', c.勤務先名前 === '登録で入れた会社', c.勤務先名前);
  check('ほかの欄は埋まる', c.勤務先電話番号 === '0944-00-1111', c.勤務先電話番号);
  const 箱 = (await client.query(`SELECT token, applied_at IS NOT NULL a, superseded s FROM contact_inbox
                                 WHERE name_key='納車二郎' ORDER BY id`)).rows;
  check('古い預かりは使わない', 箱[0].s === true && 箱[0].a === false, 箱);
  check('新しい預かりは入れた印', 箱[1].a === true, 箱);
  const 記録 = (await client.query(`SELECT count(*)::int n FROM event WHERE customer_id=$1 AND text LIKE '%分割購入申込書%'`, [b.id])).rows[0].n;
  check('記録が残る', 記録 === 1, 記録);
  const d = (await 登録('関係 ない')).body;
  check('ほかの方には入らない', d.届いた連絡先 === false, d);

  console.log('■ 同じお名前が2人なら入れない');
  const s1 = await 登録('同名 三郎'); const s2 = await 登録('同名 三郎', { 月々の金額: 20000 });
  check('同名の2人目も登録できる', s1.code === 200 && s2.code === 200, [s1.body, s2.body]);
  r = await 送る({ token: 't4', name: '同名 三郎', values: 値() });
  check('預かる（どちらにも入れない）', r.body.status === 'pending' && r.body.ambiguous === true, r.body);
  const n = (await client.query(`SELECT count(*)::int n FROM customer WHERE name='同名 三郎' AND emergency_name IS NOT NULL`)).rows[0].n;
  check('どちらにも入っていない', n === 0, n);

  console.log('■ テストの申込書（エンジンの「🧪 テスト」）は動作を試すための顧客にだけ');
  r = await 送る({ token: 'tt0', name: 'テスト 太郎', test: true, values: 値('T') });
  check('試しの顧客がいなければ預かる（作り方を知らせる）', r.body.status === 'pending' && /動作を試すための顧客/.test(r.body.note), r.body);
  await call('testcustomer', { method: 'POST', body: {} });
  const 試 = (await client.query(`SELECT id FROM customer WHERE is_test`)).rows[0].id;
  r = await 送る({ token: 'tt1', name: 'テスト 太郎', test: true, values: 値('T') });
  check('試しの顧客に結びつく', r.body.status === 'applied' && r.body.customerId === 試, r.body);
  c = await 見る(試);
  check('試しの顧客に入る', c.緊急連絡先名前 === '連絡 次郎T', c.緊急連絡先名前);
  const 申T = (await call('intake-contact', { q: { customer: 試 } })).body.申込書;
  check('試しの顧客の顧客ページで見られる', 申T && 申T.id, 申T);
  r = await 送る({ token: 'tt2', name: 'テスト 太郎', values: 値('本物') });
  check('本物の申込書は、同じお名前でも試しの顧客には結びつかない', r.body.status === 'pending', r.body);
  const 本 = (await 登録('テスト 太郎', { 月々の金額: 12345 })).body;
  c = await 見る(本.id);
  check('本物の顧客を登録すると本物の申込書が入る（テストの申込書は入らない）', c.緊急連絡先名前 === '連絡 次郎本物', c.緊急連絡先名前);
  const ダッシュ = (await client.query(`SELECT count(*)::int n FROM customer WHERE is_test AND emergency_name IS NOT NULL`)).rows[0].n;
  check('試しの顧客は is_test のまま（数字に入らない）', ダッシュ === 1, ダッシュ);

  await done();
})();
