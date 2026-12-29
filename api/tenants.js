// テナントタグの管理（設定タブ）。その契約をどの販売店が扱ったかの印。
// GET    /api/tenants … 一覧（使用数つき）
// POST   /api/tenants … {名前} を追加
// PATCH  /api/tenants … {id, 名前} で名前を変える
// DELETE /api/tenants?id=1 … 使っていなければ削除。使っていれば断る
import { requireSession, recordedBy } from './_auth.js';
import { db, fail, ok } from './_db.js';
import { readBody, query } from './_lib.js';

const bad = (res, msg, why) => {
  res.statusCode = 400;
  res.setHeader('Content-Type', 'application/json; charset=UTF-8');
  res.end(JSON.stringify(why ? { error: msg, 理由: why } : { error: msg }));
};

export default async (req, res) => {
  if (!requireSession(req, res)) return;
  const method = (req.method || 'GET').toUpperCase();
  try {
    const sql = db();
    const 数える = '(SELECT count(*)::int FROM customer c WHERE c.tenant_id = t.id)';

    if (method === 'GET') {
      const rows = await sql(`SELECT t.id, t.name, ${数える} AS n FROM tenant t ORDER BY t.id`);
      return ok(res, { テナント: rows.map((t) => ({ id: t.id, 名前: t.name, 使用数: t.n })) });
    }

    const b = await readBody(req);
    const 残す = (文) => sql(
      `INSERT INTO event (customer_id, recorded_by, kind, text) VALUES (NULL,$1,'設定',$2)`,
      [recordedBy(req), 文]);

    if (method === 'POST' || method === 'PATCH') {
      const 名前 = String(b.名前 || '').trim();
      if (!名前) return bad(res, 'テナントの名前を入れてください。');
      const 同名 = (await sql('SELECT id FROM tenant WHERE name=$1', [名前]))[0];

      if (method === 'POST') {
        if (同名) return bad(res, 'そのテナントはすでに登録されています。');
        const r = await sql('INSERT INTO tenant (name) VALUES ($1) RETURNING id', [名前]);
        await 残す(`テナント「${名前}」を追加した`);
        return ok(res, { done: true, id: r[0].id, 名前 });
      }

      const t = (await sql('SELECT id, name FROM tenant WHERE id=$1', [Number(b.id) || 0]))[0];
      if (!t) return bad(res, 'そのテナントが見つかりません。');
      if (同名 && 同名.id !== t.id) return bad(res, 'その名前はすでに使われています。');
      await sql('UPDATE tenant SET name=$1 WHERE id=$2', [名前, t.id]);
      await 残す(`テナント「${t.name}」を「${名前}」に変えた`);
      return ok(res, { done: true });
    }

    if (method === 'DELETE') {
      const id = Number(query(req).id) || 0;
      const t = (await sql(`SELECT t.id, t.name, ${数える} AS n FROM tenant t WHERE t.id=$1`, [id]))[0];
      if (!t) return bad(res, 'そのテナントが見つかりません。');
      if (t.n) {
        return bad(res, 'このテナントは削除できません。',
          `${t.n}名の顧客に付いています。先にその顧客のテナントを変えてください。`);
      }
      await sql('DELETE FROM tenant WHERE id=$1', [id]);
      await 残す(`テナント「${t.name}」を削除した`);
      return ok(res, { done: true });
    }

    return bad(res, '対応していない操作です。');
  } catch (e) {
    fail(res, e, 'tenants');
  }
};
