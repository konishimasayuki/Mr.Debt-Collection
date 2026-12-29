import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, yen, jpDate, md, ymd, 本日 } from '../api';
import { Modal, Text, Money, Select, Err, Note, Empty, Loading,
         ContactFields } from '../components/ui';
import TenantSelect from '../components/TenantSelect';
import KimariFields, { 決まりにする } from '../components/KimariFields';
import ApplicationPanel from '../components/ApplicationPanel';
import { 決まりの文, 変わり種か } from '../../api/_kimari.js';

const p2 = (n) => String(n).padStart(2, '0');
const isoOf = (y, m, d) => `${y}-${p2(m)}-${p2(d)}`;
const WEEK = ['日', '月', '火', '水', '木', '金', '土'];

// 生年月日から歳を出す。誕生日が来ていなければ1つ引く
function 年齢(生年月日) {
  const [y, m, d] = String(生年月日).split('-').map(Number);
  const t = new Date();
  let n = t.getFullYear() - y;
  if (t.getMonth() + 1 < m || (t.getMonth() + 1 === m && t.getDate() < d)) n -= 1;
  return n;
}

// 口座振替の状態を1行で表す。日がいるのは申込と開始だけ
const 振替の文 = (状態, 日) => (
  状態 === '口座振替申込' ? `${日 ? ymd(日) + ' ' : ''}口座振替申込`
  : 状態 === '口座振替開始' ? `${日 ? ymd(日) + ' ' : ''}口座振替開始`
  : 状態 === '口座振替停止' ? '口座振替停止'
  : '未申込');

