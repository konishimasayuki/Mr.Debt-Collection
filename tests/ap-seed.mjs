// 分割購入申込書の枠（顧客ページ）の画面検査のための土台
// 申込 一郎：台帳の欄が一部入っている方に、違う値を含む申込書が届いた（違う所＝住所・勤務先名）
process.env.MIAMI_LINK_KEY = 'test-link-key';
import { client, call, reset } from './h.js';
await client.connect();
await reset();
await call('setup', { method: 'POST', body: {} });
const A = (await call('customers', { method: 'POST', body: {
  名前: '申込 一郎', よみ: 'モウシコミ イチロウ', 月々の金額: 30000, 回数: 24, 支払日: 27, 開始月: '2026-09',
  住所: '福岡県福岡市博多区1-2-3', 勤務先名前: '株式会社ミホン' } })).body;
const app = { guarantor: false, ap: { name: '申込 一郎', zip: '810-0001', address: '福岡県福岡市中央区4-5-6', work: '株式会社ミホン工業', workType: '正社員', workAddress: '福岡県大川市', workTel: '0944-00-1111', workYears: '3', rel: '父', relOther: '' },
  em: { kana: 'モウシコミ ジロウ', name: '申込 次郎', telHome: '', telMobile: '090-2222-3333', zip: '810-0002', address: '福岡県福岡市中央区7-8' }, agree: [true] };
const r = await call('intake-contact', { method: 'POST', noauth: true, headers: { 'x-link-key': 'test-link-key' }, body: {
  token: 'seed-ap-1', name: '申込 一郎', car: 'ヴォクシー', shop: '株式会社スリーエイト', app, carInfo: { name: 'トヨタ ヴォクシー', grade: 'ZS', vin: 'ZRR80-1234567', mileage: '52,300 km' },
  values: { postalCode: '810-0001', address: app.ap.address, workplace: app.ap.work, workplaceAddress: app.ap.workAddress, workplaceTel: app.ap.workTel,
    emergencyName: '申込 次郎', emergencyRelation: '父', emergencyTel: '090-2222-3333', emergencyAddress: app.em.address } } });
console.log('顧客id:', A.id, r.body);
await client.end();
