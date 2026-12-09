'use client';

import { useId, useMemo, useState } from 'react';
import { filterSchools, schoolSearchEntry } from './SchoolSelector.search';
import { useOptionalSelectedSchool } from './SelectedSchoolProvider';
import styles from './SchoolQuickPicker.module.css';

const MAX_RESULTS = 6;

/**
 * Choose a campus right where it is needed, instead of sending the visitor to
 * the header. Schools with live services are one tap; the rest are searchable.
 */
export function SchoolQuickPicker({
  label = '選擇學校',
  hint,
}: {
  label?: string;
  hint?: string;
}) {
  const id = useId();
  const selection = useOptionalSelectedSchool();
  const [query, setQuery] = useState('');
  const schools = selection?.schools;
  const entries = useMemo(() => (schools ?? []).map(schoolSearchEntry), [schools]);
  if (!selection) return null;
  if (selection.catalogStatus === 'loading' || selection.loading)
    return <p className={styles.status} role="status">正在讀取學校清單…</p>;
  if (selection.catalogStatus === 'error') {
    return (
      <div className={styles.picker}>
        <p className={styles.status} role="alert">學校清單暫時讀不到。</p>
        {selection.onRetryCatalog && (
          <button type="button" className={styles.school} onClick={() => selection.onRetryCatalog?.()}>
            重新讀取
          </button>
        )}
      </div>
    );
  }
  const open = entries.filter((school) => school.status !== 'not-open').slice(0, 4);
  const trimmed = query.trim();
  const results = trimmed ? filterSchools(entries, trimmed).slice(0, MAX_RESULTS) : [];
  return (
    <div className={styles.picker} role="group" aria-labelledby={`${id}-label`}>
      <p id={`${id}-label`} className={styles.label}>{label}</p>
      {hint && <p className={styles.hint}>{hint}</p>}
      {open.length > 0 && (
        <div className={styles.open}>
          {open.map((school) => (
            <button
              key={school.id}
              type="button"
              className={styles.school}
              onClick={() => selection.selectSchool(school.id)}
            >
              {school.name}
            </button>
          ))}
        </div>
      )}
      <label className={styles.srOnly} htmlFor={`${id}-search`}>{label}：輸入校名搜尋</label>
      <input
        id={`${id}-search`}
        className={styles.search}
        // Not type="search": the assistant panel moves focus to its own question field.
        type="text"
        role="searchbox"
        inputMode="search"
        autoComplete="off"
        value={query}
        placeholder={open.length ? '或搜尋其他學校' : '輸入校名搜尋'}
        onChange={(event) => setQuery(event.target.value)}
      />
      {trimmed && (
        <ul className={styles.results} aria-label="符合的學校">
          {results.map((school) => (
            <li key={school.id}>
              <button
                type="button"
                aria-label={
                  school.status === 'not-open' ? `${school.name}（校務尚未開通）` : school.name
                }
                onClick={() => selection.selectSchool(school.id)}
              >
                {school.name}
              </button>
            </li>
          ))}
          {results.length === 0 && <li className={styles.empty}>找不到「{trimmed}」，試試校名的前幾個字。</li>}
        </ul>
      )}
    </div>
  );
}
