import { useEffect, useState } from 'react';
import { api, jpDate } from '../api';
import { Err, Empty, Loading } from '../components/ui';

// Miamiオートリース料。顧客 × 月 の表に、その月ぶんの振込日を色分けして並べ、A4横で刷る。
// 色の決まりは api/lease.js（期日内＝青／月内＝黄／月またぎ＝赤）。
const 色 = { 期日内: 'ls-b', 月内: 'ls-y', 月またぎ: 'ls-r' };
const 月日 = (iso) => `${Number(iso.slice(5, 7))}/${Number(iso.slice(8, 10))}`;
const 和暦 = (ym) => `R${Number(ym.slice(0, 4)) - 2018}/${Number(ym.slice(5, 7))}`;
const 並べる = (から, まで) => {
  const n = (ym) => Number(ym.slice(0, 4)) * 12 + Number(ym.slice(5, 7)) - 1;
  const out = [];
  for (let t = n(から); t <= n(まで); t++) {
    out.push(`${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}`);
  }
  return out;
};
const 年月か = (x) => /^20\d{2}-\d{2}$/.test(x);

export default function Lease({ onOpen }) {
  const [d, setD] = useState(null);
  const [tenants, setTenants] = useState([]);
  const [err, setErr] = useState('');
  const [先, set先] = useState('');           // ''=すべて / '0'=未設定 / id
  const [から, setから] = useState('');       // 空なら、いちばん古い回の月
  const [まで, setまで] = useState('');       // 空なら今月

  useEffect(() => {
    api.lease().then(setD).catch((e) => setErr(e.message));
    api.tenants().then((x) => setTenants(x.テナント)).catch((e) => setErr(e.message));
  }, []);

  const 絞った = d ? d.顧客.filter((c) => !先 || String(c.テナントid || 0) === 先) : [];
  const 今月 = d ? d.本日.slice(0, 7) : '';
  const 最初 = 絞った.reduce((a, c) => (c.初月 < a ? c.初月 : a), 今月);
  const 始 = 年月か(から) ? から : 最初;
  const 終 = 年月か(まで) ? まで : 今月;
  const 月ら = d ? 並べる(始, 終) : [];
  // この期間に1回も支払いの無い方（まだ始まっていない・もう終わった）は出さない
  const 出す = 絞った.filter((c) => c.初月 <= 終 && c.終月 >= 始);
  const 名 = 先 === '0' ? '未設定' : (tenants.find((t) => String(t.id) === 先) || {}).名前 || '';
  // 月が多いほど字を小さくして、A4横1枚の幅に収める
  const 字 = Math.max(4, Math.min(8, 215 / Math.max(1, 月ら.length + (先 ? 0 : 2))));

  return (
    <div className="ls">
      {/* 刷るときだけの決まり。この画面を開いているあいだだけ効かせる
          （請求書はA4縦なので、styles.css に書くとぶつかる） */}
      <style>{`@media print{@page{size:A4 landscape;margin:8mm}
        html,body,.app{background:#fff!important}
        .head,.no-print{display:none!important}
        .main{padding:0!important;margin:0!important;max-width:none!important}
        .ls-page,.ls-page *{visibility:visible!important}}`}</style>

      <div className="no-print">
        <div className="bar">
          <h2>Miamiオートリース料</h2>
          <div className="bar-right">
            <button className="btn btn-main" disabled={!出す.length || !月ら.length}
                    onClick={() => window.print()}>印刷する（PDFに保存）</button>
          </div>
        </div>
        <div className="ls-bar">
          <label>テナント
            <select value={先} onChange={(e) => set先(e.target.value)} data-k="テナントで絞る">
              <option value="">すべて</option>
              {tenants.map((t) => <option key={t.id} value={t.id}>{t.名前}</option>)}
              <option value="0">未設定</option>
            </select>
          </label>
          <label>いつから<input type="month" value={始} onChange={(e) => setから(e.target.value)} data-k="から" /></label>
          <label>いつまで<input type="month" value={終} onChange={(e) => setまで(e.target.value)} data-k="まで" /></label>
          <span>月は<b>期日の月</b>、日付は<b>払い終えた日</b>です。ボーナスの回は入れていません。</span>
        </div>
      </div>

      <Err>{err}</Err>
      {!d && !err && <Loading 件数={6} />}
      {d && (!出す.length || !月ら.length) && (
        <div className="card"><Empty>この条件に当てはまる方がいません。</Empty></div>
      )}

      {d && 出す.length > 0 && 月ら.length > 0 && (
        <div className="ls-page" style={{ '--ls-pt': `${字}pt` }}>
          <div className="ls-h">
            <h3>Miamiオートリース料{名 && `（${名}）`}</h3>
            <span className="ls-k ls-b">期日内振込</span>
            <span className="ls-k ls-y">月内振込</span>
            <span className="ls-k ls-r">月またぎ振込</span>
            <span className="ls-k ls-off">車両引き上げ</span>
            <i>{jpDate(d.本日)} 現在・{出す.length}名</i>
          </div>
          <div className="ls-tw">
            <table>
              <thead><tr>
                <th className="ls-n">ユーザー名</th>
                {!先 && <th className="ls-t">テナント</th>}
                {月ら.map((ym) => <th key={ym}>{和暦(ym)}</th>)}
              </tr></thead>
              <tbody>
                {出す.map((c) => (
                  <tr key={c.id} className={c.引き上げ ? 'ls-off' : ''}>
                    <th className="ls-n">
                      <button type="button" onClick={() => onOpen(c.id)}>{c.氏名}</button>
                    </th>
                    {!先 && <td className="ls-t">{c.テナント}</td>}
                    {月ら.map((ym) => {
                      // 契約の期間の外は斜線
                      if (ym < c.初月 || ym > c.終月) return <td key={ym} className="ls-x" />;
                      const m = c.月[ym];
                      if (!m || !m.日) return <td key={ym}>{m && m.一部 ? '一部' : ''}</td>;
                      return (
                        <td key={ym} className={色[m.区分]} title={`${jpDate(m.日)}・${m.区分}`}>{月日(m.日)}</td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