export default function CustomerPage({ id, onChanged }) {
  const [d, setD] = useState(null);
  const [err, setErr] = useState('');
  const [month, setMonth] = useState(null);   // {y,m}。null なら追いかけている月
  const [day, setDay] = useState(null);       // 開いている日
  const [editing, setEditing] = useState(null); // 編集中の約束
  const [editCustomer, setEditCustomer] = useState(false);
  const [振替, set振替] = useState(false);   // 口座振替の状態を変える欄
  const [メモ欄, setメモ欄] = useState(null); // メモを足そうとしている回（'通常-3' の形）
  const [割り当て, set割り当て] = useState(null);
  const [賞与移動, set賞与移動] = useState(null);
  const [金額変更, set金額変更] = useState(null); // その回から先の金額を変える
  // 小分けの入金をまとめて出している回のうち、人が開いたもの。
  // 見た目だけの話で、台帳の中身は何も変わらない
  const [明細を開く, set明細を開く] = useState({}); // 別の月へ移す賞与の回 // 割り当てを変える入金

  // 電話ボタンを押して、記録を残しているあいだ（二度押しで2行足さないように）
  const [電話中, set電話中] = useState(null);

  const load = useCallback(() => {
    setErr('');
    api.customer(id).then(setD).catch((e) => setErr(e.message));
  }, [id]);

  // カレンダーの電話ボタン。押すと「yyyy/mm/dd/hh:mmに電話、繋がらず」を
  // この顧客についてのメモに足し、その日の電話の印を赤くする
  const 電話する = async (iso) => {
    if (電話中) return;
    set電話中(iso); setErr('');
    try {
      await api.postCustomer({ id, 種類: '電話', 日付: iso });
      load();
      onChanged && onChanged();
    } catch (e) { setErr(e.message); }
    finally { set電話中(null); }
  };
  useEffect(() => { setMonth(null); setDay(null); load(); }, [load]);

  // 表示する月。追いかけている回の月を出し、今月より前には戻さない
  const ym = useMemo(() => {
    if (month) return month;
    const now = new Date();
    const nowYM = { y: now.getFullYear(), m: now.getMonth() + 1 };
    if (!d) return nowYM;
    const cur = d.支払予定.find((s) => s.状態 !== '入金済み');
    if (!cur) return nowYM;
    const [y, m] = cur.期日.split('-').map(Number);
    return (y * 12 + m) < (nowYM.y * 12 + nowYM.m) ? nowYM : { y, m };
  }, [month, d]);

  if (err) return <Err>{err}</Err>;
  if (!d) return <Loading 件数={2} 行={6} />;

  const c = d.顧客;

  // 支払いの記録に出ている「約束の写し」から、約束そのものを開く。
  // 写しの文だけ直しても約束は変わらないので、カレンダー側の編集へ送る。
  const 開く約束 = (m) => {
    const p = d.約束.find((x) => x.id === m.約束id);
    if (!p) return;
    const [y, mo] = p.日付.split('-').map(Number);
    setMonth({ y, m: mo });
    setDay(p.日付);
    setEditing(p);
    // カレンダーは画面の上のほうにある。押した場所から遠いので、そこまで送る
    setTimeout(() => {
      const el = document.querySelector('.cal-wrap') || document.querySelector('.sec');
      if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 0);
  };

  const 詰め直す = async () => {
    if (!confirm('支払いの記録を、古い回から順に詰め直します。\n\n'
      + '入金の金額・件数・残債は変わりません。\nよろしいですか。')) return;
    try {
      await api.postCustomer({ id: c.id, 種類: '詰め直す' });
      load(); onChanged && onChanged();
    } catch (e) { setErr(e.message); }
  };

  // 期日そのものが壊れているときの直し。
  // 入金月変更で、未払いの回を払い終えた回より前へ戻せてしまったころの記録
  // 目印。顧客一覧と同じ★で付け外しする。
  // 電話を切ったあと「この人は明日もかける」と思ったその場で押せるように、
  // 一覧へ戻らなくても付けられるようにしてある
  const 目印 = async () => {
    const 次 = !c.目印;
    setD((o) => (o ? { ...o, 顧客: { ...o.顧客, 目印: 次 } } : o));
    try {
      await api.patchCustomer({ id: c.id, 目印: 次 });
      onChanged && onChanged();
    } catch (e) {
      setD((o) => (o ? { ...o, 顧客: { ...o.顧客, 目印: !次 } } : o));
      setErr(e.message);
    }
  };

  const 期日を並べ直す = async () => {
    const 理由 = prompt('期日を、1回目から1か月ずつの並べ直します。\n\n'
      + '金額・回数・残債は変わりません。どの回に入金が入るかは、\n'
      + 'そのあと古い順に詰め直します。\n\n直す理由を書いてください。');
    if (理由 === null) return;
    if (!理由.trim()) { setErr('直す理由を書いてください。'); return; }
    try {
      await api.postCustomer({ id: c.id, 種類: '期日を並べ直す', メモ: 理由 });
      load(); onChanged && onChanged();
    } catch (e) { setErr(e.message); }
  };

  const move = (n) => {
    if (!n) { setMonth(null); setDay(null); return; }
    const t = ym.y * 12 + (ym.m - 1) + n;
    setMonth({ y: Math.floor(t / 12), m: (t % 12) + 1 });
    setDay(null);
  };

  // 日ごとの印
  const marks = {};
  const put = (iso, o) => { if (iso) (marks[iso] = marks[iso] || []).push(o); };
  d.支払予定.forEach((s) => put(s.期日, {
    t: 'due', 回次: s.回次, 種類: s.種類, 済み: s.状態 === '入金済み',
    残り: Math.max(0, s.請求 - s.入金), 請求: s.請求,
  }));
  d.約束.forEach((p) => put(p.日付, { t: 'prom', ...p }));
  d.入金.forEach((p) => put(p.日付, { t: 'paid', 金額: p.金額, 区分: p.区分 }));
  // 電話した日（日 → その日にかけた時刻の並び）
  const 電話の日 = {};
  (d.電話 || []).forEach((x) => (電話の日[x.日付] = 電話の日[x.日付] || []).push(x.時刻));

  const today = 本日();
  const first = new Date(ym.y, ym.m - 1, 1).getDay();
  const last = new Date(ym.y, ym.m, 0).getDate();
  const cells = [];
  for (let i = 0; i < first; i++) cells.push(null);
  for (let dd = 1; dd <= last; dd++) cells.push(dd);
  while (cells.length % 7) cells.push(null);

  return (
    <>
      {editCustomer && (
        <EditCustomer
          c={c}
          支払予定={d.支払予定}
          onClose={() => setEditCustomer(false)}
          onDone={() => { setEditCustomer(false); load(); onChanged && onChanged(); }}
        />
      )}

      <div className="cust-head">
        <button type="button"
                className={'pin-b pin-big' + (c.目印 ? ' on' : '')}
                title={c.目印 ? '目印を外す' : '目印を付ける'}
                onClick={目印}>★</button>
        <h2 className="cust-name">{c.氏名}</h2>
        {c.テスト && <span className="tag t-test">テスト</span>}
        <button className="btn btn-sm" onClick={() => setEditCustomer(true)}>顧客情報を編集</button>
      </div>
      {c.テスト && (
        <Note>
          動作を試すための顧客です。本物の顧客ではありません。
          入金・約束・メモを自由に試してください。設定タブから作り直せます。
        </Note>
      )}
      {/* 顧客情報。電話中に見たいものをここに並べる */}
      <div className="cust-sub">
        {c.よみ && <span>{c.よみ}</span>}
        {c.性別 && <span>{c.性別}</span>}
        {c.生年月日 && <span>{jpDate(c.生年月日)}（{年齢(c.生年月日)}歳）</span>}
        {c.電話番号 && <a href={`tel:${c.電話番号.replace(/-/g, '')}`}>{c.電話番号}</a>}
        {/* 郵便番号と住所。封書を出すとき、住所だけでは足りない。
            入れてもらった番号が無ければ、住所から逆に引いた番号を**推定として**出す */}
        {(c.住所 || c.郵便番号 || c.郵便番号推定) && (
          <span className="addr">
            {c.郵便番号 ? <b className="zip">〒{c.郵便番号}</b>
              : c.郵便番号推定 ? (
                <span className="zip zip-g"
                      title={'郵便番号が入っていないので、住所から推定しています'
                        + `（${c.郵便番号推定のもと}まで一致）。`
                        + '正しい番号は顧客情報の編集で入れてください。'}>
                  〒{c.郵便番号推定}<i>推定</i>
                </span>
              ) : null}
            {c.住所}
          </span>
        )}
        {c.車種 && <span>{c.車種}</span>}
        {c.契約日 && <span>契約 {jpDate(c.契約日)}</span>}
        {c.テナント && <span className="tag t-ten">{c.テナント}</span>}
        {c.債権譲渡会社 && <span>譲渡会社：{c.債権譲渡会社}</span>}
        {c.債権譲渡先 && <span>譲渡先：{c.債権譲渡先}</span>}
      </div>

      {/* 連帯保証人・緊急連絡先・勤務先。本人と連絡が取れないときに見るので、
          顧客情報の編集を開かなくてもここで番号を押せるようにする */}
      {['保証人', '緊急連絡先', '勤務先']
        .some((印) => c[`${印}名前`] || c[`${印}電話番号`]) && (
        <div className="kin">
          {[['連帯保証人', '保証人'], ['緊急連絡先', '緊急連絡先'],
            ['勤務先', '勤務先']].map(([見出し, 印]) => {
            const 名 = c[`${印}名前`], 電 = c[`${印}電話番号`];
            const 柄 = c[`${印}間柄`], 所 = c[`${印}住所`];
            if (!名 && !電) return null;
            return (
              <div className="kin-c" key={印}>
                <h4>{見出し}</h4>
                <div className="kin-n">
                  {名 || '（お名前なし）'}
                  {柄 && <span className="rel">{柄}</span>}
                </div>
                {電 && <a href={`tel:${電.replace(/-/g, '')}`}>{電}</a>}
                {所 && <div className="kin-a">{所}</div>}
              </div>
            );
          })}
        </div>
      )}

      {/* エンジンのフォームで届いた分割購入申込書。今の値と違う所を選んで反映する（モーダルにしない） */}
      <ApplicationPanel id={id} onChanged={() => { load(); onChanged && onChanged(); }} />

      {/* 大事な数字。スマホでも折り返して全部見えるようにする（横に流さない） */}
      <div className="strip">
        <div className="s"><b>{yen(c.月々の金額)}円</b>
          <i>月々の金額</i>
          {/* 偶数回・奇数回・初回・最終回の決まりがある方は、その中身も出す */}
          {変わり種か(c.金額の決まり) && (
            <i className="kimari-s" data-k="決まりの中身">{決まりの文(c.金額の決まり).replace(/^毎月 [^・]+・?/, '')}</i>
          )}
        </div>
        <div className="s"><b>{c.次の期日 ? jpDate(c.次の期日) : '—'}</b><i>次の支払期日</i></div>
        {/* 回次と残り回数は同じことを言っているので1つにまとめた。
            いま追いかけているのがボーナスの回なら、そう分かるように出す。
            金額が違うので、通常の回と取り違えると電話で話が食い違う */}
        <div className={'s' + (c.回の種類 === 'ボーナス' ? ' bns' : '')}>
          <b>
            {c.回の種類 === 'ボーナス'
              ? `ボーナス${c.回次}回目 / 全${c.ボーナス回数}回`
              : `${c.回次}回目 / 全${c.回数}回`}
          </b>
          <i>
            いまの回（残り {c.回の種類 === 'ボーナス' ? c.ボーナス残り : c.残り回数}回）
            {c.ボーナス回数 > 0 && c.回の種類 !== 'ボーナス'
              && ` ／ ボーナス 残${c.ボーナス残り}回`}
          </i>
        </div>
        <div className="s"><b>{yen(c.残債)}円</b><i>残債金額</i></div>
        {/* 押すと口座振替の状態を変えられる。トラブルが多いので、すぐ見えて、すぐ直せる */}
        <button className={'s dbt' + (c.引き落とし === '口座振替開始' ? ' good'
          : c.引き落とし === '口座振替停止' ? ' bad' : '')}
                onClick={() => set振替(true)}>
          <b>{振替の文(c.引き落とし, c.引き落とし日)}</b>
          <i>口座振替（押すと変えられます）</i>
        </button>
        {c.この回の入金 > 0 && (
          <div className="s bad"><b>{yen(c.この回の残り)}円</b>
            <i>この回の残り（請求 {yen(c.この回の請求)}円 / 入金 {yen(c.この回の入金)}円）</i></div>
        )}
        {c.状態 === 'エンジンストップ' && (
          <div className="s eng"><b>エンジンストップ</b>
            <i>{c.状態日 ? `${jpDate(c.状態日)} に停止。` : ''}取引は続いています（督促も請求もそのまま）</i></div>
        )}
        {c.状態 === '回収' && (
          <div className="s taken"><b>車両を引き上げ</b>
            <i>{c.状態日 ? `${jpDate(c.状態日)} に引き上げ。` : ''}督促の対象から外れています</i></div>
        )}
        {c.完済 && <div className="s good"><b>完済</b><i>お支払いは終わっています</i></div>}
      </div>

      {振替 && (
        <DebitBox c={c} onClose={() => set振替(false)}
                  onDone={() => { set振替(false); load(); onChanged && onChanged(); }} />
      )}

      {割り当て && (
        <入金の割り当て 顧客={c} 入金={割り当て}
          onClose={() => set割り当て(null)}
          onDone={() => { set割り当て(null); load(); onChanged && onChanged(); }} />
      )}

      {賞与移動 && (
        <賞与を移す 顧客={c} 回={賞与移動} 支払予定={d.支払予定}
          onClose={() => set賞与移動(null)}
          onDone={() => { set賞与移動(null); load(); onChanged && onChanged(); }} />
      )}

      {金額変更 && (
        <金額を変える 顧客={c} 回={金額変更} 支払予定={d.支払予定}
          onClose={() => set金額変更(null)}
          onDone={() => { set金額変更(null); load(); onChanged && onChanged(); }} />
      )}


      <div className="cols">
        {/* ── 左7割：月カレンダー ── */}
        <div>
          <div className="sec cal-wrap">
            {/* 月を動かす操作は見出しの右へ。カレンダーの上を1段ぶん詰める */}
            <div className="cal-top">
              <h3>入金カレンダー</h3>
              <div className="cal-bar">
                <button className="btn btn-sm" onClick={() => move(-1)}>◀ 前の月</button>
                <b className="cal-title">{ym.y}年{ym.m}月</b>
                <button className="btn btn-sm" onClick={() => move(1)}>次の月 ▶</button>
                <button className="btn btn-sm" onClick={() => move(0)}>今月</button>
              </div>
            </div>

            <div className="cal">
              <div className="cal-row cal-head">
                {WEEK.map((w, i) => (
                  <span key={w} className={'cal-w' + (i === 0 ? ' sun' : i === 6 ? ' sat' : '')}>{w}</span>
                ))}
              </div>
              {Array.from({ length: cells.length / 7 }, (_, wi) => (
                <div className="cal-row" key={wi}>
                  {cells.slice(wi * 7, wi * 7 + 7).map((dd, di) => {
                    if (!dd) return <span className="cal-c out" key={di} />;
                    const iso = isoOf(ym.y, ym.m, dd);
                    const ev = marks[iso] || [];
                    const cls = ['cal-c', di === 0 ? 'sun' : '', di === 6 ? 'sat' : '',
                      iso === today ? 'today' : '', day === iso ? 'on' : ''].filter(Boolean).join(' ');
                    const 開く = () => { setDay(iso); setEditing(null); };
                    const かけた = 電話の日[iso] || [];
                    return (
                      // 日の枠そのものも押せる（その日の約束を入れる）。
                      // 中に電話ボタンを置くので、枠はボタンではなく「押せる箱」にする
                      //（ボタンの中にボタンは入れられない）
                      <div className={cls} key={di} role="button" tabIndex={0} data-iso={iso}
                           onClick={開く}
                           onKeyDown={(e) => {
                             if (e.target !== e.currentTarget) return;
                             if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); 開く(); }
                           }}>
                        <span className="cal-top-row">
                          <span className="cal-d">{dd}</span>
                          {/* 電話。今日だけ押せる（押したときの時刻を残すため）。
                              かけた日は印が赤くなり、2回以上なら回数も出す */}
                          {iso === today ? (
                            <button type="button" data-k="電話"
                                    className={'cal-tel' + (かけた.length ? ' on' : '')}
                                    disabled={!!電話中}
                                    title={かけた.length
                                      ? `今日 ${かけた.join('・')} に電話（繋がらず）。押すともう1回残します`
                                      : '押すと「電話、繋がらず」をメモに残します'}
                                    aria-label="電話、繋がらず を残す"
                                    onClick={(e) => { e.stopPropagation(); 電話する(iso); }}>
                              <電話の絵 />{かけた.length > 1 && <i>{かけた.length}</i>}
                            </button>
                          ) : かけた.length > 0 && (
                            <span className="cal-tel on" data-k="電話の印"
                                  title={`${かけた.join('・')} に電話（繋がらず）`}>
                              <電話の絵 />{かけた.length > 1 && <i>{かけた.length}</i>}
                            </span>
                          )}
                        </span>
                        {ev.map((e, i) => e.t === 'due' ? (
                          <span key={i} className={
                            'chip ' + (e.種類 === 'ボーナス' ? 'c-bonus' : 'c-due')
                            + (e.済み ? ' done' : '')}>
                            <b>{e.種類 === 'ボーナス' ? `賞与${e.回次}回目` : `${e.回次}回目`}</b>
                            <i>{e.済み ? '済' : yen(e.残り)}</i>
                          </span>
                        ) : e.t === 'prom' ? (
                          <span key={i} className="chip c-prom">
                            <b>約束{e.時刻 ? ` ${e.時刻}` : ''}</b><i>{yen(e.金額)}</i>
                          </span>
                        ) : (
                          <span key={i} className="chip c-paid">
                            <b>入金</b><i>{yen(e.金額)}</i>
                          </span>
                        ))}
                      </div>
                    );
                  })}
                </div>
              ))}
            </div>

            <div className="legend">
              <span><i className="c-due" />支払期日（固定）</span>
              {c.ボーナス回数 > 0 && <span><i className="c-bonus" />ボーナス払い</span>}
              <span><i className="c-prom" />入金約束日</span>
              <span><i className="c-paid" />入金</span>
              <span className="lg-tel"><span className="cal-tel on"><電話の絵 /></span>電話した日</span>
              <span style={{ color: 'var(--ink-3)' }}>
                日を押すと、その日に入金約束を入れられます。
                今日の枠の受話器を押すと「電話、繋がらず」をメモに残します。
                押し間違いは、その日の枠を押すと出る欄から取り消せます。
              </span>
            </div>

            {day && (
              <DayBox
                iso={day} 顧客={c} 予定={d.支払予定} 印={marks[day] || []}
                電話={(d.電話 || []).filter((x) => x.日付 === day)}
                editing={editing} setEditing={setEditing}
                onClose={() => { setDay(null); setEditing(null); }}
                onDone={() => { setDay(null); setEditing(null); load(); onChanged && onChanged(); }}
              />
            )}
          </div>

          {/* 電話の記録。メモとは分けて持つ（メモが電話の行で埋もれないように） */}
          <TelLog 顧客id={c.id} 電話={d.電話 || []}
                  onDone={() => { load(); onChanged && onChanged(); }} />
          <CustomerMemo key={c.id} c={c} onDone={() => { load(); onChanged && onChanged(); }} />
        </div>

        {/* ── 右3割：支払いの記録 ── */}
        <div className="sec">
          {/* 見出しと同じ行の右端に、未払いの回から先をずらすボタンを置く。
              電話で「今月は払えない、来月から」と言われたその場で押せるように */}
          <div className="rec-top">
            <h3>
              支払いの記録（全{c.回数}回{c.ボーナス回数 > 0 && ` + ボーナス${c.ボーナス回数}回`}）
            </h3>
          </div>
          <p className="rec-hint">回を押すと、その回にメモを足せます。</p>
          {/* 前に入金を消したり付け替えたりしたときの、並びの崩れ。
              いまはどの操作のあとも詰め直しているので、これから崩れることはない。
              それより前に崩れた記録だけ、ここから直せるようにしてある */}
          {/* 期日そのものが壊れている。並びの崩れより先に、こちらを直す */}
          {c.期日が壊れている && (
            <Note kind="warn">
              <b>期日の並びが壊れています。</b>
              {' '}同じ月に2回ぶんが並んでいたり、回次の順と期日の順が
              食い違っています。入金済みの回が未入金に見えることがあります。
              <br />
              前に<b>入金月変更で、未払いの回を払い終えた回より前へ戻した</b>ときの
              ものです（いまは戻せないようにしてあります）。
              <br />
              <b>金額・回数・残債は変わりません。</b>
              1回目の期日はそのままで、2回目から1か月ずつに並べ直します。
              <div className="row-btn" style={{ marginTop: 8 }}>
                <button className="btn btn-sm btn-main" onClick={期日を並べ直す}>
                  期日を並べ直す
                </button>
              </div>
            </Note>
          )}
          {c.並びが崩れている && (
            <Note kind="warn">
              <b>支払いの記録の並びがずれています。</b>
              {' '}前の回が未入金のまま、あとの回にお金が入っています。
              入金を消したり、顧客を付け替えたときに起きます。
              <br />
              <b>入金の金額・件数・残債は変わりません。</b>
              どの回に充てるかだけを、古い順に並べ直します。
              <div className="row-btn" style={{ marginTop: 8 }}>
                <button className="btn btn-sm btn-main" onClick={詰め直す}>
                  古い回から順に詰め直す
                </button>
              </div>
            </Note>
          )}
          <div className="rec">
            {d.支払予定.map((s) => {
              const late = s.状態 !== '入金済み' && s.期日 < today;
              const ボ = s.種類 === 'ボーナス';
              const いま = s.回次 === c.回次 && s.種類 === (c.回の種類 || '通常');
              const 鍵 = s.種類 + s.回次;
              const 開いている = メモ欄 === 鍵;
              // 小分けの入金をまとめるのは、**その回を払い終えているとき**だけ。
              // 払い終えていなければ、いくら入っていくら足りないかを
              // 1件ずつ見せる（電話の前に必要）
              const まとめる = s.状態 === '入金済み' && s.入金明細.length >= 2;
              const まとめを開いた = !!明細を開く[鍵];
              const cls = ['rec-r', s.状態 === '入金済み' ? 'paid' : s.状態 === '一部入金' ? 'part' : '',
                late ? 'late' : '', いま ? 'now' : '', ボ ? 'bonus' : '',
                'rec-tap', 開いている ? 'open' : ''].filter(Boolean).join(' ');
              const 中身 = (
                <>
                  <span className="no">{ボ ? `賞与${s.回次}` : `${s.回次}回`}</span>
                  <span>{md(s.期日)}
                    {s.状態 === '一部入金' &&
                      <span style={{ color: 'var(--today)', marginLeft: 6, fontSize: 12 }}>
                        残 {yen(s.請求 - s.入金)}
                      </span>}
                    {late && s.状態 !== '一部入金' &&
                      <span style={{ color: 'var(--overdue)', marginLeft: 6, fontSize: 12 }}>未入金</span>}
                  </span>
                  <span className="amt">{yen(s.請求)}</span>
                </>
              );
              return (
                <div key={鍵}>
                  {/* 通常もボーナスも押せる。メモは種類と回次の両方で持っているので、
                      通常の3回目とボーナスの3回目が混ざることはない */}
                  <button type="button" className={cls}
                          onClick={() => setメモ欄((k) => (k === 鍵 ? null : 鍵))}>
                    {中身}
                  </button>
                  {/* 小分けで払われた回を、見た目だけまとめる。
                      **払い終えた回だけ**まとめる。払い終えていない回は
                      1件ずつ出す。いくら入っていくら足りないかは、
                      電話をかける前に1件ずつ見ないと話ができない。
                      台帳の中身は何も変わらない（出し方だけの話）*/}
                  {まとめる && !まとめを開いた && (
                    <button type="button" className="rec-p rec-p-tap rec-sum"
                            onClick={() => set明細を開く((o) => ({ ...o, [鍵]: true }))}>
                      <span className="rec-p-d">{md(s.入金明細[0].日付)}</span>
                      <span className="rec-p-w">
                        〜{md(s.入金明細[s.入金明細.length - 1].日付)}
                        {' '}<b>{s.入金明細.length}回</b>に分けて入金
                        <span className="rec-p-kind">ひらく</span>
                      </span>
                      <span className="rec-p-a">{yen(s.入金)}</span>
                    </button>
                  )}
                  {まとめる && まとめを開いた && (
                    <button type="button" className="rec-p rec-p-tap rec-sum"
                            onClick={() => set明細を開く((o) => ({ ...o, [鍵]: false }))}>
                      <span className="rec-p-d" />
                      <span className="rec-p-w">
                        {s.入金明細.length}回に分けて入金
                        <span className="rec-p-kind">とじる</span>
                      </span>
                      <span className="rec-p-a" />
                    </button>
                  )}

                  {/* その回に、いつ・いくら入ったか。
                      期日だけでは、遅れて払われたのかが分からない */}
                  {(まとめる && !まとめを開いた ? [] : s.入金明細).map((p, i) => (
                    /* ボーナス払いの方は、この入金を押すと割り当てを変えられる。
                       月額とボーナスをまとめて振り込まれたとき、月額の回に
                       あふれたぶんをボーナスへ回すため */
                    c.ボーナス回数 > 0 ? (
                      <button type="button" className="rec-p rec-p-tap" key={i}
                              onClick={() => set割り当て(p)}>
                        <span className="rec-p-d">{md(p.日付)}</span>
                        <span className="rec-p-w">
                          入金{p.日付 > s.期日 && <span className="rec-p-late">（期日より後）</span>}
                          <span className="rec-p-kind">{p.入金種類}</span>
                        </span>
                        <span className="rec-p-a">{yen(p.金額)}</span>
                      </button>
                    ) : (
                    <div className="rec-p" key={i}>
                      <span className="rec-p-d">{md(p.日付)}</span>
                      <span className="rec-p-w">
                        入金{p.日付 > s.期日 && <span className="rec-p-late">（期日より後）</span>}
                      </span>
                      <span className="rec-p-a">{yen(p.金額)}</span>
                    </div>
                    )
                  ))}
                  {/* ボーナスの回は、別の月へ移せる。
                      「今年の賞与は出なかったので来年へ」というときのため。
                      押す場所は、メモの欄と同じ並びにそろえた */}
                  {/* まだ入金の入っていない回だけ、そこから先の金額を変えられる。
                      入金の入った回を変えると、行き先とお金が食い違う */}
                  {開いている && (
                    <RecMemoAdd
                      顧客id={c.id} 回次={s.回次} 回の種類={s.種類}
                      移す={ボ ? () => set賞与移動(s) : null}
                      金額={s.入金 <= 0 ? () => set金額変更(s) : null}
                      onClose={() => setメモ欄(null)}
                      onDone={() => { load(); onChanged && onChanged(); }}
                    />
                  )}
                  <RecMemos
                    顧客id={c.id} 回次={s.回次} 回の種類={s.種類} メモ={s.メモ}
                    約束を開く={開く約束}
                    onDone={() => { load(); onChanged && onChanged(); }}
                  />
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </>
  );
}

// ── その回にメモを足す欄（回を押すと下に出る）───────────
// 電話を切った直後に、その回のことをその場で書き足せるようにする。
// 書いた日と時刻はサーバーが入れる（created_at）。人が入れ間違えない。
function RecMemoAdd({ 顧客id, 回次, 回の種類, 移す, 金額, onClose, onDone }) {
  const 回の名 = `${回の種類 === 'ボーナス' ? '賞与' : ''}${回次}回目`;
  const [本文, set本文] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const 足す = async () => {
    const text = 本文.trim();
    if (!text) { setErr('メモを入れてください。'); return; }
    setBusy(true); setErr('');
    try {
      await api.postCustomer({ id: 顧客id, 種類: '回メモ', 回次, 回の種類, 本文: text });
      set本文('');          // 続けて足せるように、欄は開けたまま空にする
      onDone();
    } catch (e) { setErr(e.message); }
    finally { setBusy(false); }
  };

  return (
    <div className="rec-add">
      <label>{回の名}にメモを足す</label>
      <textarea
        rows={2} value={本文} autoFocus disabled={busy}
        placeholder="電話で話したこと、約束の事情など"
        onChange={(e) => { set本文(e.target.value); setErr(''); }}
        onKeyDown={(e) => {
          // 文章なので Enter は改行。送るのは Ctrl/⌘ + Enter
          if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); 足す(); }
          if (e.key === 'Escape') onClose();
        }}
      />
      <div className="rec-add-b">
        <button className="btn btn-sm btn-main" onClick={足す} disabled={busy}>
          {busy ? '足しています…' : 'メモを足す'}
        </button>
        <button className="btn btn-sm" onClick={onClose} disabled={busy}>閉じる</button>
        {移す && (
          <button className="btn btn-sm rec-move" onClick={移す} disabled={busy}>
            この賞与を別の月へ移す
          </button>
        )}
        {金額 && (
          <button className="btn btn-sm rec-amt" onClick={金額} disabled={busy}>
            この回から先の金額を変える
          </button>
        )}
        <span className="hint">書いた日と時刻も一緒に残ります。</span>
      </div>
      <Err>{err}</Err>
    </div>
  );
}

// ── 日を押したときの欄 ─────────────────────────
// ── 回ごとのメモ（支払いの記録の各回の下）─────────────
// 新しい順に3件まで出し、それより古いものは折りたたむ。
// 入金約束を入れたときなどに自動で足され、あとから編集・削除できる。
function RecMemos({ 顧客id, 回次, 回の種類, メモ, 約束を開く, onDone }) {
  const 回の名 = `${回の種類 === 'ボーナス' ? '賞与' : ''}${回次}回目`;
  const [開く, set開く] = useState(false);
  const [編集, set編集] = useState(null);   // {id, 本文}
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  if (!メモ || !メモ.length) return null;
  const 手前 = メモ.slice(0, 3);
  const 残り = メモ.slice(3);

  const save = async () => {
    const text = String(編集.本文 || '').trim();
    if (!text) { setErr('メモを入れてください。'); return; }
    setBusy(true); setErr('');
    try {
      await api.postCustomer({ id: 顧客id, 種類: '回メモ変更', メモid: 編集.id, 本文: text });
      set編集(null); onDone();
    } catch (e) { setErr(e.message); }
    finally { setBusy(false); }
  };

  const remove = async (m) => {
    if (!confirm(`${回の名}のメモを削除します。\n\n${m.本文}\n\nよろしいですか。`)) return;
    setBusy(true); setErr('');
    try { await api.postCustomer({ id: 顧客id, 種類: '回メモ削除', メモid: m.id }); onDone(); }
    catch (e) { setErr(e.message); }
    finally { setBusy(false); }
  };

  const 一件 = (m) => (
    編集 && 編集.id === m.id ? (
      <div className="rec-m editing" key={m.id}>
        <input
          value={編集.本文} autoFocus disabled={busy}
          onChange={(e) => set編集((o) => ({ ...o, 本文: e.target.value }))}
          onKeyDown={(e) => { if (e.key === 'Enter') save(); if (e.key === 'Escape') set編集(null); }}
        />
        <div className="rec-m-btn">
          <button className="btn btn-sm btn-main" onClick={save} disabled={busy}>保存</button>
          <button className="btn btn-sm" onClick={() => set編集(null)} disabled={busy}>キャンセル</button>
        </div>
      </div>
    ) : (
      <div className="rec-m" key={m.id}>
        <span className="rec-m-t">{m.本文}</span>
        {/* 書いた日と時刻。「08/07 09:12」（年は同じ画面に何度も出るので落とす） */}
        <span className="rec-m-d">{String(m.日時 || '').slice(5)}</span>
        <div className="rec-m-btn">
          {m.約束id ? (
            // これは約束の写し。ここの文だけ直しても約束は変わらないので、
            // 文は直させず、カレンダーの約束そのものを開く
            <button className="btn btn-sm" onClick={() => 約束を開く(m)}>約束を変更</button>
          ) : (
            <>
              <button className="btn btn-sm"
                      onClick={() => set編集({ id: m.id, 本文: m.本文 })}>編集</button>
              <button className="btn btn-sm btn-danger"
                      onClick={() => remove(m)} disabled={busy}>削除</button>
            </>
          )}
        </div>
      </div>
    )
  );

  return (
    <div className="rec-ms">
      {手前.map(一件)}
      {残り.length > 0 && (
        開く ? (
          <>
            {残り.map(一件)}
            <button className="rec-m-more" onClick={() => set開く(false)}>古いメモを隠す</button>
          </>
        ) : (
          <button className="rec-m-more" onClick={() => set開く(true)}>
            古いメモ {残り.length}件を表示
          </button>
        )
      )}
      <Err>{err}</Err>
    </div>
  );
}

// ── 顧客情報の編集 ────────────────────────────
// 月々の金額・支払回数・毎月の支払日・開始月はここでは変えられない。
// 変えると支払予定を作り直すことになり、すでに充てた入金の行き先が消えるため。
// ── 口座振替（自動引き落とし）の状態を変える ──────────────
// 電話中に「引き落としの手続きはどうなっていますか」と聞かれる。
// トラブルが多いので、4つから選ぶだけ・押した数だけで終わるようにする。
const 振替の並び = [
  { 値: '未申込', 説明: 'まだ申し込んでいない', 日: false },
  { 値: '口座振替申込', 説明: '申し込んだ日', 日: true },
  { 値: '口座振替開始', 説明: '引き落としが始まる日', 日: true },
  { 値: '口座振替停止', 説明: '引き落としを止めた', 日: false },
];

function DebitBox({ c, onClose, onDone }) {
  const [状態, set状態] = useState(c.引き落とし || '未申込');
  // 日はいつも既定で当日。前に入れた日があればそれを出す
  const [日, set日] = useState(c.引き落とし日 || 本日());
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const 日が要る = 振替の並び.find((x) => x.値 === 状態).日;

  const save = async () => {
    setBusy(true); setErr('');
    try {
      await api.patchCustomer({ id: c.id, 引き落とし: 状態, 引き落とし日: 日が要る ? 日 : null });
      onDone();
    } catch (e) { setErr(e.message); setBusy(false); }
  };

  return (
    <Modal
      title="口座振替（自動引き落とし）"
      onClose={onClose}
      foot={
        <>
          <button className="btn" onClick={onClose}>キャンセル</button>
          <div className="right">
            <button className="btn btn-main" onClick={save} disabled={busy}>
              {busy ? '保存しています…' : '保存する'}
            </button>
          </div>
        </>
      }
    >
      <div className="dbt-pick">
        {振替の並び.map((x) => (
          <button
            key={x.値}
            className={'dbt-o' + (状態 === x.値 ? ' on' : '')}
            onClick={() => set状態(x.値)}
          >
            <b>{x.値}</b>
            <i>{x.説明}</i>
          </button>
        ))}
      </div>
      {/* 日付の欄は、スマホなら端末のホイール、パソコンなら年/月/日 の直接入力になる */}
      {日が要る && (
        <Text label={状態 === '口座振替申込' ? '申し込んだ日' : '引き落としが始まる日'}
              type="date" value={日} onChange={set日}
              hint="はじめは今日の日付が入っています" />
      )}
      <Note>
        いま：<b>{振替の文(c.引き落とし, c.引き落とし日)}</b>
        {状態 !== c.引き落とし && <> → 変更後：<b>{振替の文(状態, 日が要る ? 日 : null)}</b></>}
      </Note>
      <Err>{err}</Err>
    </Modal>
  );
}

// この振り込みを、月額とボーナスのどちらへ充てるか。
//
// 月々のぶんと賞与のぶんを、1回でまとめて振り込む方がいる。
// 取り込むときに「月額」のままにしていると、あふれたぶんが次の月額の回へ
// 入ってしまい、ボーナスがいつまでも未払いで残る。
// 支払いの記録でその入金を押して、ここから直す。
function 入金の割り当て({ 顧客, 入金, onClose, onDone }) {
  const [種類, set種類] = useState(入金.入金種類 || '月額');
  const [メモ, setメモ] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  const 説明 = {
    月額: '月額の回にだけ、古い順に充てます。',
    ボーナス: 'ボーナスの回にだけ充てます。月額の回には入りません。',
    '月額＋ボーナス': 'ボーナスの回を1回ぶん先に埋めて、残りを月額の回へ充てます。',
  };

  const save = async () => {
    setBusy(true); setErr('');
    try {
      await api.reassign(顧客.id, [{ 入金id: 入金.入金id, 入金種類: 種類 }], メモ);
      onDone();
    } catch (e) { setErr(e.message); setBusy(false); }
  };

  return (
    <Modal
      title="この入金の割り当て"
      onClose={onClose}
      foot={
        <>
          <button className="btn" onClick={onClose} disabled={busy}>キャンセル</button>
          <div className="right">
            <button className="btn btn-main" onClick={save}
                    disabled={busy || 種類 === (入金.入金種類 || '月額')}>
              {busy ? '直しています…' : '割り当てを変える'}
            </button>
          </div>
        </>
      }
    >
      <Note>
        <b>{ymd(入金.日付)} の振り込み {yen(入金.入金の総額)}円</b>
        {入金.入金の総額 !== 入金.金額 && (
          <>（この回に入っているのは {yen(入金.金額)}円）</>
        )}
        。いまは<b>{入金.入金種類}</b>として充てています。
        <br />
        <b>入金の金額・件数・残債は変わりません。</b>どの回に充てるかだけが変わります。
      </Note>

      <Select label="入金種類" value={種類} onChange={set種類}
              options={[{ value: '月額', label: `月額（月々 ${yen(顧客.月々の金額)}円）` },
                        { value: 'ボーナス',
                          label: `ボーナス（1回 ${yen(顧客.ボーナス金額 || 0)}円）` },
                        { value: '月額＋ボーナス', label: '月額＋ボーナス（分けて充てる）' }]}
              hint={説明[種類]} />

      {種類 !== (入金.入金種類 || '月額') && (
        <Note kind="warn">
          <b>{入金.入金種類} → {種類}</b> に変えます。
          このあと、この方のお金を古い回から順に詰め直します。
        </Note>
      )}

      <Text label="直した理由（任意）" value={メモ} onChange={setメモ}
            placeholder="例：本人に確認したところ、月額と賞与をまとめて振り込んだ"
            hint="記録に残ります" />
      <Err>{err}</Err>
    </Modal>
  );
}

// ボーナスの回を、別の月へ移す。
//
// 「今年の賞与は出なかったので、来年の7月に回したい」というときに使う。
// 金額も回数も変わらない。その1回の期日だけを動かす。
// 動かしたあとは、賞与の番号を期日の古い順に振り直す。
function 賞与を移す({ 顧客, 回, 支払予定, onClose, onDone }) {
  const [月, set月] = useState(回.期日.slice(0, 7));
  const [メモ, setメモ] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  // 契約の初回より前へは戻せない。後ろは止めない
  //（「今年の賞与が出なかったので来年へ」は最終回を越えることがある）
  const 通常 = 支払予定.filter((s) => s.種類 === '通常');
  const 初 = 通常.length ? 通常[0].期日 : null;
  const 終 = 通常.length ? 通常[通常.length - 1].期日 : null;

  const 新しい期日 = (() => {
    if (!/^\d{4}-\d{2}$/.test(月)) return '';
    const 日 = Number(回.期日.slice(8, 10));
    const [y, m] = 月.split('-').map(Number);
    return isoOf(y, m, Math.min(日, new Date(y, m, 0).getDate()));
  })();
  const 変わる = 新しい期日 && 新しい期日 !== 回.期日;
  const 外 = 新しい期日 && 初 && 新しい期日 < 初;          // 初回より前は断る
  const 後ろ = 新しい期日 && 終 && 新しい期日 > 終 && !外;  // 最終回より後（断らない）

  const save = async () => {
    setBusy(true); setErr('');
    try {
      await api.postCustomer({ id: 顧客.id, 種類: '賞与の移動',
        回次: 回.回次, 新しい月: 月, メモ });
      onDone();
    } catch (e) { setErr(e.message); setBusy(false); }
  };

  return (
    <Modal
      title={`賞与${回.回次} を別の月へ移す`}
      onClose={onClose}
      foot={
        <>
          <button className="btn" onClick={onClose} disabled={busy}>キャンセル</button>
          <div className="right">
            <button className="btn btn-main" onClick={save} disabled={busy || !変わる || !!外}>
              {busy ? '移しています…' : '移す'}
            </button>
          </div>
        </>
      }
    >
      <Note>
        <b>賞与{回.回次}（{ymd(回.期日)}・{yen(回.請求)}円）</b>を、別の月へ移します。
        <br />
        <b>金額も回数も変わりません。</b>この1回の期日だけが動きます。
        {回.入金 > 0 && (
          <>
            <br />
            <b>この回にはすでに {yen(回.入金)}円 入っています。</b>
            入金はそのまま付いていきます。
          </>
        )}
      </Note>

      <Text label="移す先の年月" type="month" value={月} onChange={set月}
            hint={`日はいまのまま（${回.期日.slice(8, 10)}日）です。`
              + 'その月に無い日は末日にします'} />

      {外 && (
        <Note kind="warn">
          <b>契約の初回（{初 && ymd(初)}）より前へは移せません。</b>
          {' '}まだ始まっていない月には置けません。
        </Note>
      )}

      {変わる && !外 && (
        <Note kind="warn">
          {ymd(回.期日)} → <b>{ymd(新しい期日)}</b> に移します。
          <br />
          移したあと、賞与の番号は期日の古い順に振り直します。
          {後ろ && (
            <>
              <br />
              <b>契約の最終回（{ymd(終)}）より後になります。</b>
              {' '}金額は変わりません。この回だけが後ろに残ります。
            </>
          )}
        </Note>
      )}

      <Text label="移す理由（任意）" value={メモ} onChange={setメモ}
            placeholder="例：今年は賞与が出ないため、来年へ"
            hint="記録に残ります" />
      <Err>{err}</Err>
    </Modal>
  );
}

// ── その回から先の金額を変える ────────────────────
//
// 「来月から月々の額を下げて払う」と決め直したときに使う。
// 顧客情報の編集では月々の金額を変えられない。変えると支払予定を
// まるごと作り直すことになり、すでに充てた入金の行き先が消えるため。
// ここは作り直さない。**まだ入金の入っていない回の金額だけ**を書き換える。
// 払い終えた回は1円も動かない。
function 金額を変える({ 顧客, 回, 支払予定, onClose, onDone }) {
  const [額, set額] = useState(回.請求);
  const [メモ, setメモ] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const ボ = 回.種類 === 'ボーナス';
  const 名 = ボ ? `賞与${回.回次}` : `${回.回次}回目`;

  // 変わるのは、同じ種類の・この回から先の・入金の入っていない回だけ
  const 先 = (支払予定 || []).filter((s) => s.種類 === 回.種類 && s.回次 >= 回.回次);
  const 変える = 先.filter((s) => s.入金 <= 0);
  const 飛ばす = 先.length - 変える.length;
  const 新しい額 = Number(額) || 0;
  const 変わる = 新しい額 > 0 && 新しい額 !== 回.請求;
  // 支払総額がいくらになるか。押す前に見せる
  const いまの総額 = (支払予定 || []).reduce((a, s) => a + s.請求, 0);
  const 新しい総額 = いまの総額 + 変える.reduce((a, s) => a + (新しい額 - s.請求), 0);
  const 入金合計 = (支払予定 || []).reduce((a, s) => a + s.入金, 0);

  const save = async () => {
    setBusy(true); setErr('');
    try {
      await api.postCustomer({ id: 顧客.id, 種類: '金額変更',
        回次: 回.回次, 回の種類: 回.種類, 新しい金額: 新しい額, メモ });
      onDone();
    } catch (e) { setErr(e.message); setBusy(false); }
  };

  return (
    <Modal
      title={`${名}から先の金額を変える`}
      onClose={onClose}
      foot={
        <>
          <button className="btn" onClick={onClose} disabled={busy}>キャンセル</button>
          <div className="right">
            <button className="btn btn-main" onClick={save}
                    disabled={busy || !変わる || !メモ.trim()}>
              {busy ? '変えています…' : '変更する'}
            </button>
          </div>
        </>
      }
    >
      <Note>
        <b>{名}（{ymd(回.期日)}）から先の {変える.length}回</b>を、
        まとめて同じ金額にします。
        <br />
        <b>払い終えた回は1円も動きません。</b>期日も回数も変わりません。
        {ボ
          ? ' 通常の回には影響しません。'
          : 顧客.ボーナス回数 > 0 ? ' ボーナスの回には影響しません。' : ''}
      </Note>

      <Money label="新しい金額（1回あたり）" value={額} onChange={set額}
             placeholder={String(回.請求)}
             hint={`いまは ${yen(回.請求)}円です`} />

      {変わる && (
        <Note kind="warn">
          <b>{yen(回.請求)}円 → {yen(新しい額)}円</b>（
          {新しい額 > 回.請求
            ? `1回あたり ${yen(新しい額 - 回.請求)}円 増える`
            : `1回あたり ${yen(回.請求 - 新しい額)}円 減る`}）。
          <br />
          支払総額は <b>{yen(いまの総額)}円 → {yen(新しい総額)}円</b>、
          残債は <b>{yen(Math.max(0, いまの総額 - 入金合計))}円 →{' '}
          {yen(Math.max(0, 新しい総額 - 入金合計))}円</b> になります。
          {飛ばす > 0 && (
            <>
              <br />
              <b>入金の入っている{飛ばす}回は、そのままにします。</b>
            </>
          )}
        </Note>
      )}

      <Text label="変更の理由（必ず書いてください）" value={メモ} onChange={setメモ}
            placeholder="例：収入が減ったため、来月から2万円に下げると本人と合意"
            hint="支払いの記録にも残り、あとから誰でも読めます" />
      <Err>{err}</Err>
    </Modal>
  );
}

// 賞与の期日を並べる。
//
// 回数を渡さなければ、契約の期間（初回〜最終回）に入るぶんだけ。
// 回数を渡したときは、契約の最終回より後になっても、その回数ぶん作る。
// 賞与は払う約束をしたお金。入る月が足りないからと落とすと、
// 台帳から債権が消えてしまう。期日が後ろにずれるだけで、金額は変わらない。
// 押す前にその場で数えて見せる。数え方は api/_lib.js の bonusDues と同じ。
function 作れる賞与(c, 月ら, 日, 開始月, 回数) {
  const 月数 = (iso) => {
    const [y, m] = iso.split('-').map(Number);
    return y * 12 + (m - 1);
  };
  const 末日 = (y, m) => new Date(y, m, 0).getDate();
  if (!c.開始日 || !月ら.length || !日) return [];
  const 初回 = c.開始日;
  const 始 = 月数(初回);
  const 終 = 始 + (c.回数 - 1);
  const [ly, lm] = [Math.floor(終 / 12), (終 % 12) + 1];
  const 最終 = isoOf(ly, lm, Math.min(c.支払日 || 27, 末日(ly, lm)));
  const 下限 = 開始月 && 開始月 > 初回.slice(0, 7) ? `${開始月}-01` : 初回;
  const n = Number(回数) || 0;
  // サーバー（_lib.js の bonusDues）と同じ数え方。
  // 回数を決めたときは、契約の最終回より後になっても作る
  const 果て = n > 0 ? 終 + 12 * 30 : 終;
  const out = [];
  for (let t = 始; t <= 果て; t++) {
    const y = Math.floor(t / 12), m = (t % 12) + 1;
    if (!月ら.includes(m)) continue;
    const d = isoOf(y, m, Math.min(日, 末日(y, m)));
    if (d < 下限) continue;
    if (n <= 0 && d > 最終) continue;
    out.push(d);
    if (n > 0 && out.length >= n) break;
  }
  return out;
}

function EditCustomer({ c, 支払予定, onClose, onDone }) {
  // 未払いの回から先をずらす欄も、ここに置く。
  // いちばん古い未払いの回が、ずらす起点になる
  const 未払い = (支払予定 || []).filter((s) => s.状態 !== '入金済み');
  const 基準 = 未払い[0] || null;
  const [v, setV] = useState({
    名前: c.氏名, よみ: c.よみ, 性別: c.性別, 生年月日: c.生年月日 || '',
    郵便番号: c.郵便番号 || '',
    住所: c.住所, 電話番号: c.電話番号, 契約日: c.契約日 || '', 車種: c.車種,
    保証人名前: c.保証人名前 || '', 保証人住所: c.保証人住所 || '',
    保証人電話番号: c.保証人電話番号 || '', 保証人間柄: c.保証人間柄 || '',
    緊急連絡先名前: c.緊急連絡先名前 || '', 緊急連絡先住所: c.緊急連絡先住所 || '',
    緊急連絡先電話番号: c.緊急連絡先電話番号 || '',
    緊急連絡先間柄: c.緊急連絡先間柄 || '',
    勤務先名前: c.勤務先名前 || '', 勤務先住所: c.勤務先住所 || '',
    勤務先電話番号: c.勤務先電話番号 || '',
    債権譲渡会社: c.債権譲渡会社id ? String(c.債権譲渡会社id) : '',
    債権譲渡先: c.債権譲渡先id ? String(c.債権譲渡先id) : '',
    テナント: c.テナントid ? String(c.テナントid) : '',
    状態: c.状態 || '通常', 状態日: c.状態日 || 本日(),
    ボーナス月: c.ボーナス月 || [], ボーナス日: c.ボーナス日 || 27,
    ボーナス金額: c.ボーナス金額 || '', ボーナス開始月: c.ボーナス開始月 || '',
    // 空（全部）ではなく、いま実際にある回数を入れておく。
    // 「何回あるのか」がひと目で分かるようにするため
    ボーナス回数: c.ボーナス回数の指定 || c.ボーナス回数 || '',
    開始月: (c.開始日 || '').slice(0, 7), 支払日: c.支払日 || 27,
    // 入金月の変更。はじめはいまの先頭の月を入れておく（変えなければ何も起きない）
    入金月: 基準 ? 基準.期日.slice(0, 7) : '', 入金月の理由: '',
    // 支払い金額の決まり。いまの決まりを入れておく（変えなければ何も起きない）
    決まり基本: (c.金額の決まり && c.金額の決まり.基本) || c.月々の金額 || '',
    偶数回: (c.金額の決まり && c.金額の決まり.偶数回) || '',
    奇数回: (c.金額の決まり && c.金額の決まり.奇数回) || '',
    初回: (c.金額の決まり && c.金額の決まり.初回) || '',
    最終回: (c.金額の決まり && c.金額の決まり.最終回) || '',
    決まりの理由: '',
  });
  const [companies, setCompanies] = useState([]);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k) => (val) => setV((o) => ({ ...o, [k]: val }));

  // 契約の期間に何回入るか（回数の指定を当てる前）と、実際に作られる回数
  const 引数 = [c, v.ボーナス月, Number(v.ボーナス日) || 0, v.ボーナス開始月];
  const 入る数 = 作れる賞与(...引数).length;        // 契約の期間に収まる数
  const 指定 = v.ボーナス回数 === '' ? 0 : Number(v.ボーナス回数) || 0;
  const 期日ら = 作れる賞与(...引数, 指定);          // 実際に作る回の期日
  const できる数 = 期日ら.length;
  // 契約の最終回より後になる回。作らないのではなく、いつになるかを見せる
  const はみ出す = 指定 > 入る数 ? 期日ら.slice(入る数) : [];

  // 入金月を何か月ずらすか。日はそのままなので、月の差だけを見る
  const ずれ = (() => {
    if (!基準 || !/^\d{4}-\d{2}$/.test(v.入金月)) return null;
    const [by, bm] = 基準.期日.split('-').map(Number);
    const [ny, nm] = v.入金月.split('-').map(Number);
    return (ny * 12 + nm) - (by * 12 + bm);
  })();
  const 新しい期日 = (() => {
    if (!基準 || !ずれ) return '';
    const [y, m, dd] = 基準.期日.split('-').map(Number);
    const t = y * 12 + (m - 1) + ずれ;
    const y2 = Math.floor(t / 12), m2 = (t % 12) + 1;
    return isoOf(y2, m2, Math.min(dd, new Date(y2, m2, 0).getDate()));
  })();

  useEffect(() => { api.companies().then((d) => setCompanies(d.会社)).catch(() => {}); }, []);
  const opts = companies.map((x) => ({ value: String(x.id), label: x.名前 }));

  // 支払い金額の決まりが変わったか。変わったなら、未払いの回だけを書き換える
  const 今の決まり = c.金額の決まり || { 基本: c.月々の金額 };
  const 新しい決まり = 決まりにする(v.決まり基本, v);
  const 決まりが変わった = ['基本', '偶数回', '奇数回', '初回', '最終回']
    .some((k) => (今の決まり[k] || null) !== (新しい決まり[k] || null));
  const 通常の回 = (支払予定 || []).filter((s) => s.種類 === '通常');
  // 入金のある回は変わらないので、いまの額のまま見せる
  const 払った回 = {};
  通常の回.forEach((s) => { if (s.入金 > 0) 払った回[s.回次] = s.請求; });
  const 開始を動かす = v.開始月 !== (c.開始日 || '').slice(0, 7)
    || Number(v.支払日) !== Number(c.支払日);

  const save = async () => {
    // 入金月を動かすなら、理由は必ず書いてもらう。
    // なぜ動かしたのかが分からないと、電話口でお客様と話が食い違う
    if (ずれ && !v.入金月の理由.trim()) {
      setErr('入金月を変えるときは、変更の理由を書いてください。');
      return;
    }
    if (決まりが変わった && !v.決まりの理由.trim()) {
      setErr('金額の決まりを変えるときは、変更の理由を書いてください。');
      return;
    }
    if (決まりが変わった && !(Number(v.決まり基本) > 0)) {
      setErr('毎月の金額を入れてください。');
      return;
    }
    setBusy(true); setErr('');
    try {
      const { 入金月, 入金月の理由, 決まり基本, 偶数回, 奇数回, 初回, 最終回, 決まりの理由,
              ...顧客 } = v;
      await api.patchCustomer({ id: c.id, ...顧客 });
      // 顧客情報を先に直してから、未払いの回をずらす。
      // 開始月も一緒に変えたときは、直したあとの期日から数える
      if (ずれ) {
        await api.postCustomer({ id: c.id, 種類: '入金月変更',
          新しい月: 入金月, メモ: 入金月の理由 });
      }
      // 金額の決まりは最後に当てる。期日を動かしたあとの月で、偶数・奇数を数えるため
      if (決まりが変わった) {
        await api.postCustomer({ id: c.id, 種類: '金額の決まり', 基本: 決まり基本,
          偶数回, 奇数回, 初回, 最終回, メモ: 決まりの理由 });
      }
      onDone();
    } catch (e) { setErr(e.message); setBusy(false); }
  };

  return (
    <Modal
      title="顧客情報の編集"
      onClose={onClose}
      foot={
        <>
          <button className="btn" onClick={onClose}>キャンセル</button>
          <div className="right">
            <button className="btn btn-main" onClick={save} disabled={busy}>
              {busy ? '保存しています…' : '保存する'}
            </button>
          </div>
        </>
      }
    >
      {/* 取引の状態をいちばん上に置く。電話を受けてまず確かめるのがここで、
          取り違えると引き上げ済みの方へ督促の電話をかけてしまう。
          何が起きるかを、それぞれの札に書いておく */}
      <div className="f">
        <label>取引の状態</label>
        <div className="dbt-pick">
          <button className={'dbt-o' + (v.状態 === '通常' ? ' on' : '')}
                  onClick={() => set('状態')('通常')}>
            <b>通常</b><i>ふだんどおり請求します</i>
          </button>
          <button className={'dbt-o stop' + (v.状態 === 'エンジンストップ' ? ' on' : '')}
                  onClick={() => set('状態')('エンジンストップ')}>
            <b>エンジンストップ</b><i>車は止めますが、取引は続きます</i>
          </button>
          <button className={'dbt-o taken' + (v.状態 === '回収' ? ' on' : '')}
                  onClick={() => set('状態')('回収')}>
            <b>車両引き上げ</b><i>ここで終わり。督促も請求もしません</i>
          </button>
        </div>
      </div>
      {v.状態 === 'エンジンストップ' && (
        <>
          <Text label="止めた日" type="date" value={v.状態日} onChange={set('状態日')} />
          <Note kind="warn">
            <b>取引は続きます。</b>未入金タブにもダッシュボードにも、これまでどおり出ます。
            督促も請求もそのままです。
            <br />
            顧客一覧では<b>目印の下に「エンジンストップ」の欄</b>が出て、
            この方が並びます。もとに戻すときは「通常」を選び直してください。
          </Note>
        </>
      )}
      {v.状態 === '回収' && (
        <>
          <Text label="引き上げた日" type="date" value={v.状態日} onChange={set('状態日')} />
          <Note kind="warn">
            引き上げにすると、この方は<b>未入金タブに出なくなり</b>、督促の対象から外れます。
            顧客一覧では背景が薄いグレーになり、<b>完済/引き上げタブ</b>に並びます。
            もとに戻すときは「通常」を選び直してください。
          </Note>
        </>
      )}

      <div className="grid2">
        <Text label="名前" value={v.名前} onChange={set('名前')} />
        <Text label="よみ（カナ）" value={v.よみ} onChange={set('よみ')}
              placeholder="ヤマダ タロウ" hint="あいうえお順と、CSVの振込人名の照合に使います" />
      </div>
      <div className="grid3">
        <Select label="性別" value={v.性別} onChange={set('性別')} placeholder="選択しない"
                options={[{ value: '男性', label: '男性' }, { value: '女性', label: '女性' },
                          { value: 'その他', label: 'その他' }]} />
        <Text label="生年月日" type="date" value={v.生年月日} onChange={set('生年月日')} />
        <Text label="電話番号" value={v.電話番号} onChange={set('電話番号')} />
      </div>
      {/* 郵便番号は住所の左。封書の宛名を書く順と同じにしておく。
          空のままでもよい。空なら住所から逆に引いた番号が顧客情報に出る */}
      <div className="grid-zip">
        <Text label="郵便番号" value={v.郵便番号} onChange={set('郵便番号')}
              placeholder="123-4567" inputMode="numeric" />
        <Text label="住所" value={v.住所} onChange={set('住所')} />
      </div>
      {/* 説明は欄の中ではなく、下に1行で置く。
          郵便番号の欄は狭いので、中に入れると3行に折り返して読めない */}
      <div className="zip-hint">
        {!v.郵便番号 && c.郵便番号推定 ? (
          <>
            郵便番号が空なので、住所から <b>〒{c.郵便番号推定}</b> と推定して顧客情報に出しています。
            <button type="button" className="zip-take"
                    onClick={() => set('郵便番号')(c.郵便番号推定)}>この番号を入れる</button>
          </>
        ) : '郵便番号は空のままでもかまいません。空なら住所から推定して顧客情報に出します。'}
      </div>
      <div className="grid2">
        <Text label="契約日" type="date" value={v.契約日} onChange={set('契約日')} />
        <Text label="車種" value={v.車種} onChange={set('車種')} />
      </div>
      {/* 本人と連絡が取れないときに頼る相手。新規登録と同じ並びにそろえる */}
      <ContactFields 見出し="連帯保証人" 印="保証人" v={v} set={set} />
      <ContactFields 見出し="緊急連絡先" 印="緊急連絡先" v={v} set={set} />
      {/* 本人の勤務先。自宅の電話に出ないときに頼る先。
          間柄は出さない。本人の勤め先なので、間柄という考え方が無い */}
      <ContactFields 見出し="勤務先" 印="勤務先" v={v} set={set} 間柄なし
                     名前のラベル="勤務先名" 名前の例="株式会社◯◯"
                     電話の例="092-000-0000" />
      {/* 支払いの始まり。登録のときに間違えると、期日がまるごとずれる。
          期日を動かすだけで、入金の行き先は動かさない */}
      <div className="grid2">
        <Text label="支払い開始月" type="month" value={v.開始月} onChange={set('開始月')} />
        <Text label="毎月の支払日" type="number" min="1" max="31"
              value={v.支払日} onChange={(x) => set('支払日')(Number(x) || '')}
              hint="その月に無い日は末日にします" />
      </div>
      {/* 未払いの回から先だけをずらす。上の開始月は全部の回を動かすので、
          取り違えないよう、すぐ下に並べて置く。
          別の画面へ飛ばすと、直したい欄が2か所に分かれて分かりにくい */}
      {!c.完済 && 基準 && (
        <div className="sect">
          <h4>入金月の変更</h4>
          <p className="sect-note">
            払えなくなって仕切り直すときは、こちら。
            <b>未払いの{未払い.length}回だけ</b>をずらします（上の開始月は<b>全{c.回数}回</b>）。
            いまの先頭は
            {基準.種類 === 'ボーナス' ? ` 賞与${基準.回次}` : ` ${基準.回次}回目`}・
            {ymd(基準.期日)} です。
          </p>
          <div className="grid2">
            <Text label="新しい入金月" type="month" value={v.入金月}
                  onChange={set('入金月')}
                  hint="日はいまのままです。その月に無い日は末日にします" />
            <Text label="変更の理由（変えるなら必ず）" value={v.入金月の理由}
                  onChange={set('入金月の理由')}
                  placeholder="例：入院のため、11月から再開すると本人と合意"
                  hint="支払いの記録にも残り、あとから誰でも読めます" />
          </div>
          {ずれ !== null && ずれ !== 0 && (
            <Note kind="warn">
              {ymd(基準.期日)} → <b>{ymd(新しい期日)}</b>（
              {ずれ > 0 ? `${ずれ}か月あと` : `${-ずれ}か月まえ`}）。
              未払いの <b>{未払い.length}回</b>が、そろって同じだけずれます。
              <br />
              <b>払い終えた回は動きません。入金の行き先も動きません。</b>
              金額・回数・残債も変わりません。
            </Note>
          )}
        </div>
      )}

      {(v.開始月 !== (c.開始日 || '').slice(0, 7) || Number(v.支払日) !== Number(c.支払日)) && (
        <Note kind="warn">
          <b>全{c.回数}回の期日が、まとめてずれます。</b>
          {v.開始月 && <> 1回目は <b>{v.開始月}-{String(v.支払日).padStart(2, '0')}</b> になります。</>}
          <br />
          <b>入金は動きません。</b>どの回にいくら入っているかはそのままで、
          期日だけを直します。金額・回数・残債も変わりません。
        </Note>
      )}

      {/* 支払い金額の決まり。偶数回はA・奇数回はB・最終回はC のように決め直す。
          まだ入金の無い月額の回だけを書き換える */}
      {!c.完済 && (
        <div className="sect" data-k="金額の決まりの欄">
          <h4>支払い金額の決まり</h4>
          <p className="sect-note">
            変えると、<b>まだ入金の無い月額の回だけ</b>を新しい決まりで書き換えます。
            払い終えた回と、一部入っている回は動きません。
          </p>
          <div className="grid2">
            <Money label="毎月の金額" value={v.決まり基本} onChange={set('決まり基本')} />
            <Text label="変更の理由（変えるなら必ず）" value={v.決まりの理由}
                  onChange={set('決まりの理由')}
                  placeholder="例：偶数回は賞与の都合で多めに払うと本人と合意"
                  hint="支払いの記録にも残ります" />
          </div>
          <KimariFields v={v} set={set} 基本={Number(v.決まり基本) || 0} 回数={c.回数}
                        開始月={v.開始月} 支払日={v.支払日} 払った={払った回}
                        期日ら={開始を動かす ? null : 通常の回.map((s) => s.期日)} />
          {決まりが変わった && (
            <Note kind="warn">
              <b>{決まりの文(今の決まり)}</b> → <b>{決まりの文(新しい決まり)}</b> に変えます。
              入金のある{Object.keys(払った回).length}回は動きません。
            </Note>
          )}
        </div>
      )}

      <TenantSelect value={v.テナント} onChange={set('テナント')} />
      <div className="grid2">
        <Select label="債権譲渡会社" value={v.債権譲渡会社} onChange={set('債権譲渡会社')}
                placeholder={opts.length ? '選択しない' : '設定タブで登録してください'}
                options={opts} disabled={!opts.length} />
        <Select label="債権譲渡先" value={v.債権譲渡先} onChange={set('債権譲渡先')}
                placeholder={opts.length ? '選択しない' : '設定タブで登録してください'}
                options={opts} disabled={!opts.length} />
      </div>
      {/* ボーナス払い。月は複数選べる。日と金額は共通。
          予定は追加されるだけで、通常の回には影響しない */}
      <div className="f">
        <label>ボーナス払い（払う月を押して選びます。何月でも選べます）</label>
        <div className="mon-pick">
          {Array.from({ length: 12 }, (_, i) => i + 1).map((m) => (
            <button
              key={m}
              className={'mon' + (v.ボーナス月.includes(m) ? ' on' : '')}
              onClick={() => set('ボーナス月')(v.ボーナス月.includes(m)
                ? v.ボーナス月.filter((x) => x !== m)
                : [...v.ボーナス月, m].sort((a, b) => a - b))}
            >{m}月</button>
          ))}
        </div>
      </div>
      {v.ボーナス月.length > 0 && (
        <>
          <div className="grid2">
            <Text label="ボーナスの支払日" type="number" min="1" max="31"
                  value={v.ボーナス日} onChange={(x) => set('ボーナス日')(Number(x) || '')}
                  hint="その月に無い日は末日にします" />
            <Money label="1回あたりのボーナス金額" value={v.ボーナス金額}
                   onChange={set('ボーナス金額')} placeholder="100,000" />
          </div>
          {/* 契約の途中から賞与を入れる方がいる。空なら契約の初回から。
              回数は、選んだ月が来るたびに作ると多すぎるときに減らすための欄 */}
          <div className="grid2">
            <Text label="ボーナス払いの開始月（空なら契約の初めから）" type="month"
                  value={v.ボーナス開始月} onChange={set('ボーナス開始月')}
                  hint="この月より前の賞与は作りません" />
            <div className="f">
              <label>ボーナスの回数（空なら契約の期間ぶん全部）</label>
              <div className="cnt-pick">
                <button className="btn btn-sm"
                        onClick={() => set('ボーナス回数')(
                          Math.max(1, (Number(v.ボーナス回数) || 1) - 1))}>−</button>
                <input type="number" min="1" max="200" value={v.ボーナス回数}
                       onChange={(e) => set('ボーナス回数')(e.target.value)}
                       placeholder="全部" />
                <button className="btn btn-sm"
                        onClick={() => set('ボーナス回数')(
                          (Number(v.ボーナス回数) || 0) + 1)}>＋</button>
                <button className="btn btn-sm" disabled={指定 === 入る数 || !入る数}
                        onClick={() => set('ボーナス回数')(入る数 || '')}>
                  入るだけ（{入る数}回）
                </button>
              </div>
              <i className="hint">古いほうから、この回数ぶんだけ作ります</i>
            </div>
          </div>
          <Note kind="ok">
            {v.ボーナス月.join('月・')}月の{v.ボーナス日}日に
            <b> {yen(v.ボーナス金額 || 0)}円</b>。
            {v.ボーナス開始月
              ? <><b> {v.ボーナス開始月} から</b>、契約の最終回（全{c.回数}回）までに
                  入るのは <b>{入る数}回</b>です。</>
              : <>契約の期間（{c.開始日} 〜 全{c.回数}回）に入るのは
                  <b> {入る数}回</b>です。</>}
            {' '}
            {できる数 === 入る数
              ? <><b>{できる数}回</b>を作ります。</>
              : できる数 < 入る数
                ? <>そのうち<b>古いほうから{できる数}回ぶん</b>を作ります。</>
                : <><b>{できる数}回</b>を作ります（うち{はみ出す.length}回は最終回より後）。</>}
            <br />
            <b>すでに入金が充てられているボーナスの回は動かしません。</b>
            通常の{c.回数}回には影響しません。
          </Note>
          {/* 入れた回数が、契約の期間に収まらないとき。
              作らないのではなく、期日が後ろにずれることをその場で見せる。
              賞与は払う約束のお金。落とすと台帳から債権が消える */}
          {はみ出す.length > 0 && (
            <Note kind="warn">
              <b>{v.ボーナス回数}回のうち {はみ出す.length}回は、
                契約の最終回より後になります。</b>
              {' '}期日は <b>{はみ出す.map((d) => d.replace(/-/g, '/')).join('、')}</b> です。
              <br />
              金額は変わりません。<b>回数ぶんはそのまま作ります。</b>
              期日を早めたいときは、ボーナスの月を増やしてください。
            </Note>
          )}
        </>
      )}
      {v.ボーナス月.length === 0 && c.ボーナス回数 > 0 && (
        <Note kind="warn">
          月をすべて外すと、<b>ボーナス払いをやめます</b>。
          入金が入っているボーナスの回は残ります。
        </Note>
      )}

      <Note>
        月々の金額 {yen(c.月々の金額)}円 ／ 全{c.回数}回。
        <b>この2つはここでは変えられません。</b>
        変えると支払予定を作り直すことになり、すでに充てた入金の行き先が消えるためです。
        <br />
        <b>これからの金額を下げる（上げる）ときは、支払いの記録から。</b>
        まだ入金の無い回を押すと「この回から先の金額を変える」が出ます。
        払い終えた回は動きません。
        <br />
        支払い開始月と毎月の支払日は、上で変えられます。
        <b>期日をずらすだけなので、入金の行き先は消えません。</b>
      </Note>
      <Err>{err}</Err>
    </Modal>
  );
}

