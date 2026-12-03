// エンジンのフォームで届いた分割購入申込書（顧客ページの中の枠）。
//
// 台帳の欄が空いていた所は、届いたときにもう入っている。
// 今の値と申込書の値が違う所は勝手に変えず、ここで1件ずつ「今の値／申込書の値」を選んで「反映する」。
// ほかの操作を止める窓（モーダル）にはしない。選ばずに残しておいてもよい（押すまで何も変わらない）。
// 申込書の全部（雇用形態・勤続年数・保証人予定者の生年月日など、台帳に欄が無いもの）は「全部の項目を見る」で見る。
import { useEffect, useState } from 'react';
import { api } from '../api';

const 日時 = (t) => { const d = new Date(t); return isNaN(d) ? '' : d.toLocaleString('ja-JP', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }); };
const 電話 = (h, m) => [h && `自宅 ${h}`, m && `携帯 ${m}`].filter(Boolean).join('　');
const 満 = (iso) => { const m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})$/); if (!m) return ''; const t = new Date(); let a = t.getFullYear() - m[1]; if (t.getMonth() + 1 < +m[2] || (t.getMonth() + 1 === +m[2] && t.getDate() < +m[3])) a--; return a; };
const 関係 = (a) => a.ap.rel === 'その他' ? (a.ap.relOther || 'その他') : a.ap.rel;

function 全部({ a, 車 }) {
  const 行 = (l, v) => v ? <div className="ap-r"><span>{l}</span><span>{v}</span></div> : null;
  const 勤め = (o) => o.workType === '専業主婦' ? 行('勤務先', '専業主婦')
    : <>{行('勤務先', `${o.work || ''}（${o.workType || ''}・勤続 ${o.workYears || '—'}年）`)}{行('勤務先の住所', o.workAddress)}{行('勤務先の電話', o.workTel)}</>;
  return <div className="ap-all">
    {車 && (車.name || 車.vin) && <><h5>お車</h5>{行('車種', [車.name, 車.grade].filter(Boolean).join('　'))}{行('車台番号', 車.vin)}{行('走行距離', 車.mileage)}</>}
    <h5>お申込者</h5>{行('氏名', a.ap.name)}{行('住所', `〒${a.ap.zip}　${a.ap.address}`)}{勤め(a.ap)}
    {行(a.guarantor ? '保証人予定者との関係' : '申込予定者との関係', 関係(a))}
    {!a.guarantor && a.em && <><h5>ご実家・緊急連絡先</h5>{行('氏名', `${a.em.name}（${a.em.kana}）`)}{行('電話', 電話(a.em.telHome, a.em.telMobile))}{行('住所', `〒${a.em.zip}　${a.em.address}`)}</>}
    {a.guarantor && a.gu && <><h5>連帯保証人予定者</h5>{行('氏名', `${a.gu.name}（${a.gu.kana}）`)}
      {行('生年月日', `${a.gu.birth}（満 ${満(a.gu.birth)} 歳）・${a.gu.sex}`)}{行('住所', `〒${a.gu.zip}　${a.gu.address}`)}
      {行('お住まい', `${a.gu.home}${a.gu.home === '賃貸' ? `（家賃 月々 ${Number(a.gu.rent || 0).toLocaleString('ja-JP')}円）` : ''}・${a.gu.since} から`)}
      {行('配偶者', a.gu.spouse)}{行('電話', 電話(a.gu.telHome, a.gu.telMobile))}{勤め(a.gu)}</>}
  </div>;
}

export default function ApplicationPanel({ id, onChanged }) {
  const [d, setD] = useState(null);
  const [選, set選] = useState({});   // 列 → 'app' | 'cur'
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);
  const [開く, set開く] = useState(false);
  useEffect(() => { let 生きて = true; setD(null); set選({}); setMsg(null);
    api.application(id).then((r) => 生きて && setD(r.申込書)).catch(() => 生きて && setD(null));
    return () => { 生きて = false; }; }, [id]);
  if (!d) return null;
  const 違う = d.違う所 || [];
  const 選んだ = (c) => 選[c] || 'cur';
  const 反映 = async () => {
    setBusy(true); setMsg(null);
    try {
      const 申込書にする = 違う.filter((x) => 選んだ(x.列) === 'app').map((x) => x.列);
      const 今のまま = 違う.filter((x) => 選んだ(x.列) !== 'app').map((x) => x.列);
      const r = await api.applyApplication({ id: d.id, 申込書にする, 今のまま });
      setD(r.申込書); set選({});
      setMsg({ ok: true, t: `反映しました（申込書の値にしたもの ${申込書にする.length}件・今の値のままにしたもの ${今のまま.length}件）` });
      onChanged && onChanged();
    } catch (e) { setMsg({ ok: false, t: e.message }); }
    finally { setBusy(false); }
  };
  const 丸 = (x, v, 文字, 強く) => <label className={'ap-pick' + (強く ? ' new' : '')}>
    <input type="radio" name={`ap-${x.列}`} checked={選んだ(x.列) === v} onChange={() => set選((p) => ({ ...p, [x.列]: v }))} />{文字}</label>;
  return <div className="ap-box">
    <h4>📄 分割購入申込書（お客様の入力・{日時(d.受付)} 受付{d.販売店 ? `・${d.販売店}` : ''}）</h4>
    <div>
      {d.空いていた欄に入れた > 0 && <span className="ap-chip ok">空いていた欄に入れました {d.空いていた欄に入れた}件</span>}
      {違う.length ? <span className="ap-chip warn">今の値と違う所 {違う.length}件</span> : <span className="ap-chip ok">今の値と違う所はありません</span>}
    </div>
    {違う.length > 0 && <>
      <div className="ap-scroll"><table className="ap-t">
        <thead><tr><th>項目</th><th>今の値（台帳）</th><th>申込書の値</th></tr></thead>
        <tbody>{違う.map((x) => <tr key={x.列}><td>{x.項目}</td><td>{丸(x, 'cur', x.今の値)}</td><td>{丸(x, 'app', x.申込書の値, true)}</td></tr>)}</tbody>
      </table></div>
      <div className="ap-row"><button className="btn btn-main" disabled={busy} onClick={反映}>{busy ? '反映しています…' : '選んだ値で反映する'}</button>
        <span className="ap-note">押すまで何も変わりません。選ばなかった所は「今の値」のままです</span></div>
    </>}
    {msg && <div className={'ap-msg' + (msg.ok ? '' : ' ng')}>{msg.ok ? '✓ ' : '✗ '}{msg.t}</div>}
    {d.申込書 && <div style={{ marginTop: 6 }}>
      <button className="btn ap-more" onClick={() => set開く((x) => !x)}>{開く ? '▴ とじる' : '▾ 申込書の全部の項目を見る'}</button>
      {開く && <全部 a={d.申込書} 車={d.車} />}
    </div>}
  </div>;
}
