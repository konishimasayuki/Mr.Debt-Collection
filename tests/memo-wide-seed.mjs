// 顧客一覧の右端のメモが見切れないか確かめる土台。
// 本番に近く、名前の欄が長くなる人（札が多い・よみが長い）と、長いメモの人を混ぜる
import { client, call, reset } from './h.js';
const 前月 = (n) => {
  const d = new Date(Date.now() + 9 * 3600000);
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() - n);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
};
await client.connect();
await reset();
await call('setup', { method: 'POST', body: {} });
const 会社 = (await call('companies', { method: 'POST', body: { 名前: '株式会社エンジン' } })).body;
const 作る = async (名, よみ, 車, メモ, 他 = {}) => {
  const r = (await call('customers', { method: 'POST', body: {
    名前: 名, よみ, 月々の金額: 30000, 回数: 48, 支払日: 7, 開始月: 前月(3), 車種: 車,
    債権譲渡会社: 会社.id, ...他 } })).body;
  if (メモ) await call('customer', { method: 'PATCH', body: { id: r.id, 顧客メモ: メモ } });
  return r;
};
const A = await 作る('アオヤマ ケンイチロウ', 'アオヤマ ケンイチロウ', 'ステップワゴン スパーダ',
  '12/7に入金すると本人。勤務先の給料日が毎月25日なので、その週に電話すると出やすい。奥さまの携帯にもかけてよいと言われている');
await call('customer', { method: 'PATCH', body: { id: A.id, 状態: 'エンジンストップ' } });
await call('customer', { method: 'PATCH', body: { id: A.id, 目印: true } });
await 作る('イシカワ タロウ', 'イシカワ タロウ', 'タント', '夜はつながりやすい\n12/20に半分、月末に残り');
await 作る('ウエダ ハナコ', 'ウエダ ハナコ', 'N-BOXカスタム ターボ', '');
for (let i = 0; i < 6; i++) await 作る(`エンドウ ${i}郎`, `エンドウ ${i}ロウ`, 'ワゴンR', i % 2 ? 'メモ' : '');
await client.end();
