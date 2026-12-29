// Miamiオートリース料の画面を見るための土台。元の表と同じくらいの大きさ（36名・27か月）
import { client, call, reset } from './h.js';
await client.connect();
await call('setup', { method: 'POST', body: {} });
await reset();
const [E, S] = (await call('tenants')).body.テナント;
const 今 = new Date(Date.now() + 9 * 3600000);
const 月 = (k) => new Date(Date.UTC(今.getUTCFullYear(), 今.getUTCMonth() - k, 1));
const ym = (d) => d.toISOString().slice(0, 7);
for (let i = 0; i < 36; i++) {
  const 前 = 26 - Math.floor(i * 0.7);
  const id = (await call('customers', { method: 'POST', body: {
    名前: `見本 ${String(i + 1).padStart(2, '0')}郎`, 月々の金額: 10000, 回数: i === 0 ? 6 : 48,
    支払日: 25, 開始月: ym(月(前)), テナント: i === 35 ? '' : i % 3 ? E.id : S.id } })).body.id;
  for (let k = 前, n = 0; k > (i % 5 ? 0 : 3) && n < (i === 0 ? 6 : 99); k--, n++) {
    const 遅 = (i * 7 + n * 3) % 11;
    const 日 = 遅 < 7 ? `${ym(月(k))}-2${遅 % 6}` : 遅 < 9 ? `${ym(月(k))}-27` : `${ym(月(k - 1))}-05`;
    await call('payments', { method: 'POST', body: { 顧客id: id, 日付: 日, 金額: 10000, メモ: '見本' } });
  }
  if (i % 9 === 3) await call('customer', { method: 'PATCH', body: { id, 状態: '回収' } });
}
await client.end();
