// 預かり中の申込書（顧客一覧から。api/intake-contact.js の ?inbox・?action）
//  ・ログインしていないと見られない・操作できない
//  ・預かり中・結びつけ済み・入れ直し済みと不要に分かれ、件数が合う
//  ・似ている顧客：旧字体の違い・1文字違い・名字と車種が同じ・同じお名前（2人）。似ていない方は出さない
//  ・結びつけると空いている欄だけ入り、違う所は顧客ページで選べる。記録が残る。二度は結びつけられない
//  ・不要にすると預かり中から消え、同じお名前の顧客を登録しても入らない。戻せる
//  ・テストの申込書は本物の顧客に、本物の申込書は試しの顧客に結びつけられない
process.env.MIAMI_LINK_KEY = 'test-link-key';
import { client, call, check, done, reset } from './h.js';

const 送る = (body) => call('intake-contact', { method: 'POST', noauth: true, headers: { 'x-link-key': 'test-link-key' }, body });
const 値 = (x = '') => ({ emergencyName: '連絡 次郎' + x, emergencyRelation: '兄', emergencyTel: '080-3333-4444',
  address: '福岡県福岡市1-2-3' + x, workplace: '株式会社テスト' + x });
const 登録 = (名前, extra = {}) => call('customers', { method: 'POST', body: { 名前, 月々の金額: 30000, 回数: 24, 支払日: 27, 開始月: '2026-09', ...extra } });
const 一覧 = async (k) => (await call('intake-contact', { q: { inbox: k } })).body;
const 箱id = async (token) => (await client.query('SELECT id FROM contact_inbox WHERE token=$1', [token])).rows[0].id;
const 操作 = (action, body) => call('intake-contact', { method: 'POST', q: { action }, body });
const 見る = async (id) => (await call('customer', { q: { id } })).body.顧客;

