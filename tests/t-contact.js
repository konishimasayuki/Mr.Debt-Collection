// エンジンのフォームから届く緊急連絡先・勤務先（api/intake-contact.js・api/_contact.js）
//  ・合言葉が無い・違うときは受け取らない
//  ・同じお名前の顧客が1人なら、届いたその場で入れる（置き換える。空の値では消さない）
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

  console.log('■ 台帳にいる方には、その場で入れる');
  const a = (await 登録('入金 一郎', { 緊急連絡先名前: '前の人', 勤務先住所: '前の住所' })).body.id;
  r = await 送る({ token: 't1', name: '入金　一郎 様', car: 'ヴォクシー', values: { ...値(), workplaceAddress: '' } });
  check('入れた', r.code === 200 && r.body.status === 'applied' && r.body.customerId === a, r.body);
  let c = await 見る(a);
  check('緊急連絡先の名前が置き換わる', c.緊急連絡先名前 === '連絡 次郎', c.緊急連絡先名前);
  check('続柄', c.緊急連絡先間柄 === '兄', c.緊急連絡先間柄);
  check('電話', c.緊急連絡先電話番号 === '080-3333-4444', c.緊急連絡先電話番号);
  check('勤務先名', c.勤務先名前 === '株式会社テスト工業', c.勤務先名前);
  check('空で届いた欄は消さない', c.勤務先住所 === '前の住所', c.勤務先住所);
  r = await 送る({ token: 't1', name: '入金 一郎', values: 値('X') });
  check('同じフォームの送り直しは1件のまま', r.body.again === true && r.body.status === 'applied', r.body);
  c = await 見る(a);
  check('送り直しでは書き換えない', c.緊急連絡先名前 === '連絡 次郎', c.緊急連絡先名前);

  console.log('■ 台帳にいない方は預かり、登録したときに入れる');
  r = await 送る({ token: 't2', name: '納車 二郎', values: 値('古') });
  check('預かる', r.body.status === 'pending' && !r.body.ambiguous, r.body);
  r = await 送る({ token: 't3', name: '納車 二郎', values: 値('新') });
  check('入れ直しも預かる', r.body.status === 'pending', r.body);
  const b = (await 登録('納車 二郎', { 勤務先名前: '登録で入れた会社' })).body;
  check('登録の返事に「届いた連絡先」', b.届いた連絡先 === true, b);
  c = await 見る(b.id);
  check('新しいほうが入る', c.緊急連絡先名前 === '連絡 次郎新', c.緊急連絡先名前);
  check('登録で入れた値は残す（空いている欄だけ）', c.勤務先名前 === '登録で入れた会社', c.勤務先名前);
  check('ほかの欄は埋まる', c.勤務先電話番号 === '0944-00-1111', c.勤務先電話番号);
  const 箱 = (await client.query(`SELECT token, applied_at IS NOT NULL a, superseded s FROM contact_inbox
                                 WHERE name_key='納車二郎' ORDER BY id`)).rows;
  check('古い預かりは使わない', 箱[0].s === true && 箱[0].a === false, 箱);
  check('新しい預かりは入れた印', 箱[1].a === true, 箱);
  const 記録 = (await client.query(`SELECT count(*)::int n FROM event WHERE customer_id=$1 AND text LIKE '%緊急連絡先・勤務先%'`, [b.id])).rows[0].n;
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

  await done();
})();
