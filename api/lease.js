// Miamiオートリース料。顧客 × 月 の表に、その月ぶんを払い終えた日を並べる。
// GET /api/lease … { 本日, 顧客: [{id, 氏名, テナント, 引き上げ, 初月, 終月, 月: {'2026-12': {日, 区分, 一部}}}] }
//
// 列の月は**期日の月**（入金した月ではない）。遅れて入った10月ぶんも、10月の列に出す。
// 日付は、その回が満額に届いた入金の日（分けて払われたときは最後の日）。
//
//   期日内   … 期日までに入った（青）
//   月内     … 期日は過ぎたが、期日と同じ月のうちに入った（黄）
//   月またぎ … 期日の翌月以降に入った（赤）
//
// 期日が土日でもずらさない（元の表と同じ数え方）。
// 月額の回だけを数える。ボーナスの回は入れない。動作を試すための顧客も入れない。
import { requireSession } from './_auth.js';
import { db, fail, ok } from './_db.js';
import { today } from './_lib.js';

export const 区分する = (期日, 入金日) => (入金日 <= 期日 ? '期日内'
  : 入金日.slice(0, 7) === 期日.slice(0, 7) ? '月内' : '月またぎ');

export default async (req, res) => {
  if (!requireSession(req, res)) return;
  try {
    const sql = db();
    const [顧客, 回] = await Promise.all([
      // 並びは契約の始まった順（元の表と同じ）
      sql(`SELECT c.id, c.name, c.status, c.tenant_id, t.name AS tenant_name
             FROM customer c LEFT JOIN tenant t ON t.id = c.tenant_id
            WHERE c.archived = false AND c.is_test = false
            ORDER BY c.start_date, c.id`),
      sql(`SELECT s.customer_id, s.state, to_char(s.due_date,'YYYY-MM-DD') AS due,
                  to_char(max(p.paid_on),'YYYY-MM-DD') AS paid
             FROM schedule s
             LEFT JOIN allocation a ON a.schedule_id = s.id
             LEFT JOIN payment p ON p.id = a.payment_id
            WHERE s.kind = '通常'
            GROUP BY s.id ORDER BY s.due_date, s.no`),
    ]);

    const 月ら = {};
    for (const s of 回) {
      const 月 = (月ら[s.customer_id] = 月ら[s.customer_id] || {});
      const ym = s.due.slice(0, 7);
      const 済 = s.state === '入金済み' && s.paid;
      const 今 = 済 ? { 日: s.paid, 区分: 区分する(s.due, s.paid) }
        : { 日: null, 区分: null, 一部: s.state === '一部入金' };
      // 期日を直して同じ月に2回ぶん並んだときは、遅いほうを出す（払い終えていない回が最優先）
      const 前 = 月[ym];
      if (!前 || (前.日 && (!今.日 || 今.日 > 前.日))) 月[ym] = 今;
    }

    return ok(res, {
      本日: today(),
      顧客: 顧客.filter((c) => 月ら[c.id]).map((c) => {
        const 並び = Object.keys(月ら[c.id]).sort();
        return {
          id: c.id, 氏名: c.name, テナント: c.tenant_name || '', テナントid: c.tenant_id || null,
          引き上げ: c.status === '回収',
          初月: 並び[0], 終月: 並び[並び.length - 1], 月: 月ら[c.id],
        };
      }),
    });
  } catch (e) {
    fail(res, e, 'lease');
  }
};