(async () => {
  await client.connect();
  await reset();
  await call('setup', { method: 'POST', body: {} });

  const 高橋 = (await 登録('高橋 一郎', { 車種: 'プリウス', 住所: '前の住所' })).body.id;
  const 一朗 = (await 登録('高橋 一朗', { 車種: 'アクア' })).body.id;
  const 名字 = (await 登録('佐藤 美咲', { 車種: 'N-BOX' })).body.id;
  await 登録('同名 三郎'); await 登録('同名 三郎', { 月々の金額: 20000 });
  await 登録('関係 ない', { 車種: 'プリウス' });

  await 送る({ token: 'k1', name: '髙橋 一郎', car: 'プリウス', values: 値() });
  await 送る({ token: 'k2', name: '佐藤 花子', car: '', carInfo: { name: 'ホンダ N-BOX' }, values: 値('2') });
  await 送る({ token: 'k3', name: '同名 三郎', values: 値('3') });
  await 送る({ token: 'k4', name: '鈴木 健', values: 値('4') });

  console.log('■ ログイン');
  let r = await call('intake-contact', { q: { inbox: 'pending' }, noauth: true });
  check('一覧はログインしていないと見られない', r.code === 401, r.code);
  r = await call('intake-contact', { method: 'POST', q: { action: 'link' }, noauth: true, body: { id: 1, customerId: 高橋 } });
  check('結びつけはログインしていないとできない', r.code === 401, r.code);

  console.log('■ 一覧と件数');
  let L = await 一覧('pending');
  check('預かり中が4件', L.件数.預かり中 === 4 && L.一覧.length === 4, L.件数);
  check('件数だけ', (await call('intake-contact', { q: { inbox: 'count' } })).body.預かり中 === 4);
  const 行 = (名) => L.一覧.find((x) => x.氏名 === 名);
  check('旧字体の違い（髙橋→高橋）', 行('髙橋 一郎').似ている顧客[0]?.id === 高橋 && 行('髙橋 一郎').似ている顧客[0].理由 === '旧字体の違い', 行('髙橋 一郎').似ている顧客);
  check('1文字違い（高橋 一朗）も出る', 行('髙橋 一郎').似ている顧客.some((x) => x.id === 一朗 && x.理由 === '1文字違い'), 行('髙橋 一郎').似ている顧客);
  check('似ていない方は出ない（同じ車種でも）', !行('髙橋 一郎').似ている顧客.some((x) => x.氏名 === '関係 ない'), 行('髙橋 一郎').似ている顧客);
  check('名字と車種が同じ', 行('佐藤 花子').似ている顧客.some((x) => x.id === 名字 && x.理由 === '名字と車種が同じ'), 行('佐藤 花子').似ている顧客);
  check('同じお名前の2人', 行('同名 三郎').似ている顧客.filter((x) => x.理由 === '同じお名前').length === 2, 行('同名 三郎').似ている顧客);
  check('似ている顧客がいなければ空', 行('鈴木 健').似ている顧客.length === 0, 行('鈴木 健').似ている顧客);

  console.log('■ 1件の中身');
  const k1 = await 箱id('k1');
  let D = (await call('intake-contact', { q: { inbox: k1 } })).body;
  const 候補 = D.似ている顧客.find((x) => x.id === 高橋);
  const 結果 = Object.fromEntries(候補.入るもの.map((x) => [x.項目, x.結果]));
  check('結びつけたら：空いている欄は「入れる」', 結果['緊急連絡先の名前'] === '入れる', 結果);
  check('結びつけたら：違う欄は「違う」', 結果['住所'] === '違う', 結果);
  D = (await call('intake-contact', { q: { inbox: k1, q: '関係' } })).body;
  check('探す：お名前で見つかる', D.探した.length === 1 && D.探した[0].氏名 === '関係 ない', D.探した);

  console.log('■ 結びつける');
  r = await 操作('link', { id: k1, customerId: 高橋 });
  check('結びつく', r.code === 200 && r.body.customerId === 高橋, r.body);
  const c = await 見る(高橋);
  check('空いていた欄に入る', c.緊急連絡先名前 === '連絡 次郎' && c.勤務先名前 === '株式会社テスト', c);
  check('違う欄は変えない', c.住所 === '前の住所', c.住所);
  const 申 = (await call('intake-contact', { q: { customer: 高橋 } })).body.申込書;
  check('顧客ページの枠に出て、違う所（住所）を選べる', 申 && 申.違う所.length === 1 && 申.違う所[0].列 === 'address', 申);
  const 記録 = (await client.query(`SELECT text, recorded_by FROM event WHERE customer_id=$1 AND text LIKE '%手で結びつけた%'`, [高橋])).rows;
  check('記録が残る', 記録.length === 1, 記録);
  r = await 操作('link', { id: k1, customerId: 一朗 });
  check('二度は結びつけられない', r.code === 409, r.body);
  L = await 一覧('pending');
  check('預かり中から消える', L.件数.預かり中 === 3 && !L.一覧.some((x) => x.id === k1), L.件数);
  const 済 = await 一覧('done');
  check('結びつけ済みに出る（顧客名つき）', 済.一覧.some((x) => x.id === k1 && x.顧客名 === '高橋 一郎'), 済.一覧);

  console.log('■ 不要にする');
  const k4 = await 箱id('k4');
  r = await 操作('drop', { id: k4 });
  check('不要にできる', r.code === 200, r.body);
  L = await 一覧('pending');
  check('預かり中から消える', !L.一覧.some((x) => x.id === k4), L.一覧);
  const 不 = await 一覧('dropped');
  check('入れ直し済み・不要に出る（だれが）', 不.一覧.some((x) => x.id === k4 && x.不要 && x.不要にした人), 不.一覧);
  const 鈴木 = (await 登録('鈴木 健')).body;
  check('不要にした申込書は、同じお名前を登録しても入らない', 鈴木.届いた連絡先 === false, 鈴木);
  r = await 操作('undrop', { id: k4 });
  L = await 一覧('pending');
  check('戻すと預かり中に戻る', r.code === 200 && L.一覧.some((x) => x.id === k4), L.一覧);
  r = await 操作('link', { id: k4, customerId: 鈴木.id });
  check('戻したあと結びつけられる', r.code === 200, r.body);
  r = await 操作('drop', { id: k4 });
  check('結びついたものは不要にできない', r.code === 409, r.body);

  console.log('■ テストの申込書');
  await call('testcustomer', { method: 'POST', body: {} });
  const 試 = (await client.query('SELECT id FROM customer WHERE is_test')).rows[0].id;
  r = await 操作('link', { id: await 箱id('k2'), customerId: 試 });
  check('本物の申込書は試しの顧客に結びつけられない', r.code === 400, r.body);
  await 送る({ token: 'kt', name: '誰か 試す', test: true, values: 値('T') });
  r = await 操作('link', { id: await 箱id('kt'), customerId: 名字 });
  check('テストの申込書は本物の顧客に結びつけられない', r.code === 400, r.body);
  r = await 操作('link', { id: 99999, customerId: 名字 });
  check('無い申込書は 404', r.code === 404, r.body);
  r = await 操作('nope', { id: 1 });
  check('知らない操作は断る', r.code === 400, r.body);

  await done();
})().catch(async (e) => { console.error(e); await client.end(); process.exit(1); });
