// 顧客一覧の組み立て。
//
// 同じ一覧を /api/customers と /api/session の両方から返す。
// 画面を開いた直後は「ログインしているか」と「顧客一覧」を続けて聞いていたが、
// サーバーは遠く、しかもしばらく使われないと眠るため、
// 1回目の往復に待ち時間がかかる。それが2回続くと、開いた直後がまるまる遅い。
// 一覧をログイン確認の返事に同梱すれば、往復は1回で済む。
import { isoOf, today, summarize, 督促の様子 } from './_lib.js';
import { 索引, あいうえお順 } from './_yomi_dict.js';

// 絞り込みは '未入金' か '終了'。指定が無ければ全員。
export async function 顧客一覧(sql, 絞り込み) {
  // 3つは互いに関係がないので、同時に投げる。
  // データベースは遠くにあり、1回ごとに往復の待ち時間がかかる。
  // 順に待つと、その待ち時間が3つぶん足し算になる。
  //
  // is_test は c.* にも入るが、わざと名指しで書いている。
  // 列がまだ無いデータベースでは、ここで符号 42703 になって
  // _db.js が一度だけテーブルを作り直してくれる（画面から何も押さずに追いつく）。
  const [customers, schedules, paidRows, promises, 電話] = await Promise.all([
    sql(`SELECT c.*, c.is_test, c.status, a.name AS assignor_name, b.name AS assignee_name,
                t.name AS tenant_name
           FROM customer c
           LEFT JOIN company a ON a.id = c.assignor_id
           LEFT JOIN company b ON b.id = c.assignee_id
           LEFT JOIN tenant t ON t.id = c.tenant_id
          WHERE c.archived = false
          ORDER BY c.id`),
    sql(`SELECT id, customer_id, no, kind, due_date, planned_amount, state,
                dunned_count, dunned_undone_at,
                to_char(dunned_at AT TIME ZONE 'Asia/Tokyo', 'YYYY-MM-DD') AS dunned_on
           FROM schedule ORDER BY customer_id, due_date, kind, no`),
    sql(`SELECT schedule_id, COALESCE(sum(amount),0)::int AS n FROM allocation
          WHERE schedule_id IS NOT NULL GROUP BY schedule_id`),
    // まだ果たされていない入金約束。未入金の行に「いつ払うと言ったか」を出す
    sql(`SELECT customer_id, schedule_no, promised_on, until_time, amount
           FROM promise WHERE done = false ORDER BY promised_on, id`),
    // 電話の記録（カレンダーの受話器）。顧客ごとの回数と、最後にかけた日時
    sql(`SELECT customer_id, count(*)::int AS n,
                to_char(max(called_at) AT TIME ZONE 'Asia/Tokyo','YYYY-MM-DD HH24:MI') AS last
           FROM call_log GROUP BY customer_id`),
  ]);
  const 電話ごと = {};
  電話.forEach((x) => (電話ごと[x.customer_id] = { 回数: x.n, 最後: x.last }));
  const paidBy = {};
  paidRows.forEach((r) => (paidBy[r.schedule_id] = r.n));

  const by = {};
  schedules.forEach((s) => (by[s.customer_id] = by[s.customer_id] || []).push(s));

  // 顧客ごとの、まだ果たされていない約束（日の近い順）。
  // どの回ぶんかでは絞らない。電話をかける人が知りたいのは
  // 「この人はいつ払うと言ったか」であって、何回目ぶんかではない
  const 約束ごと = {};
  promises.forEach((p) => (約束ごと[p.customer_id] = 約束ごと[p.customer_id] || []).push(p));

  let list = customers.map((c) => {
    const 予定 = by[c.id] || [];
    const s = summarize(c, 予定, paidBy);
    // いま追いかけている回。督促と約束はこの回のものを出す
    const 今の回 = 予定.filter((x) => x.state !== '入金済み')
      .sort((a, b) => String(isoOf(a.due_date)).localeCompare(String(isoOf(b.due_date))))[0] || null;
    const 候補 = 約束ごと[c.id] || [];
    const 約束 = 候補[0] || null;
    return {
      id: c.id, 氏名: c.name, よみ: c.kana || '',
      索引: 索引(c.name, c.kana), テスト: !!c.is_test,
      // 目印。付いている人は一覧のいちばん上にも出す
      目印: !!c.pinned,
      状態: c.status || '通常', 状態日: isoOf(c.status_date),
      引き落とし: c.debit_state || '未申込', 引き落とし日: isoOf(c.debit_date),
      // 終わった取引（引き上げ・完済）。督促の対象から外し、完済/引き上げタブに出す。
      // DB の内部の値は今も '回収'(status)のまま。画面に出す呼び名だけ「引き上げ」にしている。
      //
      // **エンジンストップは終わりではない。**車は止めたが取引は続くので、
      // 未入金にもダッシュボードにも出し続ける。印を出すだけ
      終了: (c.status === '回収') || s.完済,
      終了理由: c.status === '回収' ? '引き上げ' : (s.完済 ? '完済' : ''),
      エンジンストップ: c.status === 'エンジンストップ',
      債権譲渡会社: c.assignor_name || '', 債権譲渡先: c.assignee_name || '',
      テナント: c.tenant_name || '', テナントid: c.tenant_id || null,
      車種: c.car || '', 毎月の支払日: c.pay_day, 金額: c.monthly_amount,
      残り支払い回数: s.残り回数, 残債金額: s.残債,
      支払い回数: s.支払い回数, 支払い期日: s.次の期日, 回次: s.回次,
      この回の残り: s.この回の残り, 遅れ: s.遅れ, 遅れ日数: s.遅れ日数, 完済: s.完済,
      // ボーナス払い。未入金では名前の横に印を出す
      ボーナス回数: s.ボーナス回数, ボーナス残り: s.ボーナス残り,
      ボーナス総額: s.ボーナス総額, ボーナス中: s.ボーナス中, 回の種類: s.回の種類,
      電話番号: c.tel || '',
      // この顧客についてのメモ（顧客ページで書くもの）。顧客一覧の右端に出す
      メモ: c.memo || '',
      // 電話の記録（受話器を押した回数と、最後にかけた日時）。無ければ null
      電話: 電話ごと[c.id] || null,
      // 督促。回ごとに持つので、次の回になれば「未督促」から始まる
      ...督促の様子(今の回),
      // いつ払うと言ったか。約束の日を過ぎていれば 約束切れ
      約束: 約束 ? {
        日: isoOf(約束.promised_on),
        時刻: 約束.until_time ? String(約束.until_time).slice(0, 5) : null,
        金額: 約束.amount,
        件数: 候補.length,
        切れ: isoOf(約束.promised_on) < today(),
      } : null,
    };
  });

  if (絞り込み === '未入金') {
    // 期日を過ぎて、その回にまだ残りがある人。あいうえお順で出す。
    // 終わった取引（引き上げ・完済）は外す。引き上げた方に督促の電話はしない。
    //
    // 月額とボーナスは別の行にする。期日も金額も別なので、
    // 1行にまとめると「いま何の話をしているか」が電話で食い違う。
    // 両方とも遅れている人は、同じ名前が縦に2行並ぶ（月額の行 → ボーナスの行）。
    const t = today();
    const 出す = [];
    for (const r of list) {
      if (r.終了) continue;
      const 予定 = by[r.id] || [];
      for (const kind of ['通常', 'ボーナス']) {
        // その種類で、期日がいちばん早い未済の回
        const cur = 予定
          .filter((s) => (s.kind || '通常') === kind && s.state !== '入金済み')
          .sort((a, b) => String(isoOf(a.due_date)).localeCompare(String(isoOf(b.due_date))))[0];
        if (!cur) continue;
        const 期日 = isoOf(cur.due_date);
        if (期日 >= t) continue;                       // まだ期日が来ていない
        const 残り = Math.max(0, cur.planned_amount - (paidBy[cur.id] || 0));
        if (残り <= 0) continue;
        const 同種 = 予定.filter((s) => (s.kind || '通常') === kind);
        出す.push({
          ...r,
          種類: kind === 'ボーナス' ? 'ボーナス' : '月額',
          回次: cur.no, 回の種類: kind,
          支払い期日: 期日,
          金額: cur.planned_amount,          // その回の請求（月額かボーナス金額）
          この回の残り: 残り,
          遅れ: true,
          遅れ日数: Math.round((new Date(t) - new Date(期日)) / 86400000),
          支払い回数: 同種.filter((s) => s.state === '入金済み').length,
          残り支払い回数: 同種.filter((s) => s.state !== '入金済み').length,
          // 督促は回ごとに持つので、月額とボーナスで別々に控えられる
          ...督促の様子(cur),
          ボーナス中: kind === 'ボーナス',
        });
      }
    }
    // 同じ人の2行は、並べ替えても月額が先に来る（sort は順を崩さない）
    list = 出す;
  } else if (絞り込み === '未払い顧客') {
    // 未払い顧客タブ。エンジンストップの方と、期日を過ぎて払われていない回がある方。
    // 何か月ぶん溜まっているかで分ける（1か月分・2か月分・3か月分以上）。
    //
    // 数えるのは**月額の回**。期日を過ぎて、まだ残りがある回の数を「か月分」とする。
    // 未払い額は、期日を過ぎた回の残りの合計（ボーナスの回も入れる）。
    // エンジンストップの方は、滞納が無くてもここに出す（車を止めている＝見ておく相手）。
    // 終わった取引（引き上げ・完済）は出さない。
    const t = today();
    const 出す = [];
    for (const r of list) {
      if (r.終了) continue;
      const 過ぎた = (by[r.id] || []).filter((s) => s.state !== '入金済み'
        && isoOf(s.due_date) < t
        && s.planned_amount - (paidBy[s.id] || 0) > 0);
      const 残り = (s) => Math.max(0, s.planned_amount - (paidBy[s.id] || 0));
      const 月数 = 過ぎた.filter((s) => (s.kind || '通常') === '通常').length;
      const 未払い額 = 過ぎた.reduce((a, s) => a + 残り(s), 0);
      if (!r.エンジンストップ && !過ぎた.length) continue;
      const 古い = 過ぎた.map((s) => isoOf(s.due_date)).sort()[0] || null;
      出す.push({
        ...r,
        滞納月数: 月数,
        ボーナス滞納: 過ぎた.some((s) => s.kind === 'ボーナス'),
        未払い額,
        いちばん古い期日: 古い,
        遅れ日数: 古い ? Math.round((new Date(t) - new Date(古い)) / 86400000) : 0,
        // どの欄に出すか。エンジンストップが先（月数より、車を止めていることを先に見せる）
        区分: r.エンジンストップ ? 'エンジンストップ'
          : 月数 >= 3 ? '3か月分以上' : 月数 === 2 ? '2か月分' : '1か月分',
      });
    }
    list = 出す;
  } else if (絞り込み === '終了') {
    list = list.filter((r) => r.終了);
  }
  list.sort((a, b) => あいうえお順(
    { kana: a.よみ, name: a.氏名, id: a.id },
    { kana: b.よみ, name: b.氏名, id: b.id }));

  return { 顧客: list, 本日: today(), 月ごと: 月ごとの回収(customers, schedules, paidBy) };
}

