// 電話ボタンの土台。今月から始まる顧客1名（今月のカレンダーが開くように）
import { client, call, reset } from './h.js';
await client.connect();
await reset();
await call('setup', { method: 'POST', body: {} });
const 今日 = (await client.query(
  `SELECT to_char(now() AT TIME ZONE 'Asia/Tokyo','YYYY-MM-DD') AS d`)).rows[0].d;
const r = await call('customers', { method: 'POST', body: {
  名前: 'アオキ 一郎', よみ: 'アオキ イチロウ', 月々の金額: 30000, 回数: 12, 支払日: 28,
  開始月: 今日.slice(0, 7) } });
await call('customer', { method: 'PATCH', body: { id: r.body.id, 顧客メモ: '夜はつながりやすい' } });
// 今月の1日に電話した記録（今日が1日でなければ、過去の日の赤い印を確かめる）。
// 画面からは今日の分しか残せないので、記録の表へ直に入れる
if (今日.slice(8) !== '01') {
  const 一日 = 今日.slice(0, 8) + '01';
  await client.query(`INSERT INTO call_log (customer_id, call_date, called_at, created_by)
                      VALUES ($1, $2::date, $3::timestamp AT TIME ZONE 'Asia/Tokyo', '管理者')`,
    [r.body.id, 一日, `${一日} 10:00`]);
}
console.log('今日', 今日);
await client.end();
