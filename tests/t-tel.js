// カレンダーの電話ボタン（電話、繋がらず）
// 電話の記録は「この顧客についてのメモ」には足さない。顧客ページの「電話の記録」欄と、
// 顧客一覧の「最後の電話」に出す
import { client, call, check, done, reset } from './h.js';

(async () => {
  await client.connect();
  await reset();
  await call('setup', { method: 'POST', body: {} });
  const 今日 = (await client.query(
    `SELECT to_char(now() AT TIME ZONE 'Asia/Tokyo','YYYY-MM-DD') AS d`)).rows[0].d;
  const r = await call('customers', { method: 'POST', body: {
    名前: '電話 太郎', 月々の金額: 30000, 回数: 12, 支払日: 1, 開始月: 今日.slice(0, 7) } });
  const id = r.body.id;
  const 見る = async () => (await call('customer', { q: { id } })).body;
  const 一覧の行 = async (cid) => (await call('customers')).body.顧客.find((x) => x.id === cid);
  await call('customer', { method: 'PATCH', body: { id, 顧客メモ: '夜はつながりやすい' } });

  console.log('■ 押すと、電話の記録が残る（メモには足さない）');
  const 時刻 = async () => (await client.query(
    `SELECT to_char(now() AT TIME ZONE 'Asia/Tokyo','HH24:MI') AS t`)).rows[0].t;
  const 前 = await 時刻();
  const a = await call('customer', { method: 'POST', body: { id, 種類: '電話', 日付: 今日 } });
  const 後 = await 時刻();
  check('残せる', a.code === 200, a.body);
  const 形 = new RegExp(`^${今日.replace(/-/g, '/')}/\\d{2}:\\d{2}に電話、繋がらず$`);
  check('記録の文の形', 形.test(a.body.文), a.body.文);
  check('時刻は押したときの日本時間', [前, 後].some((t) => a.body.文.includes(`/${t}に`)),
    [a.body.文, 前, 後]);
  let d = await 見る();
  check('メモには足さない', d.顧客.メモ === '夜はつながりやすい', d.顧客.メモ);
  check('電話の記録を返す（その日の印と、電話の記録の欄に使う）', d.電話.length === 1
    && d.電話[0].日付 === 今日 && /^\d{2}:\d{2}$/.test(d.電話[0].時刻)
    && d.電話[0].結果 === '繋がらず' && d.電話[0].id > 0, d.電話);

  console.log('■ 同じ日にもう1回かけたら、もう1件');
  await call('customer', { method: 'POST', body: { id, 種類: '電話', 日付: 今日 } });
  d = await 見る();
  check('記録は2件', d.電話.length === 2, d.電話.length);
  check('メモはそのまま', d.顧客.メモ === '夜はつながりやすい', d.顧客.メモ);

  console.log('■ 顧客一覧に、メモと最後の電話を返す');
  let 行 = await 一覧の行(id);
  check('メモを返す', 行.メモ === '夜はつながりやすい', 行.メモ);
  check('電話の回数', 行.電話 && 行.電話.回数 === 2, 行.電話);
  check('最後にかけた日時（日本時間）', 行.電話 && 行.電話.最後.startsWith(今日)
    && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(行.電話.最後), 行.電話);
  const r2 = await call('customers', { method: 'POST', body: {
    名前: '電話 次郎', 月々の金額: 30000, 回数: 12, 支払日: 1, 開始月: 今日.slice(0, 7) } });
  行 = await 一覧の行(r2.body.id);
  check('かけていない人は 電話 が null', 行.電話 === null, 行.電話);
  check('メモが無い人は空', 行.メモ === '', 行.メモ);

  console.log('■ おかしな日は断る');
  const 明日 = new Date(Date.parse(今日 + 'T00:00:00Z') + 86400000).toISOString().slice(0, 10);
  const 先 = await call('customer', { method: 'POST', body: { id, 種類: '電話', 日付: 明日 } });
  check('まだ来ていない日は断る', 先.code === 400, 先.code);
  const 昨日 = new Date(Date.parse(今日 + 'T00:00:00Z') - 86400000).toISOString().slice(0, 10);
  const 過 = await call('customer', { method: 'POST', body: { id, 種類: '電話', 日付: 昨日 } });
  check('過ぎた日も断る（今の時刻が付いてしまうため）', 過.code === 400, 過.code);
  const 無 = await call('customer', { method: 'POST', body: { id, 種類: '電話', 日付: 'きのう' } });
  check('日付でないものは断る', 無.code === 400, 無.code);
  d = await 見る();
  check('断ったぶんは残らない', d.電話.length === 2, d.電話.length);

  console.log('■ 押し間違いを1回ずつ取り消せる');
  const 最後 = d.電話[d.電話.length - 1];
  const 取 = await call('customer', { method: 'POST', body: { id, 種類: '電話取り消し', 記録id: 最後.id } });
  check('取り消せる', 取.code === 200, 取.body);
  d = await 見る();
  check('記録が1件減る', d.電話.length === 1, d.電話.length);
  check('メモには触らない', d.顧客.メモ === '夜はつながりやすい', d.顧客.メモ);
  check('一覧の回数も減る', (await 一覧の行(id)).電話.回数 === 1);
  const 二度 = await call('customer', { method: 'POST', body: { id, 種類: '電話取り消し', 記録id: 最後.id } });
  check('同じものを二度は取り消せない', 二度.code === 400, 二度.code);
  const 他人 = await call('customer', { method: 'POST', body: {
    id: r2.body.id, 種類: '電話取り消し', 記録id: d.電話[0].id } });
  check('別の顧客の記録は取り消せない', 他人.code === 400, 他人.code);

  console.log('■ 前のしくみでメモに入った電話の行は、取り消すとメモからも消える');
  // 以前は押すたびにメモへ足していた。その行はメモに残したまま（消さない）だが、
  // その回を取り消したときは、同じ行をメモからも外す
  const 古い文 = `${d.電話[0].日付.replace(/-/g, '/')}/${d.電話[0].時刻}に電話、繋がらず`;
  await call('customer', { method: 'PATCH', body: { id, 顧客メモ: `夜はつながりやすい\n${古い文}` } });
  const 取2 = await call('customer', { method: 'POST', body: { id, 種類: '電話取り消し', 記録id: d.電話[0].id } });
  check('取り消せる', 取2.code === 200 && 取2.body.メモも消した === true, 取2.body);
  d = await 見る();
  check('記録は0件（受話器は黒に戻る）', d.電話.length === 0, d.電話);
  check('メモの電話の行だけが消える', d.顧客.メモ === '夜はつながりやすい', d.顧客.メモ);
  check('一覧の 電話 も null に戻る', (await 一覧の行(id)).電話 === null);

  console.log('■ 記録にも残る');
  const 記 = await client.query(
    `SELECT text FROM event WHERE customer_id=$1 AND text LIKE '%に電話、繋がらず'
        AND text NOT LIKE '電話の記録を取り消した%'`, [id]);
  check('かけた2件が残る（取り消しても、かけた記録は消えない）', 記.rows.length === 2, 記.rows);
  const 取記 = await client.query(
    `SELECT text FROM event WHERE customer_id=$1 AND text LIKE '電話の記録を取り消した%'`, [id]);
  check('取り消したことも2件残る', 取記.rows.length === 2, 取記.rows);

  await done();
})();
