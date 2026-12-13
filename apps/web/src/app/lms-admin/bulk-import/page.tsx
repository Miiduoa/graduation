'use client';

// Supabase 客戶端會在 prerender 時 throw（env 缺失），明確 opt-out 靜態產生
export const dynamic = 'force-dynamic';

import { useEffect, useMemo, useState, type ChangeEvent } from 'react';
import { RequireAdmin } from '@/components/RequireAdmin';
import { Button } from '@/components/ui/Button';
import { DataTable } from '@/components/ui/DataTable';
import { Select, Textarea } from '@/components/ui/Input';
import { SummaryCard } from '@/components/ui/Summary';
import { getBrowserSupabase } from '@/lib/supabase-browser';
import {
  parseMemberCsv,
  receiptCount,
  saveLastImport,
  type MemberImportIssue,
} from '@/lib/lmsAdminDesk';
import styles from '../workbench.module.css';

type Course = { id: string; title: string };
type Outcome =
  | { kind: 'done'; inserted: number | null; skipped: number | null }
  | { kind: 'failed'; message: string }
  | null;

/** 匯入名單: CSV `email,role` → row checks → `bulk_import_course_members`. */
export default function BulkImportMembersPage() {
  const [courses, setCourses] = useState<Course[] | null>(null);
  const [coursesError, setCoursesError] = useState(false);
  const [courseId, setCourseId] = useState('');
  const [raw, setRaw] = useState('');
  const [fileName, setFileName] = useState('');
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<Outcome>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const { data, error } = await getBrowserSupabase()
          .from('courses')
          .select('id, title')
          .order('created_at', { ascending: false })
          .limit(200);
        if (error) throw error;
        if (!cancelled) setCourses((data ?? []) as Course[]);
      } catch {
        if (!cancelled) setCoursesError(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const parsed = useMemo(() => parseMemberCsv(raw), [raw]);
  const issues: MemberImportIssue[] = parsed.issues;

  async function onFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    setFileName(file.name);
    setOutcome(null);
    setRaw(await file.text());
  }

  async function runImport() {
    if (busy || !courseId || !parsed.rows.length || issues.length) return;
    setBusy(true);
    setOutcome(null);
    const supabase = getBrowserSupabase();
    try {
      const { data, error } = await supabase.rpc('bulk_import_course_members', {
        p_course_id: courseId,
        p_rows: parsed.rows.map(({ email, role }) => ({ email, role })),
      });
      if (error) throw error;
      const inserted = receiptCount(data, 'inserted');
      const skipped = receiptCount(data, 'skipped');
      setOutcome({ kind: 'done', inserted, skipped });
      const { data: auth } = await supabase.auth.getUser();
      if (auth.user) {
        saveLastImport(auth.user.id, {
          fileName: fileName || '貼上的名單',
          courseTitle: courses?.find((course) => course.id === courseId)?.title ?? '',
          inserted,
          skipped,
          issues,
          finishedAt: new Date().toISOString(),
        });
      }
    } catch (error) {
      setOutcome({
        kind: 'failed',
        message: error instanceof Error && error.message ? error.message : '匯入未完成。',
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <RequireAdmin>
      <div className={styles.dashboard}>
        <h2>匯入名單</h2>
        <SummaryCard>
          <div className={styles.issues}>
            <Select
              label="課程"
              inputSize="xl"
              value={courseId}
              onChange={(event) => setCourseId(event.target.value)}
              placeholder={courses === null && !coursesError ? '正在讀取課程…' : '選擇課程'}
              options={(courses ?? []).map((course) => ({ value: course.id, label: course.title }))}
              error={coursesError ? '無法讀取課程。' : undefined}
            />
            <label className={styles.fileName}>
              CSV 檔案
              <input type="file" accept=".csv,text/csv" onChange={(event) => void onFile(event)} />
            </label>
            <Textarea
              label="名單內容（email,role）"
              rows={8}
              value={raw}
              onChange={(event) => {
                setRaw(event.target.value);
                setOutcome(null);
              }}
            />
            {raw.trim() ? (
              <p className={styles.amount}>
                {parsed.rows.length} 筆可匯入・{issues.length} 筆待修正
              </p>
            ) : null}
            {issues.length ? (
              <DataTable
                caption="待修正的資料列"
                rows={issues}
                getRowKey={(row) => String(row.line)}
                columns={[
                  {
                    key: 'line',
                    header: '資料列',
                    rowHeader: true,
                    render: (row) => `第 ${row.line} 列`,
                  },
                  { key: 'problem', header: '問題', render: (row) => row.problem },
                  { key: 'state', header: '處理', render: () => '待修正' },
                ]}
              />
            ) : null}
            {outcome?.kind === 'failed' ? (
              <p className={styles.stateLine} role="alert">
                {outcome.message}
              </p>
            ) : null}
            {outcome?.kind === 'done' ? (
              <p className={styles.stateLine} role="status">
                已匯入 {outcome.inserted ?? '—'} 筆・未匯入 {outcome.skipped ?? '—'} 筆
              </p>
            ) : null}
            <div>
              <Button
                type="button"
                variant="primary"
                size="action"
                disabled={busy || !courseId || !parsed.rows.length || issues.length > 0}
                loading={busy}
                onClick={() => void runImport()}
              >
                匯入名單
              </Button>
            </div>
          </div>
        </SummaryCard>
      </div>
    </RequireAdmin>
  );
}
