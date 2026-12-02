// カレンダーの電話ボタン（電話、繋がらず）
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
  await call('customer', { method: 'PATCH', body: { id, 顧客メモ: '夜はつながりやすい' } });

  console.log('■ 押すと、メモに「yyyy/mm/dd/hh:mmに電話、繋がらず」を足す');
  const 時刻 = async () => (await client.query(
    `SELECT to_char(now() AT TIME ZONE 'Asia/Tokyo','HH24:MI') AS t`)).rows[0].t;
  const 前 = await 時刻();
  const a = await call('customer', { method: 'POST', body: { id, 種類: '電話', 日付: 今日 } });
  const 後 = await 時刻();
  check('残せる', a.code === 200, a.body);
  const 形 = new RegExp(`^${今日.replace(/-/g, '/')}/\\d{2}:\\d{2}に電話、繋がらず$`);
  check('文の形', 形.test(a.body.文), a.body.文);
  let d = await 見る();
  const 行 = d.顧客.メモ.split('\n');
  check('前のメモは消さない（後ろに足す）', 行[0] === '夜はつながりやすい', 行);
  check('2行目に足される', 形.test(行[1]), 行);
  check('時刻は押したときの日本時間', [前, 後].some((t) => a.body.文.includes(`/${t}に`)),
    [a.body.文, 前, 後]);
  check('電話の記録を返す（その日の印に使う）', d.電話.length === 1 && d.電話[0].日付 === 今日
    && /^\d{2}:\d{2}$/.test(d.電話[0].時刻) && d.電話[0].結果 === '繋がらず', d.電話);

  console.log('■ 同じ日にもう1回かけたら、もう1行');
  await call('customer', { method: 'POST', body: { id, 種類: '電話', 日付: 今日 } });
  d = await 見る();
  check('記録は2件', d.電話.length === 2, d.電話.length);
  check('メモは3行（元の1行＋電話2行）', d.顧客.メモ.split('\n').length === 3, d.顧客.メモ);

  console.log('■ メモが空でも、先頭に改行を入れない');
  const r2 = await call('customers', { method: 'POST', body: {
    名前: '電話 次郎', 月々の金額: 30000, 回数: 12, 支払日: 1, 開始月: 今日.slice(0, 7) } });
  const b2 = await call('customer', { method: 'POST', body: { id: r2.body.id, 種類: '電話', 日付: 今日 } });
  check('メモはその1行だけ', b2.body.メモ === b2.body.文, b2.body);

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
  d = await 見る();
  const 最後 = d.電話[d.電話.length - 1];
  const 最後の文 = `${最後.日付.replace(/-/g, '/')}/${最後.時刻}に電話、繋がらず`;
  const 取 = await call('customer', { method: 'POST', body: { id, 種類: '電話取り消し', 記録id: 最後.id } });
  check('取り消せる', 取.code === 200 && 取.body.メモも消した === true, 取.body);
  d = await 見る();
  check('記録が1件減る', d.電話.length === 1, d.電話.length);
  check('メモから同じ行が1行だけ消える', d.顧客.メモ.split('\n').length === 2
    && d.顧客.メモ.split('\n')[0] === '夜はつながりやすい', d.顧客.メモ);
  const 二度 = await call('customer', { method: 'POST', body: { id, 種類: '電話取り消し', 記録id: 最後.id } });
  check('同じものを二度は取り消せない', 二度.code === 400, 二度.code);
  const 他人 = await call('customer', { method: 'POST', body: {
    id: r2.body.id, 種類: '電話取り消し', 記録id: d.電話[0].id } });
  check('別の顧客の記録は取り消せない', 他人.code === 400, 他人.code);

  console.log('■ メモを手で書き直していたら、メモには触らない');
  await call('customer', { method: 'PATCH', body: { id, 顧客メモ: '書き直した' } });
  const 取2 = await call('customer', { method: 'POST', body: { id, 種類: '電話取り消し', 記録id: d.電話[0].id } });
  check('記録は取り消せる', 取2.code === 200 && 取2.body.メモも消した === false, 取2.body);
  d = await 見る();
  check('記録は0件（受話器は黒に戻る）', d.電話.length === 0, d.電話);
  check('メモはそのまま', d.顧客.メモ === '書き直した', d.顧客.メモ);
  const 取記 = await client.query(
    `SELECT text, memo FROM event WHERE customer_id=$1 AND text LIKE '電話の記録を取り消した%' ORDER BY id`, [id]);
  check('取り消したことが記録に残る（2件）', 取記.rows.length === 2, 取記.rows);
  check('メモに触らなかったことも書いてある', /メモはそのまま/.test(取記.rows[1].memo || ''), 取記.rows[1]);

  console.log('■ 記録にも残る');
  const 記 = await client.query(
    `SELECT text FROM event WHERE customer_id=$1 AND text LIKE '%に電話、繋がらず'
        AND text NOT LIKE '電話の記録を取り消した%'`, [id]);
  check('かけた2件が残る（取り消しても、かけた記録は消えない）', 記.rows.length === 2, 記.rows);

  await done();
})();
