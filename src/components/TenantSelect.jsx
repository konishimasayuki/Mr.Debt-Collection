import { useEffect, useState } from 'react';
import { api } from '../api';
import { Select } from './ui';

// テナントタグを選ぶ欄。新規顧客登録と顧客情報の編集で使う。選択肢は設定タブで増やす
export default function TenantSelect({ value, onChange }) {
  const [list, setList] = useState([]);
  useEffect(() => { api.tenants().then((d) => setList(d.テナント)).catch(() => {}); }, []);
  return (
    <Select label="テナント" value={value} onChange={onChange} data-k="テナント"
            placeholder={list.length ? '未設定' : '設定タブで登録してください'}
            options={list.map((t) => ({ value: String(t.id), label: t.名前 }))}
            disabled={!list.length} />
  );
}