// ── 月ごとの入金済みと、残りの回収額 ─────────────────
//
// 顧客一覧のいちばん上に並べる。
// 「6月はいくら入って、いくら残っているか」を月の単位で見るため。
//
// 数えるのは支払予定の期日の月。入金した日ではない。
// 入金した日で数えると、遅れて入った6月ぶんが7月に乗り、
// 「6月はまだ残っている」が分からなくなる。
//
// 車を引き上げた方と、動作を試すための顧客は入れない（ダッシュボードと同じ）。
// 出すのは**今月までの直近12か月**。先の月は、まだ払う時期が来ていない。
function 月ごとの回収(customers, schedules, paidBy) {
  const 外す = new Set(customers
    .filter((c) => c.is_test || c.status === '回収' || c.archived)
    .map((c) => c.id));
  const t = today();
  const [ty, tm] = t.slice(0, 7).split('-').map(Number);
  const 端 = ty * 12 + (tm - 1);
  const 月 = new Map();                 // 'YYYY-MM' → {予定, 入金済み, 残り, 件数}
  for (const s of schedules) {
    if (外す.has(s.customer_id)) continue;
    const ym = String(isoOf(s.due_date)).slice(0, 7);
    const [y, m] = ym.split('-').map(Number);
    const n = y * 12 + (m - 1);
    if (n > 端 || n < 端 - 11) continue;   // 今月までの12か月ぶんだけ
    if (!月.has(ym)) 月.set(ym, { 予定: 0, 入金済み: 0, 残り: 0, 件数: 0 });
    const x = 月.get(ym);
    const 入 = Math.min(paidBy[s.id] || 0, s.planned_amount);
    x.予定 += s.planned_amount;
    x.入金済み += 入;
    x.残り += Math.max(0, s.planned_amount - 入);
    x.件数++;
  }
  // 新しい月が上。いま気にするのは、いちばん近い月。
  // **残りが0円の月は出さない。**全部回収できた月は、もう見るものがない
  //（ダッシュボードで「100%回収できた月は出さない」としているのと同じ考え方）
  return [...月.keys()].sort().reverse()
    .filter((ym) => 月.get(ym).残り > 0)
    .map((ym) => {
      const x = 月.get(ym);
      const [y, m] = ym.split('-').map(Number);
      return {
        年月: ym, 見出し: `${y}年${m}月分`,
        予定: x.予定, 入金済み: x.入金済み, 残り: x.残り, 件数: x.件数,
        今月: ym === t.slice(0, 7),
      };
    });
}
