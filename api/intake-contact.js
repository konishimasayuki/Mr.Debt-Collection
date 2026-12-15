// エンジンから届く分割購入申込書（お客様がフォームで入れたもの）と、顧客ページでの扱い。
//
// ── エンジンのサーバーから（見出し x-link-key の合言葉で確かめる）──
// POST /api/intake-contact
//   本文 { ping:true } … 接続を試すだけ（合言葉が合っていれば { ok:true }。何も保存しない）
//   本文 { token, name, car, vin, shop, values:{…台帳の欄に入れる値（エンジンの名前）}, app:{…申込書の全部}, carInfo, test }
//   test:true … エンジンの設定「🧪 テスト」から出した URL の分。動作を試すための顧客（設定 → 動作を試すための顧客「テスト 太郎」）にだけ結びつける
//
// エンジンの納車段取り（ローンがホールディングスの車）で発行したフォームに、
// お客様が入れた内容を、エンジンのサーバーが送ってくる。ログインの代わりに合言葉で確かめる。
// 合言葉は Vercel の環境変数 MIAMI_LINK_KEY（エンジンにも同じ値を入れる）。
// 入れていなければ何も受け取らない。
//
// 申込書の全部はそのまま残す（顧客ページで見られる）。台帳の欄には**空いている所だけ**入れる。
// 同じお名前の顧客が1人だけいれば、その場でその方に結びつける。いなければ預かり、顧客を登録したときに結びつける（api/_contact.js）。
// 同じお名前が2人以上なら、間違えないよう預かったままにする。
// 同じ token が2度届いたら（送り直し）、前の結果を返す。
//
// ── 顧客ページから（ログインが要る）──
// GET   /api/intake-contact?customer=ID … その方に結びついたいちばん新しい申込書と、今の値と違う所
// PATCH /api/intake-contact {id, 申込書にする:[列], 今のまま:[列]} … 違う所を選んで反映する
//
// ── 顧客一覧の「預かり中の申込書」から（ログインが要る。2026-12）──
// GET  /api/intake-contact?inbox=count                 … 預かり中の件数（顧客一覧のボタン）
// GET  /api/intake-contact?inbox=pending|done|dropped  … 一覧（預かり中・結びつけ済み・入れ直し済みと不要）。預かり中には似ている顧客を付ける
// GET  /api/intake-contact?inbox=ID[&q=探す字]         … 1件の中身と、似ている顧客（q があれば探した顧客）、結びつけたらどの欄がどうなるか
// POST /api/intake-contact?action=link   {id, customerId} … 選んだ顧客に結びつける（空いている欄だけ入れる。違う所は顧客ページで選ぶ）
// POST /api/intake-contact?action=drop   {id}             … 不要にする（消さない。顧客を登録しても入れない）
// POST /api/intake-contact?action=undrop {id}             … 不要を取り消して預かり中に戻す
import { createHash, timingSafeEqual } from 'node:crypto';
import { db, fail, ok } from './_db.js';
import { readBody, query } from './_lib.js';
import { requireSession, recordedBy } from './_auth.js';
import { 連絡先の列, 届いた値, 名前の鍵, 同じお名前の顧客, 顧客に入れる, 差異, 列か,
         預かり中の条件, 似ている顧客, 入るもの } from './_contact.js';

