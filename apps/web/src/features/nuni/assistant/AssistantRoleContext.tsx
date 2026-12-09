import { useId } from 'react';
import {
  ASSISTANT_ROLE_PROFILES,
  ASSISTANT_ROLE_CAPABILITY_LABELS,
  getAssistantRoleProfile,
  type AssistantRoleProfileId,
} from '@campus/shared/src/assistantRoleProfiles';
import styles from './AssistantRoleContext.module.css';

/** 選單只列帳號實際擁有的情境（`options`）；只有一個時直接顯示名稱。 */
export function AssistantRoleContext({ value, disabled, onChange, options = ['student'] }: {
  value: AssistantRoleProfileId;
  disabled?: boolean;
  onChange: (profile: AssistantRoleProfileId) => void;
  options?: readonly AssistantRoleProfileId[];
}) {
  const id = useId();
  const profile = getAssistantRoleProfile(value)!;
  const choices = ASSISTANT_ROLE_PROFILES.filter(item => options.includes(item.id));
  return <section className={styles.context} aria-label="助理工作情境">
    <div className={styles.heading}>
      {choices.length > 1 ? <>
        <label htmlFor={id}>目前要處理</label>
        <select id={id} value={profile.id} disabled={disabled} onChange={event => {
          const next = choices.find(item => item.id === event.target.value);
          if (next && !disabled) onChange(next.id);
        }}>
          {choices.map(item => <option value={item.id} key={item.id}>{item.label}</option>)}
        </select>
      </> : <p>目前要處理：{profile.label}</p>}
    </div>
    <details className={styles.details}>
      <summary>查看這個情境可處理的事</summary>
      <ul>{profile.capabilities.map(item => <li key={item.id}>
        <span>{ASSISTANT_ROLE_CAPABILITY_LABELS[item.level]}</span>{item.label}
      </li>)}</ul>
      <p>工作情境只調整任務建議。課程、店家與管理資料仍依你原有的權限開放。</p>
    </details>
    {disabled && choices.length > 1 && <p className={styles.lock}>先完成或取消目前的安排，再切換工作情境。</p>}
  </section>;
}
