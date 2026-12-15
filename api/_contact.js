// エンジンから届いた分割購入申込書（contact_inbox）を顧客に入れる決まり。
// 届いたとき（api/intake-contact.js）と、顧客を登録したとき（api/customers.js）の
// 両方がここを使う（2か所に書くと、いつか食い違うため）。
//
// 2026-12：**台帳の欄には、空いている所だけ入れる。** 今の値と違う所は勝手に変えず、
// 顧客ページで1件ずつ「今の値のまま／申込書の値にする」を選んでもらう（差異()・選んだ値を入れる()）。
import { 郵便番号を整える } from './_zip.js';
import { 字をそろえる } from './_kanji.js';

// 届く項目（エンジンの名前）と、台帳の列・見出し
export const 連絡先の列 = [
  ['postalCode', 'zip', '郵便番号'],
  ['address', 'address', '住所'],
  ['workplace', 'work_name', '勤務先名'],
  ['workplaceTel', 'work_tel', '勤務先の電話番号'],
  ['workplaceAddress', 'work_address', '勤務先の住所'],
  ['emergencyName', 'emergency_name', '緊急連絡先の名前'],
  ['emergencyRelation', 'emergency_relation', '緊急連絡先の間柄'],
  ['emergencyTel', 'emergency_tel', '緊急連絡先の電話番号'],
  ['emergencyAddress', 'emergency_address', '緊急連絡先の住所'],
  ['guarantorName', 'guarantor_name', '連帯保証人の名前'],
  ['guarantorRelation', 'guarantor_relation', '連帯保証人の間柄'],
  ['guarantorTel', 'guarantor_tel', '連帯保証人の電話番号'],
  ['guarantorAddress', 'guarantor_address', '連帯保証人の住所'],
];
const 列の見出し = Object.fromEntries(連絡先の列.map(([, c, l]) => [c, l]));
export const 列か = (c) => c in 列の見出し;

// 届いた値を台帳の形にそろえる（郵便番号は 123-4567）
export function 届いた値(v) {
  const o = {};
  for (const [k, col] of 連絡先の列) {
    let x = String((v && v[k]) ?? '').trim().slice(0, 300);
    if (col === 'zip') x = x ? (郵便番号を整える(x) || '') : '';
    o[col] = x || null;
  }
  return o;
}

// お名前の照らし合わせ。全角・半角、空白、「様」の違いは見ない
export const 名前の鍵 = (s) => String(s || '').normalize('NFKC')
  .replace(/[\s　]+/g, '').replace(/(様|さま|殿)$/, '');
// 値の比べ方。全角・半角、空白、ハイフンの違いは見ない
export const 同じ値 = (a, b) => {
  const n = (s) => String(s ?? '').normalize('NFKC').replace(/[\s　\-‐ー－−]/g, '');
  return n(a) === n(b);
};

// 同じお名前の顧客（消していない方）。本物の申込書は試しの顧客を除き、テストの申込書（エンジンの「🧪 テスト」）は試しの顧客だけ
export async function 同じお名前の顧客(sql, name, テスト = false) {
  const k = 名前の鍵(name);
  if (!k) return [];
  const rows = await sql(`SELECT id, name FROM customer WHERE archived=false AND is_test=$1`, [!!テスト]);
  return rows.filter((r) => 名前の鍵(r.name) === k);
}

// 届いた1件を、その顧客の**空いている欄だけ**に入れる。返すのは入れた列
export async function 顧客に入れる(sql, 届, customerId) {
  const cur = (await sql(`SELECT ${連絡先の列.map(([, c]) => c).join(', ')} FROM customer WHERE id=$1`, [customerId]))[0];
  if (!cur) return [];
  const set = [], val = [customerId], 入れた = [];
  for (const [, col] of 連絡先の列) {
    const v = String(届[col] ?? '').trim();
    if (!v || String(cur[col] ?? '').trim()) continue;
    val.push(v); set.push(`${col}=$${val.length}`); 入れた.push(col);
  }
  if (set.length) await sql(`UPDATE customer SET ${set.join(', ')}, updated_at=now() WHERE id=$1`, val);
  return 入れた;
}

// 今の値と申込書の値が違う所（「今の値のまま」を選んだ所は、申込書の値が同じなら出さない）
export function 差異(cur, 届) {
  const kept = 届.kept || {};
  return 連絡先の列.map(([, col, label]) => ({ col, label, cur: cur[col], app: 届[col] }))
    .filter((d) => String(d.app ?? '').trim() && String(d.cur ?? '').trim() && !同じ値(d.cur, d.app)
      && !(d.col in kept && 同じ値(kept[d.col], d.app)))
    .map((d) => ({ 列: d.col, 項目: d.label, 今の値: String(d.cur), 申込書の値: String(d.app) }));
}

