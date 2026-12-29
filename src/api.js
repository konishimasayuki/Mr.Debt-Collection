// サーバーとのやり取り。エラーはここで日本語にそろえる。

async function 送る(path, method, body) {
  let r;
  try {
    r = await fetch(path, {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch (e) {
    throw new Error('通信に失敗しました。ネットワークを確かめてください。');
  }
  let d = {};
  try { d = await r.json(); } catch { /* 本文が無いこともある */ }
  if (r.status === 401) { const e = new Error('ログインが必要です。'); e.未ログイン = true; throw e; }
  if (!r.ok || d.error) throw new Error(d.理由 ? `${d.error}\n${d.理由}` : (d.error || `サーバーが ${r.status} を返しました。`));
  return d;
}

// ── 同じものを何度も取りに行かない ────────────────
// サーバーは遠くにあり、1回の問い合わせに待ち時間がかかる。
// タブを行き来するたびに同じ一覧を取りに行くと、そのたび待たされる。
//
// 1) 同じ問い合わせが同時に走ったら、1つにまとめる
// 2) 一度取ったものは、ごく短い間だけ覚えておく
// 3) 書き込み（登録・変更・削除）があったら、覚えているものは全部捨てる
//    ─ 古い数字を出さないため。金額を扱うので、ここは短めにしておく。
//
// 「世代」で捨てる。取りに行っている最中に書き込みが起きると、
// 返ってきた中身はもう古い。捨てたあとにそれが控えへ入らないよう、
// 送るときの世代と、返ってきたときの世代が同じときだけ覚える。
const 覚えておく時間 = 5000;
const 控え = new Map();
const 進行中 = new Map();
let 世代 = 0;
const 全部捨てる = () => { 世代++; 控え.clear(); 進行中.clear(); };

// 取り直す:true を渡すと、控えを見ずに必ず聞きに行く。
// 人がボタンを押して開く画面で、5秒前の中身を見せないため
// （そこは往復1回ぶん待っても構わない。開いた直後の速さとは別の話）
function call(path, { method = 'GET', body, 取り直す = false } = {}) {
  const 読み取り = method === 'GET';
  if (読み取り && !取り直す) {
    const c = 控え.get(path);
    if (c && Date.now() - c.時刻 < 覚えておく時間) return Promise.resolve(c.中身);
    const 先客 = 進行中.get(path);
    if (先客) return 先客;
  } else {
    全部捨てる();   // 書き込みが始まった時点で、覚えているものは古い
  }

  const いまの世代 = 世代;
  const p = 送る(path, method, body);
  if (読み取り) {
    進行中.set(path, p);
    p.then(
      (d) => { if (世代 === いまの世代) 控え.set(path, { 時刻: Date.now(), 中身: d }); },
      () => {})
      .then(() => { if (進行中.get(path) === p) 進行中.delete(path); });
  } else {
    p.then(() => {}, () => {}).then(全部捨てる);
  }
  return p;
}

const q = (o) => {
  const s = new URLSearchParams();
  Object.entries(o || {}).forEach(([k, v]) => { if (v !== undefined && v !== null && v !== '') s.set(k, v); });
  const t = s.toString();
  return t ? `?${t}` : '';
};

// 別の道で手に入った中身を、控えに入れておく。
// 取りに行っている間に書き込みが起きていたら（世代が進んでいたら）入れない。
function 控えておく(path, 中身, いまの世代) {
  if (世代 === いまの世代) 控え.set(path, { 時刻: Date.now(), 中身 });
}

export const api = {
  // ログイン。開いた直後は顧客一覧・ダッシュボードも一緒に受け取り、往復を1回で済ませる。
  // ダッシュボードは開いて最初に出すタブなので、顧客一覧と同格で控えておく。
  me: () => {
    const いまの世代 = 世代;
    return call('/api/session?顧客=1').then((d) => {
      // 顧客一覧の中身は**まるごと**控えに入れる。
      // 欲しいものを1つずつ並べて書いていたため、顧客一覧に「月ごとの回収」を
      // 足したときにここを直し忘れ、ログイン直後の1回だけ月ごとの回収が
      // 出なかった（控えに入っていなかったため）。
      // サーバー（api/_list.js の 顧客一覧）が返すものが増えても、
      // ここを直さずに済むようにしておく。
      // ログインの確認そのものと、ダッシュボードだけを外す。
      if (d.顧客) {
        const { ログイン中, 利用者, ダッシュボード, ...一覧 } = d;
        控えておく('/api/customers', 一覧, いまの世代);
      }
      if (d.ダッシュボード) 控えておく('/api/dashboard', d.ダッシュボード, いまの世代);
      return d;
    });
  },
  login: (user, pass) => call('/api/session', { method: 'POST', body: { user, pass } }),
  logout: () => call('/api/session', { method: 'DELETE' }),

  // 顧客
  customers: (opt) => call('/api/customers' + q(opt)),
  // 控えを使わずに取り直す。手動入金登録の「入金種類」の既定は、
  // いま払えていない回の種類で決めるので、5秒前の中身では1回ぶんずれる
  customersNow: () => call('/api/customers', { 取り直す: true }),
  addCustomer: (body) => call('/api/customers', { method: 'POST', body }),
  patchCustomers: (body) => call('/api/customers', { method: 'PATCH', body }),
  // よみをまとめて入れる画面のための一覧（氏名・いまのよみ・苗字の辞書からの候補）
  kanaList: () => call('/api/customers?よみ=1', { 取り直す: true }),
  customer: (id) => call('/api/customer' + q({ id })),
  patchCustomer: (body) => call('/api/customer', { method: 'PATCH', body }),
  // エンジンのフォームで届いた分割購入申込書（顧客ページの枠）。違う所を選んで反映する
  application: (id) => call('/api/intake-contact' + q({ customer: id }), { 取り直す: true }),
  applyApplication: (body) => call('/api/intake-contact', { method: 'PATCH', body }),
  // 預かり中の申込書（顧客一覧から）。件数・一覧（pending|done|dropped）・1件・結びつける・不要にする・戻す
  inboxCount: () => call('/api/intake-contact' + q({ inbox: 'count' }), { 取り直す: true }),
  inbox: (種類) => call('/api/intake-contact' + q({ inbox: 種類 }), { 取り直す: true }),
  inboxItem: (id, 探す) => call('/api/intake-contact' + q(探す ? { inbox: id, q: 探す } : { inbox: id }), { 取り直す: true }),
  inboxDo: (action, body) => call('/api/intake-contact' + q({ action }), { method: 'POST', body }),
  postCustomer: (body) => call('/api/customer', { method: 'POST', body }),

  // 入金
  payments: (opt) => call('/api/payments' + q(opt)),
  addPayment: (body) => call('/api/payments', { method: 'POST', body }),
  patchPayment: (body) => call('/api/payments', { method: 'PATCH', body }),
  deletePayment: (id) => call('/api/payments' + q({ id }), { method: 'DELETE' }),

  // 銀行から取り込む
  bank: () => call('/api/bank', { 取り直す: true }),
  bankFetch: () => call('/api/bank', { method: 'POST', body: { 取得: true } }),
  bankCommit: (明細) => call('/api/bank', { method: 'POST', body: { 取り込む: true, 明細 } }),
  bankSkip: (ids) => call('/api/bank', { method: 'POST', body: { 見送る: ids } }),
  saveBankAccount: (口座) => call('/api/bank', { method: 'POST', body: { 口座 } }),

  // 顧客を消す（設定タブ。入金が1件も無い顧客だけ）
  deletable: () => call('/api/customers?削除できる=1', { 取り直す: true }),
  deleteCustomer: (id) => call('/api/customers' + q({ id }), { method: 'DELETE' }),

  // 入金の割り当て直し（未入金タブから）
  reassign: (id, 変更, メモ) => call('/api/customer', { method: 'POST',
    body: { id, 種類: '割り当て直し', 変更, メモ } }),

  // 取り込まない振込人
  excludes: () => call('/api/excludes', { 取り直す: true }),
  addExclude: (body) => call('/api/excludes', { method: 'POST', body }),
  delExclude: (id) => call('/api/excludes' + q({ id }), { method: 'DELETE' }),

  // 取り込み
  preview: (text) => call('/api/import', { method: 'POST', body: { text } }),
  // 原本（銀行が作ったバイトそのまま）も一緒に送る。あとから落とし直せるように
  commit: (明細, 原本) =>
    call('/api/import', { method: 'POST', body: { 実行: true, 明細, 原本 } }),
  取り込んだCSV: () => call('/api/import'),
  assign: (割当) => call('/api/import', { method: 'POST', body: { 割当 } }),

  // 設定
  companies: () => call('/api/companies'),
  addCompany: (body) => call('/api/companies', { method: 'POST', body }),
  patchCompany: (body) => call('/api/companies', { method: 'PATCH', body }),
  deleteCompany: (id) => call('/api/companies' + q({ id }), { method: 'DELETE' }),
  // テナントタグ（エンジン・スリーエイト など）
  tenants: () => call('/api/tenants'),
  addTenant: (body) => call('/api/tenants', { method: 'POST', body }),
  patchTenant: (body) => call('/api/tenants', { method: 'PATCH', body }),
  deleteTenant: (id) => call('/api/tenants' + q({ id }), { method: 'DELETE' }),
  // Miamiオートリース料（振込日の一覧表）
  lease: () => call('/api/lease', { 取り直す: true }),
  setup: (body) => call('/api/setup', { method: 'POST', body: body || {} }),

  // ダッシュボード
  dashboard: () => call('/api/dashboard'),

  // デバッグ依頼
  debugList: () => call('/api/debug'),
  debugOne: (id) => call('/api/debug' + q({ id })),
  addDebug: (body) => call('/api/debug', { method: 'POST', body }),
  patchDebug: (body) => call('/api/debug', { method: 'PATCH', body }),
  deleteDebug: (id) => call('/api/debug' + q({ id }), { method: 'DELETE' }),

  // 動作を試すための顧客
  testCustomer: () => call('/api/testcustomer'),
  makeTestCustomer: () => call('/api/testcustomer', { method: 'POST' }),
  deleteTestCustomer: () => call('/api/testcustomer', { method: 'DELETE' }),
};

// デバッグ依頼に付いた画像の場所。<img src> にそのまま入れる。
// ログインしていないと返ってこない（合鍵はクッキーで一緒に飛ぶ）。
export const 画像URL = (id, 小) =>
  '/api/debugimage?' + new URLSearchParams(小 ? { id, 小: 1 } : { id }).toString();

// ── 表示用の小道具 ────────────────────────────
export const yen = (n) => Number(n || 0).toLocaleString('ja-JP');
export const ymd = (s) => (s ? String(s).replace(/-/g, '/') : '');
export const md = (s) => (s ? String(s).slice(5).replace('-', '/') : '');

export function jpDate(s) {
  if (!s) return '';
  const [y, m, d] = String(s).split('-').map(Number);
  return `${y}年${m}月${d}日`;
}

// 検索の正規化。かな・全角カナ・半角カナ・半角英字・全角英字のどれでも当たる
export function norm(s) {
  return String(s == null ? '' : s)
    .normalize('NFKC')
    .replace(/[ぁ-ゖ]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 0x60))
    .replace(/[\s　]/g, '')
    .replace(/[()（）.,･・ー\-‐―－]/g, '')
    .toLowerCase();
}

export const 本日 = () => {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};
