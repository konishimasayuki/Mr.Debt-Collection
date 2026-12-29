import { useEffect, useRef, useState } from 'react';
import { api, yen, ymd, norm } from '../api';
import { Modal, Text, Money, Select, Err, Empty, Note, Loading,
         ContactFields } from '../components/ui';
import KimariFields, { 決まりにする } from '../components/KimariFields';
import { 回の金額, 期日の並び, 変わり種か } from '../../api/_kimari.js';
import KanaBulk from './KanaBulk';
import TenantBulk from './TenantBulk';
import TenantSelect from '../components/TenantSelect';

// 電話帳と同じ並び。索引はサーバーが「あ」「か」…で返す
const 行 = ['あ', 'か', 'さ', 'た', 'な', 'は', 'ま', 'や', 'ら', 'わ', 'その他'];

// 貼り付いた帯の下端。飛び先と「いまの行」の判定に同じ値を使う。
// ずれていると、飛んだ直後に手前の行が塗られる。
const 寸法 = (sel, 名) => {
  const e = document.querySelector(sel);
  return e ? e.getBoundingClientRect()[名] : 0;
};
// いま画面に貼り付いている帯の下端。「いまの行」の判定に使う
const 帯の下 = () => Math.max(寸法('.head', 'bottom'), 寸法('.idx', 'bottom'));
// 貼り付いたときの帯の下端。飛び先の計算に使う。
// 画面の上にいるときは索引バーがまだ流れの中にあり、bottom が実際より下に出るため、
// 高さから求めないと飛びすぎる（押した行の1つ手前が塗られる）。
const 貼り付いたときの帯の下 = () => 寸法('.head', 'height') + 寸法('.idx', 'height');
const 余白 = 8;   // 見出しを帯からこれだけ離して止める