// 顧客を登録したときに呼ぶ。同じお名前で預かっているもののうち、いちばん新しい1件を入れる。
// 入れたら、同じお名前で預かっていた古いものは「入れ直し済み」にして、二度と入れない。
export async function 預かりを入れる(sql, customerId, name, who) {
  const k = 名前の鍵(name);
  if (!k) return null;
  const 待ち = await sql(
    `SELECT * FROM contact_inbox WHERE name_key=$1 AND applied_at IS NULL AND superseded=false AND dropped_at IS NULL AND is_test=false
      ORDER BY received_at DESC, id DESC`, [k]);
  if (!待ち.length) return null;
  const 届 = 待ち[0];
  const 入れた = await 顧客に入れる(sql, 届, customerId);
  await sql(`UPDATE contact_inbox SET customer_id=$1, applied_at=now(), filled=$3,
               note='顧客の登録のときに結びつけた' WHERE id=$2`, [customerId, 届.id, 入れた]);
  if (待ち.length > 1) {
    await sql(`UPDATE contact_inbox SET superseded=true WHERE id = ANY($1::int[])`,
      [待ち.slice(1).map((x) => x.id)]);
  }
  await sql(`INSERT INTO event (customer_id, recorded_by, kind, text)
             VALUES ($1,$2,'設定',$3)`,
    [customerId, who, `エンジンのフォームで届いていた分割購入申込書を結びつけた（空いていた欄に入れたもの ${入れた.length}件）`]);
  return 届.id;
}

// ── 預かり中の申込書を、人が顧客を選んで結びつける（2026-12）──────────
// お名前の書き方が台帳と少し違うと、届いたときにも顧客を登録したときにも自動では結びつかない。
// 顧客一覧の「預かり中の申込書」で、似ている顧客を出し、人が選んで結びつける（api/intake-contact.js）。

// 預かり中＝まだ結びついていない・入れ直しで使わなくなっていない・「不要」にしていない
export const 預かり中の条件 = 'applied_at IS NULL AND superseded=false AND dropped_at IS NULL';

const 一字違い = (a, b) => {
  if (a === b) return true;
  if (Math.abs(a.length - b.length) > 1) return false;
  const x = Array.from(a), y = Array.from(b);
  let i = 0; while (i < x.length && i < y.length && x[i] === y[i]) i++;
  let j = 0; while (j < x.length - i && j < y.length - i && x[x.length - 1 - j] === y[y.length - 1 - j]) j++;
  return Math.max(x.length, y.length) - i - j <= 1;
};
const 名字 = (s) => { const p = 字をそろえる(String(s || '').normalize('NFKC').trim()).split(/[\s　]+/); return p.length > 1 ? p[0] : ''; };
const 車の字 = (s) => String(s || '').normalize('NFKC').replace(/[\s　]+/g, '').toLowerCase();

// 届いた申込書（row：name・car・car_info）と顧客（name・car）が似ている理由。似ていなければ null
export function 似ている理由(row, 顧客) {
  const a = 名前の鍵(row.name), b = 名前の鍵(顧客.name);
  if (!a || !b) return null;
  if (a === b) return '同じお名前';
  const fa = 字をそろえる(a), fb = 字をそろえる(b);
  if (fa === fb) return '旧字体の違い';
  if (Array.from(fa).length >= 3 && Array.from(fb).length >= 3 && 一字違い(fa, fb)) return '1文字違い';
  const 車 = 車の字(顧客.car), 届いた車 = 車の字([row.car, row.car_info && row.car_info.name].filter(Boolean).join(' '));
  if (名字(row.name) && 名字(row.name) === 名字(顧客.name) && 車.length >= 2 && 届いた車.includes(車)) return '名字と車種が同じ';
  return null;
}
const 理由の順 = ['同じお名前', '旧字体の違い', '1文字違い', '名字と車種が同じ'];
// 顧客の一覧から似ている方を、似ている順に。試しの申込書は試しの顧客から、本物は本物から
export function 似ている顧客(row, 顧客達) {
  return 顧客達.filter((c) => !!c.is_test === !!row.is_test)
    .map((c) => ({ c, 理由: 似ている理由(row, c) })).filter((x) => x.理由)
    .sort((x, y) => 理由の順.indexOf(x.理由) - 理由の順.indexOf(y.理由));
}

// この顧客に結びつけたら、どの欄がどうなるか（申込書に値がある欄だけ）。
// 入れる＝台帳が空いている（結びつけると入る）／同じ／違う（変えない。顧客ページで選ぶ）
export function 入るもの(cur, 届) {
  return 連絡先の列.map(([, col, label]) => ({ 列: col, 項目: label, 今の値: cur[col] ?? '', 申込書の値: 届[col] ?? '' }))
    .filter((d) => String(d.申込書の値).trim())
    .map((d) => ({ ...d, 結果: !String(d.今の値).trim() ? '入れる' : 同じ値(d.今の値, d.申込書の値) ? '同じ' : '違う' }));
}
