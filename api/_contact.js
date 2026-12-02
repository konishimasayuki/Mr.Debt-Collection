// エンジンから届いた緊急連絡先・勤務先（contact_inbox）を顧客に入れる決まり。
// 届いたとき（api/intake-contact.js）と、顧客を登録したとき（api/customers.js）の
// 両方がここを使う（2か所に書くと、いつか食い違うため）。

// 届く項目（エンジンの名前）と、台帳の列
export const 連絡先の列 = [
  ['emergencyName', 'emergency_name', '緊急連絡先の名前'],
  ['emergencyRelation', 'emergency_relation', '緊急連絡先の続柄'],
  ['emergencyTel', 'emergency_tel', '緊急連絡先の電話番号'],
  ['emergencyAddress', 'emergency_address', '緊急連絡先の住所'],
  ['workplace', 'work_name', '勤務先名'],
  ['workplaceTel', 'work_tel', '勤務先の電話番号'],
  ['workplaceAddress', 'work_address', '勤務先の住所'],
];

// お名前の照らし合わせ。全角・半角、空白、「様」の違いは見ない
export const 名前の鍵 = (s) => String(s || '').normalize('NFKC')
  .replace(/[\s　]+/g, '').replace(/(様|さま|殿)$/, '');

// 同じお名前の顧客（消していない方。試しの顧客は除く）
export async function 同じお名前の顧客(sql, name) {
  const k = 名前の鍵(name);
  if (!k) return [];
  const rows = await sql(`SELECT id, name FROM customer WHERE archived=false AND is_test=false`);
  return rows.filter((r) => 名前の鍵(r.name) === k);
}

// 届いた1件を、その顧客に入れる。
//   上書き=true  … 届いた値で置き換える（お客様が入れ直した、いちばん新しい内容のため）
//   上書き=false … 空いている欄だけ埋める（登録のときに人が入れた値を消さないため）
// 空の値では消さない。
export async function 顧客に入れる(sql, 届, customerId, 上書き) {
  const set = [], val = [customerId];
  for (const [, col] of 連絡先の列) {
    const v = String(届[col] ?? '').trim();
    if (!v) continue;
    val.push(v);
    set.push(上書き ? `${col}=$${val.length}`
                    : `${col}=COALESCE(NULLIF(${col},''), $${val.length})`);
  }
  if (!set.length) return false;
  await sql(`UPDATE customer SET ${set.join(', ')}, updated_at=now() WHERE id=$1`, val);
  return true;
}

// 顧客を登録したときに呼ぶ。同じお名前で預かっているもののうち、いちばん新しい1件を入れる。
// 入れたら、同じお名前で預かっていた古いものは「入れ直し済み」にして、二度と入れない。
export async function 預かりを入れる(sql, customerId, name, who) {
  const k = 名前の鍵(name);
  if (!k) return null;
  const 待ち = await sql(
    `SELECT * FROM contact_inbox WHERE name_key=$1 AND applied_at IS NULL AND superseded=false
      ORDER BY received_at DESC, id DESC`, [k]);
  if (!待ち.length) return null;
  const 届 = 待ち[0];
  await 顧客に入れる(sql, 届, customerId, false);
  await sql(`UPDATE contact_inbox SET customer_id=$1, applied_at=now(),
               note='顧客の登録のときに入れた' WHERE id=$2`, [customerId, 届.id]);
  if (待ち.length > 1) {
    await sql(`UPDATE contact_inbox SET superseded=true WHERE id = ANY($1::int[])`,
      [待ち.slice(1).map((x) => x.id)]);
  }
  await sql(`INSERT INTO event (customer_id, recorded_by, kind, text)
             VALUES ($1,$2,'設定',$3)`,
    [customerId, who, 'エンジンのフォームで届いていた緊急連絡先・勤務先を入れた（空いていた欄だけ）']);
  return 届.id;
}
