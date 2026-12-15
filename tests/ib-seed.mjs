// 預かり中の申込書（顧客一覧から）の画面検査のための土台
// 高橋 一郎（台帳）に、髙橋 一郎 の申込書が届いて預かり中。佐藤 健（台帳にいない）の申込書も預かり中
process.env.MIAMI_LINK_KEY = 'test-link-key';
import { client, call, reset } from './h.js';
await client.connect();
await reset();
await call('setup', { method: 'POST', body: {} });
await call('customers', { method: 'POST', body: { 名前: '高橋 一郎', よみ: 'タカハシ イチロウ', 車種: 'プリウス', 月々の金額: 25000, 回数: 60, 支払日: 27, 開始月: '2026-09', 住所: '福岡県福岡市前の家1' } });
await call('customers', { method: 'POST', body: { 名前: '青木 健太', 車種: 'アクア', 月々の金額: 18000, 回数: 48, 支払日: 27, 開始月: '2026-09' } });
const 送る = (body) => call('intake-contact', { method: 'POST', noauth: true, headers: { 'x-link-key': 'test-link-key' }, body });
await 送る({ token: 'ib-1', name: '髙橋 一郎', car: 'プリウス', shop: 'エンジン', carInfo: { name: 'トヨタ プリウス', grade: 'S', vin: 'ZVW30-1234567' },
  values: { address: '福岡県福岡市博多区博多駅前1-2-3', workplace: '株式会社サンプル運輸', workplaceTel: '092-000-0000', emergencyName: '髙橋 正', emergencyRelation: '父', emergencyTel: '090-0000-0000' } });
await 送る({ token: 'ib-2', name: '佐藤 健', car: 'ノート', values: { address: '福岡県久留米市1-1', workplace: '株式会社ミホン' } });
await client.end();
