import { useEffect, useState } from 'react';
import { api } from '../api';
import { Modal, Text, Err, Note, Empty, Loading } from '../components/ui';

// 設定タブの「テナントタグ」。その契約をどの販売店が扱ったかの印を増やす・直す・消す
export default function Tenants({ onChanged }) {
  const [rows, setRows] = useState(null);
  const [err, setErr] = useState('');
  const [edit, setEdit] = useState(null);     // {id?, 名前}。id が無ければ追加
  const [編集エラー, set編集エラー] = useState('');
  const [busy, setBusy] = useState(false);

  const load = () => {
    setErr('');
    api.tenants().then((d) => setRows(d.テナント)).catch((e) => { setRows([]); setErr(e.message); });
  };
  useEffect(load, []);
  const 閉じる = () => { setEdit(null); set編集エラー(''); };
  const 済んだ = () => { load(); onChanged && onChanged(); };

  const save = async () => {
    setBusy(true); set編集エラー('');
    try {
      await (edit.id ? api.patchTenant(edit) : api.addTenant(edit));
      閉じる(); 済んだ();
    } catch (e) { set編集エラー(e.message); }
    finally { setBusy(false); }
  };
  const remove = async (t) => {
    if (!confirm(`テナント「${t.名前}」を削除します。よろしいですか。`)) return;
    try { await api.deleteTenant(t.id); 済んだ(); } catch (e) { setErr(e.message); }
  };

  return (
    <div className="sec" data-k="テナントタグ">
      <h3>テナントタグ</h3>
      <Note>
        契約を扱った販売店の印です。顧客1人に1つ付けられ、<b>Miamiオートリース料</b>の表をテナントごとに出せます。
        付けるのは、顧客一覧の「テナントを付ける」か、顧客情報の編集から。使われているテナントは削除できません。
      </Note>
      <Err>{err}</Err>
      <div className="card tw cards">
        <table>
          <thead><tr><th>テナント</th><th className="num">付いている顧客</th><th /></tr></thead>
          <tbody>
            {rows === null && <tr><td colSpan={3}><Loading 件数={2} 行={1} /></td></tr>}
            {rows && !rows.length && <tr><td colSpan={3}><Empty>まだ登録がありません。</Empty></td></tr>}
            {rows && rows.map((t) => (
              <tr key={t.id}>
                <td className="nm"><b>{t.名前}</b></td>
                <td className="num" data-label="付いている顧客">{t.使用数}名</td>
                <td style={{ display: 'flex', gap: 6 }}>
                  <button className="btn btn-sm" onClick={() => setEdit({ id: t.id, 名前: t.名前 })}>編集</button>
                  <button className="btn btn-sm btn-danger" onClick={() => remove(t)}>削除</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <button className="btn" style={{ marginTop: 8 }} onClick={() => setEdit({ 名前: '' })}>＋ テナントを追加</button>

      {edit && (
        <Modal title={edit.id ? 'テナントの編集' : 'テナントを追加'} onClose={閉じる}
               foot={<>
                 <button className="btn" onClick={閉じる}>キャンセル</button>
                 <div className="right">
                   <button className="btn btn-main" disabled={busy} onClick={save}>
                     {busy ? '保存しています…' : '保存する'}
                   </button>
                 </div>
               </>}>
          <Text label="テナントの名前" value={edit.名前} onChange={(x) => setEdit((o) => ({ ...o, 名前: x }))} />
          <Err>{編集エラー}</Err>
        </Modal>
      )}
    </div>
  );
}
