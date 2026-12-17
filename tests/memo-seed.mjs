// 顧客一覧のメモ列の土台。メモが1行・複数行・空・電話の記録入りの顧客
import { client, call, reset } from './h.js';
const 前月 = (n) => {
  const d = new Date();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() - n);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
};
await client.connect();
await reset();
await call('setup', { method: 'POST', body: {} });
const 作る = async (名, よみ, 額, 車, メモ) => {
  const r = (await call('customers', { method: 'POST', body: {
    名前: 名, よみ, 月々の金額: 額, 回数: 24, 支払日: 27, 開始月: 前月(2), 車種: 車 } })).body;
  if (メモ) await call('customer', { method: 'PATCH', body: { id: r.id, 顧客メモ: メモ } });
  return r;
};
await 作る('アオキ 一郎', 'アオキ イチロウ', 30000, 'ムーヴ', '夜19時以降はつながりやすい');
const B = await 作る('カワダ 二郎', 'カワダ ジロウ', 50000, 'タントカスタム',
  '勤務先は土日休み。平日昼は出られない\n奥さまが窓口になることが多い');
await 作る('サトウ 三郎', 'サトウ サブロウ', 20000, 'N-BOX', '');
const D = await 作る('タナカ 四郎', 'タナカ シロウ', 40000, 'ワゴンR',
  '12/20に半分、月末に残りを払うと本人と合意');
// 電話の記録（受話器を押した記録）。メモには入れず、記録の表に入れる
const かけた = async (id, 日時) => client.query(
  `INSERT INTO call_log (customer_id, call_date, called_at, created_by)
   VALUES ($1, $2::date, $3::timestamp AT TIME ZONE 'Asia/Tokyo', '管理者')`,
  [id, 日時.slice(0, 10), 日時]);
await かけた(B.id, '2026-12-15 10:20');
await かけた(B.id, '2026-12-16 18:05');
await かけた(D.id, '2026-12-16 11:40');
await client.end();