const 返す = (res, code, body) => {
  res.statusCode = code;
  res.setHeader('Content-Type', 'application/json; charset=UTF-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(body));
};

// 長さの違いで中身を漏らさないよう、どちらも同じ長さの指紋にしてから比べる
const 同じか = (a, b) => {
  const x = createHash('sha256').update(String(a)).digest();
  const y = createHash('sha256').update(String(b)).digest();
  return timingSafeEqual(x, y);
};

const 長さ = { token: 100, name: 100, car: 200, vin: 60, shop: 100 };
const 切る = (v, n) => String(v ?? '').trim().slice(0, n);
// 申込書の全部（JSON）。大きすぎるものは受け取らない
const 小さいJSON = (v) => { if (!v || typeof v !== 'object') return null; const s = JSON.stringify(v); return s.length > 20000 ? null : s; };

// 顧客ページ：その方の申込書と違う所
async function 顧客の申込書(sql, cid) {
  const rows = await sql(`SELECT * FROM contact_inbox WHERE customer_id=$1 ORDER BY received_at DESC, id DESC LIMIT 1`, [cid]);
  if (!rows.length) return null;
  const r = rows[0];
  const cur = (await sql(`SELECT ${連絡先の列.map(([, c]) => c).join(', ')} FROM customer WHERE id=$1`, [cid]))[0] || {};
  return { id: r.id, 受付: r.received_at, 販売店: r.shop, 申込書: r.application, 車: r.car_info,
    空いていた欄に入れた: (r.filled || []).length, 違う所: 差異(cur, r) };
}

// ── 預かり中の申込書（顧客一覧から）──────────────────
const 状態の条件 = {
  pending: 預かり中の条件,
  done: 'applied_at IS NOT NULL',
  dropped: 'applied_at IS NULL AND (superseded OR dropped_at IS NOT NULL)',
};
const 顧客の列 = `id, name, kana, car, is_test, monthly_amount, term_count, start_date, created_at, ${連絡先の列.map(([, c]) => c).join(', ')}`;
const 顧客の顔 = (c) => ({ id: c.id, 氏名: c.name, よみ: c.kana || '', 車種: c.car || '', 月々: c.monthly_amount, 回数: c.term_count,
  開始: c.start_date, 登録: c.created_at, テスト: !!c.is_test });
const 箱の顔 = (r) => ({ id: r.id, 受付: r.received_at, 氏名: r.name, 車: r.car || '', 車台番号: r.vin || (r.car_info && r.car_info.vin) || '',
  車の表示: r.car_info || null, 販売店: r.shop || '', メモ: r.note || '', テスト: !!r.is_test, 顧客: r.customer_id || null,
  顧客名: r.customer_name || '', 結びつけた: r.applied_at || null, 入れ直し済み: !!r.superseded, 不要: r.dropped_at || null, 不要にした人: r.dropped_by || '' });

async function 預かりの一覧(sql, 種類) {
  const 件数 = (await sql(`SELECT ${Object.entries(状態の条件).map(([k, w]) => `count(*) FILTER (WHERE ${w})::int AS ${k}`).join(', ')} FROM contact_inbox`))[0];
  const rows = await sql(`SELECT ci.*, c.name AS customer_name FROM contact_inbox ci LEFT JOIN customer c ON c.id=ci.customer_id
                           WHERE ${状態の条件[種類].replace(/\b(applied_at|superseded|dropped_at)\b/g, 'ci.$1')}
                           ORDER BY ci.received_at DESC, ci.id DESC LIMIT 300`);
  let 顧客達 = [];
  if (種類 === 'pending' && rows.length) 顧客達 = await sql(`SELECT id, name, car, is_test FROM customer WHERE archived=false`);
  return { 件数: { 預かり中: 件数.pending, 結びつけ済み: 件数.done, 入れ直し済み・不要: 件数.dropped },
    一覧: rows.map((r) => ({ ...箱の顔(r),
      似ている顧客: 種類 === 'pending' ? 似ている顧客(r, 顧客達).slice(0, 3).map((x) => ({ id: x.c.id, 氏名: x.c.name, 理由: x.理由 })) : [] })) };
}

async function 預かりの1件(sql, id, 探す) {
  const r = (await sql(`SELECT ci.*, c.name AS customer_name FROM contact_inbox ci LEFT JOIN customer c ON c.id=ci.customer_id WHERE ci.id=$1`, [id]))[0];
  if (!r) return null;
  const 顧客達 = await sql(`SELECT ${顧客の列} FROM customer WHERE archived=false AND is_test=$1`, [!!r.is_test]);
  const 付ける = (c, 理由) => ({ ...顧客の顔(c), 理由: 理由 || '', 入るもの: 入るもの(c, r) });
  const 似 = 似ている顧客(r, 顧客達).slice(0, 8).map((x) => 付ける(x.c, x.理由));
  let 探した = null;
  const k = String(探す || '').normalize('NFKC').replace(/[\s　]+/g, '').toLowerCase();
  if (k) {
    const 字 = (s) => String(s || '').normalize('NFKC').replace(/[\s　]+/g, '').toLowerCase();
    探した = 顧客達.filter((c) => 字(c.name).includes(k) || 字(c.kana).includes(k) || 字(c.car).includes(k) || String(c.id) === k)
      .slice(0, 20).map((c) => 付ける(c, (似.find((x) => x.id === c.id) || {}).理由));
  }
  return { 申込書: { ...箱の顔(r), 申込書: r.application || null,
    値: Object.fromEntries(連絡先の列.map(([, c, l]) => [l, r[c] || ''])) }, 似ている顧客: 似, 探した };
}

async function 預かりを操作する(req, res, sql, action) {
  const b = await readBody(req);
  const id = Number(b.id) || 0;
  const r = (await sql('SELECT * FROM contact_inbox WHERE id=$1', [id]))[0];
  if (!r) return 返す(res, 404, { error: '申込書が見つかりません。' });
  if (r.applied_at) return 返す(res, 409, { error: 'この申込書は、もう顧客に結びついています。' });
  const who = recordedBy(req);
  if (action === 'drop') {
    await sql('UPDATE contact_inbox SET dropped_at=now(), dropped_by=$2 WHERE id=$1', [id, who]);
    return ok(res, { done: true });
  }
  if (action === 'undrop') {
    await sql('UPDATE contact_inbox SET dropped_at=NULL, dropped_by=NULL WHERE id=$1', [id]);
    return ok(res, { done: true });
  }
  // link
  const cid = Number(b.customerId) || 0;
  const c = (await sql('SELECT id, name, is_test, archived FROM customer WHERE id=$1', [cid]))[0];
  if (!c || c.archived) return 返す(res, 404, { error: '顧客が見つかりません。' });
  if (!!c.is_test !== !!r.is_test) return 返す(res, 400, { error: r.is_test ? 'テストの申込書は、動作を試すための顧客にだけ結びつけられます。' : '動作を試すための顧客には結びつけられません。' });
  // 同時に2人が押したときに二重にならないよう、まだ結びついていないときだけ印を付ける
  const 取れた = await sql(`UPDATE contact_inbox SET customer_id=$1, applied_at=now(), note=$3, dropped_at=NULL, dropped_by=NULL
                             WHERE id=$2 AND applied_at IS NULL RETURNING id`, [cid, id, `手で結びつけた（${who}）`]);
  if (!取れた.length) return 返す(res, 409, { error: 'この申込書は、もう顧客に結びついています。' });
  const 入れた = await 顧客に入れる(sql, 届いた値付き(r), cid);
  await sql('UPDATE contact_inbox SET filled=$2 WHERE id=$1', [id, 入れた]);
  await sql(`INSERT INTO event (customer_id, recorded_by, kind, text) VALUES ($1,$2,'設定',$3)`,
    [cid, who, `預かり中だった分割購入申込書（${r.name} 様・${new Date(r.received_at).toLocaleDateString('ja-JP', { timeZone: 'Asia/Tokyo' })} 受付）を手で結びつけた（空いていた欄に入れたもの ${入れた.length}件。違う所は顧客ページで選ぶ）`]);
  return ok(res, { done: true, customerId: cid, filled: 入れた.length });
}
// contact_inbox の行は、台帳の列の名前で値を持っている（顧客に入れる() が受け取る形と同じ）
const 届いた値付き = (r) => Object.fromEntries(連絡先の列.map(([, c]) => [c, r[c]]));

export default async (req, res) => {
  const method = (req.method || 'GET').toUpperCase();
  const 問 = query(req);

  // ── 顧客一覧の「預かり中の申込書」から ─────────────
  if ((method === 'GET' && 問.inbox) || (method === 'POST' && 問.action)) {
    if (!requireSession(req, res)) return;
    try {
      const sql = db();
      if (method === 'POST') {
        if (!['link', 'drop', 'undrop'].includes(問.action)) return 返す(res, 400, { error: 'できない操作です。' });
        return await 預かりを操作する(req, res, sql, 問.action);
      }
      if (問.inbox === 'count') return ok(res, { 預かり中: (await sql(`SELECT count(*)::int n FROM contact_inbox WHERE ${預かり中の条件}`))[0].n });
      if (状態の条件[問.inbox]) return ok(res, await 預かりの一覧(sql, 問.inbox));
      const d = await 預かりの1件(sql, Number(問.inbox) || 0, 問.q);
      if (!d) return 返す(res, 404, { error: '申込書が見つかりません。' });
      return ok(res, d);
    } catch (e) {
      return fail(res, e, 'intake-contact');
    }
  }

  // ── 顧客ページから ─────────────────────────
  if (method === 'GET' || method === 'PATCH') {
    if (!requireSession(req, res)) return;
    try {
      const sql = db();
      if (method === 'GET') {
        const cid = Number(query(req).customer) || 0;
        if (!cid) return 返す(res, 400, { error: '顧客を指定してください。' });
        return ok(res, { 申込書: await 顧客の申込書(sql, cid) });
      }
      const b = await readBody(req);
      const id = Number(b.id) || 0;
      const r = (await sql('SELECT * FROM contact_inbox WHERE id=$1', [id]))[0];
      if (!r || !r.customer_id) return 返す(res, 404, { error: '申込書が見つかりません。' });
      const 取る = (Array.isArray(b.申込書にする) ? b.申込書にする : []).filter(列か);
      const 残す = (Array.isArray(b.今のまま) ? b.今のまま : []).filter(列か);
      if (取る.length) {
        const val = [r.customer_id], set = 取る.filter((c) => String(r[c] ?? '').trim()).map((c) => { val.push(r[c]); return `${c}=$${val.length}`; });
        if (set.length) await sql(`UPDATE customer SET ${set.join(', ')}, updated_at=now() WHERE id=$1`, val);
      }
      if (残す.length) {
        const kept = { ...(r.kept || {}) }; for (const c of 残す) kept[c] = r[c];
        await sql('UPDATE contact_inbox SET kept=$1 WHERE id=$2', [JSON.stringify(kept), id]);
      }
      if (取る.length || 残す.length) {
        const 名 = Object.fromEntries(連絡先の列.map(([, c, l]) => [c, l]));
        await sql(`INSERT INTO event (customer_id, recorded_by, kind, text) VALUES ($1,$2,'設定',$3)`,
          [r.customer_id, recordedBy(req), `分割購入申込書と違う所を選んだ：`
            + [取る.length ? `申込書の値にした（${取る.map((c) => 名[c]).join('・')}）` : '', 残す.length ? `今の値のまま（${残す.map((c) => 名[c]).join('・')}）` : ''].filter(Boolean).join('、')]);
      }
      return ok(res, { done: true, 申込書: await 顧客の申込書(sql, r.customer_id) });
    } catch (e) {
      return fail(res, e, 'intake-contact');
    }
  }

  // ── エンジンのサーバーから ────────────────────
  if (method !== 'POST') return 返す(res, 405, { error: 'POST だけ受け付けます。' });
  const key = process.env.MIAMI_LINK_KEY || '';
  if (!key) return 返す(res, 503, { error: '連携の合言葉（MIAMI_LINK_KEY）が設定されていません。' });
  if (!同じか(req.headers['x-link-key'] || '', key)) return 返す(res, 401, { error: '合言葉が違います。' });

  try {
    const b = await readBody(req);
    // 接続を試すだけ（エンジンの設定画面の「接続を試す」）。合言葉が合っていれば返す。何も保存しない
    if (b && b.ping === true) return ok(res, { ok: true, ping: true });
    const sql = db();
    const token = 切る(b.token, 長さ.token), name = 切る(b.name, 長さ.name);
    if (!token || !name) return 返す(res, 400, { error: 'token と name が要ります。' });
    const 届 = 届いた値(b.values || {});
    if (!連絡先の列.some(([, col]) => 届[col])) return 返す(res, 400, { error: '連絡先が1つも入っていません。' });

    // 送り直し：同じフォームの分はもう受け取っている
    const 前 = await sql('SELECT id, customer_id, applied_at, note FROM contact_inbox WHERE token=$1', [token]);
    if (前.length) {
      const p = 前[0];
      return ok(res, { status: p.applied_at ? 'applied' : 'pending', customerId: p.customer_id,
        note: p.note || '', again: true });
    }

    const cols = 連絡先の列.map(([, c]) => c);
    const テスト = b.test === true;
    const ins = await sql(
      `INSERT INTO contact_inbox (token, name, name_key, car, vin, shop, application, car_info, is_test, ${cols.join(', ')})
       VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8::jsonb,$9,${cols.map((_, i) => '$' + (i + 10)).join(',')})
       ON CONFLICT (token) DO NOTHING RETURNING id`,
      [token, name, 名前の鍵(name), 切る(b.car, 長さ.car) || null, 切る(b.vin, 長さ.vin) || null,
       切る(b.shop, 長さ.shop) || null, 小さいJSON(b.app), 小さいJSON(b.carInfo), テスト, ...cols.map((c) => 届[c])]);
    if (!ins.length) return ok(res, { status: 'pending', again: true });
    const id = ins[0].id;

    // この方の前の預かり（入れ直す前の内容）は、もう使わない
    await sql(`UPDATE contact_inbox SET superseded=true
                WHERE name_key=$1 AND id<>$2 AND applied_at IS NULL AND is_test=$3`, [名前の鍵(name), id, テスト]);

    const 候補 = await 同じお名前の顧客(sql, name, テスト);
    if (候補.length === 1) {
      const cid = 候補[0].id;
      const 入れた = await 顧客に入れる(sql, 届, cid);
      await sql(`UPDATE contact_inbox SET customer_id=$1, applied_at=now(), filled=$3, note='届いたときに結びつけた'
                  WHERE id=$2`, [cid, id, 入れた]);
      await sql(`INSERT INTO event (customer_id, recorded_by, kind, text) VALUES ($1,$2,'設定',$3)`,
        [cid, 'エンジンのフォーム', `お客様がフォームで入れた分割購入申込書が届いた（空いていた欄に入れたもの ${入れた.length}件。違う所は顧客ページで選ぶ）`]);
      return ok(res, { status: 'applied', customerId: cid, filled: 入れた.length });
    }
    const note = 候補.length > 1
      ? `同じお名前の顧客が${候補.length}人いるため預かり中`
      : テスト ? '動作を試すための顧客がいないため預かり中（設定 → 動作を試すための顧客 で作ってから、テストをやり直す）'
      : '台帳にまだいないため預かり中（顧客を登録したときに入れる）';
    await sql('UPDATE contact_inbox SET note=$1 WHERE id=$2', [note, id]);
    return ok(res, { status: 'pending', ambiguous: 候補.length > 1, note });
  } catch (e) {
    return fail(res, e, 'intake-contact');
  }
};
