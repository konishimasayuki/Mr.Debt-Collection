// 顧客ページの中身と、その顧客への書き込み。
// GET   /api/customer?id=1        … カレンダー・支払いの記録・メモ・約束
// PATCH /api/customer             … {id, 名前 / よみ / 連絡先 / 会社 …} を更新
// POST  /api/customer             … {id, 種類:'約束'|'約束変更'|'約束削除', …}
import { requireSession, recordedBy } from './_auth.js';
import { db, fail, ok } from './_db.js';
import { readBody, query, isoOf, today, yen, norm, remakeBonus, dueOf,
         詰め直す, 入金種類, 充てる順, 決まりを取り出す, 決まりを当てる } from './_lib.js';
import { 決まりを読む, 決まりの文 } from './_kimari.js';
import { 郵便番号を整える, 住所から郵便番号 } from './_zip.js';

const bad = (res, msg, why) => {
  res.statusCode = 400;
  res.setHeader('Content-Type', 'application/json; charset=UTF-8');
  res.end(JSON.stringify(why ? { error: msg, 理由: why } : { error: msg }));
};
const hhmm = (t) => (t ? String(t).slice(0, 5) : null);
const jp = (d) => String(d).replace(/^(\d{4})-(\d{2})-(\d{2})$/, '$1年$2月$3日');

// 支払いの記録の、その回の下に出るメモ。約束を入れたときなどに自動で足す。
// 回が決まっていない約束は、どの回に出すか決められないので足さない。
// 通常とボーナスで回次の番号がぶつかるので、どちらの回かも一緒に持つ。
// 約束は通常の回にしか付かないので、既定は '通常'。
// いまの充当が「記録した順に、古い回へ詰めた形」になっているか。
//
// 入金を消したり顧客を付け替えたりすると、その入金の充当だけが外れ、
// ほかの入金は前の回に残る。すると「1回目は未入金なのに3回目は入金済み」
// という並びになる。いまはどの操作のあとも詰め直しているが、
// その前に崩れた記録はそのまま残っているので、画面で直せるようにする。
function 並びが崩れているか(予定, 入金, 充当) {
  const 埋まり = new Map(予定.map((s) => [s.id, 0]));
  const 正 = [];
  // 記録した順（id順）。api/_lib.js の詰め直すと同じ数え方
  for (const p of [...入金].sort((a, b) => a.id - b.id)) {
    let 残 = p.amount;
    // 種類を決めていない入金は月額として扱う（api/_lib.js の詰め直すと同じ）
    const 絞る = 入金種類(p.alloc_kind) || '通常';
    const 順 = 充てる順(予定.filter((s) => 埋まり.get(s.id) < s.planned_amount), 絞る);
    for (const s of 順) {
      if (残 <= 0) break;
      const あき = s.planned_amount - 埋まり.get(s.id);
      if (あき <= 0) continue;
      const 入 = Math.min(残, あき);
      正.push(`${p.id}:${s.id}:${入}`);
      埋まり.set(s.id, 埋まり.get(s.id) + 入);
      残 -= 入;
    }
  }
  const 今 = 充当.map((a) => `${a.payment_id}:${a.schedule_id}:${a.amount}`).sort();
  return 今.join('|') !== 正.sort().join('|');
}

// 期日の並びが壊れていないか。
//
// 通常の回は「1回目がいちばん古く、1か月ずつ後ろへ」でなければならない。
// 入金月変更で未払いの回を払い終えた回より前へ戻せてしまったとき、
//   1回 09/27 ／ 3回 09/27 ／ 2回 10/27 ／ 4回 10/27 未入金
// という並びになっていた。回次の順と期日の順が食い違い、
// 同じ月に2回ぶんが並び、入金済みのはずの回が未入金に見える。
//
// いまは戻せないようにしてあるが、それより前に壊れた記録はそのまま残る。
// 画面から直せるように、ここで見つける。
function 期日が壊れているか(予定) {
  const 通常 = 予定.filter((s) => (s.kind || '通常') === '通常')
    .sort((a, b) => a.no - b.no);
  if (通常.length < 2) return false;
  const 日 = 通常.map((s) => isoOf(s.due_date));
  // 回次の順に、必ず後ろへ進んでいること
  for (let i = 1; i < 日.length; i++) if (日[i] <= 日[i - 1]) return true;
  return false;
}

// ボーナスの回の番号を、期日の古い順に振り直す。
//
// 期日を動かすと「賞与2が賞与1より前」という並びになってしまう。
// 回のメモは「種類＋回次」でぶら下がっているので、番号を振り替えるときは
// メモの番号も一緒に振り替える。片方だけ直すと、メモが別の回に付く。
//
// UNIQUE(customer_id, kind, no) があるので、いったん大きな番号へ逃がしてから
// 本来の番号へ入れる。逃がさずに入れ替えると、途中でぶつかる。
async function 賞与の番号を振り直す(sql, customerId) {
  const 回 = await sql(
    `SELECT id, no FROM schedule WHERE customer_id=$1 AND kind='ボーナス'
      ORDER BY due_date, no`, [customerId]);
  const 変える = 回.map((s, i) => ({ id: s.id, 前: s.no, 後: i + 1 }))
    .filter((x) => x.前 !== x.後);
  if (!変える.length) return;
  const 逃がす = 10000;
  await sql(
    `UPDATE schedule SET no = no + $2 WHERE id = ANY($1::int[])`,
    [変える.map((x) => x.id), 逃がす]);
  await sql(
    `UPDATE schedule s SET no = u.n
       FROM unnest($1::int[], $2::int[]) AS u(i, n)
      WHERE s.id = u.i`, [変える.map((x) => x.id), 変える.map((x) => x.後)]);
  // 回のメモも同じように付け替える
  await sql(
    `UPDATE schedule_memo SET schedule_no = schedule_no + $2
      WHERE customer_id=$1 AND COALESCE(kind,'通常')='ボーナス'
        AND schedule_no = ANY($3::int[])`,
    [customerId, 逃がす, 変える.map((x) => x.前)]);
  await sql(
    `UPDATE schedule_memo m SET schedule_no = u.n
       FROM unnest($2::int[], $3::int[]) AS u(o, n)
      WHERE m.customer_id=$1 AND COALESCE(m.kind,'通常')='ボーナス'
        AND m.schedule_no = u.o + $4`,
    [customerId, 変える.map((x) => x.前), 変える.map((x) => x.後), 逃がす]);
}

// 画面に出す入金種類の呼び名。台帳の中では '通常'、画面では「月額」
const 種類名 = (k) => (k === 'ボーナス' ? 'ボーナス' : k === '両方' ? '月額＋ボーナス' : '月額');

const 回メモを足す = (sql, id, no, text, who, auto = true, 約束id = null, kind = '通常') => (no
  ? sql(`INSERT INTO schedule_memo (customer_id, schedule_no, kind, text, auto,
                                    promise_id, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7)`, [id, Number(no), kind, text, auto, 約束id, who])
  : Promise.resolve());
// 回の呼び名。ボーナスの3回目は「賞与3回目」。番号だけだと通常の3回目と見分けが付かない
const 回の名 = (no, kind) => `${kind === 'ボーナス' ? '賞与' : ''}${no}回目`;

// 約束から出るメモの文面。作るときも直すときも、必ずここを通す。
// 別々に組み立てると、直したときに文面と約束が食い違う。
const 約束の文 = (day, 時刻, amount, memo) =>
  `${jp(day)}${時刻 ? ` ${時刻}まで` : '（終日）'} に ${yen(amount)}円 の入金約束`
  + (memo ? ` — ${memo}` : '');

// 約束を直したら、その写しのメモも書き換える。
// メモは約束の「今の姿」を映すもの。文だけ直しても約束は変わらないので、
// 画面ではこのメモを直接は編集させず、約束のほうを直してもらう。
async function 約束のメモを合わせる(sql, 顧客id, 約束id, no, text, who) {
  const 有 = await sql(
    'SELECT id FROM schedule_memo WHERE promise_id=$1 AND customer_id=$2',
    [約束id, 顧客id]);
  if (有.length) {
    await sql(`UPDATE schedule_memo SET text=$1, schedule_no=$2, updated_at=now()
                WHERE id=$3`, [text, Number(no) || 有[0].schedule_no, 有[0].id]);
    return;
  }
  // 回を決めずに作った約束に、あとから回を付けたときはここへ来る
  await 回メモを足す(sql, 顧客id, no, text, who, true, 約束id);
}

