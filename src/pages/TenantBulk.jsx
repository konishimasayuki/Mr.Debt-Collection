import { useState } from 'react';
import { api, norm } from '../api';
import { Modal, Err, Empty } from '../components/ui';
import TenantSelect from '../components/TenantSelect';

// テナントタグをまとめて付ける画面。
// 1人ずつ顧客ページを開かずに済むよう、付けるテナントを選んでから、顧客に印を入れる。
export default function TenantBulk({ rows, onClose, onDone }) {
  const [先, set先] = useState('');
  const [選んだ, set選んだ] = useState(() => new Set());
  const [未設定だけ, set未設定だけ] = useState(() => rows.some((r) => !r.テナント && !r.テスト));
  const [key, setKey] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  const k = norm(key);
  const 出す = rows.filter((r) => !r.テスト && (!未設定だけ || !r.テナント)
    && (!k || norm(r.氏名).includes(k) || norm(r.よみ).includes(k) || norm(r.車種).includes(k)));
  const 全部 = 出す.length > 0 && 出す.every((r) => 選んだ.has(r.id));
  const 入れ替え = (ids, 入れる) => set選んだ((o) => {
    const n = new Set(o);
    ids.forEach((id) => (入れる ? n.add(id) : n.delete(id)));
    return n;
  });

  const save = async () => {
    // 「未設定」のまま押すとタグを外すことになる。押し間違いで消さないよう確かめる
    if (!先 && !confirm(`${選んだ.size}名のテナントを外して「未設定」に戻します。よろしいですか。`)) return;
    setBusy(true); setErr('');
    try { await api.patchCustomers({ テナント: 先 ? Number(先) : null, 対象: [...選んだ] }); onDone(); }
    catch (e) { setErr(e.message); setBusy(false); }
  };

  return (
    <Modal title="テナントを付ける" wide onClose={onClose}
           foot={<>
             <button className="btn" onClick={onClose}>キャンセル</button>
             <div className="right">
               <button className="btn btn-main" disabled={busy || !選んだ.size} onClick={save}>
                 {busy ? '保存しています…' : `${選んだ.size}名${先 ? 'に付ける' : 'を未設定に戻す'}`}
               </button>
             </div>
           </>}>
      <TenantSelect value={先} onChange={set先} />
      <div className="tb-bar">
        <input className="search" placeholder="氏名・よみ・車種で検索" value={key}
               onChange={(e) => setKey(e.target.value)} />
        <label><input type="checkbox" checked={未設定だけ}
                      onChange={(e) => set未設定だけ(e.target.checked)} /> 未設定の方だけ</label>
        <label><input type="checkbox" checked={全部} disabled={!出す.length} data-k="全員を選ぶ"
                      onChange={(e) => 入れ替え(出す.map((r) => r.id), e.target.checked)} /> 出ている{出す.length}名を全部選ぶ</label>
      </div>
      <Err>{err}</Err>
      {!出す.length ? <Empty>当てはまる方がいません。</Empty> : (
        <div className="tb-list">
          {出す.map((r) => (
            <label key={r.id}>
              <input type="checkbox" checked={選んだ.has(r.id)}
                     onChange={(e) => 入れ替え([r.id], e.target.checked)} />
              <b>{r.氏名}</b><span>{r.車種}</span>
              {r.テナント && <span className="tag t-ten">{r.テナント}</span>}
            </label>
          ))}
        </div>
      )}
    </Modal>
  );
}
