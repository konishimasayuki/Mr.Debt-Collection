import { useEffect, useState } from 'react';
import { api } from '../api';
import TenantBulk from './TenantBulk';
import { Modal, Text, Err, Note, Empty, Loading } from '../components/ui';

// 設定タブの「テナントタグ」。その契約をどの販売店が扱ったかの印を増やす・直す・消す
export default function Tenants({ onChanged }) {
  const [rows, setRows] = useState(null);
  const [err, setErr] = useState('');
  const [edit, setEdit] = useState(null);     // {id?, 名前}。id が無ければ追加
  const [編集エラー, set編集エラー] = useState('');
  const [busy, setBusy] = useState(false);
  const [付ける人, set付ける人] = useState(null);   // 一括で付ける画面に出す顧客。null なら閉じている
  const [読み中, set読み中] = useState(false);

  const load = () => {
    setErr('');
    api.tenants().then((d) => setRows(d.テナント)).catch((e) => { setRows([]); setErr(e.message); });
  };
  useEffect(load, []);
  const 閉じる = () => { setEdit(null); set編集エラー(''); };
  const 済んだ = () => { load(); onChanged && onChanged(); };

  // 顧客を読み終えてから開く（空のまま開くと「未設定の方だけ」の絞りが外れる）
  const 一括を開く = async () => {
    set読み中(true); setErr('');
    try { set付ける人((await api.customersNow()).顧客); } catch (e) { setErr(e.message); }
    finally { set読み中(false); }
  };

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
        契約を扱った販売店の印です。顧客1人に1つ付けられ、<b>オートリース状況</b>の表をテナントごとに出せます。
        下の「顧客にまとめて付ける」で一括で付けられます（顧客一覧の「テナントを付ける」と同じ画面）。1人ずつなら顧客情報の編集から。使われているテナントは削除できません。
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
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 8 }}>
        <button className="btn btn-main" disabled={読み中 || !rows || !rows.length} onClick={一括を開く}>
          {読み中 ? '読み込んでいます…' : '顧客にまとめて付ける'}
        </button>
        <button className="btn" onClick={() => setEdit({ 名前: '' })}>＋ テナントを追加</button>
      </div>

      {付ける人 && (
        <TenantBulk
          rows={付ける人}
          onClose={() => set付ける人(null)}
          onDone={() => { set付ける人(null); 済んだ(); }}
        />
      )}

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