export default async (req, res) => {
  if (!requireSession(req, res)) return;
  const method = (req.method || 'GET').toUpperCase();

  try {
    const sql = db();

    // ── 読み取り ────────────────────────────
    if (method === 'GET') {
      const id = Number(query(req).id);
      if (!id) return bad(res, '顧客が指定されていません。');
      // 顧客ページは見るものが多い。互いに関係のない問い合わせなので同時に投げる。
      // データベースは遠くにあり、1回ごとに往復の待ち時間がかかるため、
      // 順に待つと、その待ち時間が7つぶん足し算になって画面が出るまで待たされる。
      // 充当も、この顧客のぶんだけに絞る（全件を集計しない）。
      const [[c], rows, paidRows, 充当明細, payments, promises, memos, events, 電話]
        = await Promise.all([
        sql(`SELECT c.*, a.name AS assignor_name, b.name AS assignee_name,
                    t.name AS tenant_name
               FROM customer c
               LEFT JOIN company a ON a.id = c.assignor_id
               LEFT JOIN company b ON b.id = c.assignee_id
               LEFT JOIN tenant t ON t.id = c.tenant_id
              WHERE c.id=$1`, [id]),
        // 期日の順に並べる。ボーナスが通常の回のあいだに入るため
        sql(`SELECT id, no, kind, due_date, planned_amount, state FROM schedule
              WHERE customer_id=$1 ORDER BY due_date, kind, no`, [id]),
        sql(`SELECT a.schedule_id, COALESCE(sum(a.amount),0)::int AS n
               FROM allocation a
               JOIN schedule s ON s.id = a.schedule_id
              WHERE s.customer_id=$1
              GROUP BY a.schedule_id`, [id]),
        // その回に「いつ・いくら」入ったか。
        // 期日だけでは、遅れて払われたのか期日どおりだったのかが分からない。
        sql(`SELECT a.schedule_id, a.amount, a.payment_id, p.paid_on, p.method, p.source,
                    p.amount AS pay_amount, p.alloc_kind
               FROM allocation a
               JOIN schedule s ON s.id = a.schedule_id
               JOIN payment p  ON p.id = a.payment_id
              WHERE s.customer_id=$1
              ORDER BY p.paid_on, p.id`, [id]),
        sql(`SELECT p.id, p.paid_on, p.amount, p.method, p.source, p.ref_no, p.memo,
                    p.payer_name, p.recorded_by, p.created_at, p.alloc_kind
               FROM payment p WHERE p.customer_id=$1
              ORDER BY p.paid_on DESC, p.id DESC`, [id]),
        sql(`SELECT id, promised_on, until_time, schedule_no, amount, memo, done, created_by
               FROM promise WHERE customer_id=$1 ORDER BY promised_on, id`, [id]),
        // 約束の写しのメモは、その約束の日も一緒に返す。
        // 画面から約束そのものを直せるようにするため（メモの文だけ直しても約束は変わらない）
        // 書いた日と時刻は日本時間の文字どおりで返す。
        // UTCのまま切ると、夜に書いたメモが前日の日付で出る
        sql(`SELECT m.id, m.schedule_no, COALESCE(m.kind,'通常') AS kind,
                    m.text, m.auto, m.promise_id, m.created_by,
                    to_char(m.created_at AT TIME ZONE 'Asia/Tokyo', 'YYYY/MM/DD HH24:MI') AS at,
                    p.promised_on
               FROM schedule_memo m
               LEFT JOIN promise p ON p.id = m.promise_id
              WHERE m.customer_id=$1
              ORDER BY m.schedule_no, m.id DESC`, [id]),
        sql(`SELECT id, occurred_at, recorded_by, kind, text, memo
               FROM event WHERE customer_id=$1 ORDER BY id DESC LIMIT 200`, [id]),
        // 電話の記録（カレンダーの電話の印を赤くする）。日本時間の日と時刻で返す
        sql(`SELECT id, to_char(call_date,'YYYY-MM-DD') AS d,
                    to_char(called_at AT TIME ZONE 'Asia/Tokyo','HH24:MI') AS t, result
               FROM call_log WHERE customer_id=$1 ORDER BY called_at`, [id]),
      ]);
      if (!c) { res.statusCode = 404; return res.end(JSON.stringify({ error: '顧客が見つかりません。' })); }

      const paidBy = {};
      paidRows.forEach((r) => (paidBy[r.schedule_id] = r.n));

      // 回ごとの入金の明細（古い順）
      const 入金明細 = {};
      充当明細.forEach((r) => {
        (入金明細[r.schedule_id] = 入金明細[r.schedule_id] || []).push({
          日付: isoOf(r.paid_on), 金額: r.amount, 入金方法: r.method, 区分: r.source,
          // その回に入っている額（金額）と、振り込みそのものの額（入金の総額）は違う。
          // 1回の振り込みが複数の回にまたがるため。
          // 支払いの記録から、この振り込みの割り当てを変えられるようにする
          入金id: r.payment_id, 入金の総額: r.pay_amount,
          入金種類: 種類名(r.alloc_kind),
        });
      });

      // 回ごとのメモ。鍵は「種類 + 回次」。通常の3回目とボーナスの3回目を分ける
      const 回メモ = {};
      memos.forEach((m) => {
        const 鍵 = (m.kind || '通常') + m.schedule_no;
        (回メモ[鍵] = 回メモ[鍵] || []).push({
          id: m.id, 本文: m.text, 自動: m.auto, 記録者: m.created_by,
          約束id: m.promise_id || null, 約束日: isoOf(m.promised_on),
          日時: m.at,   // 「2026/08/07 09:12」（日本時間）
        });
      });

      // rows は期日の順。いちばん早い未済が「いま追いかけている回」
      const cur = rows.find((s) => s.state !== '入金済み') || null;
      const 入金合計 = rows.reduce((a, s) => a + (paidBy[s.id] || 0), 0);
      // 通常とボーナスは別に数える（画面では「全48回 + ボーナス4回」と出す）
      const 通常 = rows.filter((s) => (s.kind || '通常') === '通常');
      const ボ = rows.filter((s) => s.kind === 'ボーナス');

      // 郵便番号。入っていなければ住所から逆に引く。
      // 逆引きの表は1MBあるので、**空のときだけ**開く（入っていれば触らない）。
      // 引けたものは「推定」として別の鍵で返す。入力そのものとは混ぜない
      const 推定 = c.zip ? null
        : await 住所から郵便番号(c.address).catch((e) => {
          // 表が読めなくても顧客ページは開けないといけない。郵便番号だけ諦める
          console.warn('[zip] 住所から引けませんでした:', e && e.message);
          return null;
        });

      return ok(res, {
        顧客: {
          id: c.id, 氏名: c.name, よみ: c.kana || '', テスト: !!c.is_test,
          状態: c.status || '通常', 状態日: isoOf(c.status_date),
          引き落とし: c.debit_state || '未申込', 引き落とし日: isoOf(c.debit_date),
          ボーナス月: c.bonus_months || [], ボーナス日: c.bonus_day || null,
          ボーナス金額: c.bonus_amount || null,
          // ボーナス払いを始める月。空なら契約の初回から
          ボーナス開始月: (isoOf(c.bonus_start) || '').slice(0, 7),
          // 何回ぶん作るか。空なら契約の期間に入るだけ全部
          ボーナス回数の指定: c.bonus_count || '',
          性別: c.gender || '',
          生年月日: isoOf(c.birthday), 住所: c.address || '', 電話番号: c.tel || '',
          // 郵便番号。入れてもらったもの。空のこともある
          郵便番号: c.zip || '',
          // 入っていないときに、住所から引いた番号。**入力ではない**ので画面で断る。
          // どこまでは '町域'（1つに決まる）か '市区町村'（以下に掲載がない場合）か
          //「住所に書いてある」（住所の文に〒が混ざっていた）
          郵便番号推定: 推定 ? 推定.番号 : '',
          郵便番号推定のもと: 推定 ? 推定.どこまで : '',
          契約日: isoOf(c.contract_date), 車種: c.car || '',
          目印: !!c.pinned,
          // 連帯保証人と緊急連絡先。本人と連絡が取れないときに頼る相手
          保証人名前: c.guarantor_name || '', 保証人住所: c.guarantor_address || '',
          保証人電話番号: c.guarantor_tel || '', 保証人間柄: c.guarantor_relation || '',
          緊急連絡先名前: c.emergency_name || '', 緊急連絡先住所: c.emergency_address || '',
          緊急連絡先電話番号: c.emergency_tel || '',
          緊急連絡先間柄: c.emergency_relation || '',
          // 本人の勤務先。自宅の電話に出ないときに頼る先
          勤務先名前: c.work_name || '', 勤務先住所: c.work_address || '',
          勤務先電話番号: c.work_tel || '',
          債権譲渡会社: c.assignor_name || '', 債権譲渡先: c.assignee_name || '',
          テナント: c.tenant_name || '', テナントid: c.tenant_id || null,
          債権譲渡会社id: c.assignor_id, 債権譲渡先id: c.assignee_id,
          月々の金額: c.monthly_amount, 回数: c.term_count, 支払日: c.pay_day,
          // 支払い金額の決まり（偶数回・奇数回・初回・最終回）。空は null
          金額の決まり: 決まりを取り出す(c),
          開始日: isoOf(c.start_date), 支払総額: c.total_amount, メモ: c.memo || '',
          残債: Math.max(0, c.total_amount - 入金合計), 入金合計,
          残り回数: c.term_count - 通常.filter((s) => s.state === '入金済み').length,
          回次: cur ? cur.no : c.term_count,
          回の種類: cur ? (cur.kind || '通常') : '通常',
          ボーナス回数: ボ.length,
          ボーナス残り: ボ.filter((s) => s.state !== '入金済み').length,
          ボーナス総額: ボ.reduce((a, s) => a + s.planned_amount, 0),
          この回の請求: cur ? cur.planned_amount : 0,
          この回の入金: cur ? (paidBy[cur.id] || 0) : 0,
          この回の残り: cur ? Math.max(0, cur.planned_amount - (paidBy[cur.id] || 0)) : 0,
          次の期日: cur ? isoOf(cur.due_date) : null,
          完済: !cur,
          // 支払いの記録の並びが崩れているか。崩れているときだけ画面に入口を出す
          並びが崩れている: 並びが崩れているか(rows, payments, 充当明細),
          // 期日そのものが壊れているか（同じ月に2回ぶん、回次と期日の順が食い違い）
          期日が壊れている: 期日が壊れているか(rows),
        },
        支払予定: rows.map((s) => ({
          回次: s.no, 種類: s.kind || '通常',
          期日: isoOf(s.due_date), 請求: s.planned_amount,
          入金: paidBy[s.id] || 0, 状態: s.state,
          入金明細: 入金明細[s.id] || [],  // いつ・いくら入ったか（古い順）
          メモ: 回メモ[(s.kind || '通常') + s.no] || [],
        })),
        入金: payments.map((p) => ({
          id: p.id, 日付: isoOf(p.paid_on), 金額: p.amount, 入金方法: p.method,
          区分: p.source, 付番: p.ref_no || '', メモ: p.memo || '',
          振込人: p.payer_name || '', 記録者: p.recorded_by,
          // 月額かボーナスか。未入金タブの「割り当て直し」で選び直せる
          入金種類: 種類名(p.alloc_kind),
        })),
        // カレンダーの電話の印。押した日ごと
        電話: 電話.map((x) => ({ id: x.id, 日付: x.d, 時刻: x.t, 結果: x.result })),
        約束: promises.map((p) => ({
          id: p.id, 日付: isoOf(p.promised_on), 時刻: hhmm(p.until_time),
          終日: !p.until_time, 回次: p.schedule_no, 金額: p.amount,
          メモ: p.memo || '', 済み: p.done, 記録者: p.created_by,
        })),
        記録: events.map((e) => ({
          id: e.id, 日時: new Date(e.occurred_at).toISOString().slice(0, 16).replace('T', ' '),
          記録者: e.recorded_by, 種類: e.kind, 内容: e.text, メモ: e.memo || '',
        })),
        本日: today(),
      });
    }

    const b = await readBody(req);
    const id = Number(b.id);
    if (!id) return bad(res, '顧客が指定されていません。');
    const c = (await sql('SELECT * FROM customer WHERE id=$1', [id]))[0];
    if (!c) return bad(res, '顧客が見つかりません。');
    const who = recordedBy(req);
    const memo = String(b.メモ || '').trim() || null;

    // ── 顧客の情報を直す ───────────────────────
    if (method === 'PATCH') {
      const set = [], val = [];
      const put = (col, v) => { val.push(v); set.push(`${col}=$${val.length}`); };
      if (b.名前 !== undefined) {
        const name = String(b.名前).trim();
        if (!name) return bad(res, 'お名前を入れてください。');
        put('name', name);
      }
      if (b.よみ !== undefined) put('kana', String(b.よみ).trim() || null);
      if (b.顧客メモ !== undefined) put('memo', String(b.顧客メモ));
      if (b.電話番号 !== undefined) put('tel', String(b.電話番号).trim() || null);
      if (b.住所 !== undefined) put('address', String(b.住所).trim() || null);
      // 郵便番号。全角でも〒付きでもハイフン無しでも受けて 123-4567 にそろえる。
      // 空にすると消える（消したあとは住所から逆に引いた番号が出る）
      if (b.郵便番号 !== undefined) {
        const z = String(b.郵便番号).trim();
        if (!z) put('zip', null);
        else {
          const 整 = 郵便番号を整える(z);
          if (!整) return bad(res, '郵便番号は7桁で入れてください。', `受け取った文字: ${z}`);
          put('zip', 整);
        }
      }
      if (b.車種 !== undefined) put('car', String(b.車種).trim() || null);
      if (b.性別 !== undefined) put('gender', String(b.性別).trim() || null);
      if (b.生年月日 !== undefined) put('birthday', b.生年月日 || null);
      if (b.契約日 !== undefined) put('contract_date', b.契約日 || null);
      // 目印。付けた時刻も入れて、付けた順に並べられるようにする
      if (b.目印 !== undefined) {
        put('pinned', !!b.目印);
        put('pinned_at', b.目印 ? new Date().toISOString() : null);
      }

      // 連帯保証人と緊急連絡先。空にすると消える（引っ越し・関係が切れたとき）
      for (const [key, col] of [
        ['保証人名前', 'guarantor_name'], ['保証人住所', 'guarantor_address'],
        ['保証人電話番号', 'guarantor_tel'], ['保証人間柄', 'guarantor_relation'],
        ['緊急連絡先名前', 'emergency_name'], ['緊急連絡先住所', 'emergency_address'],
        ['緊急連絡先電話番号', 'emergency_tel'], ['緊急連絡先間柄', 'emergency_relation'],
        ['勤務先名前', 'work_name'], ['勤務先住所', 'work_address'],
        ['勤務先電話番号', 'work_tel'],
      ]) {
        if (b[key] !== undefined) put(col, String(b[key]).trim() || null);
      }

      // 取引の状態。
      //   通常           … ふだんどおり請求する
      //   エンジンストップ … 車は止めたが、**取引は続く**。督促も請求もそのまま
      //   回収           … 車を引き上げて終わり。督促も請求もしない
      // 値そのものは今も「回収」のまま持つ。画面での呼び名だけ「車両引き上げ」にしている。
      // エンジンストップは終わりではないので、未入金にもダッシュボードにも出し続ける
      const 状態一覧 = ['通常', 'エンジンストップ', '回収'];
      if (b.状態 !== undefined) {
        if (!状態一覧.includes(b.状態)) {
          return bad(res, '取引の状態が正しくありません。', 状態一覧.join(' / '));
        }
        put('status', b.状態);
        // 日を持つのは、通常以外のとき。いつ止めたか・いつ引き上げたかを残す
        put('status_date', b.状態 === '通常' ? null : (b.状態日 || today()));
      }

      // 口座振替（自動引き落とし）の手続き。日がいるのは申込と開始だけ
      const 振替一覧 = ['未申込', '口座振替申込', '口座振替開始', '口座振替停止'];
      if (b.引き落とし !== undefined) {
        if (!振替一覧.includes(b.引き落とし)) {
          return bad(res, '口座振替の状態が正しくありません。', 振替一覧.join(' / '));
        }
        const 日が要る = b.引き落とし === '口座振替申込' || b.引き落とし === '口座振替開始';
        put('debit_state', b.引き落とし);
        put('debit_date', 日が要る ? (b.引き落とし日 || today()) : null);
      }

      // 支払いの始まり（開始月・毎月の支払日）。
      //
      // 期日を動かすだけで、回の番号も金額も入金の行き先も動かさない。
      // 予定を作り直すと充当が消え、どの回に入ったお金か分からなくなる。
      // 「1回目の期日が3月6日ではなく6月6日だった」という登録の間違いを、
      // 入金を入れ直さずに直せるようにするため。
      let 期日結果 = null;
      if (b.開始月 !== undefined || b.支払日 !== undefined) {
        const 開始 = b.開始月 !== undefined
          ? String(b.開始月).trim() : isoOf(c.start_date).slice(0, 7);
        if (!/^\d{4}-\d{2}$/.test(開始)) {
          return bad(res, '支払い開始月は 2026-06 の形で入れてください。');
        }
        const [y0, m0] = 開始.split('-').map(Number);
        if (m0 < 1 || m0 > 12) return bad(res, '支払い開始月の月が正しくありません。');
        const 日 = b.支払日 !== undefined ? (Number(b.支払日) || 0) : c.pay_day;
        if (!日 || 日 < 1 || 日 > 31) {
          return bad(res, '毎月の支払日を1〜31で入れてください。');
        }
        const 前の開始 = isoOf(c.start_date).slice(0, 7);
        const 前の日 = c.pay_day;

        if (開始 !== 前の開始 || 日 !== 前の日) {
          // 通常の回の期日を、まとめて1回で書き換える
          const no = [], due = [];
          for (let k = 1; k <= c.term_count; k++) {
            no.push(k); due.push(dueOf(y0, m0, 日, k));
          }
          await sql(
            `UPDATE schedule s SET due_date = u.d::date
               FROM unnest($2::int[], $3::text[]) AS u(n, d)
              WHERE s.customer_id=$1 AND s.kind='通常' AND s.no = u.n`, [id, no, due]);
          // ボーナスの回も契約の期間に合わせて置き直す。
          // 入金が充てられている回は触らない（remakeBonus のきまり）
          if (c.bonus_months && c.bonus_months.length && c.bonus_amount) {
            await remakeBonus(sql, id, y0, m0, 日, c.term_count,
              c.bonus_months, c.bonus_day, c.bonus_amount, isoOf(c.bonus_start),
              c.bonus_count);
          }
          await 詰め直す(sql, id);
          put('start_date', dueOf(y0, m0, 日, 1));
          if (日 !== 前の日) put('pay_day', 日);
          期日結果 = { 前: `${前の開始}（毎月${前の日}日）`, 後: `${開始}（毎月${日}日）` };
        }
      }

      // ボーナス払い。月は複数、日と金額は共通。
      // 予定を作り直すが、**入金が充てられている回は触らない**（remakeBonus）。
      let ボ結果 = null;
      if (b.ボーナス月 !== undefined || b.ボーナス日 !== undefined
          || b.ボーナス金額 !== undefined || b.ボーナス開始月 !== undefined
          || b.ボーナス回数 !== undefined) {
        const 月 = b.ボーナス月 !== undefined
          ? [...new Set((b.ボーナス月 || []).map(Number).filter((m) => m >= 1 && m <= 12))]
            .sort((x, y) => x - y)
          : (c.bonus_months || []);
        const 日 = b.ボーナス日 !== undefined
          ? (Number(b.ボーナス日) || null) : c.bonus_day;
        const 額 = b.ボーナス金額 !== undefined
          ? (Math.round(Number(b.ボーナス金額)) || null) : c.bonus_amount;

        if (月.length && (!日 || 日 < 1 || 日 > 31)) {
          return bad(res, 'ボーナスの支払日を1〜31で入れてください。');
        }
        if (月.length && (!額 || 額 <= 0)) {
          return bad(res, 'ボーナスの金額を入れてください。');
        }

        // ボーナス払いを始める月。契約の途中から賞与を入れる方がいる。
        // 空なら契約の初回から（選んだ月が来るたびに作る）
        let 賞開始 = b.ボーナス開始月 !== undefined
          ? String(b.ボーナス開始月).trim() : (isoOf(c.bonus_start) || '').slice(0, 7);
        if (賞開始 && !/^\d{4}-\d{2}$/.test(賞開始)) {
          return bad(res, 'ボーナス払いの開始月は 2027-07 の形で選んでください。');
        }

        // ボーナスを何回ぶん作るか。空なら契約の期間に入るだけ全部
        const 賞回数 = b.ボーナス回数 !== undefined
          ? (String(b.ボーナス回数).trim() === '' ? null : Number(b.ボーナス回数))
          : (c.bonus_count || null);
        if (賞回数 !== null && (!Number.isInteger(賞回数) || 賞回数 < 1 || 賞回数 > 200)) {
          return bad(res, 'ボーナスの回数は1以上の数で入れてください。');
        }

        const 使う月 = 月.length ? 月 : null;
        put('bonus_months', 使う月);
        put('bonus_day', 使う月 ? 日 : null);
        put('bonus_amount', 使う月 ? 額 : null);
        put('bonus_start', 使う月 && 賞開始 ? `${賞開始}-01` : null);
        put('bonus_count', 使う月 ? 賞回数 : null);

        // 開始月を同時に変えているなら、変えたあとの期日で作る
        const 始 = b.開始月 !== undefined
          ? String(b.開始月).trim() : isoOf(c.start_date).slice(0, 7);
        const [y0, m0] = 始.split('-').map(Number);
        const 支払日 = b.支払日 !== undefined ? (Number(b.支払日) || c.pay_day) : c.pay_day;
        ボ結果 = await remakeBonus(sql, id, y0, m0, 支払日, c.term_count,
          使う月, 日, 額, 賞開始 ? `${賞開始}-01` : null, 賞回数);
        // ここでは詰め直さない。remakeBonus は「入金が充てられている回は
        // 消さない」という決めごとで動いている。先に詰め直すと、そのお金が
        // 新しく作った別のボーナスの回へ移り、消してよい回・残す回の
        // 判断とちぐはぐになる。
        // 支払総額はボーナスを含める。残債はここから引いて出すため
        const ボ合計 = (await sql(
          `SELECT COALESCE(sum(planned_amount),0)::int AS n FROM schedule
            WHERE customer_id=$1 AND kind='ボーナス'`, [id]))[0].n;
        // 通常の回は、月々×回数ではなく実際の予定を足す。
        // 偶数回・奇数回・最終回の決まりや、途中の金額変更があると、掛け算ではずれる
        const 通常合計 = (await sql(
          `SELECT COALESCE(sum(planned_amount),0)::int AS n FROM schedule
            WHERE customer_id=$1 AND kind='通常'`, [id]))[0].n;
        put('total_amount', 通常合計 + ボ合計);
      }

      // 会社の指定があれば実在を確かめる
      for (const [key, col] of [['債権譲渡会社', 'assignor_id'], ['債権譲渡先', 'assignee_id']]) {
        if (b[key] === undefined) continue;
        if (b[key]) {
          const co = await sql('SELECT id FROM company WHERE id=$1', [Number(b[key])]);
          if (!co.length) return bad(res, `${key}が見つかりません。`, '設定で登録してください');
          put(col, Number(b[key]));
        } else put(col, null);
      }
      // テナントタグ。空にすると「未設定」に戻る
      if (b.テナント !== undefined) {
        if (b.テナント) {
          const t = await sql('SELECT id FROM tenant WHERE id=$1', [Number(b.テナント)]);
          if (!t.length) return bad(res, 'テナントが見つかりません。', '設定で登録してください');
          put('tenant_id', Number(b.テナント));
        } else put('tenant_id', null);
      }
      if (!set.length) return bad(res, '変更する項目がありません。');
      val.push(id);
      await sql(`UPDATE customer SET ${set.join(', ')}, updated_at=now() WHERE id=$${val.length}`, val);

      if (b.よみ !== undefined && String(b.よみ).trim()) {
        await sql(`INSERT INTO payer_alias (normalized_name, customer_id, created_by)
                   VALUES ($1,$2,$3) ON CONFLICT (normalized_name) DO NOTHING`,
          [norm(b.よみ), id, who]);
      }
      // 何を変えたかが分かるように残す。状態と口座振替は名指しで書く
      let 何を = b.顧客メモ !== undefined ? '顧客のメモを更新した' : '顧客の情報を変更した';
      if (b.状態 !== undefined) {
        const 日 = b.状態日 || today();
        何を = b.状態 === '回収'
          ? `車両を引き上げた扱いにした（${日}）。督促の対象から外れる`
          : b.状態 === 'エンジンストップ'
            ? `エンジンストップにした（${日}）。取引は続く（督促も請求もそのまま）`
            : '取引の状態を「通常」に戻した。督促の対象に戻る';
      } else if (期日結果) {
        何を = `支払いの始まりを ${期日結果.前} → ${期日結果.後} に直した。`
          + `全${c.term_count}回の期日をずらした（入金の行き先は動かしていない）`;
      } else if (ボ結果) {
        const 月 = (b.ボーナス月 || []).join('月・');
        何を = 月
          ? `ボーナス払いを設定した：${月}月の${b.ボーナス日}日に ${yen(b.ボーナス金額)}円`
            + (b.ボーナス開始月 ? `（${b.ボーナス開始月} から）` : '')
            + `（全${ボ結果.全体}回）`
          : 'ボーナス払いをやめた';
      } else if (b.引き落とし !== undefined) {
        const 日 = b.引き落とし日 || today();
        何を = b.引き落とし === '未申込' ? '口座振替を「未申込」にした'
          : b.引き落とし === '口座振替停止' ? '口座振替を「停止」にした'
          : `口座振替を「${b.引き落とし}」にした（${日}）`;
      }
      await sql(`INSERT INTO event (customer_id, recorded_by, kind, text, memo)
                 VALUES ($1,$2,$3,$4,NULL)`,
        [id, who,
         b.状態 !== undefined || b.引き落とし !== undefined || ボ結果 ? '設定' : 'メモ',
         何を]);
      return ok(res, { done: true });
    }

    // ── 入金約束(カレンダーから)──────────────────
    if (method === 'POST') {
      const 時刻 = b.終日 ? null : (String(b.時刻 || '').match(/^\d{2}:\d{2}$/) ? b.時刻 : null);

      if (b.種類 === '約束') {
        const day = String(b.日付 || '');
        const amount = Math.round(Number(b.金額) || 0);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return bad(res, '約束の日付を入れてください。');
        if (!amount || amount <= 0) return bad(res, '約束の金額を入れてください。');
        const no = b.回次 ? Number(b.回次) : null;
        if (no) {
          const s = await sql('SELECT id FROM schedule WHERE customer_id=$1 AND no=$2', [id, no]);
          if (!s.length) return bad(res, 'その回が見つかりません。');
        }
        const ins = await sql(
          `INSERT INTO promise (customer_id, promised_on, until_time, schedule_no, amount, memo, created_by)
           VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
          [id, day, 時刻, no, amount, memo, who]);
        await sql(`INSERT INTO event (customer_id, recorded_by, kind, text, memo)
                   VALUES ($1,$2,'約束',$3,$4)`,
          [id, who, `${day}${時刻 ? ` ${時刻}まで` : '（終日）'} に ${yen(amount)}円`
            + (no ? `（${no}回目ぶん）` : '') + ' の入金約束', memo]);
        await 回メモを足す(sql, id, no, 約束の文(day, 時刻, amount, memo),
          who, true, ins[0].id);
        return ok(res, { done: true, id: ins[0].id });
      }

      if (b.種類 === '約束変更') {
        const pid = Number(b.約束id);
        const day = String(b.日付 || '');
        const amount = Math.round(Number(b.金額) || 0);
        if (!pid) return bad(res, 'どの約束かを指定してください。');
        if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return bad(res, '約束の日付を入れてください。');
        if (!amount || amount <= 0) return bad(res, '約束の金額を入れてください。');
        const pr = (await sql('SELECT * FROM promise WHERE id=$1 AND customer_id=$2', [pid, id]))[0];
        if (!pr) return bad(res, 'その約束が見つかりません。');
        const 前 = { 日: isoOf(pr.promised_on), 額: pr.amount };
        await sql(
          `UPDATE promise SET promised_on=$1, until_time=$2, schedule_no=$3, amount=$4, memo=$5
            WHERE id=$6`,
          [day, 時刻, b.回次 ? Number(b.回次) : pr.schedule_no, amount,
           memo !== null ? memo : pr.memo, pid]);
        const 変更 = [];
        if (前.日 !== day) 変更.push(`日を ${前.日} から ${day} へ`);
        if (前.額 !== amount) 変更.push(`金額を ${yen(前.額)}円 から ${yen(amount)}円 へ`);
        await sql(`INSERT INTO event (customer_id, recorded_by, kind, text, memo)
                   VALUES ($1,$2,'約束',$3,$4)`,
          [id, who, `約束を動かした（${変更.length ? 変更.join('、') : 'メモだけ更新'}）`, memo]);
        // 経緯は記録(event)に残す。回メモのほうは行を増やさず、今の姿に書き換える。
        // 増やすと、同じ約束の古い金額がいつまでも並び、どれが本当か分からなくなる。
        const 新回 = b.回次 ? Number(b.回次) : pr.schedule_no;
        await 約束のメモを合わせる(sql, id, pid, 新回,
          約束の文(day, 時刻, amount, memo !== null ? memo : pr.memo), who);
        return ok(res, { done: true, もとの日: 前.日, もとの金額: 前.額 });
      }

      if (b.種類 === '約束削除') {
        const pid = Number(b.約束id);
        const pr = (await sql('SELECT * FROM promise WHERE id=$1 AND customer_id=$2', [pid, id]))[0];
        if (!pr) return bad(res, 'その約束が見つかりません。');
        // 写しのメモを片づけて、「取り消し」の1行に置き換える。
        // 書き換えではなく入れ直すのは、取り消しがいま起きたことだから。
        // 書き換えると元の位置に留まり、古い約束のぶんは折りたたみに隠れて見えない。
        // 行数は増えない（1件消して1件足す）。
        const 取消文 = `${jp(isoOf(pr.promised_on))} の入金約束（${yen(pr.amount)}円）を取り消し`
          + (memo ? ` — ${memo}` : '');
        await sql('DELETE FROM schedule_memo WHERE promise_id=$1 AND customer_id=$2', [pid, id]);
        await 回メモを足す(sql, id, pr.schedule_no, 取消文, who);
        await sql('DELETE FROM promise WHERE id=$1', [pid]);
        // 約束そのものは消すが、消したことは記録に残す
        await sql(`INSERT INTO event (customer_id, recorded_by, kind, text, memo)
                   VALUES ($1,$2,'約束',$3,$4)`,
          [id, who, `${isoOf(pr.promised_on)} の約束（${yen(pr.amount)}円）を取り消した`, memo]);
        return ok(res, { done: true });
      }

      // ── 回ごとのメモ（支払いの記録の各回の下）────────
      // ボーナスの回にも足せる。通常の3回目とボーナスの3回目は別ものなので、
      // どちらの回かを一緒に持つ
      // ── 入金の種類（月額 / ボーナス）をまとめて直す ─────
      //
      // 未入金タブから、電話中にその場で直せるようにするための口。
      // 1件ずつ直すと、そのたびに顧客まるごと詰め直すことになる。
      // まとめて受けて、詰め直しは最後に一度だけにする。
      if (b.種類 === '割り当て直し') {
        const 変更 = Array.isArray(b.変更) ? b.変更 : [];
        if (!変更.length) return bad(res, '直すものがありません。');
        const ids = 変更.map((x) => Number(x.入金id)).filter(Boolean);
        if (ids.length !== 変更.length) return bad(res, 'どの入金かを指定してください。');

        const 今 = await sql(
          `SELECT id, amount, alloc_kind, to_char(paid_on,'YYYY-MM-DD') AS on
             FROM payment WHERE id = ANY($1::int[]) AND customer_id=$2`, [ids, id]);
        if (今.length !== ids.length) {
          return bad(res, 'その入金が見つかりません。', 'この顧客の入金だけを直せます');
        }
        const ボ = await sql(
          `SELECT 1 FROM schedule WHERE customer_id=$1 AND kind='ボーナス' LIMIT 1`, [id]);

        const 種類ごと = {}, 記す = [];
        for (const x of 変更) {
          const k = 入金種類(x.入金種類);
          if (!k) return bad(res, '入金種類が正しくありません。');
          if (k !== '通常' && !ボ.length) {
            return bad(res, 'この方にはボーナス払いの設定がありません。');
          }
          const p2 = 今.find((y) => y.id === Number(x.入金id));
          if ((p2.alloc_kind || '通常') === k) continue;   // 変わらないものは触らない
          (種類ごと[k] = 種類ごと[k] || []).push(p2.id);
          記す.push(`${p2.on} の ${yen(p2.amount)}円 を`
            + `${種類名(p2.alloc_kind)}→${種類名(k)}`);
        }
        if (!記す.length) return ok(res, { done: true, 変えた件数: 0 });

        // 種類ごとに1回ずつ書き換える。件数がいくつでも問い合わせは増えない
        await Promise.all(Object.entries(種類ごと).map(([k, 群]) =>
          sql('UPDATE payment SET alloc_kind=$1, updated_at=now() WHERE id = ANY($2::int[])',
            [k, 群])));
        await 詰め直す(sql, id);
        await sql(`INSERT INTO event (customer_id, recorded_by, kind, text, memo)
                   VALUES ($1,$2,'訂正',$3,$4)`,
          [id, who, `入金の割り当てを直した：${記す.join('、')}`,
           String(b.メモ || '').trim() || null]);
        return ok(res, { done: true, 変えた件数: 記す.length });
      }

      // ── ボーナスの回を、別の月へ移す ─────────────
      //
      // 「今年の賞与は出なかったので、来年の7月に回したい」というときに使う。
      // 支払いの記録で、その賞与の回を押して移す。
      // 金額も回数も変わらない。期日だけを動かす。
      if (b.種類 === '賞与の移動') {
        const no = Number(b.回次) || 0;
        const 新 = String(b.新しい月 || '').trim();
        if (!no) return bad(res, 'どの賞与かを指定してください。');
        if (!/^\d{4}-\d{2}$/.test(新)) {
          return bad(res, '移す先は 2027-07 の形で選んでください。');
        }
        const s2 = (await sql(
          `SELECT id, to_char(due_date,'YYYY-MM-DD') AS due, planned_amount
             FROM schedule WHERE customer_id=$1 AND kind='ボーナス' AND no=$2`,
          [id, no]))[0];
        if (!s2) return bad(res, 'その賞与の回が見つかりません。');

        // 日はいまのまま。その月に無い日は末日にする
        const 日 = Number(s2.due.slice(8, 10));
        const [ny, nm] = 新.split('-').map(Number);
        if (nm < 1 || nm > 12) return bad(res, '月が正しくありません。');
        const 後 = `${ny}-${String(nm).padStart(2, '0')}-`
          + String(Math.min(日, new Date(ny, nm, 0).getDate())).padStart(2, '0');
        if (後 === s2.due) return bad(res, '同じ月です。変わりません。');

        // 契約の初回より前へは戻さない。まだ始まっていない月に賞与は置けない。
        // 後ろは止めない。「今年の賞与が出なかったので来年へ」は、
        // 契約の最終回を越えることがある。止めると払う約束が台帳から消える。
        const 端 = (await sql(
          `SELECT to_char(min(due_date),'YYYY-MM-DD') AS a,
                  to_char(max(due_date),'YYYY-MM-DD') AS b
             FROM schedule WHERE customer_id=$1 AND kind='通常'`, [id]))[0];
        if (端 && 後 < 端.a) {
          return bad(res, `契約の初回（${端.a}）より前へは移せません。`);
        }
        if (端 && ny > Number(端.b.slice(0, 4)) + 30) {
          return bad(res, '30年より先へは移せません。年を確かめてください。');
        }
        // 同じ日に別の賞与があると重なる
        const 重 = await sql(
          `SELECT no FROM schedule
            WHERE customer_id=$1 AND kind='ボーナス' AND no<>$2 AND due_date=$3::date`,
          [id, no, 後]);
        if (重.length) return bad(res, `その日にはすでに賞与${重[0].no}があります。`);

        await sql('UPDATE schedule SET due_date=$1::date WHERE id=$2', [後, s2.id]);
        await 賞与の番号を振り直す(sql, id);
        // 期日が動くと古い順の並びが変わる。まるごと詰め直す
        await 詰め直す(sql, id);
        await sql(`INSERT INTO event (customer_id, recorded_by, kind, text, memo)
                   VALUES ($1,$2,'記録',$3,$4)`,
          [id, who, `賞与${no}の期日を ${s2.due} → ${後} に移した`,
           String(b.メモ || '').trim() || null]);
        return ok(res, { done: true, 前: s2.due, 後 });
      }

      // ── 支払いの記録を詰め直す ─────────────────
      //
      // 「1回目は未入金なのに3回目は入金済み」という並びを直す。
      // 入金の金額も件数も残債も変わらない。どの回に充てるかだけを並べ直す。
      if (b.種類 === '詰め直す') {
        await 詰め直す(sql, id);
        await sql(`INSERT INTO event (customer_id, recorded_by, kind, text)
                   VALUES ($1,$2,'記録',$3)`,
          [id, who, '支払いの記録を詰め直した（古い回から順に充て直した）']);
        return ok(res, { done: true });
      }

      // ── 入金月の変更 ────────────────────────
      //
      // 「今月から払えないので、11月から仕切り直す」というときに使う。
      // 未払いの回から先だけを、まとめて後ろ（または前）へずらす。
      // すでに払い終えた回は動かさない。入金の行き先も動かさない。
      //
      // 顧客情報の「支払い開始月」は登録の間違いを直すもので、全部の回を
      // ずらす。こちらは払いの立て直しなので、未払いの回だけをずらす。
      if (b.種類 === '入金月変更') {
        const 新 = String(b.新しい月 || '').trim();
        if (!/^\d{4}-\d{2}$/.test(新)) {
          return bad(res, '新しい月は 2026-11 の形で選んでください。');
        }
        const メモ = String(b.メモ || '').trim();
        // メモを必ず書かせる。あとから「なぜ期日が動いたのか」が分からないと、
        // 電話口でお客様と話が食い違う
        if (!メモ) return bad(res, '変更の理由をメモに書いてください。');

        const 未払い = await sql(
          `SELECT id, no, kind, to_char(due_date,'YYYY-MM-DD') AS due
             FROM schedule
            WHERE customer_id=$1 AND state <> '入金済み'
            ORDER BY due_date, kind, no`, [id]);
        if (!未払い.length) return bad(res, '未払いの回がありません。');

        const 基準 = 未払い[0];
        const [by, bm] = 基準.due.split('-').map(Number);
        const [ny, nm] = 新.split('-').map(Number);
        if (nm < 1 || nm > 12) return bad(res, '月が正しくありません。');
        const ずれ = (ny * 12 + (nm - 1)) - (by * 12 + (bm - 1));
        if (!ずれ) return bad(res, '同じ月です。変わりません。');

        // ── 払い終えた回より前へは戻せない ──────────────
        //
        // 戻せてしまうと、同じ月に2回ぶんが並び、支払いの記録が
        //   1回 09/27 ／ 3回 09/27 ／ 2回 10/27 ／ 4回 10/27 未入金
        // のような並びになる。回次の順と期日の順が食い違い、
        // 入金済みのはずの回が未入金に見える。
        const 済 = (await sql(
          `SELECT to_char(max(due_date),'YYYY-MM-DD') AS d FROM schedule
            WHERE customer_id=$1 AND state='入金済み'`, [id]))[0];
        if (済 && 済.d) {
          const 先頭 = (() => {
            const [y, m, dd] = 基準.due.split('-').map(Number);
            const t = y * 12 + (m - 1) + ずれ;
            const y2 = Math.floor(t / 12), m2 = (t % 12) + 1;
            return `${y2}-${String(m2).padStart(2, '0')}-`
              + String(Math.min(dd, new Date(y2, m2, 0).getDate())).padStart(2, '0');
          })();
          if (先頭 <= 済.d) {
            return bad(res,
              `払い終えた回より前へは戻せません。${済.d} より後の月を選んでください。`,
              '前へ戻すと、同じ月に2回ぶんが並び、どの回に入金が入っているか分からなくなります');
          }
        }

        // 未払いの回を、まとめて同じ月数だけずらす。日はそのまま
        // （その月に無い日は末日にする）
        const ids = [], dues = [];
        未払い.forEach((s2) => {
          const [y, m, dd] = s2.due.split('-').map(Number);
          const t = y * 12 + (m - 1) + ずれ;
          const y2 = Math.floor(t / 12), m2 = (t % 12) + 1;
          ids.push(s2.id);
          dues.push(`${y2}-${String(m2).padStart(2, '0')}-`
            + String(Math.min(dd, new Date(y2, m2, 0).getDate())).padStart(2, '0'));
        });
        await sql(
          `UPDATE schedule s SET due_date = u.d::date
             FROM unnest($1::int[], $2::text[]) AS u(i, d)
            WHERE s.id = u.i`, [ids, dues]);

        // 期日が動くと、古い順の並びが変わる。まるごと詰め直して、
        // 「1回目は未入金なのに3回目は入金済み」という並びを作らない
        await 詰め直す(sql, id);

        const 前 = 基準.due, 後 = dues[0];
        const 向き = ずれ > 0 ? `${ずれ}か月あと` : `${-ずれ}か月まえ`;
        const 文 = `支払日を ${前} → ${後} に変更（${向き}）。${メモ}`;
        // 支払いの記録にも出す。基準にした回に1行残す
        await 回メモを足す(sql, id, 基準.no, 文, who, true, null, 基準.kind || '通常');
        await sql(`INSERT INTO event (customer_id, recorded_by, kind, text, memo)
                   VALUES ($1,$2,'記録',$3,$4)`,
          [id, who,
           `入金月を変更した：${前} → ${後}（${向き}）。未払いの${未払い.length}回をずらした`,
           メモ]);
        return ok(res, { done: true, 前, 後, ずれ, 件数: 未払い.length });
      }

      // ── その回から先の金額を変える ────────────────
      //
      // 「来月から月々の額を下げて払う」と決め直したときに使う。
      // 月々の金額そのものは顧客編集では変えられない。変えると支払予定を
      // まるごと作り直すことになり、すでに充てた入金の行き先が消えるため。
      // ここは作り直さない。**まだ入金の入っていない回の金額だけ**を書き換える。
      // 払い終えた回は1円も動かない。
      // ── 支払い金額の決まりを変える ──────────────────
      //
      // 「偶数回はA・奇数回はB・最終回はC」のような決まりを、あとから決め直す。
      // **まだ入金の無い月額の回だけ**を、新しい決まりで書き換える。
      // 払い終えた回・一部入っている回は1円も動かさない。
      // ── 電話（繋がらず） ───────────────────────────
      //
      // カレンダーの電話ボタン。押すと
      //   ・この顧客についてのメモに「yyyy/mm/dd/hh:mmに電話、繋がらず」を1行足す
      //   ・電話の記録を残す（その日の電話の印が赤くなる）
      // 時刻は押したときの日本時間。メモは**後ろに足す**だけで、書いてある文には触らない。
      // 足すのはデータベースの中で1回の文で行う（同時に書き直されても行を落とさない）。
      if (b.種類 === '電話') {
        const 日 = String(b.日付 || '').trim();
        if (!/^\d{4}-\d{2}-\d{2}$/.test(日)) return bad(res, 'どの日の電話かを指定してください。');
        // 残すのは押したときの時刻なので、受け付けるのは今日の分だけ。
        // 別の日を受けると、その日の日付に今の時刻が付いた、ありえない行になる。
        //
        // 「今日」は**日本時間**で決める。today() は世界標準時の日付なので、
        // 日本時間の0時〜9時のあいだは前の日になり、画面の今日と食い違って断ってしまう
        const 今 = (await sql(
          `SELECT to_char(now() AT TIME ZONE 'Asia/Tokyo','YYYY-MM-DD') AS d,
                  to_char(now() AT TIME ZONE 'Asia/Tokyo','HH24:MI') AS t`))[0];
        if (日 !== 今.d) return bad(res, '電話は今日の分だけ残せます。');
        const 時 = 今.t;
        const 文 = `${日.replace(/-/g, '/')}/${時}に電話、繋がらず`;
        // 電話の記録は「この顧客についてのメモ」には足さない。
        // 顧客ページの「電話の記録」欄と、顧客一覧の「最後の電話」に出す。
        // メモに足すと、電話のたびにメモが伸びて、書いておきたい事情が埋もれるため
        await sql(`INSERT INTO call_log (customer_id, call_date, result, created_by)
                   VALUES ($1,$2,'繋がらず',$3)`, [id, 日, who]);
        await sql(`INSERT INTO event (customer_id, recorded_by, kind, text, memo)
                   VALUES ($1,$2,'記録',$3,NULL)`, [id, who, 文]);
        return ok(res, { done: true, 文 });
      }

      // ── 電話の取り消し（押し間違い） ─────────────────────
      //
      // 日の欄から、その1回を取り消す。
      //   ・電話の記録を消す（0回になれば、その日の受話器は黒に戻る）
      //   ・メモに足した同じ行も消す。手で書き直していて同じ行が無ければ、メモには触らない
      //   ・取り消したことは記録（event）に残す
      // 押し間違いにあとで気づくこともあるので、今日の分に限らず取り消せる。
      if (b.種類 === '電話取り消し') {
        const 記録id = Number(b.記録id) || 0;
        if (!記録id) return bad(res, 'どの電話かを指定してください。');
        const 行 = (await sql(
          `SELECT id, to_char(call_date,'YYYY/MM/DD') AS d,
                  to_char(called_at AT TIME ZONE 'Asia/Tokyo','HH24:MI') AS t
             FROM call_log WHERE id=$1 AND customer_id=$2`, [記録id, id]))[0];
        if (!行) return bad(res, 'その電話の記録が見つかりません。', 'すでに取り消されているかもしれません');
        const 文 = `${行.d}/${行.t}に電話、繋がらず`;
        await sql('DELETE FROM call_log WHERE id=$1', [記録id]);

        // メモから同じ行を1つ消す（後ろから探す。いちばん新しく足された行のはず）。
        // 読んでから書くあいだに誰かがメモを直していたら、上書きしないよう触らない
        const 前 = (await sql('SELECT memo FROM customer WHERE id=$1', [id]))[0].memo || '';
        const 行ら = 前.split('\n');
        const i = 行ら.lastIndexOf(文);
        let メモも消した = false;
        if (i >= 0) {
          行ら.splice(i, 1);
          const 後 = 行ら.join('\n');
          const u = await sql(
            `UPDATE customer SET memo=$1 WHERE id=$2 AND COALESCE(memo,'')=$3 RETURNING id`,
            [後 || null, id, 前]);
          メモも消した = u.length > 0;
        }
        await sql(`INSERT INTO event (customer_id, recorded_by, kind, text, memo)
                   VALUES ($1,$2,'記録',$3,$4)`,
          [id, who, `電話の記録を取り消した：${文}`,
           メモも消した ? null : 'メモに同じ行が無かったので、メモはそのまま']);
        return ok(res, { done: true, 文, メモも消した });
      }

      if (b.種類 === '金額の決まり') {
        const 読 = 決まりを読む(b, '基本');
        if (読.エラー) return bad(res, 読.エラー);
        const 新 = 読.決まり;
        const メモ = String(b.メモ || '').trim();
        // なぜ金額が変わったのかが分からないと、電話口で話が食い違う
        if (!メモ) return bad(res, '変更の理由をメモに書いてください。');
        const 前 = 決まりを取り出す(c);
        const 同じ = ['基本', '偶数回', '奇数回', '初回', '最終回']
          .every((k) => (前[k] || null) === (新[k] || null));
        if (同じ) return bad(res, '決まりが変わっていません。');

        await sql(`UPDATE customer SET monthly_amount=$1, amount_even=$2, amount_odd=$3,
                     amount_first=$4, amount_last=$5 WHERE id=$6`,
          [新.基本, 新.偶数回, 新.奇数回, 新.初回, 新.最終回, id]);
        const r = await 決まりを当てる(sql, id, 新, c.term_count);
        await 詰め直す(sql, id);

        const 文 = `支払い金額の決まりを変更：${決まりの文(前)} → ${決まりの文(新)}`
          + `（${r.変えた}回を書き換え${r.飛ばした ? `。入金のある${r.飛ばした}回は触らず` : ''}）`;
        // 支払いの記録にも出す。書き換えた最初の回に1行残す
        if (r.最初の回) await 回メモを足す(sql, id, r.最初の回, `${文}。${メモ}`, who, true, null, '通常');
        await sql(`INSERT INTO event (customer_id, recorded_by, kind, text, memo)
                   VALUES ($1,$2,'記録',$3,$4)`, [id, who, 文, メモ]);
        return ok(res, { done: true, ...r });
      }

      if (b.種類 === '金額変更') {
        const no = Number(b.回次) || 0;
        const kind = b.回の種類 === 'ボーナス' ? 'ボーナス' : '通常';
        const 額 = Math.round(Number(b.新しい金額)) || 0;
        const メモ = String(b.メモ || '').trim();
        if (!no) return bad(res, 'どの回かを指定してください。');
        if (額 <= 0) return bad(res, '新しい金額を入れてください。');
        if (額 > 100000000) return bad(res, '金額が大きすぎます。');
        // なぜ金額が変わったのかが分からないと、電話口で話が食い違う
        if (!メモ) return bad(res, '変更の理由をメモに書いてください。');

        // その回から先を、期日の順に見る。入金の入っている回は触らない
        const 先 = await sql(
          `SELECT s.id, s.no, s.planned_amount,
                  to_char(s.due_date,'YYYY-MM-DD') AS due,
                  COALESCE((SELECT sum(a.amount) FROM allocation a
                             WHERE a.schedule_id = s.id),0)::int AS paid
             FROM schedule s
            WHERE s.customer_id=$1 AND s.kind=$2 AND s.no >= $3
            ORDER BY s.no`, [id, kind, no]);
        if (!先.length) return bad(res, 'その回が見つかりません。');
        if (先[0].no !== no) return bad(res, 'その回が見つかりません。');
        if (先[0].paid > 0) {
          return bad(res, '入金の入っている回の金額は変えられません。',
            'まだ入金の無い回を選んでください');
        }

        const 変える = 先.filter((s2) => s2.paid <= 0);
        const 飛ばす = 先.length - 変える.length;
        const 前の額 = 先[0].planned_amount;
        if (前の額 === 額 && !飛ばす) return bad(res, '同じ金額です。変わりません。');

        await sql('UPDATE schedule SET planned_amount=$1 WHERE id = ANY($2::int[])',
          [額, 変える.map((s2) => s2.id)]);

        // 支払総額は、支払予定を足し直して出す。
        // 手で計算すると、ボーナスの回や前の変更ぶんとずれる
        const 総 = (await sql(
          `SELECT COALESCE(sum(planned_amount),0)::int AS n FROM schedule
            WHERE customer_id=$1`, [id]))[0].n;
        // これからの月々の額（賞与なら1回あたりの賞与額）も、この額にそろえる。
        // 画面のあちこちに出るので、古い額のままだと電話口で食い違う
        await sql(
          `UPDATE customer SET total_amount=$1,
             ${kind === 'ボーナス' ? 'bonus_amount' : 'monthly_amount'}=$2
           WHERE id=$3`, [総, 額, id]);
        // 月額の回をそろえたなら、偶数回・奇数回・初回・最終回の決まりは外す。
        // 残しておくと、顧客ページに出る決まりと実際の額が食い違う。
        // あとで決まりを変えたときに、そろえた額が古い決まりで上書きされることもある
        if (kind === '通常') {
          await sql(`UPDATE customer SET amount_even=NULL, amount_odd=NULL,
                       amount_first=NULL, amount_last=NULL WHERE id=$1`, [id]);
        }

        // 金額が変わると、どの回まで埋まるかが変わる。まるごと詰め直す
        await 詰め直す(sql, id);

        const 名 = 回の名(no, kind);
        const 文 = `${名}から先の金額を ${yen(前の額)}円 → ${yen(額)}円 に変更`
          + `（${変える.length}回）。${メモ}`;
        await 回メモを足す(sql, id, no, 文, who, true, null, kind);
        await sql(`INSERT INTO event (customer_id, recorded_by, kind, text, memo)
                   VALUES ($1,$2,'記録',$3,$4)`,
          [id, who,
           `${名}から先の金額を変更した：${yen(前の額)}円 → ${yen(額)}円`
             + `（${変える.length}回${飛ばす ? `。入金のある${飛ばす}回は触らず` : ''}）`,
           メモ]);
        return ok(res, { done: true, 前: 前の額, 後: 額,
          件数: 変える.length, 飛ばした: 飛ばす, 支払総額: 総 });
      }

      // ── 壊れた期日を並べ直す ──────────────────────
      //
      // 入金月変更で未払いの回を払い終えた回より前へ戻せてしまったころの記録を直す。
      //   1回 09/27 ／ 3回 09/27 ／ 2回 10/27 ／ 4回 10/27 未入金
      // という並びを、1回目の期日を基準に 1か月ずつの並びへ戻す。
      //
      // **お金は動かない。**金額も回数も残債も変わらない。
      // どの回に入金が入るかは、このあとの詰め直しで古い順に決まる。
      if (b.種類 === '期日を並べ直す') {
        const メモ = String(b.メモ || '').trim();
        if (!メモ) return bad(res, '直す理由をメモに書いてください。');

        const 回 = await sql(
          `SELECT id, no, to_char(due_date,'YYYY-MM-DD') AS due
             FROM schedule WHERE customer_id=$1 AND kind='通常' ORDER BY no`, [id]);
        if (回.length < 2) return bad(res, '並べ直す回がありません。');
        if (!期日が壊れているか(回.map((s) => ({ no: s.no, kind: '通常', due_date: s.due })))) {
          return bad(res, '期日は壊れていません。並べ直す必要はありません。');
        }

        // 1回目の期日はそのまま。そこから1か月ずつ後ろへ並べる
        const [y0, m0, d0] = 回[0].due.split('-').map(Number);
        const ids = [], dues = [];
        let 変えた = 0;
        回.forEach((s, i) => {
          const t = y0 * 12 + (m0 - 1) + i;
          const y = Math.floor(t / 12), m = (t % 12) + 1;
          const d = `${y}-${String(m).padStart(2, '0')}-`
            + String(Math.min(d0, new Date(y, m, 0).getDate())).padStart(2, '0');
          if (d !== s.due) 変えた++;
          ids.push(s.id); dues.push(d);
        });
        await sql(
          `UPDATE schedule s SET due_date = u.d::date
             FROM unnest($1::int[], $2::text[]) AS u(i, d)
            WHERE s.id = u.i`, [ids, dues]);

        // ボーナスの回も、通常の回に合わせて番号を振り直す
        await 賞与の番号を振り直す(sql, id);
        // 期日が動いたので、古い回から順に詰め直す
        await 詰め直す(sql, id);

        const 文 = `期日を並べ直した（${変えた}回ぶん）。${メモ}`;
        await 回メモを足す(sql, id, 1, 文, who, true, null, '通常');
        await sql(`INSERT INTO event (customer_id, recorded_by, kind, text, memo)
                   VALUES ($1,$2,'記録',$3,$4)`,
          [id, who,
           `期日を並べ直した：1回目 ${回[0].due} から1か月ずつ（${変えた}回ぶんが動いた）`,
           メモ]);
        return ok(res, { done: true, 変えた, 初回: 回[0].due, 最終: dues[dues.length - 1] });
      }

      if (b.種類 === '回メモ') {
        const no = Number(b.回次);
        const kind = b.回の種類 === 'ボーナス' ? 'ボーナス' : '通常';
        const text = String(b.本文 || '').trim();
        if (!no) return bad(res, 'どの回かを指定してください。');
        if (!text) return bad(res, 'メモを入れてください。');
        const s2 = await sql(
          `SELECT id FROM schedule
            WHERE customer_id=$1 AND no=$2 AND COALESCE(kind,'通常')=$3`, [id, no, kind]);
        if (!s2.length) return bad(res, 'その回が見つかりません。');
        const r = await sql(
          `INSERT INTO schedule_memo (customer_id, schedule_no, kind, text, auto, created_by)
           VALUES ($1,$2,$3,$4,false,$5) RETURNING id`, [id, no, kind, text, who]);
        return ok(res, { done: true, id: r[0].id });
      }

      if (b.種類 === '回メモ変更') {
        const mid = Number(b.メモid);
        const text = String(b.本文 || '').trim();
        if (!mid) return bad(res, 'どのメモかを指定してください。');
        if (!text) return bad(res, 'メモを入れてください。');
        const m = (await sql(
          'SELECT id FROM schedule_memo WHERE id=$1 AND customer_id=$2', [mid, id]))[0];
        if (!m) return bad(res, 'そのメモが見つかりません。');
        await sql('UPDATE schedule_memo SET text=$1, updated_at=now() WHERE id=$2', [text, mid]);
        return ok(res, { done: true });
      }

      if (b.種類 === '回メモ削除') {
        const mid = Number(b.メモid);
        const m = (await sql(
          'SELECT * FROM schedule_memo WHERE id=$1 AND customer_id=$2', [mid, id]))[0];
        if (!m) return bad(res, 'そのメモが見つかりません。');
        await sql('DELETE FROM schedule_memo WHERE id=$1', [mid]);
        // メモは消せるが、消したことは記録に残す
        await sql(`INSERT INTO event (customer_id, recorded_by, kind, text, memo)
                   VALUES ($1,$2,'メモ',$3,$4)`,
          [id, who, `${回の名(m.schedule_no, m.kind)}のメモを消した`, m.text]);
        return ok(res, { done: true });
      }

      // ── 督促の連絡 ─────────────────────────
      // 「もう電話したか」を回ごとに控える。
      // 顧客ごとに持つと、次の月になっても督促済みのままになり、
      // かけ忘れた人が分からなくなる。回が変われば、また未督促から始まる。
      if (b.種類 === '督促' || b.種類 === '督促取消') {
        const no = Number(b.回次) || 0;
        const kind = b.回の種類 === 'ボーナス' ? 'ボーナス' : '通常';
        if (!no) return bad(res, 'どの回かを指定してください。');
        const s = (await sql(
          `SELECT id, dunned_count, dunned_undone_at,
                  to_char(dunned_at AT TIME ZONE 'Asia/Tokyo', 'YYYY-MM-DD') AS dunned_on
             FROM schedule WHERE customer_id=$1 AND kind=$2 AND no=$3`,
          [id, kind, no]))[0];
        if (!s) return bad(res, 'その回が見つかりません。');
        const 前の回数 = Number(s.dunned_count) || 0;
        const 取消中 = !!s.dunned_undone_at;

        // 取り消しても日付と回数は消さない。押し間違いを元へ戻せるようにするため。
        // 「取り消してある」という印（dunned_undone_at）だけを立てる
        if (b.種類 === '督促取消') {
          await sql('UPDATE schedule SET dunned_undone_at=now() WHERE id=$1', [s.id]);
          await sql(`INSERT INTO event (customer_id, recorded_by, kind, text, memo)
                     VALUES ($1,$2,'督促',$3,$4)`,
            [id, who, `${no}回目の督促の記録を取り消した`
              + (前の回数 ? `（${s.dunned_on} の ${前の回数}回目ぶん）` : ''), memo]);
          return ok(res, { done: true, 督促回数: 0 });
        }

        // 押し間違いを元へ戻す。日付も回数も、取り消す前のまま
        if (b.元に戻す) {
          if (!取消中 || !前の回数) return bad(res, '元に戻す督促の記録がありません。');
          await sql('UPDATE schedule SET dunned_undone_at=NULL WHERE id=$1', [s.id]);
          await sql(`INSERT INTO event (customer_id, recorded_by, kind, text, memo)
                     VALUES ($1,$2,'督促',$3,$4)`,
            [id, who, `${no}回目の督促の記録を元に戻した（${s.dunned_on} の ${前の回数}回目ぶん）`,
             memo]);
          return ok(res, { done: true, 督促回数: 前の回数 });
        }

        // 取り消してあったなら、そこまでの回数は数えない。今日から1回目として数え直す
        const n = 取消中 ? 1 : 前の回数 + 1;
        await sql(`UPDATE schedule SET dunned_at=now(), dunned_count=$1, dunned_by=$2,
                          dunned_undone_at=NULL
                    WHERE id=$3`, [n, who, s.id]);
        await sql(`INSERT INTO event (customer_id, recorded_by, kind, text, memo)
                   VALUES ($1,$2,'督促',$3,$4)`,
          [id, who, `${no}回目ぶんの督促を連絡した（${n}回目）`, memo]);
        return ok(res, { done: true, 督促回数: n });
      }

      return bad(res, '種類が指定されていません。');
    }

    return bad(res, '対応していない操作です。');
  } catch (e) {
    fail(res, e, 'customer');
  }
};