function DayBox({ iso, 顧客, 予定, 印, 電話, editing, setEditing, onClose, onDone }) {
  const 未済 = 予定.filter((s) => s.状態 !== '入金済み');
  const 既定回 = (未済[0] || {}).回次 || '';
  const 既定額 = 未済[0] ? Math.max(0, 未済[0].請求 - 未済[0].入金) : '';
  const 約束 = 印.filter((x) => x.t === 'prom');

  const [v, setV] = useState({ 回次: String(既定回), 金額: 既定額, 終日: true, 時刻: '17:00', メモ: '' });
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k) => (val) => setV((o) => ({ ...o, [k]: val }));

  useEffect(() => {
    if (editing) {
      setV({
        回次: editing.回次 ? String(editing.回次) : '',
        金額: editing.金額, 終日: editing.終日,
        時刻: editing.時刻 || '17:00', メモ: editing.メモ || '',
      });
    } else {
      setV({ 回次: String(既定回), 金額: 既定額, 終日: true, 時刻: '17:00', メモ: '' });
    }
    setErr('');
  }, [editing, iso]);

  const 過去 = iso < 本日();

  const save = async () => {
    setBusy(true); setErr('');
    try {
      const body = {
        id: 顧客.id, 日付: iso, 回次: v.回次 || null, 金額: v.金額,
        終日: v.終日, 時刻: v.時刻, メモ: v.メモ,
      };
      if (editing) await api.postCustomer({ ...body, 種類: '約束変更', 約束id: editing.id });
      else await api.postCustomer({ ...body, 種類: '約束' });
      onDone();
    } catch (e) { setErr(e.message); }
    finally { setBusy(false); }
  };

  const remove = async (p) => {
    if (!confirm(`${jpDate(p.日付)} の約束（${yen(p.金額)}円）を取り消します。よろしいですか。`)) return;
    setBusy(true); setErr('');
    try {
      await api.postCustomer({ id: 顧客.id, 種類: '約束削除', 約束id: p.id });
      onDone();
    } catch (e) { setErr(e.message); setBusy(false); }
  };

  return (
    <div className="sec day-box" style={{ borderColor: 'var(--indigo)', marginTop: 12 }}>
      <h3 style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
        {jpDate(iso)}
        <span style={{ marginLeft: 'auto' }}>
          <button className="btn btn-sm" onClick={onClose}>閉じる</button>
        </span>
      </h3>

      {/* その日にかけた電話。押し間違いは、ここから1回ずつ取り消す */}
      {電話 && 電話.length > 0 && (
        <div className="day-tel" data-k="その日の電話">
          <b className="day-tel-h">電話（繋がらず）{電話.length}回</b>
          {電話.map((x) => (
            <div className="day-tel-r" key={x.id}>
              <span>{x.時刻}</span>
              <button type="button" className="btn btn-sm" disabled={busy}
                      onClick={async () => {
                        if (!confirm(`${x.時刻} の電話を取り消します。\nメモに足した同じ行も消します。よろしいですか。`)) return;
                        setBusy(true); setErr('');
                        try {
                          await api.postCustomer({ id: 顧客.id, 種類: '電話取り消し', 記録id: x.id });
                          onDone();
                        } catch (e) { setErr(e.message); setBusy(false); }
                      }}>取り消す</button>
            </div>
          ))}
        </div>
      )}

      {印.filter((x) => x.t === 'due').map((e, i) => (
        <Note key={i}>
          この日は <b>{e.回次}回目の支払期日</b>です（請求 {yen(e.請求)}円
          {e.済み ? '・入金済み' : `・残り ${yen(e.残り)}円`}）。期日は固定で、約束では動きません。
        </Note>
      ))}

      {約束.length > 0 && (
        <div style={{ marginBottom: 12 }}>
          {約束.map((p) => (
            <div key={p.id} style={{
              display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap',
              padding: '7px 10px', border: '1px solid #DCC98C', background: '#FDFAF1',
              marginBottom: 6,
            }}>
              <b>約束 {yen(p.金額)}円</b>
              <span style={{ fontSize: 13 }}>{p.終日 ? '終日' : `${p.時刻} まで`}</span>
              {p.回次 && <span style={{ fontSize: 13 }}>{p.回次}回目ぶん</span>}
              {p.メモ && <span style={{ fontSize: 12.5, color: 'var(--ink-2)' }}>{p.メモ}</span>}
              <span style={{ marginLeft: 'auto', display: 'flex', gap: 6 }}>
                <button className="btn btn-sm" onClick={() => setEditing(p)}>編集</button>
                <button className="btn btn-sm btn-danger" onClick={() => remove(p)} disabled={busy}>削除</button>
              </span>
            </div>
          ))}
        </div>
      )}

      {過去 && !editing ? (
        <Note kind="warn">過ぎた日には、これから払う約束を入れられません。</Note>
      ) : (
        <>
          <h4 style={{ margin: '0 0 8px', fontSize: 13.5 }}>
            {editing ? '入金約束の編集' : '入金約束の登録'}
          </h4>
          <div className="grid3">
            <Select label="どの回ぶん" value={v.回次} onChange={set('回次')} placeholder="決めない"
                    options={未済.map((s) => ({
                      value: String(s.回次),
                      label: `${s.回次}回目（残り ${yen(s.請求 - s.入金)}円）`,
                    }))} />
            <Money label="いくら入金" value={v.金額} onChange={set('金額')} />
            <div className="f">
              <label>いつまで</label>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                <label style={{ display: 'flex', gap: 5, alignItems: 'center',
                                fontSize: 13.5, whiteSpace: 'nowrap' }}>
                  <input type="checkbox" checked={v.終日} style={{ width: 'auto' }}
                         onChange={(e) => set('終日')(e.target.checked)} />
                  終日
                </label>
                <input type="time" value={v.時刻} disabled={v.終日}
                       onChange={(e) => set('時刻')(e.target.value)} />
              </div>
            </div>
          </div>
          <Text label="メモ" value={v.メモ} onChange={set('メモ')}
                placeholder="言われたこと（給料日後、家族が払う など）" />
          <Err>{err}</Err>
          <div style={{ display: 'flex', gap: 8 }}>
            <button className="btn btn-main" onClick={save} disabled={busy}>
              {busy ? '保存しています…' : editing ? '変更を保存' : '登録する'}
            </button>
            {editing && <button className="btn" onClick={() => setEditing(null)}>キャンセル</button>}
          </div>
        </>
      )}
    </div>
  );
}

