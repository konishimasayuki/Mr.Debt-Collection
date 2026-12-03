// エンジンから届く緊急連絡先・勤務先。
// POST /api/intake-contact   見出し x-link-key（合言葉）
//   本文 { ping:true } … 接続を試すだけ（合言葉が合っていれば { ok:true }。何も保存しない）
//   本文 { token, name, car, vin, shop, values:{ emergencyName, emergencyRelation, emergencyTel,
//          emergencyAddress, workplace, workplaceTel, workplaceAddress } }
//
// エンジンの納車段取り（ローンがホールディングスの車）で発行したフォームに、
// お客様が入れた内容を、エンジンのサーバーが送ってくる。ログインの代わりに合言葉で確かめる。
// 合言葉は Vercel の環境変数 MIAMI_LINK_KEY（エンジンにも同じ値を入れる）。
// 入れていなければ何も受け取らない。
//
// 同じお名前の顧客が1人だけいれば、その場で入れる（届いた値で置き換える。空の値では消さない）。
// いなければ預かり、顧客を登録したときに入れる（api/_contact.js）。
// 同じお名前が2人以上なら、間違えないよう預かったままにする。
// 同じ token が2度届いたら（送り直し）、前の結果を返す。
import { createHash, timingSafeEqual } from 'node:crypto';
import { db, fail, ok } from './_db.js';
import { readBody } from './_lib.js';
import { 連絡先の列, 名前の鍵, 同じお名前の顧客, 顧客に入れる } from './_contact.js';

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

export default async (req, res) => {
  if ((req.method || 'GET').toUpperCase() !== 'POST') return 返す(res, 405, { error: 'POST だけ受け付けます。' });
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
    const v = b.values || {};
    const 届 = {};
    for (const [k, col] of 連絡先の列) 届[col] = 切る(v[k], 300) || null;
    if (!連絡先の列.some(([, col]) => 届[col])) return 返す(res, 400, { error: '連絡先が1つも入っていません。' });

    // 送り直し：同じフォームの分はもう受け取っている
    const 前 = await sql('SELECT id, customer_id, applied_at, note FROM contact_inbox WHERE token=$1', [token]);
    if (前.length) {
      const p = 前[0];
      return ok(res, { status: p.applied_at ? 'applied' : 'pending', customerId: p.customer_id,
        note: p.note || '', again: true });
    }

    const ins = await sql(
      `INSERT INTO contact_inbox (token, name, name_key, car, vin, shop,
         ${連絡先の列.map(([, c]) => c).join(', ')})
       VALUES ($1,$2,$3,$4,$5,$6,${連絡先の列.map((_, i) => '$' + (i + 7)).join(',')})
       ON CONFLICT (token) DO NOTHING RETURNING id`,
      [token, name, 名前の鍵(name), 切る(b.car, 長さ.car) || null, 切る(b.vin, 長さ.vin) || null,
       切る(b.shop, 長さ.shop) || null, ...連絡先の列.map(([, c]) => 届[c])]);
    if (!ins.length) return ok(res, { status: 'pending', again: true });
    const id = ins[0].id;

    // この方の前の預かり（入れ直す前の内容）は、もう使わない
    await sql(`UPDATE contact_inbox SET superseded=true
                WHERE name_key=$1 AND id<>$2 AND applied_at IS NULL`, [名前の鍵(name), id]);

    const 候補 = await 同じお名前の顧客(sql, name);
    if (候補.length === 1) {
      const cid = 候補[0].id;
      await 顧客に入れる(sql, 届, cid, true);
      await sql(`UPDATE contact_inbox SET customer_id=$1, applied_at=now(), note='届いたときに入れた'
                  WHERE id=$2`, [cid, id]);
      await sql(`INSERT INTO event (customer_id, recorded_by, kind, text) VALUES ($1,$2,'設定',$3)`,
        [cid, 'エンジンのフォーム', 'お客様がフォームで入れた緊急連絡先・勤務先を入れた']);
      return ok(res, { status: 'applied', customerId: cid });
    }
    const note = 候補.length > 1
      ? `同じお名前の顧客が${候補.length}人いるため預かり中`
      : '台帳にまだいないため預かり中（顧客を登録したときに入れる）';
    await sql('UPDATE contact_inbox SET note=$1 WHERE id=$2', [note, id]);
    return ok(res, { status: 'pending', ambiguous: 候補.length > 1, note });
  } catch (e) {
    return fail(res, e, 'intake-contact');
  }
};
