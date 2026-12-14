'use client';
import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { schoolLoginHref } from '@/lib/navigation';
import { SignInPrompt } from '@/components/TronClassSignedIn';
import {
  saveGrade,
  verifyGrade,
  semesters,
  type Course,
  type Grade,
  type Scope,
  type SaveResult,
} from './data';
import styles from './analytics.module.css';

export function GradeEditor({
  scope,
  courses,
  grades,
  reportHref,
  selfHref,
  scheduleHref,
  onConfirmed,
}: {
  scope: Scope;
  courses: Course[] | null;
  grades: Grade[] | null;
  reportHref: string;
  selfHref: string;
  scheduleHref: string;
  onConfirmed: (grade: Grade) => void;
}) {
  const available = semesters(new Date());
  const [term, setTerm] = useState(available[0]);
  const [inputs, setInputs] = useState<Record<string, string>>({});
  const [invalid, setInvalid] = useState('');
  const [saving, setSaving] = useState(false);
  const busy = useRef(false);
  const live = useRef(false);
  const [pending, setPending] = useState<Grade | null>(null);
  const [result, setResult] = useState<SaveResult | null>(null);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  const collection = new Map((courses || []).map((c) => [c.id, c]));
  for (const g of grades || []) if (!collection.has(g.id)) collection.set(g.id, g);
  const key = (id: string) => JSON.stringify([term, id]);
  const previous = (id: string) => grades?.find((g) => g.id === id);
  const input = (c: Course) =>
    inputs[key(c.id)] ?? (previous(c.id)?.semester === term ? String(previous(c.id)?.grade) : '');
  async function action(wanted: Grade, kind: 'save' | 'verify', expected?: Grade) {
    if (busy.current) return;
    busy.current = true;
    setPending(wanted);
    setSaving(true);
    setResult(null);
    try {
      const next =
        kind === 'verify'
          ? await verifyGrade(scope, wanted, () => live.current)
          : await saveGrade(scope, wanted, expected, () => live.current);
      if (live.current) {
        setResult(next);
        if (next.kind === 'confirmed') onConfirmed(wanted);
      }
    } catch {
      if (live.current) setResult({ kind: 'unconfirmed' });
    } finally {
      busy.current = false;
      if (live.current) setSaving(false);
    }
  }
  function submit(c: Course) {
    const amount = input(c).trim();
    if (!/^\d+(?:\.\d+)?$/.test(amount) || Number(amount) > 100) {
      setInvalid(c.id);
      return;
    }
    setInvalid('');
    const old = previous(c.id);
    const wanted = {
      ...c,
      credits: c.credits ?? old?.credits ?? null,
      semester: term,
      grade: Number(amount),
    };
    if (old && old.semester !== term) {
      setPending(wanted);
      setResult({ kind: 'conflict', existing: old });
      return;
    }
    void action(wanted, 'save', old);
  }
  if (!scope.uid)
    return (
      <SignInPrompt>
        <>
          <h2>連接 TronClass 後輸入個人成績</h2>
          <Link href={schoolLoginHref(selfHref)}>連接 TronClass</Link>
        </>
      </SignInPrompt>
    );
  if (grades === null || courses === null) return <h2>學習資料尚未完整讀取</h2>;
  if (saving)
    return (
      <>
        <h2 role="status">正在保存個人成績</h2>
        <p>
          {pending?.name} · {pending?.semester} · {pending?.grade} 分
        </p>
      </>
    );
  if (pending && result) {
    const reset = () => {
      setPending(null);
      setResult(null);
    };
    const labels = {
      confirmed: '個人成績已核對',
      unconfirmed: '保存結果尚未確認',
      mismatch: '分析尚未讀到這次更新',
      failed: '個人成績未能保存',
      conflict: '這門課已有另一筆紀錄',
    };
    return (
      <>
        <h2 role="status">
          {result.kind === 'conflict' && result.existing.semester !== pending.semester
            ? '這門課已有另一學期紀錄'
            : labels[result.kind]}
        </h2>
        {result.kind === 'conflict' && (
          <p>
            現有紀錄　{result.existing.semester} · {result.existing.grade} 分
          </p>
        )}
        <p>
          {pending.name} · {pending.semester} · {pending.grade} 分
        </p>
        {result.kind === 'conflict' && (
          <button onClick={() => void action(pending, 'save', result.existing)}>
            確認更新這筆
          </button>
        )}
        {(result.kind === 'unconfirmed' || result.kind === 'mismatch') && (
          <button onClick={() => void action(pending, 'verify')}>
            {result.kind === 'mismatch' ? '重新讀取分析' : '先讀取現有紀錄'}
          </button>
        )}
        <button onClick={reset}>
          {result.kind === 'conflict'
            ? '保留原紀錄'
            : result.kind === 'confirmed'
              ? '繼續編輯'
              : '返回編輯保留內容'}
        </button>
        {result.kind === 'confirmed' && <Link href={reportHref}>查看個人 GPA</Link>}
        {result.kind === 'failed' && <Link href={schoolLoginHref(selfHref)}>重新核對登入</Link>}
      </>
    );
  }
  return (
    <>
      <h2>輸入個人成績</h2>
      <label className={styles.field}>
        學期
        <select
          value={term}
          onChange={(e) => {
            setInvalid('');
            setTerm(e.target.value);
          }}
        >
          {[...new Set([...available, ...grades.map((g) => g.semester)])].map((t) => (
            <option key={t}>{t}</option>
          ))}
        </select>
      </label>
      {!collection.size && (
        <>
          <h3>目前課表尚無課程</h3>
          <Link href={scheduleHref}>前往個人課表</Link>
        </>
      )}
      {[...collection.values()].map((c) => (
        <form
          key={c.id}
          className={styles.inputRow}
          onSubmit={(e) => {
            e.preventDefault();
            submit(c);
          }}
          noValidate
        >
          <label className={styles.field}>
            {c.name}
            {c.credits !== null ? ` · ${c.credits} 學分` : ''}
            <input
              type="text"
              inputMode="decimal"
              value={input(c)}
              aria-invalid={invalid === c.id}
              onChange={(e) => {
                const value = e.target.value;
                setInputs((old) => ({ ...old, [key(c.id)]: value }));
                setInvalid('');
              }}
            />
          </label>
          {invalid === c.id && <p role="alert">請確認輸入的分數，請輸入 0–100 的有效分數。</p>}
          <button type="submit">保存{c.name}成績</button>
        </form>
      ))}
    </>
  );
}
