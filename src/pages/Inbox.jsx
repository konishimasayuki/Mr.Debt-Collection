// 預かり中の分割購入申込書（顧客一覧の「預かり中の申込書」から開く。2026-12）
//
// エンジンのフォームから届いた申込書は、同じお名前の顧客がいればその場で、いなければ顧客を登録したときに結びつく
// （api/intake-contact.js・api/_contact.js）。お名前の書き方が台帳と少し違うと（髙と高、1文字違いなど）自動では結びつかず、
// 預かったままになる。ここで似ている顧客を出し、人が選んで結びつける。
// 結びつけても台帳の欄は**空いている所だけ**入れる（自動で結びついたときと同じ）。違う所は顧客ページの枠で選ぶ。
// 要らない申込書は「不要」にできる（消さない。「入れ直し済み・不要」から戻せる）。
import { useEffect, useState } from 'react';
import { api, yen, ymd } from '../api';
import { Err, Empty, Loading } from '../components/ui';

const 日時 = (t) => { const d = new Date(t); return isNaN(d) ? '' : d.toLocaleString('ja-JP', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }); };
const 何日前 = (t) => { const d = Math.floor((Date.now() - new Date(t).getTime()) / 864e5); return d <= 0 ? '今日' : `${d}日前`; };
const 種類 = [['pending', '預かり中'], ['done', '結びつけ済み'], ['dropped', '入れ直し済み・不要']];
const 理由の印 = { '同じお名前': 't-dup', '旧字体の違い': 't-done', '1文字違い': 't-csv', '名字と車種が同じ': 't-csv' };
const 車の字 = (r) => [r.車の表示 && r.車の表示.name ? [r.車の表示.name, r.車の表示.grade].filter(Boolean).join(' ') : r.車].filter(Boolean).join('');

export default function Inbox({ onBack, onOpen, onChanged }) {
  const [見る, set見る] = useState('pending');
  const [d, setD] = useState(null);
  const [err, setErr] = useState('');
  const [key, setKey] = useState('');
  const [開く, set開く] = useState(null);   // 結びつける画面の申込書 id
  const load = () => { setErr(''); setD(null); api.inbox(見る).then(setD).catch((e) => { setD({ 件数: {}, 一覧: [] }); setErr(e.message); }); };
  useEffect(load, [見る]);

  if (開く) return <LinkPage id={開く} onBack={() => { set開く(null); load(); }} onOpen={onOpen} onChanged={onChanged} />;

  const k = key.normalize('NFKC').replace(/\s+/g, '').toLowerCase();
  const 字 = (s) => String(s || '').normalize('NFKC').replace(/\s+/g, '').toLowerCase();
  const 一覧 = (d ? d.一覧 : []).filter((r) => !k || 字(r.氏名).includes(k) || 字(r.車台番号).includes(k) || 字(r.車).includes(k));
  const 件数 = (d && d.件数) || {};
  const 戻す = async (r) => { try { await api.inboxDo('undrop', { id: r.id }); load(); } catch (e) { setErr(e.message); } };

  return <>
    <div className="bar">
      <button className="btn btn-sm" onClick={onBack}>← 顧客一覧</button>
      <h2>預かり中の分割購入申込書</h2>
      <span className="sub">エンジンのフォームから届いたが、台帳の顧客にまだ結びついていないもの</span>
    </div>
    <div className="note" style={{ marginBottom: 12 }}>
      お名前が台帳と同じなら、届いたときか顧客を登録したときに自動で入ります。お名前の書き方が違う（髙と高など）と入らないので、ここで顧客を選んで結びつけてください。
      結びつけても、台帳の欄は空いている所だけ入ります（違う所は顧客ページで選びます）。
    </div>
    <div className="ib-filter" role="group" aria-label="表示する申込書">
      {種類.map(([v, l]) => <button key={v} type="button" className={'btn' + (見る === v ? ' btn-main' : '')} aria-pressed={見る === v} onClick={() => set見る(v)}>
        {l}{d && 件数[l] != null ? ` ${件数[l]}` : ''}</button>)}
      <input className="search" placeholder="お名前・車台番号・車種で探す" value={key} onChange={(e) => setKey(e.target.value)} aria-label="申込書を探す" />
    </div>
    {err && <Err>{err}</Err>}
    <div className="card tw cards">
      <table className="ib-t">
        <thead><tr>
          <th>届いた日</th><th>お名前（申込書）</th><th>お車</th><th>販売店</th>
          <th>{見る === 'pending' ? '預かっている理由' : 'いまの状態'}</th>
          {見る === 'pending' && <th>似ている顧客</th>}<th />
        </tr></thead>
        <tbody>
          {d === null && <tr><td colSpan={7}><Loading 件数={3} /></td></tr>}
          {d && 一覧.length === 0 && <tr><td colSpan={7}><Empty>{見る === 'pending' ? (k ? '見つかりませんでした。' : '預かり中の申込書はありません。') : 'ありません。'}</Empty></td></tr>}
          {d && 一覧.map((r) => <tr key={r.id}>
            <td data-label="届いた日"><span className="mono">{日時(r.受付)}</span>{見る === 'pending' && <div className={'ib-age' + (Date.now() - new Date(r.受付) >= 3 * 864e5 ? ' late' : '')}>{何日前(r.受付)}</div>}</td>
            <td className="nm"><b>{r.氏名}</b>{r.テスト && <span className="tag t-test">テスト</span>}</td>
            <td data-label="お車" className="ib-wrap">{車の字(r) || <span className="none">—</span>}{r.車台番号 && <div className="mono ib-sub">{r.車台番号}</div>}</td>
            <td data-label="販売店">{r.販売店 || <span className="none">—</span>}</td>
            <td data-label={見る === 'pending' ? '預かっている理由' : 'いまの状態'} className="ib-wrap">
              {見る === 'pending' && (r.メモ || '預かり中').replace(/のため預かり中.*$|ため預かり中.*$/, '')}
              {見る === 'done' && <>{r.顧客名 || '（顧客）'} に結びつけた<div className="ib-sub">{r.メモ}{r.結びつけた ? `・${日時(r.結びつけた)}` : ''}</div></>}
              {見る === 'dropped' && (r.不要 ? <>不要にした<div className="ib-sub">{r.不要にした人}・{日時(r.不要)}</div></> : '新しい申込書が届いたので使わない（入れ直し済み）')}
            </td>
            {見る === 'pending' && <td data-label="似ている顧客" className="ib-wrap">{r.似ている顧客.length
              ? r.似ている顧客.map((x) => <div key={x.id} className="ib-like">{x.氏名}<span className={'tag ' + (理由の印[x.理由] || 't-csv')}>{x.理由}</span></div>)
              : <span className="none">なし</span>}</td>}
            <td className="ib-act"><div>
              {見る === 'pending' && <button className={'btn btn-sm' + (r.似ている顧客.length ? ' btn-main' : '')} onClick={() => set開く(r.id)}>{r.似ている顧客.length ? '結びつける' : '開く'}</button>}
              {見る === 'done' && r.顧客 && <button className="btn btn-sm" onClick={() => onOpen(r.顧客)}>顧客ページ</button>}
              {見る === 'dropped' && r.不要 && <button className="btn btn-sm" onClick={() => 戻す(r)}>預かり中に戻す</button>}
              {見る === 'dropped' && !r.不要 && <button className="btn btn-sm" onClick={() => set開く(r.id)}>開く</button>}
            </div></td>
          </tr>)}
        </tbody>
      </table>
    </div>
    {見る === 'pending' && <p className="ib-foot">「似ている顧客」は、旧字体（髙→高、邉→辺など）・1文字違い・名字と車種が同じ顧客です。似ている顧客がいなければ、まだ台帳に登録していない方です。お名前を申込書と同じに書いて登録すれば、自動で入ります。</p>}
  </>;
}