// ── 顧客についてのメモ ────────────────────────
function CustomerMemo({ c, onDone }) {
  const [memo, setMemo] = useState(c.メモ || '');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [saved, setSaved] = useState(false);

  // 前に届いていたメモ。書きかけかどうかを見分けるのに使う
  const 前のメモ = useRef(c.メモ || '');

  // 保存すると親が読み直すので、この部品にも新しい c が届く。
  // そこで無条件に「保存しました」を消すと、出た瞬間に消えてしまう。
  // いま保存した中身と同じものが返ってきたときは、消さない。
  //
  // ほかの操作（受話器など）で顧客を読み直すと、この部品にも新しい c が届く。
  // 書きかけのメモがあるときに届いた中身で置き換えると、書きかけが消えるので残す。
  // （前は受話器がメモの後ろに1行足していたので「後ろに足された分を書きかけに足す」
  //   こともしていたが、保存した直後にも働いて行が二重になった。受話器はもうメモに
  //   書かないので、その足し合わせはやめた）
  useEffect(() => {
    const 前 = 前のメモ.current;
    const 新 = c.メモ || '';
    前のメモ.current = 新;
    setMemo((cur) => {
      if (cur === 前 || cur === 新) return 新;   // 書きかけなし／いま保存した中身：入れ替える
      return cur;                                // 書きかけがある：書きかけを残す
    });
    setSaved((s) => (s && memo === 新));
  }, [c.id, c.メモ]);   // eslint-disable-line react-hooks/exhaustive-deps

  const save = async () => {
    setBusy(true); setErr(''); setSaved(false);
    try {
      await api.patchCustomer({ id: c.id, 顧客メモ: memo });
      setSaved(true);
      onDone();
    } catch (e) { setErr(e.message); }
    finally { setBusy(false); }
  };

  return (
    <div className="sec">
      <h3>この顧客についてのメモ</h3>
      <div className="f">
        <textarea value={memo} onChange={(e) => { setMemo(e.target.value); setSaved(false); }}
                  placeholder="連絡のつきやすい時間、勤務先、家族のこと、事情など" rows={5} />
      </div>
      <Err>{err}</Err>
      <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
        <button className="btn" onClick={save} disabled={busy || memo === (c.メモ || '')}>
          {busy ? '保存しています…' : 'メモを保存'}
        </button>
        {saved && <span style={{ color: 'var(--paid)', fontSize: 13 }}>保存しました。</span>}
        <span style={{ fontSize: 12.5, color: 'var(--ink-3)' }}>この欄は書き直せます。</span>
      </div>
    </div>
  );
}

