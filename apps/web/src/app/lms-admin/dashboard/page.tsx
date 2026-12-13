'use client';

import { useCallback, useEffect, useState } from 'react';

import { RequireAdmin } from '@/components/RequireAdmin';
import { getBrowserSupabase } from '@/lib/supabase-browser';
import {
  AtRiskPanel,
  CourseSearchResults,
  type AtRiskStudent,
  type CourseSearchHit,
  type LoadState,
} from './InsightsPanels';

type CourseRow = { id: string; title: string };
type AtRiskRow = {
  course_id: string;
  student_id: string;
  weighted_percent: number | null;
  recent_attendances: number;
  recent_forum_posts: number;
  recent_quiz_attempts: number;
  missing_assignments: number;
  risk_level: string;
};
type DashboardRow = {
  course_id: string;
  student_id: string;
  assignments_pending: number | null;
  quizzes_not_attempted: number | null;
  peer_reviews_pending: number | null;
  badges_earned: number | null;
  weighted_percent: number | null;
};
type SearchRow = {
  kind: string;
  record_id: string;
  title: string;
  snippet: string;
  touched_at: string;
};

/**
 * 教師／管理員儀表板 widgets：
 * 1. 學生儀表板（my_dashboard，匿名查整課平均）
 * 2. 預警系統（reporting_at_risk_students）
 * 3. 全文搜尋（search_course）
 */