export default function Customers({ onOpen, onChanged, onInbox }) {
  const [rows, setRows] = useState(null);
  const [err, setErr] = useState('');
  const [open, setOpen] = useState(false);
  const [かな, setかな] = useState(false);
  const [タグ付け, setタグ付け] = useState(false);
  const [key, setKey] = useState('');
  const [いまの行, setいまの行] = useState('');   // 画面に出ている行。索引の色に使う
  const [余りの高さ, set余りの高さ] = useState(0); // 最後の行も上まで送れるようにする余白
  const 表 = useRef(null);

  const [月ごと, set月ごと] = useState([]);
  // 預かり中の分割購入申込書の件数（右上のボタン）。読めなくても一覧は出す
  const [預かり, set預かり] = useState(null);
  useEffect(() => { api.inboxCount().then((d) => set預かり(d.預かり中)).catch(() => set預かり(null)); }, []);
  const load = () => {
    setErr('');
    api.customers()
      .then((d) => { setRows(d.顧客); set月ごと(d.月ごと || []); })
      .catch((e) => { setRows([]); setErr(e.message); });
  };

  // 目印を付け外しする。一覧はその場で直して、押した手ごたえを先に返す
  const 目印 = async (r, e) => {
    e.stopPropagation();
    const 次 = !r.目印;
    setRows((o) => o.map((x) => (x.id === r.id ? { ...x, 目印: 次 } : x)));
    try { await api.patchCustomer({ id: r.id, 目印: 次 }); }
    catch (e2) {
      setRows((o) => o.map((x) => (x.id === r.id ? { ...x, 目印: !次 } : x)));
      setErr(e2.message);
    }
  };
  useEffect(load, []);

  const k = norm(key);
  // よみが空の方の人数。全員そろっても入口は残す。
  // 一度入れたよみも、読み方が違っていれば直せなければ困るため
  const 空のよみ = (rows || []).filter((r) => !r.よみ && !r.テスト).length;
  const shown = (rows || []).filter((r) => !k
    || norm(r.氏名).includes(k) || norm(r.よみ).includes(k) || norm(r.車種).includes(k)
    || norm(r.テナント).includes(k));

  // 残債金額の総額。いま表に出ている人だけを足す（検索で絞れば、そのぶんだけ）。
  // 引き上げた方は入れない。車を引き上げて終わりにしており、
  // これから取り立てるお金ではないため。完済の方は残債が0なので足しても変わらない。
  const 残債の人 = shown.filter((r) => r.終了理由 !== '引き上げ');
  const 残債の総額 = 残債の人.reduce((a, r) => a + (r.残債金額 || 0), 0);
  const 引き上げ数 = shown.length - 残債の人.length;

  // 目印の付いた人。索引の上に出す。
  // 検索で絞っているあいだは出さない（探している人のじゃまになる）
  const 目印の人 = key ? [] : (rows || []).filter((r) => r.目印);

  // エンジンストップの方。目印のすぐ下に出す。
  // **終わった取引ではない。**車は止めたが取引は続くので、
  // 未入金にもダッシュボードにも、これまでどおり出ている。
  // 電話をかける前に「この人は車が止まっている」と分かるようにする
  const 停止の人 = key ? [] : (rows || []).filter((r) => r.エンジンストップ);

  // 行ごとにまとめる（サーバーがあいうえお順で返しているので、並べ直さない）
  const 組 = 行.map((g) => ({ 行: g, 人: shown.filter((r) => r.索引 === g) }))
    .filter((g) => g.人.length);
  // いま画面に出ている行を追って、索引の色を合わせる。
  // 貼り付いた帯の下にいちばん近い見出しが「いまの行」。
  useEffect(() => {
    if (!rows) return;
    let 待ち = 0;
    const 見る = () => {
      待ち = 0;
      // 飛んだ直後の見出し（帯から余白のぶん下）も「いまの行」に入るよう、
      // 判定の線は余白より少しだけ下に取る
      const 線 = 帯の下() + 余白 + 4;
      const 見出し達 = [...document.querySelectorAll('[id^="gyo-"]')];
      // ふつうは「線より上にある最後の見出し」がいまの行
      let いま = '';
      for (const el of 見出し達) {
        if (el.getBoundingClientRect().top <= 線) いま = el.id.slice(4);
      }
      // いちばん下まで来たら、それ以上スクロールできない。
      // 最後のほうの見出しは線まで上がらないので、
      // 画面のいちばん上に見えている行を指す
      const 下端 = window.innerHeight + window.scrollY
        >= document.documentElement.scrollHeight - 2;
      if (下端) {
        const 見えている = 見出し達.find((el) => el.getBoundingClientRect().bottom > 線);
        if (見えている) いま = 見えている.id.slice(4);
      }
      // どの見出しもまだ線より下なら、いちばん上の行を指しておく
      setいまの行(いま || (見出し達[0] ? 見出し達[0].id.slice(4) : ''));
    };
    const 動いた = () => { if (!待ち) 待ち = requestAnimationFrame(見る); };
    見る();
    window.addEventListener('scroll', 動いた, { passive: true });
    window.addEventListener('resize', 動いた);
    return () => {
      window.removeEventListener('scroll', 動いた);
      window.removeEventListener('resize', 動いた);
      if (待ち) cancelAnimationFrame(待ち);
    };
  }, [rows, key]);

  // 最後のほうの行は、画面の下が足りなくて上まで送れない。
  // 送れないと索引の色も合わないので、足りないぶんだけ余白を足す。
  useEffect(() => {
    if (!rows) return;
    const 測る = () => {
      const 束 = 表.current && 表.current.querySelectorAll('tbody');
      if (!束 || !束.length) return set余りの高さ(0);
      const 最後 = 束[束.length - 1].getBoundingClientRect().height;
      set余りの高さ(Math.max(0, Math.round(
        window.innerHeight - 貼り付いたときの帯の下() - 余白 - 最後 - 24)));
    };
    測る();
    window.addEventListener('resize', 測る);
    return () => window.removeEventListener('resize', 測る);
  }, [rows, key]);

  // 索引を押したときの飛び先。ヘッダーと索引バーは画面の上に貼り付いたままなので、
  // その高さぶん手前で止めないと、肝心の見出しと最初の名前が裏に隠れる。
  const とぶ = (g) => {
    const el = document.getElementById(`gyo-${g}`);
    if (!el) return;
    const y = el.getBoundingClientRect().top + window.scrollY
      - 貼り付いたときの帯の下() - 余白;
    window.scrollTo({ top: Math.max(0, y), behavior: 'smooth' });
  };

  return (
    <>
      <div className="bar">
        <h2>顧客一覧</h2>
        <div className="bar-right">
          <input
            className="search" placeholder="氏名・よみ・車種・テナントで検索"
            value={key} onChange={(e) => setKey(e.target.value)}
          />
          {/* よみが空だと、CSVの振込人名からお客様を当てられない。
              入れる場所は、名前が並んでいるこの画面がいちばん分かりやすい。
              全員そろっても消さない。読み方が違っていれば、あとから直すため */}
          {/* エンジンのフォームから届き、まだ顧客に結びついていない申込書（src/pages/Inbox.jsx）。
              預かり中があるときだけ件数つきで目立たせる。0件でも、結びつけ済みを見返す入口として残す */}
          {onInbox && <button className={'btn' + (預かり > 0 ? ' ib-btn-on' : '')} onClick={onInbox}>
            預かり中の申込書{預かり > 0 && <span className="ib-count">{預かり}</span>}
          </button>}
          <button className="btn" onClick={() => setかな(true)}>
            {空のよみ > 0 ? `よみを入れる（${空のよみ}名）` : 'よみを直す'}
          </button>
          {/* 一覧を読み終えるまでは押せない。空のまま開くと「未設定の方だけ」の絞りが外れ、
              全員を選んで上書きしてしまう */}
          <button className="btn" disabled={rows === null} onClick={() => setタグ付け(true)}>テナントを付ける</button>
          <button className="btn btn-main" onClick={() => setOpen(true)}>＋ 新規顧客登録</button>
        </div>
      </div>

      <Err>{err}</Err>

      {/* 月ごとの入金済みと、残りの回収額。
          「6月はいくら入って、いくら残っているか」を月の単位で見るため。
          数えるのは支払予定の期日の月（入金した日ではない）*/}
      {rows !== null && 月ごと.length > 0 && (
        <div className="mo">
          <div className="mo-h">
            <h3>月ごとの回収</h3>
            <span>
              期日の月で数えています。
              <b>全部回収できた月は出しません。</b>引き上げた方は入れていません
            </span>
          </div>
          <div className="mo-r">
            {月ごと.map((m) => (
              <div className={'mo-c' + (m.今月 ? ' now' : '')} key={m.年月}>
                <b>{m.見出し}</b>
                <span className="mo-in">入金済み <i>{yen(m.入金済み)}円</i></span>
                <span className="mo-left bad">残り <i>{yen(m.残り)}円</i></span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 目印を付けた人。索引より上に置く。
          毎日かける相手を、あいうえお順の中から探し直さずに済む */}
      {目印の人.length > 0 && (
        <div className="pin">
          <div className="pin-h">
            <h3>目印</h3>
            <span>{目印の人.length}名。★を押すと外せます</span>
          </div>
          <div className="pin-r">
            {目印の人.map((r) => (
              <div className="pin-c" key={r.id}>
                <button type="button" className="pin-n" onClick={() => onOpen(r.id)}>
                  <b>{r.氏名}</b>
                  {!r.終了 && r.遅れ日数 > 0 && (
                    <span className="tag t-late">{r.遅れ日数}日 遅れ</span>
                  )}
                  {r.終了 && (
                    <span className={'tag ' + (r.終了理由 === '引き上げ' ? 't-taken' : 't-done')}>
                      {r.終了理由}
                    </span>
                  )}
                  <i>残債 {yen(r.残債金額)}円</i>
                </button>
                <button type="button" className="pin-x" title="目印を外す"
                        onClick={(e) => 目印(r, e)}>★</button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* エンジンストップ。目印のすぐ下。終わった取引ではない */}
      {停止の人.length > 0 && (
        <div className="pin eng-list">
          <div className="pin-h">
            <h3>エンジンストップ</h3>
            <span>
              {停止の人.length}名。<b>取引は続いています</b>（督促も請求もそのまま）
            </span>
          </div>
          <div className="pin-r">
            {停止の人.map((r) => (
              <div className="pin-c" key={r.id}>
                <button type="button" className="pin-n" onClick={() => onOpen(r.id)}>
                  <b>{r.氏名}</b>
                  {r.遅れ日数 > 0 && (
                    <span className="tag t-late">{r.遅れ日数}日 遅れ</span>
                  )}
                  <i>残債 {yen(r.残債金額)}円</i>
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {rows !== null && (
        <div className="idx">
          {行.map((g) => {
            const ある = 組.some((x) => x.行 === g);
            return (
              <button
                key={g}
                className={'idx-b' + (ある ? '' : ' off') + (いまの行 === g ? ' on' : '')}
                onClick={(e) => { if (ある) { とぶ(g); e.currentTarget.blur(); } }}
                disabled={!ある}
              >
                {g === 'その他' ? '他' : g}
              </button>
            );
          })}
        </div>
      )}

      {rows === null && <Loading 件数={6} />}

      {rows && shown.length === 0 && (
        <div className="card"><Empty>
          {rows.length ? '見つかりませんでした。' : '顧客がまだ登録されていません。'}
        </Empty></div>
      )}

      {rows && shown.length > 0 && (
        <div className="card tw cards cust-list" ref={表}>
          <table>
            <thead>
              <tr>
                <th>氏名</th>
                <th>債権譲渡会社</th>
                <th>車種</th>
                <th className="num">毎月の支払日</th>
                <th className="num">金額</th>
                <th className="num">残り支払い回数</th>
                {/* 顧客ページの「この顧客についてのメモ」。行を開かずに読めるように */}
                <th className="memo-h">メモ</th>
              </tr>
            </thead>
            {/* 残債の総額。経営者がいちばん見たい数字なので、
                名前を探しに来たときにも目に入る場所に置く。
                検索で絞れば、絞ったぶんの総額になる */}
            <tbody className="sum">
              <tr className="sum-row">
                {/* 顧客ごとの残債は行に出さない（右端はメモ）。総額だけをここに出す */}
                <th colSpan={7}>
                  残債金額の総額 <b className="sum-amt">{yen(残債の総額)}円</b>
                  <span>
                    {残債の人.length}名ぶん
                    {引き上げ数 > 0 && `（引き上げ ${引き上げ数}名は除く）`}
                  </span>
                </th>
              </tr>
            </tbody>
            {組.map(({ 行: g, 人 }) => (
              <tbody key={g}>
                {/* 行の見出し。1つの表に差し込むので、列の幅がそろう */}
                <tr className="grp-row">
                  <th colSpan={7} id={`gyo-${g}`}>
                    {g === 'その他' ? 'よみが分からない方' : `${g}行`}
                    <span>{人.length}名</span>
                  </th>
                </tr>
                {/* 終わった取引（引き上げ・完済）は薄いグレー。
                    一覧からは消さない。名前で探されたときに見つからないと困る */}
                {人.map((r) => (
                  <tr key={r.id} className={'clickable' + (r.テスト ? ' test-row' : '')
                        + (r.終了 ? ' fin-row' : '')}
                      onClick={() => onOpen(r.id)}>
                    <td className="nm">
                      {/* 目印。行を開かずに付け外しできるよう、名前の前に置く */}
                      <button type="button"
                              className={'pin-b' + (r.目印 ? ' on' : '')}
                              title={r.目印 ? '目印を外す' : '目印を付ける'}
                              onClick={(e) => 目印(r, e)}>★</button>
                      <b>{r.氏名}</b>
                      {r.テナント && <span className="tag t-ten">{r.テナント}</span>}
                      {r.テスト && <span className="tag t-test">テスト</span>}
                      {r.終了 && (
                        <span className={'tag ' + (r.終了理由 === '引き上げ' ? 't-taken' : 't-done')}>
                          {r.終了理由}
                        </span>
                      )}
                      {r.エンジンストップ && (
                        <span className="tag t-eng">エンジンストップ</span>
                      )}
                      {/* 遅れている人だけ出す。遅れていなければ何も出さない */}
                      {!r.終了 && r.遅れ日数 > 0 && (
                        <span className="tag t-late">{r.遅れ日数}日 遅れ</span>
                      )}
                      {r.よみ && <span className="yomi">{r.よみ}</span>}
                    </td>
                    <td className="wrap" data-label="債権譲渡会社">
                      {r.債権譲渡会社 || <span className="none">—</span>}
                    </td>
                    <td className="wrap" data-label="車種">{r.車種 || <span className="none">—</span>}</td>
                    <td className="num" data-label="毎月の支払日">{r.毎月の支払日}日</td>
                    <td className="num" data-label="金額">{yen(r.金額)}円</td>
                    <td className="num" data-label="残り支払い回数">{r.残り支払い回数}回</td>
                    <td className="memo" data-label="メモ">
                      {/* 中身は1つの箱にまとめる。スマホの札では欄の中身が横に並ぶので、
                          箱にしないと「最後の電話」がメモの横に来てメモが細く折れる */}
                      <div className="memo-in">
                        {r.メモ ? r.メモ : (!r.電話 && <span className="none">—</span>)}
                        {/* 電話の記録はメモとは別に持つ。最後にかけた日時だけを小さく出す */}
                        {r.電話 && (
                          <span className="memo-tel" data-k="最後の電話">
                            ☎ 最後の電話 {r.電話.最後.slice(5, 10).replace('-', '/')} {r.電話.最後.slice(11)}
                            （繋がらず・計{r.電話.回数}回）
                          </span>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            ))}
          </table>
        </div>
      )}

      {rows && shown.length > 0 && 余りの高さ > 0 && (
        <div aria-hidden style={{ height: 余りの高さ }} />
      )}

      {open && (
        <NewCustomer
          onClose={() => setOpen(false)}
          onDone={() => { setOpen(false); load(); onChanged && onChanged(); }}
        />
      )}

      {タグ付け && (
        <TenantBulk
          rows={rows || []}
          onClose={() => setタグ付け(false)}
          onDone={() => { setタグ付け(false); load(); onChanged && onChanged(); }}
        />
      )}

      {かな && (
        <KanaBulk
          onClose={() => setかな(false)}
          onDone={() => { load(); onChanged && onChanged(); }}
        />
      )}
    </>
  );
}

// ── 新規顧客登録 ───────────────────────────
const 空 = {
  名前: '', よみ: '', 性別: '', 生年月日: '', 郵便番号: '', 住所: '', 電話番号: '',
  契約日: '', 車種: '', 債権譲渡会社: '', 債権譲渡先: '', テナント: '',
  保証人名前: '', 保証人住所: '', 保証人電話番号: '', 保証人間柄: '',
  緊急連絡先名前: '', 緊急連絡先住所: '', 緊急連絡先電話番号: '', 緊急連絡先間柄: '',
  勤務先名前: '', 勤務先住所: '', 勤務先電話番号: '',
  月々の金額: '', 回数: 48, 支払日: 27, 開始月: '', メモ: '',
  偶数回: '', 奇数回: '', 初回: '', 最終回: '',
};

function NewCustomer({ onClose, onDone }) {
  const [v, setV] = useState(空);
  const [companies, setCompanies] = useState([]);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k) => (val) => setV((o) => ({ ...o, [k]: val }));

  useEffect(() => {
    api.companies()
      .then((d) => setCompanies(d.会社))
      .catch(() => setCompanies([]));
  }, []);

  const opts = companies.map((c) => ({ value: String(c.id), label: c.名前 }));

  // 開始月の既定は契約日の翌月
  const 既定開始 = (() => {
    if (v.開始月) return v.開始月;
    const base = v.契約日 ? new Date(v.契約日) : new Date();
    if (isNaN(base)) return '';
    const t = base.getFullYear() * 12 + base.getMonth() + 1;
    return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}`;
  })();

  // 支払総額の見込み（決まりがあれば回ごとに足す）
  const 登録の決まり = 決まりにする(v.月々の金額, v);
  const 登録の総額 = (() => {
    const [y0, m0] = String(既定開始 || '').split('-').map(Number);
    if (!y0 || !m0 || !(v.回数 > 0)) return (Number(v.月々の金額) || 0) * (Number(v.回数) || 0);
    return 期日の並び(y0, m0, Number(v.支払日) || 1, v.回数)
      .reduce((a, d, i) => a + 回の金額(登録の決まり, i + 1, v.回数, d), 0);
  })();

  const submit = async () => {
    setBusy(true); setErr('');
    try {
      const d = await api.addCustomer({ ...v, 開始月: 既定開始 });
      let msg = `${d.氏名}さんを登録しました。\n${d.初回} から ${d.最終回} まで、全${v.回数}回。`;
      if (d.同姓同名) msg += `\n\n※ 同じお名前の方が ${d.同姓同名}名 になりました。ご確認ください。`;
      if (d.届いた連絡先) msg += `\n\nエンジンのフォームで届いていた緊急連絡先・勤務先を入れました（空いていた欄だけ）。顧客ページでご確認ください。`;
      alert(msg);
      onDone();
    } catch (e) { setErr(e.message); }
    finally { setBusy(false); }
  };

  return (
    <Modal
      title="新規顧客登録"
      onClose={onClose}
      foot={
        <>
          <button className="btn" onClick={onClose}>キャンセル</button>
          <div className="right">
            <button className="btn btn-main" onClick={submit} disabled={busy}>
              {busy ? '登録しています…' : '登録する'}
            </button>
          </div>
        </>
      }
    >
      <div className="grid2">
        <Text label="名前" value={v.名前} onChange={set('名前')} placeholder="山田 太郎" />
        <Text label="よみ（カナ）" value={v.よみ} onChange={set('よみ')}
              placeholder="ヤマダ タロウ" hint="あいうえお順と、CSVの振込人名の照合に使います" />
      </div>
      <div className="grid3">
        <Select label="性別" value={v.性別} onChange={set('性別')} placeholder="選択しない"
                options={[{ value: '男性', label: '男性' }, { value: '女性', label: '女性' },
                          { value: 'その他', label: 'その他' }]} />
        <Text label="生年月日" type="date" value={v.生年月日} onChange={set('生年月日')} />
        <Text label="電話番号" value={v.電話番号} onChange={set('電話番号')} placeholder="090-0000-0000" />
      </div>
      {/* 郵便番号は住所の左。封書の宛名を書く順と同じ。
          空でよい（空なら顧客ページで住所から推定して出す） */}
      <div className="grid-zip">
        <Text label="郵便番号" value={v.郵便番号} onChange={set('郵便番号')}
              placeholder="123-4567" inputMode="numeric" />
        <Text label="住所" value={v.住所} onChange={set('住所')} />
      </div>
      <div className="zip-hint">
        郵便番号は空のままでもかまいません。空なら住所から推定して顧客情報に出します。
      </div>
      <div className="grid2">
        <Text label="契約日" type="date" value={v.契約日} onChange={set('契約日')} />
        <Text label="車種" value={v.車種} onChange={set('車種')} placeholder="タントカスタム" />
      </div>
      <TenantSelect value={v.テナント} onChange={set('テナント')} />
      <div className="grid2">
        <Select label="債権譲渡会社" value={v.債権譲渡会社} onChange={set('債権譲渡会社')}
                placeholder={opts.length ? '選択しない' : '設定タブで登録してください'}
                options={opts} disabled={!opts.length} />
        <Select label="債権譲渡先" value={v.債権譲渡先} onChange={set('債権譲渡先')}
                placeholder={opts.length ? '選択しない' : '設定タブで登録してください'}
                options={opts} disabled={!opts.length} />
      </div>
      <div className="grid3">
        <Money label="月々の金額" value={v.月々の金額} onChange={set('月々の金額')} placeholder="30,000" />
        <Text label="支払回数" type="number" min="1" value={v.回数}
              onChange={(x) => set('回数')(Number(x) || '')} />
        <Text label="毎月の支払日" type="number" min="1" max="31" value={v.支払日}
              onChange={(x) => set('支払日')(Number(x) || '')}
              hint="その月に無い日は末日にします" />
      </div>
      <Text label="支払い開始月" type="month" value={既定開始} onChange={set('開始月')}
            hint="空のままなら契約日の翌月から始めます" />
      {/* 偶数回はA・奇数回はB・最終回はC のような決まり。空なら毎月同じ額 */}
      <KimariFields v={v} set={set} 基本={v.月々の金額} 回数={v.回数}
                    開始月={既定開始} 支払日={v.支払日} />
      <Text label="メモ" value={v.メモ} onChange={set('メモ')} />

      <ContactFields 見出し="連帯保証人" 印="保証人" v={v} set={set}
                     説明="本人と連絡が取れないときに頼る相手です。あとからでも入れられます。" />
      <ContactFields 見出し="緊急連絡先" 印="緊急連絡先" v={v} set={set}
                     説明="保証人とは別の方でもかまいません。" />
      <ContactFields 見出し="勤務先" 印="勤務先" v={v} set={set} 間柄なし
                     説明="本人のお勤め先です。自宅の電話に出ないときに頼ります。"
                     名前のラベル="勤務先名" 名前の例="株式会社◯◯"
                     電話の例="092-000-0000" />

      {v.月々の金額 > 0 && v.回数 > 0 && (
        <Note kind="ok">
          支払総額 <b>{yen(登録の総額)}円</b>
          {変わり種か(登録の決まり) ? `（金額の決まりどおり・${v.回数}回）`
            : `（月々 ${yen(v.月々の金額)}円 × ${v.回数}回）`}
          {既定開始 && ` ／ ${ymd(既定開始)} から`}
        </Note>
      )}
      <Err>{err}</Err>
    </Modal>
  );
}