// 電話の印。文字の ☎ は端末によって色付きの絵文字になり、赤くできないので絵で描く
function 電話の絵() {
  return (
    <svg viewBox="0 0 24 24" width="13" height="13" aria-hidden="true" focusable="false">
      <path fill="currentColor" d="M6.6 10.8a15.2 15.2 0 0 0 6.6 6.6l2.2-2.2c.3-.3.7-.4 1-.2
        1.1.4 2.3.6 3.6.6.6 0 1 .4 1 1V20c0 .6-.4 1-1 1A17 17 0 0 1 3 4c0-.6.4-1 1-1h3.5c.6 0
        1 .4 1 1 0 1.3.2 2.5.6 3.6.1.3 0 .7-.2 1l-2.3 2.2z" />
    </svg>
  );
}

// ── 電話の記録 ───────────────────────────────
// カレンダーの受話器を押した記録を、新しい順に並べる。
// 「この顧客についてのメモ」とは別に持つ（メモが電話の行で埋もれないように）。
// 押し間違いは、ここからも1回ずつ取り消せる。
function TelLog({ 顧客id, 電話, onDone }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [全部, set全部] = useState(false);
  const 並び = [...電話].reverse();          // 新しい順
  const 見せる = 全部 ? 並び : 並び.slice(0, 5);
  const 取り消す = async (x) => {
    if (!confirm(`${x.日付.replace(/-/g, '/')} ${x.時刻} の電話を取り消します。よろしいですか。`)) return;
    setBusy(true); setErr('');
    try { await api.postCustomer({ id: 顧客id, 種類: '電話取り消し', 記録id: x.id }); onDone(); }
    catch (e) { setErr(e.message); }
    finally { setBusy(false); }
  };
  return (
    <div className="sec tel-log" data-k="電話の記録">
      <h3>電話の記録 <span className="tel-log-n">{電話.length}回</span></h3>
      {電話.length === 0 ? (
        <p className="tel-log-none">
          まだありません。カレンダーの今日の枠の受話器を押すと、ここに残ります。
        </p>
      ) : (
        <>
          {見せる.map((x) => (
            <div className="tel-log-r" key={x.id}>
              <span className="tel-log-at">{x.日付.replace(/-/g, '/')} {x.時刻}</span>
              <span>電話、{x.結果 || '繋がらず'}</span>
              <button type="button" className="btn btn-sm" disabled={busy}
                      onClick={() => 取り消す(x)}>取り消す</button>
            </div>
          ))}
          {並び.length > 5 && (
            <button type="button" className="lnk-btn" onClick={() => set全部(!全部)}>
              {全部 ? '新しい5件だけ出す' : `ほか${並び.length - 5}件も出す`}
            </button>
          )}
        </>
      )}
      <Err>{err}</Err>
    </div>
  );
}