export default function DashboardPage() {
  const [courses, setCourses] = useState<CourseRow[]>([]);
  const [courseId, setCourseId] = useState('');
  const [atRisk, setAtRisk] = useState<LoadState<AtRiskStudent>>({ kind: 'idle' });
  const [dashboard, setDashboard] = useState<DashboardRow[]>([]);
  const [query, setQuery] = useState('');
  const [hits, setHits] = useState<LoadState<CourseSearchHit>>({ kind: 'idle' });
  const [searchedQuery, setSearchedQuery] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    (async () => {
      const supabase = getBrowserSupabase();
      const { data } = await supabase.from('courses').select('id, title').order('created_at', { ascending: false }).limit(200);
      setCourses((data ?? []) as CourseRow[]);
    })();
  }, []);

  const reload = useCallback(async () => {
    setHits({ kind: 'idle' });
    if (!courseId) {
      setAtRisk({ kind: 'idle' });
      setDashboard([]);
      return;
    }
    setAtRisk({ kind: 'loading' });
    const supabase = getBrowserSupabase();
    const { data: db, error: e2 } = await supabase
      .from('reporting_student_dashboard')
      .select('course_id, student_id, assignments_pending, quizzes_not_attempted, peer_reviews_pending, badges_earned, weighted_percent')
      .eq('course_id', courseId)
      .limit(200);
    if (e2) setError(e2.message);
    const dashboardRows = (db ?? []) as DashboardRow[];
    setDashboard(dashboardRows);

    const { data: atR, error: e1 } = await supabase
      .from('reporting_at_risk_students')
      .select('*')
      .eq('course_id', courseId);
    if (e1) {
      setAtRisk({ kind: 'error', message: e1.message });
      return;
    }
    const flagged = ((atR ?? []) as AtRiskRow[]).filter(
      (r) => r.risk_level === 'warn' || r.risk_level === 'critical',
    );
    const ids = [...new Set(flagged.map((r) => r.student_id))];
    const names = new Map<string, string>();
    if (ids.length) {
      const { data: people } = await supabase.from('profiles').select('id, display_name').in('id', ids);
      for (const person of (people ?? []) as { id: string; display_name: string | null }[]) {
        if (person.display_name?.trim()) names.set(person.id, person.display_name.trim());
      }
    }
    const byStudent = new Map(dashboardRows.map((row) => [row.student_id, row]));
    setAtRisk({
      kind: 'ready',
      rows: flagged.map((r) => {
        const detail = byStudent.get(r.student_id);
        return {
          studentId: r.student_id,
          name: names.get(r.student_id) ?? '未提供姓名的學生',
          missingAssignments: r.missing_assignments,
          quizzesNotAttempted: detail?.quizzes_not_attempted ?? null,
          peerReviewsPending: detail?.peer_reviews_pending ?? null,
          weightedPercent: r.weighted_percent,
          riskLevel: r.risk_level as 'warn' | 'critical',
        };
      }),
    });
  }, [courseId]);

  useEffect(() => {
    void reload();
  }, [reload]);

  async function runSearch() {
    const q = query.trim();
    if (!courseId || !q) return;
    setBusy(true);
    setSearchedQuery(q);
    setHits({ kind: 'loading' });
    const supabase = getBrowserSupabase();
    const { data, error: e } = await supabase.rpc('search_course', {
      p_course_id: courseId,
      p_query: q,
    });
    setBusy(false);
    if (e) {
      setHits({ kind: 'error', message: e.message });
      return;
    }
    setHits({
      kind: 'ready',
      rows: ((data ?? []) as SearchRow[]).map((row) => ({
        kind: row.kind,
        recordId: row.record_id,
        title: row.title,
      })),
    });
  }
  const courseTitle = courses.find((c) => c.id === courseId)?.title ?? '';

  const summary = (() => {
    if (dashboard.length === 0) return null;
    const sum = (k: keyof DashboardRow) =>
      dashboard.reduce((s, r) => s + Number(r[k] ?? 0), 0);
    const avgWp = (() => {
      const vs = dashboard
        .map((r) => Number(r.weighted_percent ?? 0))
        .filter((n) => Number.isFinite(n) && n > 0);
      if (vs.length === 0) return 0;
      return vs.reduce((a, b) => a + b, 0) / vs.length;
    })();
    return {
      students: dashboard.length,
      assignments_pending: sum('assignments_pending'),
      quizzes_not_attempted: sum('quizzes_not_attempted'),
      peer_reviews_pending: sum('peer_reviews_pending'),
      badges_earned: sum('badges_earned'),
      avgWp,
    };
  })();

  return (
    <RequireAdmin>
      <h2>教學儀表板</h2>

      <label style={{ display: 'flex', flexDirection: 'column', gap: 4, marginTop: 12, maxWidth: 320 }}>
        <span style={{ fontWeight: 700, fontSize: 13 }}>課程</span>
        <select value={courseId} onChange={(e) => setCourseId(e.target.value)} style={selectStyle}>
          <option value="">請選課…</option>
          {courses.map((c) => (
            <option key={c.id} value={c.id}>
              {c.title}
            </option>
          ))}
        </select>
      </label>

      {error ? <p style={{ color: 'var(--danger)' }}>{error}</p> : null}

      {/* Widget 1: 課程整體儀表板摘要 */}
      <section style={{ marginTop: 20 }}>
        <h2 style={{ fontSize: 16 }}>課程整體統計</h2>
        {!summary ? (
          <p style={{ color: 'var(--muted)' }}>請選課。</p>
        ) : (
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))',
              gap: 12,
            }}>
            <Card label="學生數" value={summary.students} />
            <Card label="待繳作業（總）" value={summary.assignments_pending} />
            <Card label="未作答測驗（總）" value={summary.quizzes_not_attempted} />
            <Card label="待評同儕（總）" value={summary.peer_reviews_pending} />
            <Card label="徽章累積" value={summary.badges_earned} />
            <Card label="加權平均" value={`${summary.avgWp.toFixed(1)}%`} />
          </div>
        )}
      </section>

      <section style={{ marginTop: 32 }} aria-labelledby="at-risk-title">
        <h2 id="at-risk-title" style={{ fontSize: 18 }}>課程學習預警</h2>
        <AtRiskPanel key={courseId} courseTitle={courseTitle} state={atRisk} onRetry={() => void reload()} />
      </section>

      <section style={{ marginTop: 32 }} aria-labelledby="course-search-title">
        <h2 id="course-search-title" style={{ fontSize: 18 }}>搜尋課程內容</h2>
        <form
          style={{ display: 'flex', gap: 8, maxWidth: 600 }}
          onSubmit={(e) => {
            e.preventDefault();
            void runSearch();
          }}
        >
          <input
            value={query}
            aria-label="搜尋教材、公告與論壇"
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜尋教材、公告與論壇"
            style={{ ...selectStyle, flex: 1 }}
          />
          <button type="submit" disabled={busy || !courseId || !query.trim()} style={btnStyle}>
            搜尋
          </button>
        </form>
        <CourseSearchResults
          courseTitle={courseTitle}
          query={searchedQuery}
          state={hits}
          onRetry={() => void runSearch()}
          onClear={() => {
            setQuery('');
            setSearchedQuery('');
            setHits({ kind: 'idle' });
          }}
        />
      </section>
    </RequireAdmin>
  );
}

function Card({ label, value }: { label: string; value: string | number }) {
  return (
    <div style={{ padding: 12, background: 'var(--bg-soft)', borderRadius: 10, border: '1px solid var(--border)' }}>
      <div style={{ fontSize: 12, color: 'var(--muted)' }}>{label}</div>
      <div style={{ fontSize: 22, fontWeight: 700, color: 'var(--text)' }}>{value}</div>
    </div>
  );
}

const selectStyle: React.CSSProperties = {
  padding: '10px 12px', borderRadius: 10, border: '1px solid var(--border-strong)', fontSize: 14,
};
const btnStyle: React.CSSProperties = {
  padding: '10px 14px', borderRadius: 10, border: '1px solid var(--brand)',
  background: 'var(--brand)', color: 'var(--on-brand)', fontWeight: 700, cursor: 'pointer',
};
const tableStyle: React.CSSProperties = { width: '100%', borderCollapse: 'collapse', fontSize: 13 };
const cellStyle: React.CSSProperties = { padding: 8, border: '1px solid var(--border)', textAlign: 'left' };