// ── 1件を顧客に結びつける ─────────────────────
function LinkPage({ id, onBack, onOpen, onChanged }) {
  const [d, setD] = useState(null);
  const [err, setErr] = useState('');
  const [探す, set探す] = useState('');
  const [探した, set探した] = useState(null);
  const [選んだ, set選んだ] = useState(null);
  const [busy, setBusy] = useState(false);
  const [済, set済] = useState(null);
  useEffect(() => { api.inboxItem(id).then((x) => { setD(x); set選んだ(x.似ている顧客[0] ? x.似ている顧客[0].id : null); }).catch((e) => setErr(e.message)); }, [id]);
  // 探す字を打ち終えたら探す（打つたびに問い合わせない）
  useEffect(() => {
    if (!探す.trim()) { set探した(null); return undefined; }
    const t = setTimeout(() => api.inboxItem(id, 探す.trim()).then((x) => set探した(x.探した || [])).catch((e) => setErr(e.message)), 300);
    return () => clearTimeout(t);
  }, [探す, id]);

  if (!d) return <>{err ? <Err>{err}</Err> : <Loading 件数={4} />}</>;
  const a = d.申込書, 候補 = [...d.似ている顧客, ...((探した || []).filter((x) => !d.似ている顧客.some((y) => y.id === x.id)))];
  const 選 = 候補.find((x) => x.id === 選んだ);
  const 結びつける = async () => {
    if (!選) return;
    setBusy(true); setErr('');
    try { const r = await api.inboxDo('link', { id, customerId: 選.id }); set済({ id: 選.id, 氏名: 選.氏名, 件: r.filled }); onChanged && onChanged(); }
    catch (e) { setErr(e.message); } finally { setBusy(false); }
  };
  const 不要 = async () => {
    if (!window.confirm(`${a.氏名} 様の申込書を「不要」にしますか？\n（消しません。「入れ直し済み・不要」から戻せます）`)) return;
    setBusy(true);
    try { await api.inboxDo('drop', { id }); onBack(); } catch (e) { setErr(e.message); setBusy(false); }
  };
  const 行 = (l, v) => v ? <><dt>{l}</dt><dd>{v}</dd></> : null;
  const 結びつけ済み = !!a.結びつけた;

  return <>
    <div className="bar">
      <button className="btn btn-sm" onClick={onBack}>← 預かり中の申込書</button>
      <h2>{a.氏名} 様の申込書を、台帳の顧客に結びつける</h2>
    </div>
    {err && <Err>{err}</Err>}
    {済 && <div className="note ok" style={{ marginBottom: 12 }}>
      {済.氏名} に結びつけました（空いていた欄に入れたもの {済.件}件）。違う所は顧客ページの「分割購入申込書」の枠で選べます。
      <div className="ib-row"><button className="btn btn-main btn-sm" onClick={() => onOpen(済.id)}>{済.氏名} の顧客ページを開く</button>
        <button className="btn btn-sm" onClick={onBack}>預かり中の申込書に戻る</button></div>
    </div>}
    <div className="ib-cols">
      <section className="card ib-pane">
        <h3>届いた申込書</h3>
        <div className="ib-sub">{日時(a.受付)} 受付{a.販売店 ? `・${a.販売店}` : ''}{a.テスト ? '・テスト' : ''}</div>
        <dl className="ib-dl">
          {行('お名前', a.氏名)}{行('お車', [車の字(a), a.車台番号].filter(Boolean).join('・'))}
          {Object.entries(a.値).map(([l, v]) => <span key={l} style={{ display: 'contents' }}>{行(l, v)}</span>)}
        </dl>
      </section>
      <section className="ib-main">
        <div className="card ib-pane">
          <h3>1. 結びつける顧客を選ぶ</h3>
          <label className="ib-lbl">ほかの顧客を探す（お名前・よみ・車種・顧客番号）
            <input className="search" value={探す} onChange={(e) => set探す(e.target.value)} placeholder="例）高橋、タカハシ、プリウス" disabled={結びつけ済み || !!済} /></label>
          {候補.length === 0 && <p className="ib-sub">{探した ? '見つかりませんでした。' : '似ている顧客はいません。上で探してください。まだ台帳にいない方なら、お名前を申込書と同じに書いて登録すれば自動で入ります。'}</p>}
          <fieldset className="ib-pick" disabled={結びつけ済み || !!済}>
            <legend className="sr">結びつける顧客</legend>
            {候補.map((c) => <label key={c.id} className={'ib-cand' + (選んだ === c.id ? ' on' : '')}>
              <input type="radio" name="ib-c" checked={選んだ === c.id} onChange={() => set選んだ(c.id)} />
              <span className="ib-cn"><b>{c.氏名}</b>{c.テスト && <span className="tag t-test">テスト</span>}
                <span className="ib-sub">{[c.車種, c.月々 ? `月々 ${yen(c.月々)}円 × ${c.回数}回` : '', c.開始 ? `${ymd(String(c.開始).slice(0, 10))} から` : ''].filter(Boolean).join('・')}</span></span>
              {c.理由 && <span className={'tag ' + (理由の印[c.理由] || 't-csv')}>{c.理由}</span>}
            </label>)}
          </fieldset>
        </div>
        {選 && <div className="card ib-pane">
          <h3>2. {選.氏名} に入るもの</h3>
          <div className="tw"><table className="ap-t">
            <thead><tr><th>項目</th><th>今の台帳</th><th>申込書</th><th>結びつけると</th></tr></thead>
            <tbody>{選.入るもの.map((x) => <tr key={x.列}><td>{x.項目}</td>
              <td>{x.今の値 || <span className="none">（空き）</span>}</td><td>{x.申込書の値}</td>
              <td className={'ib-res ' + (x.結果 === '入れる' ? 'in' : x.結果 === '違う' ? 'diff' : '')}>{x.結果 === '違う' ? '違う → 顧客ページで選ぶ' : x.結果}</td></tr>)}</tbody>
          </table></div>
          <p className="ib-sub">今ある値は書き換えません。違う所は、結びつけたあと顧客ページの「分割購入申込書」の枠で1件ずつ選びます。</p>
        </div>}
        {!結びつけ済み && !済 && <div className="ib-row">
          <button className="btn btn-main" disabled={!選 || busy} onClick={結びつける}>{busy ? '結びつけています…' : 選 ? `${選.氏名} に結びつける` : '顧客を選んでください'}</button>
          <button className="btn" onClick={onBack}>やめる</button>
          {!a.不要 && <button className="btn btn-danger ib-drop" disabled={busy} onClick={不要}>この申込書は要らない（不要にする）</button>}
        </div>}
        {結びつけ済み && !済 && <div className="note">この申込書は {a.顧客名 || '顧客'} に結びついています。</div>}
        <p className="ib-sub">結びつけると、顧客の記録に「手で結びつけた（担当者）」と残ります。</p>
      </section>
    </div>
  </>;
}
